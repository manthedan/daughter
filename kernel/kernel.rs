//! The arithmetic of `src/engine/plain.ts` with WebAssembly SIMD, to the same bits.
//!
//! Floating-point sums depend on their order, so nothing here adds up a row in pieces.
//! Two lanes always hold two *different* sums (two rows, or two characters in view), and
//! each goes through the same additions in the same order as the plain loop.
//!
//! Several threads can work on one request, each with an instance of its own on the same
//! memory: some rows of a matrix product, or the attention of one text, are a task.
//!
//! Build: `npm run kernel`. Nothing is allocated; all memory is in the statics below.
#![no_std]
#![allow(static_mut_refs)]
use core::arch::wasm32::*;
use core::cmp::Ordering::*;
use core::hint::black_box;
use core::mem::MaybeUninit;
use core::ops::Range;
use core::ptr::{addr_of, addr_of_mut, copy_nonoverlapping as copy};
use core::sync::atomic::{AtomicU64, Ordering::SeqCst};

const W: usize = 128; // width, and also the number of characters in view
const HALF: usize = W / 2;
const V: usize = 384; // vocabulary
const HEADS: usize = 2;
const LAYERS: usize = 2;
const POINTER: usize = LAYERS * HEADS; // attentions are numbered; the pointer is the last
const SLOTS: usize = 3072;
const JOB: usize = 5;
const BATCH: usize = 32;
/// Answers that are kept for whoever asks again.
const ANSWERED: usize = 2048;
/// How many of the likeliest characters an answer names.
const TOP: usize = 16;
const UNKNOWN: usize = 1;
/// Characters that go through the layers together. Few enough for their vectors to stay in
/// the fast caches.
const CHUNK: usize = 16;
const HELPERS: usize = 15;
/// How often a thread looks whether the others are done, before it helps one of them.
const PATIENCE: usize = 200;
/// Rows of a matrix that are stored together, column by column.
const PANEL: usize = 8;

type Vector = [f64; W];
type Matrix = [f64; W * W];

#[repr(C, align(64))]
struct Aligned<T>(T);

/// The odds of the next character. `simd.ts` knows this layout.
#[repr(C)]
struct Answer {
    p: [f64; V],
    copied: [f64; V],
    pointer: Vector,
    copy_mass: f64,
    entropy: f64,
    logs: [f32; V],
    top: [i32; TOP],
}

macro_rules! statics { ($($(#[$doc:meta])* $name:ident: $t:ty;)*) => { $($(#[$doc])* static mut $name: Aligned<$t> = unsafe { core::mem::zeroed() };)* } }
statics! {
    JOBS: [i32; SLOTS * JOB];
    TARGETS: [i32; BATCH * JOB];
    PATHS: [i32; BATCH * W];
    /// Where JavaScript leaves a tensor before calling `load`.
    INBOX: [f32; W * V];
    /// Per layer: q, k, v, o of each head, then first, second. At the end pointer.q, pointer.k.
    MATRICES: [Matrix; LAYERS * (HEADS * 4 + 2) + 2];
    DESCRIPTORS: [Vector; V];
    EMBED: [Vector; V];
    UNEMBED: [Vector; V];
    UNEMBED_PACKED: [f64; V * W];
    MEANING: Matrix;
    BIAS: [f64; W * V];
    POSITIONS: [[f64; W * W]; HEADS + 1];
    /// q, k, v per head of the first layer, which depend on the character alone.
    FIRST: [[[Vector; V]; 3]; HEADS];
    IDS: [i32; SLOTS];
    /// The k and v each character has of its own, from the second layer on.
    KEYS: [[Vector; SLOTS]; POINTER + 1 - HEADS];
    VALUES: [[Vector; SLOTS]; POINTER - HEADS];
    /// Every second character: the keys it and the one before it are found by, interleaved.
    PAIRS: [[[v128; W]; SLOTS]; POINTER + 1];
    /// What the last layer made of the character: all that its odds depend on.
    FINAL: [Vector; SLOTS];
    X: [Vector; CHUNK];
    Q: [[Vector; CHUNK]; HEADS];
    U: [[Vector; CHUNK]; HEADS];
    LOGITS: [[f64; V]; BATCH];
    POINTER_QUERY: [Vector; BATCH];
    SHIFTS: [f64; BATCH];
    ANSWERS: [Answer; ANSWERED];
    /// Temperature, top-p, min-p, top-k, repetition penalty.
    SAMPLER: [f64; 5];
    /// Per target a random number from 0 up to 1, or -1 for no draw; and what was drawn.
    RANDOM: [f64; BATCH];
    DRAWN: [i32; BATCH];
    /// Characters whose repetition is discouraged, for `sample`.
    RECENT: [i32; W];
    STACKS: [[u8; 1 << 18]; HELPERS];
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

macro_rules! at { ($($place:tt)*) => { addr_of!($($place)*) as *const _ } }
macro_rules! at_mut { ($($place:tt)*) => { addr_of_mut!($($place)*) as *mut _ } }
/// Room for a few vectors on the stack, not cleared first.
macro_rules! room { ($name:ident: $t:ty) => {
    let mut $name = MaybeUninit::<Aligned<$t>>::uninit();
    let $name = $name.as_mut_ptr() as *mut $t;
} }

#[inline(always)]
unsafe fn get(p: *const f64) -> v128 { v128_load(p as *const v128) }
#[inline(always)]
unsafe fn put(p: *mut f64, x: v128) { v128_store(p as *mut v128, x) }
#[inline(always)]
unsafe fn splat(p: *const f64) -> v128 { v128_load64_splat(p as *const u64) }
#[inline(always)]
unsafe fn add_product(sum: v128, a: v128, b: v128) -> v128 { f64x2_add(sum, f64x2_mul(a, b)) }

// ---------------------------------------------------------------- matrices

/// Reorder a row-by-row matrix with `W` columns into panels.
unsafe fn pack(rows: usize, from: impl Fn(usize) -> f64, to: *mut f64) {
    for i in 0..rows {
        for j in 0..W {
            *to.add((i / PANEL * W + j) * PANEL + i % PANEL) = from(i * W + j);
        }
    }
}

/// Multiply `P` neighbouring panels with `N` vectors that follow one another.
#[inline(always)]
unsafe fn tile<const P: usize, const N: usize>(panel: *const f64, x: *const f64, height: usize, out: *mut f64) {
    let mut s = [[[f64x2_splat(0.0); PANEL / 2]; P]; N];
    for j in 0..W {
        for r in 0..PANEL / 2 {
            for p in 0..P {
                let w = get(panel.add((p * W + j) * PANEL + r * 2));
                for b in 0..N {
                    s[b][p][r] = add_product(s[b][p][r], w, splat(x.add(b * W + j)));
                }
            }
        }
    }
    for b in 0..N {
        for p in 0..P {
            for r in 0..PANEL / 2 {
                put(out.add(b * height + p * PANEL + r * 2), s[b][p][r]);
            }
        }
    }
}

/// `out[b] = m · x[b]` for `n` vectors, but only the given rows; `height` is how many rows a
/// whole vector has. Two vectors, or two panels, keep enough sums going at once.
#[inline(never)]
unsafe fn multiply(m: *const f64, rows: Range<usize>, height: usize, x: *const Vector, n: usize, out: *mut f64) {
    let (x, single) = (x as *const f64, n - n % 2);
    if single < n {
        let (x, mut i) = (x.add(single * W), rows.start);
        while i < rows.end {
            let (panel, out) = (m.add(i * W), out.add(single * height + i));
            if i + PANEL < rows.end {
                tile::<2, 1>(panel, x, height, out);
            } else {
                tile::<1, 1>(panel, x, height, out);
            }
            i += PANEL * 2;
        }
    }
    // Each panel is used for all vectors while it is in cache.
    for i in rows.step_by(PANEL) {
        for b in (0..single).step_by(2) {
            tile::<1, 2>(m.add(i * W), x.add(b * W), height, out.add(b * height + i));
        }
    }
}

/// `x += m · max(0, u)` for the given rows, skipping the columns that would be multiplied by zero.
#[inline(never)]
unsafe fn add_active(m: *const f64, rows: Range<usize>, u: *const f64, x: *mut f64) {
    let mut active = [0u32; W];
    let mut n = 0;
    for j in 0..W {
        active[n] = j as u32;
        n += (*u.add(j) > 0.0) as usize;
    }
    for i in rows.step_by(PANEL) {
        let panel = m.add(i * W);
        let mut s = [f64x2_splat(0.0); 4];
        for &j in active.get_unchecked(..n) {
            let column = panel.add(j as usize * PANEL);
            let a = splat(u.add(j as usize));
            for r in 0..4 {
                s[r] = add_product(s[r], get(column.add(r * 2)), a);
            }
        }
        for r in 0..4 {
            let p = x.add(i + r * 2);
            put(p, f64x2_add(get(p), s[r]));
        }
    }
}

unsafe fn rms_norm(x: *const f64, out: *mut f64) {
    let mut sum = 0.0;
    for j in 0..W {
        sum += *x.add(j) * *x.add(j);
    }
    let norm = f64x2_sqrt(f64x2_splat(sum / W as f64 + 1e-6));
    for j in (0..W).step_by(2) {
        put(out.add(j), f64x2_div(get(x.add(j)), norm));
    }
}

// ---------------------------------------------------------------- attention

#[inline(always)]
unsafe fn slot(path: *const i32, then: usize) -> usize { *path.add(then) as usize }

/// The k (part 1) or v (part 2) a character has of its own.
#[inline(always)]
unsafe fn own(a: usize, part: usize, slot: usize) -> *const f64 {
    if a < HEADS {
        at!(FIRST.0[a][part][IDS.0[slot] as usize])
    } else if part == 1 {
        at!(KEYS.0[a - HEADS][slot])
    } else {
        at!(VALUES.0[a - HEADS][slot])
    }
}

/// Interleave the keys of character `then` and the one after it, for the given rows. Half of
/// a key comes from the character before, which lets one head match "what followed X".
unsafe fn interleave(a: usize, path: *const i32, then: usize, size: usize, rows: Range<usize>, out: *mut v128) {
    static NOTHING: Aligned<Vector> = Aligned([0.0; W]);
    let key = |then: usize| if then < size { own(a, 1, slot(path, then)) } else { at!(NOTHING.0) };
    let before = if then > 0 { key(then - 1) } else { at!(NOTHING.0) };
    let (this, after) = (key(then), key(then + 1));
    for j in rows.step_by(2) {
        let (x, y) = if j < HALF { (before, this) } else { (this, after) };
        let (x, y) = (get(x.add(j)), get(y.add(j)));
        *out.add(j) = i64x2_shuffle::<0, 2>(x, y);
        *out.add(j + 1) = i64x2_shuffle::<1, 3>(x, y);
    }
}

/// Once `size` characters have their own keys: what later ones need to find the last two.
unsafe fn leave_pair(a: usize, path: *const i32, size: usize, rows: Range<usize>) {
    if size % 2 == 0 {
        interleave(a, path, size - 2, size, rows, at_mut!(PAIRS.0[a][slot(path, size - 1)]));
    }
}

/// Scores of `q` against `N` pairs of characters.
#[inline(always)]
unsafe fn dots<const N: usize>(q: *const f64, pairs: *const *const v128, out: *mut f64) {
    let pairs: [*const v128; N] = *(pairs as *const [*const v128; N]);
    let mut s = [f64x2_splat(0.0); N];
    for j in 0..W {
        let a = splat(q.add(j));
        for n in 0..N {
            s[n] = add_product(s[n], *pairs[n].add(j), a);
        }
    }
    for n in 0..N {
        put(out.add(n * 2), s[n]);
    }
}

/// Attention scores of one character against the `size` in its view.
#[inline(never)]
unsafe fn affinity(q: *const f64, a: usize, position: usize, size: usize, path: *const i32, out: *mut f64) {
    let mut pairs = [core::ptr::null::<v128>(); HALF];
    for n in 0..size / 2 {
        pairs[n] = at!(PAIRS.0[a][slot(path, n * 2 + 1)]);
    }
    room!(last: [v128; W]);
    if size % 2 == 1 {
        interleave(a, path, size - 1, size, 0..W, last as *mut v128);
        pairs[size / 2] = last as *const v128;
    }
    room!(scores: [f64; W]);
    let scores = scores as *mut f64;
    let count = (size + 1) / 2;
    let mut n = 0;
    while n < count {
        let (pairs, to) = (pairs.as_ptr().add(n), scores.add(n * 2));
        match count - n {
            1 => dots::<1>(q, pairs, to),
            2 => dots::<2>(q, pairs, to),
            3 => dots::<3>(q, pairs, to),
            4 => dots::<4>(q, pairs, to),
            5 => dots::<5>(q, pairs, to),
            _ => dots::<6>(q, pairs, to),
        }
        n += 6;
    }
    let scale = 1.0 / *(&f64x2_sqrt(f64x2_splat(W as f64)) as *const v128 as *const f64);
    let positions: *const f64 = at!(POSITIONS.0[position][(size - 1) * W]);
    for then in 0..size {
        *out.add(then) = *scores.add(then) * scale + *positions.add(then);
    }
}

/// `out = Σ weight · value` over the characters in view, oldest first.
#[inline(never)]
unsafe fn gather(a: usize, weights: *const f64, size: usize, path: *const i32, out: *mut f64) {
    let mut values = [core::ptr::null::<f64>(); W];
    for then in 0..size {
        values[then] = own(a, 2, slot(path, then));
    }
    for block in (0..W).step_by(16) {
        let mut s = [f64x2_splat(0.0); 8];
        for then in 0..size {
            let v = values[then].add(block);
            let weight = splat(weights.add(then));
            for r in 0..8 {
                s[r] = add_product(s[r], get(v.add(r * 2)), weight);
            }
        }
        for r in 0..8 {
            put(out.add(block + r * 2), s[r]);
        }
    }
}

// ---------------------------------------------------------------- exp, log, softmax

/// Engines write a vector constant into a register anew each time a loop comes by. Loading
/// it from memory is several times cheaper, so the loops below get their constants as tables.
#[inline(always)]
fn table<const N: usize>(constants: &'static [f64; N]) -> *const f64 { black_box(constants.as_ptr()) }
/// The same 32 bits in every lane.
const fn bits32(x: u32) -> f64 { f64::from_bits((x as u64) << 32 | x as u64) }
const fn bits(x: u64) -> f64 { f64::from_bits(x) }
/// Added to a small whole number, this leaves it in the low bits.
const TO_BITS: f64 = 6755399441055744.0;

static EXP: [f64; 19] = [
    1.0,
    2.0,
    -1.0,
    bits32(0x7fffffff),
    1.44269504088896338700e+00,
    0.5,
    bits32(0x3ff0a2b2),
    bits32(0x3fd62e42),
    6.93147180369123816490e-01,
    1.90821492927058770002e-10,
    4.13813679705723846039e-08,
    -1.65339022054652515390e-06,
    6.61375632143793436117e-05,
    -2.77777777770155933842e-03,
    1.66666666666666019037e-01,
    TO_BITS + 1023.0 + 1000.0,
    9.332636185032189e-302, // 2^-1000
    bits32(0x3e300000),
    -7.45133219101941108420e+02,
];

/// Math.exp for numbers up to 0: fdlibm's algorithm, as in Node and Firefox, on two lanes.
#[inline(always)]
unsafe fn exp(c: *const f64, x: v128) -> v128 {
    let c = |i: usize| splat(c.add(i));
    let (mul, sub, sum) = (f64x2_mul, f64x2_sub, f64x2_add);
    let one = c(0);
    let high = v128_and(i32x4_shuffle::<1, 1, 3, 3>(x, x), c(3));
    // How many times ln 2 to take out: none up to ½ ln 2, one up to 1½ ln 2.
    let k = f64x2_trunc(sub(mul(c(4), x), c(5)));
    let k = v128_bitselect(k, c(2), i32x4_ge(high, c(6)));
    let k = v128_and(k, i32x4_gt(high, c(7)));
    let hi = sub(x, mul(k, c(8)));
    let lo = mul(k, c(9));
    let r = sub(hi, lo);
    let t = mul(r, r);
    let mut p = c(10);
    for i in 11..15 {
        p = sum(c(i), mul(t, p));
    }
    let p = sub(r, mul(t, p));
    let y = f64x2_div(mul(r, p), sub(c(1), p));
    let y = sub(one, sub(sub(lo, y), hi));
    // y · 2^k in two steps, so that results below the normal range round only once.
    let y = mul(mul(y, i64x2_shl(sum(k, c(15)), 52)), c(16));
    let y = v128_bitselect(sum(one, x), y, i32x4_lt(high, c(17)));
    v128_and(y, f64x2_ge(x, c(18)))
}

static LOG: [f64; 31] = [
    1.0,
    2.0,
    0.5,
    f64::MIN_POSITIVE,
    18014398509481984.0, // 2^54
    bits(0xfffff),
    bits(0x95f64),
    bits(0x100000),
    TO_BITS,
    1023.0 + 54.0,
    1023.0,
    bits(0x3ff00000),
    bits(0xffffffff),
    // The series.
    1.531383769920937332e-01,
    2.222219843214978396e-01,
    3.999999999940941908e-01,
    1.479819860511658591e-01,
    1.818357216161805012e-01,
    2.857142874366239149e-01,
    6.666666666666735130e-01,
    // log
    6.93147180369123816490e-01,
    1.90821492927058770002e-10,
    bits(0x6147a),
    bits(0x6b851),
    0.33333333333333333,
    bits(2),
    bits(3),
    f64::NEG_INFINITY,
    // log2
    bits(!0xffffffff),
    1.44269504072144627571e+00,
    1.67517131648865118353e-10,
];

/// Math.log and Math.log2 for finite numbers from 0; log2 of 0 is not to be used.
#[inline(always)]
unsafe fn logarithms(c: *const f64, x: v128) -> (v128, v128) {
    let c = |i: usize| splat(c.add(i));
    let (mul, sub, sum) = (f64x2_mul, f64x2_sub, f64x2_add);

    // x = 2^k (1 + f), and m the high bits of x's mantissa.
    let tiny = f64x2_lt(x, c(3));
    let scaled = v128_bitselect(mul(x, c(4)), x, tiny);
    let high = u64x2_shr(scaled, 32);
    let m = v128_and(high, c(5));
    let i = v128_and(i64x2_add(m, c(6)), c(7));
    let k = i64x2_add(u64x2_shr(high, 20), u64x2_shr(i, 20));
    let k = sub(i64x2_add(k, c(8)), c(8));
    let k = sub(k, v128_bitselect(c(9), c(10), tiny));
    let top = i64x2_shl(v128_or(m, v128_xor(i, c(11))), 32);
    let f = sub(v128_or(top, v128_and(scaled, c(12))), c(0));

    // s = f / (2 + f), and a polynomial in it.
    let s = f64x2_div(f, sum(c(1), f));
    let z = mul(s, s);
    let w = mul(z, z);
    let even = sum(c(15), mul(w, sum(c(14), mul(w, c(13)))));
    let odd = sum(c(19), mul(w, sum(c(18), mul(w, sum(c(17), mul(w, c(16)))))));
    let r = sum(mul(z, odd), mul(w, even));
    let half = mul(mul(c(2), f), f);
    let t = mul(s, sum(half, r));

    let (hi, lo) = (mul(k, c(20)), mul(k, c(21)));
    let wide = sub(half, sum(t, lo));
    let narrow = sub(mul(s, sub(f, r)), lo);
    let near = v128_and(i64x2_ge(m, c(22)), i64x2_le(m, c(23)));
    let flat = sub(mul(mul(f, f), sub(c(2), mul(c(24), f))), lo);
    let is_flat = i64x2_lt(v128_and(i64x2_add(m, c(25)), c(5)), c(26));
    let rest = v128_bitselect(flat, v128_bitselect(wide, narrow, near), is_flat);
    let log = v128_bitselect(c(27), sub(hi, sub(rest, f)), f64x2_eq(x, f64x2_splat(0.0)));

    let hi = v128_and(sub(f, half), c(28));
    let lo = sum(sub(sub(f, hi), half), t);
    let val_hi = mul(hi, c(29));
    let val_lo = sum(mul(sum(lo, hi), c(30)), mul(lo, c(29)));
    let w = sum(k, val_hi);
    let log2 = sum(sum(val_lo, sum(sub(k, w), val_hi)), w);
    (log, log2)
}

/// Logarithms of the `V` probabilities `p`. Returns their entropy in bits.
#[no_mangle]
#[inline(never)]
pub unsafe extern "C" fn describe(p: *const f64, logs: *mut f32) -> f64 {
    let constants = table(&LOG);
    let mut h = 0.0;
    for i in (0..V).step_by(2) {
        let x = get(p.add(i));
        let (log, log2) = logarithms(constants, x);
        v128_store64_lane::<0>(f32x4_demote_f64x2_zero(log), logs.add(i) as *mut u64);
        let part = v128_and(f64x2_mul(x, log2), f64x2_gt(x, f64x2_splat(0.0)));
        h -= f64x2_extract_lane::<0>(part);
        h -= f64x2_extract_lane::<1>(part);
    }
    h
}

/// Apply `f` to the first `n` numbers, in order. The odd one out is computed twice over.
#[inline(always)]
unsafe fn each(x: *mut f64, n: usize, mut f: impl FnMut(v128) -> v128) {
    for i in (0..n & !1).step_by(2) {
        put(x.add(i), f(get(x.add(i))));
    }
    if n % 2 == 1 {
        let y = f(f64x2(*x.add(n - 1), f64::NEG_INFINITY));
        v128_store64_lane::<0>(y, x.add(n - 1) as *mut u64);
    }
}

#[no_mangle]
#[inline(never)]
pub unsafe extern "C" fn softmax(x: *mut f64, n: usize) {
    let mut max = f64::NEG_INFINITY;
    for i in 0..n {
        if *x.add(i) > max {
            max = *x.add(i);
        }
    }
    let (max, constants) = (f64x2_splat(max), table(&EXP));
    let mut total = 0.0;
    each(x, n, |v| {
        let y = exp(constants, f64x2_sub(v, max));
        total += f64x2_extract_lane::<0>(y);
        total += f64x2_extract_lane::<1>(y);
        y
    });
    let total = f64x2_splat(total);
    each(x, n, |v| f64x2_div(v, total));
}

// ---------------------------------------------------------------- threads

/// A request is worked off in phases of independent tasks. Each thread has a queue, which holds
/// its share of the current phase's tasks. Who has finished those and sees that the others take
/// long helps with theirs, so a thread that gets no time holds nobody up unless it stops in the
/// middle of a task.
#[repr(align(128))]
struct Word(AtomicU64);
#[allow(clippy::declare_interior_mutable_const)]
const ZERO: Word = Word(AtomicU64::new(0));
/// Phases that are over. Counts on from request to request.
static OVER: Word = ZERO;
/// Tasks of the current phase that are done.
static DONE: Word = ZERO;
/// The last phase in which something was taken from this queue << 16, and the next task then.
static QUEUES: [Word; 1 + HELPERS] = [ZERO; 1 + HELPERS];
/// The latest request, see `Request`.
static REQUEST: Word = ZERO;
/// How many helpers there are. Like everything that changes, it has to start as 0: a thread that
/// starts late writes all other statics anew.
static mut HIRED: usize = 0;

/// How many tasks each thread has done so far.
static TASKS: [Word; 1 + HELPERS] = [ZERO; 1 + HELPERS];

struct Thread {
    rank: usize,
    phase: u64,
}

impl Thread {
    /// Do the next phase, together with whoever else is here. Returns when all of it is done.
    #[inline(always)]
    unsafe fn share(&mut self, tasks: usize, run: impl Fn(usize)) {
        let (team, phase) = (HIRED + 1, self.phase);
        if team == 1 {
            return (0..tasks).for_each(run);
        }
        self.phase += 1;
        let mut from = self.rank;
        loop {
            let (first, end) = (from * tasks / team, (from + 1) * tasks / team);
            let mut done = 0;
            loop {
                let queue = QUEUES[from].0.load(SeqCst);
                // A phase that is over has left no queue as it was, except empty ones.
                let next = match (queue >> 16).cmp(&phase) {
                    Less => first,
                    Equal => (queue & 0xffff) as usize,
                    Greater => return,
                };
                if next >= end {
                    break;
                }
                if QUEUES[from].0.compare_exchange(queue, phase << 16 | (next + 1) as u64, SeqCst, SeqCst).is_ok() {
                    run(next);
                    done += 1;
                }
            }
            if done > 0 {
                TASKS[self.rank].0.fetch_add(done, SeqCst);
                if DONE.0.fetch_add(done, SeqCst) + done == tasks as u64 {
                    DONE.0.store(0, SeqCst);
                    OVER.0.store(phase, SeqCst);
                    return;
                }
            }
            for _ in 0..PATIENCE {
                if OVER.0.load(SeqCst) >= phase {
                    return;
                }
            }
            from = (from + 1) % team;
        }
    }
}

/// What `answer` is asked for, and the phase in which that begins, in one number: so nobody
/// can see half of one request and half of the next.
#[derive(Clone, Copy)]
struct Request {
    phase: u64,
    reads: usize,
    targets: usize,
    first: usize,
    detail: bool,
}

const _: () = assert!(SLOTS < 1 << 14 && BATCH < 1 << 6 && ANSWERED <= 1 << 11, "a request has to fit in 64 bits");

impl Request {
    fn pack(self) -> u64 {
        self.phase << 32 | (self.reads as u64) << 18 | (self.targets as u64) << 12 | (self.first as u64) << 1 | self.detail as u64
    }
    fn unpack(x: u64) -> Request {
        let part = |at: u32, bits: u32| (x >> at) as usize & ((1 << bits) - 1);
        Request { phase: x >> 32, reads: part(18, 14), targets: part(12, 6), first: part(1, 11), detail: x & 1 == 1 }
    }
}

/// How many helpers there will be. To be called before any of them starts.
#[no_mangle]
pub unsafe extern "C" fn hire(helpers: usize) { HIRED = helpers.min(HELPERS); }

/// The life of helper `rank` while there is work. Returns after some time without.
#[no_mangle]
pub unsafe extern "C" fn assist(rank: usize, patience: u32) {
    let (mut last, mut idle) = (0, 0);
    while idle < patience {
        let request = REQUEST.0.load(SeqCst);
        idle += 1;
        if request != last {
            // It may be over already. Then so are all its phases, and there is nothing to take.
            work(rank, Request::unpack(request));
            (last, idle) = (request, 0);
        }
    }
}

/// Read `reads` characters from JOBS, then write ANSWERS from number `first` on: one for each of
/// `targets` places from TARGETS, with logarithms and entropy if `detail`.
#[no_mangle]
pub unsafe extern "C" fn answer(reads: usize, targets: usize, first: usize, detail: bool) {
    for b in 0..reads {
        let Job { id, slot, size, path } = job(b);
        IDS.0[slot] = id as i32;
        for a in 0..HEADS {
            leave_pair(a, path, size, 0..W);
        }
    }
    let request = Request { phase: OVER.0.load(SeqCst) + 1, reads, targets, first, detail };
    REQUEST.0.store(request.pack(), SeqCst);
    work(0, request);
}

// ---------------------------------------------------------------- the model

const fn matrix(layer: usize, part: usize) -> usize { layer * (HEADS * 4 + 2) + part }
const FIRST_PART: usize = HEADS * 4;
const POINTER_Q: usize = matrix(LAYERS, 0);
const POINTER_K: usize = POINTER_Q + 1;

unsafe fn apply(m: usize, rows: Range<usize>, x: *const Vector, n: usize, out: *mut Vector) {
    multiply(at!(MATRICES.0[m]), rows, W, x, n, out as *mut f64);
}

/// Take a tensor out of the inbox. The numbering is in `simd.ts`.
#[no_mangle]
pub unsafe extern "C" fn load(tensor: usize) {
    let inbox: *const f32 = at!(INBOX.0);
    let from_file = |i: usize| *inbox.add(i) as f64;
    let widen = |to: *mut f64, n: usize| {
        for i in 0..n {
            *to.add(i) = from_file(i);
        }
    };
    // Projection of the descriptors, on top of which come the characters' own vectors.
    let project = |to: *mut Vector| {
        pack(W, from_file, at_mut!(MEANING.0));
        multiply(at!(MEANING.0), 0..W, W, at!(DESCRIPTORS.0), V, to as *mut f64);
    };
    let add_own = |to: *mut Vector| {
        for i in 0..W {
            for id in 0..V {
                (*to.add(id))[i] += from_file(i * V + id);
            }
        }
    };
    const REST: usize = POINTER_K + 1;
    match tensor.wrapping_sub(REST) {
        0..=2 => widen(at_mut!(POSITIONS.0[tensor - REST]), W * W),
        3 => widen(at_mut!(BIAS.0), W * V),
        4 => add_own(at_mut!(DESCRIPTORS.0)),
        5 => project(at_mut!(EMBED.0)),
        6 => {
            add_own(at_mut!(EMBED.0));
            // The first layer sees bare characters, so what it makes of them is known now.
            for id in (0..V).step_by(CHUNK) {
                room!(h: [Vector; CHUNK]);
                normalise(at!(EMBED.0[id]), CHUNK, h as *mut Vector);
                for head in 0..HEADS {
                    for part in 0..3 {
                        apply(matrix(0, head * 4 + part), 0..W, h as *const Vector, CHUNK, at_mut!(FIRST.0[head][part][id]));
                    }
                }
            }
        }
        7 => project(at_mut!(UNEMBED.0)),
        8 => {
            add_own(at_mut!(UNEMBED.0));
            pack(V, |i| UNEMBED.0[i / W][i % W], at_mut!(UNEMBED_PACKED.0));
        }
        _ => pack(W, from_file, at_mut!(MATRICES.0[tensor])),
    }
}

struct Job {
    id: usize,
    slot: usize,
    size: usize,
    path: *const i32,
}

#[inline(always)]
unsafe fn parse(j: *const i32) -> Job {
    Job { id: *j as usize, slot: *j.add(1) as usize, size: *j.add(3) as usize, path: at!(PATHS.0[*j.add(4) as usize]) }
}
#[inline(always)]
unsafe fn job(b: usize) -> Job { parse(at!(JOBS.0[b * JOB])) }
#[inline(always)]
unsafe fn target(b: usize) -> Job { parse(at!(TARGETS.0[b * JOB])) }

unsafe fn normalise(x: *const Vector, n: usize, h: *mut Vector) {
    for b in 0..n {
        rms_norm(x.add(b) as *const f64, h.add(b) as *mut f64);
    }
}

/// One thread's part of a request.
unsafe fn work(rank: usize, Request { phase, reads, targets, first, detail }: Request) {
    let mut me = Thread { rank, phase };
    for from in (0..reads).step_by(CHUNK) {
        read(&mut me, from, CHUNK.min(reads - from));
    }
    odds(&mut me, targets, first, detail);
}

/// How a matrix product with `n` vectors is split: into tasks of so many rows.
fn rows_per_task(n: usize) -> usize { if n < 4 { W / 4 } else { W / 8 } }
fn rows_of(task: usize, size: usize) -> Range<usize> { task * size..(task + 1) * size }

/// Read `n` characters of JOBS. They may follow one another: by the time a layer looks back,
/// all of them have left their keys and values there.
unsafe fn read(me: &mut Thread, from: usize, n: usize) {
    let x: *mut Vector = at_mut!(X.0);
    let q: [*mut Vector; HEADS] = [at_mut!(Q.0[0]), at_mut!(Q.0[1])];
    let u: [*mut Vector; HEADS] = [at_mut!(U.0[0]), at_mut!(U.0[1])];
    let size = rows_per_task(n);
    let split = W / size;
    // Norms are cheap: every thread computes them all for itself.
    room!(h: [Vector; CHUNK]);
    let h = h as *mut Vector;
    for l in 0..LAYERS {
        me.share(n * HEADS, |task| {
            let (b, head) = (task / HEADS, task % HEADS);
            let a = l * HEADS + head;
            let Job { id, size, path, .. } = job(from + b);
            let q = if l == 0 { at!(FIRST.0[head][0][id]) } else { q[head].add(b) as *const f64 };
            room!(weights: [f64; W + 1]);
            let weights = weights as *mut f64;
            affinity(q, a, head, size, path, weights);
            softmax(weights, size);
            gather(a, weights, size, path, u[head].add(b) as *mut f64);
        });

        me.share(split, |task| {
            let rows = rows_of(task, size);
            if l == 0 {
                for b in 0..n {
                    let own: *const f64 = at!(EMBED.0[job(from + b).id]);
                    copy(own.add(rows.start), (x.add(b) as *mut f64).add(rows.start), size);
                }
            }
            room!(out: [Vector; CHUNK]);
            let out = out as *mut Vector;
            for head in 0..HEADS {
                apply(matrix(l, head * 4 + 3), rows.clone(), u[head], n, out);
                for b in 0..n {
                    let (x, y) = (x.add(b) as *mut f64, out.add(b) as *const f64);
                    for j in rows.clone().step_by(2) {
                        put(x.add(j), f64x2_add(get(x.add(j)), get(y.add(j))));
                    }
                }
            }
        });

        normalise(x, n, h);
        me.share(split, |task| apply(matrix(l, FIRST_PART), rows_of(task, size), h, n, u[0]));

        me.share(split, |task| {
            for b in 0..n {
                add_active(at!(MATRICES.0[matrix(l, FIRST_PART + 1)]), rows_of(task, size), u[0].add(b) as *const f64, x.add(b) as *mut f64);
            }
        });

        normalise(x, n, h);
        // What the next layer, or the pointer, needs of these characters: q, k and v per head.
        let next = (l + 1) * HEADS;
        let parts = if next < POINTER { HEADS * 3 } else { 1 };
        me.share(parts * split, |task| {
            let (part, rows) = (task / split, rows_of(task % split, size));
            let (a, part) = if next < POINTER { (next + part / 3, part % 3) } else { (POINTER, 1) };
            let m = if next < POINTER { matrix(l + 1, (a - next) * 4 + part) } else { POINTER_K };
            room!(out: [Vector; CHUNK]);
            let out = if part == 0 { q[a - next] } else { out as *mut Vector };
            apply(m, rows.clone(), h, n, out);
            if part == 0 {
                return;
            }
            let leave = |b: usize, x: *const Vector, to: *mut f64| copy((x.add(b) as *const f64).add(rows.start), to.add(rows.start), size);
            for b in 0..n {
                let Job { slot, .. } = job(from + b);
                leave(b, out, if part == 1 { at_mut!(KEYS.0[a - HEADS][slot]) } else { at_mut!(VALUES.0[a - HEADS][slot]) });
                if a == POINTER {
                    leave(b, h, at_mut!(FINAL.0[slot]));
                }
            }
            if part == 1 {
                for b in 0..n {
                    let Job { size, path, .. } = job(from + b);
                    leave_pair(a, path, size, rows.clone());
                }
            }
        });
    }
}

unsafe fn odds(me: &mut Thread, targets: usize, first: usize, detail: bool) {
    room!(h: [Vector; BATCH]);
    let h = h as *mut Vector;
    for b in 0..targets {
        copy(at!(FINAL.0[target(b).slot]), h.add(b), 1);
    }
    let size = rows_per_task(targets);
    me.share((V + W) / size, |task| {
        let rows = rows_of(task, size);
        if rows.start < V {
            multiply(at!(UNEMBED_PACKED.0), rows, V, h, targets, at_mut!(LOGITS.0));
        } else {
            apply(POINTER_Q, rows.start - V..rows.end - V, h, targets, at_mut!(POINTER_QUERY.0));
        }
    });

    me.share(targets, |b| {
        let Job { size, path, .. } = target(b);
        let answer = addr_of_mut!(ANSWERS.0[first + b]);
        room!(both: [f64; V + W + 1]);
        let both = both as *mut f64;
        let (fresh, bias): (*const f64, *const f64) = (at!(LOGITS.0[b]), at!(BIAS.0[(size - 1) * V]));
        for i in (0..V).step_by(2) {
            put(both.add(i), f64x2_add(get(fresh.add(i)), get(bias.add(i))));
        }
        affinity(at!(POINTER_QUERY.0[b]), POINTER, HEADS, size, path, both.add(V));
        for i in 0..size {
            *both.add(V + i) += SHIFTS.0[b];
        }
        softmax(both, V + size);

        let copied: *mut f64 = at_mut!((*answer).copied);
        copied.write_bytes(0, V);
        let mut mass = 0.0;
        for i in 0..size {
            let share = *both.add(V + i);
            *copied.add(IDS.0[slot(path, i)] as usize) += share;
            mass += share;
            (*answer).pointer[i] = share;
        }
        (*answer).copy_mass = mass;
        let p: *mut f64 = at_mut!((*answer).p);
        for i in (0..V).step_by(2) {
            put(p.add(i), f64x2_add(get(both.add(i)), get(copied.add(i))));
        }
        likeliest(p, at_mut!((*answer).top));
        if detail {
            (*answer).entropy = describe(p, at_mut!((*answer).logs));
            if RANDOM.0[b] >= 0.0 {
                let recent = (0..size).map(|i| IDS.0[slot(path, i)]);
                DRAWN.0[b] = draw(&(*answer).logs, RANDOM.0[b], recent);
            }
        }
    });
}

/// The likeliest characters, likeliest first; of equals, the lower id.
#[inline(never)]
unsafe fn likeliest(p: *const f64, top: *mut i32) {
    let mut best = [-1.0; TOP + 1];
    for id in 0..V {
        let x = *p.add(id);
        if x <= best[TOP - 1] || id == UNKNOWN {
            continue;
        }
        let mut at = TOP - 1;
        while at > 0 && best[at - 1] < x {
            best[at] = best[at - 1];
            *top.add(at) = *top.add(at - 1);
            at -= 1;
        }
        best[at] = x;
        *top.add(at) = id as i32;
    }
}

/// `sample` of `src/engine/sampling.ts`: draw a character by the logarithms of its odds.
/// `random` is from 0 up to 1. Returns -1 if the probabilities are unusable.
unsafe fn draw(logs: &[f32; V], random: f64, recent: impl Iterator<Item = i32>) -> i32 {
    let [temperature, top_p, min_p, top_k, penalty] = SAMPLER.0;
    let mut logs = *logs;
    logs[UNKNOWN] = f32::NEG_INFINITY;
    if penalty != 1.0 {
        let mut lowered = [false; V];
        for id in recent {
            // Log-probabilities are never positive, so multiplying lowers them.
            let id = id as usize % V;
            if id > UNKNOWN && !lowered[id] {
                logs[id] = (logs[id] as f64 * penalty) as f32;
                lowered[id] = true;
            }
        }
    }
    let mut best = 0;
    for i in 1..V {
        if logs[i] > logs[best % V] {
            best = i;
        }
    }
    let max = logs[best % V] as f64;
    if !max.is_finite() {
        return -1;
    }
    if temperature <= 0.0 {
        return best as i32;
    }

    let constants = table(&EXP);
    let mut weights = Aligned([0.0; V]);
    let w = weights.0.as_mut_ptr();
    let mut total = 0.0;
    for i in (0..V).step_by(2) {
        let x = f64x2(logs[i] as f64, logs[i + 1] as f64);
        let y = exp(constants, f64x2_div(f64x2_sub(x, f64x2_splat(max)), f64x2_splat(temperature)));
        put(w.add(i), y);
        total += f64x2_extract_lane::<0>(y);
        total += f64x2_extract_lane::<1>(y);
    }

    if min_p > 0.0 || top_p < 1.0 || top_k > 0.0 {
        // Take the heaviest one by one, until there is enough.
        let mut kept = [0.0; V];
        let (mut count, mut mass) = (0.0, 0.0);
        while count < V as f64 {
            let mut heaviest = 0;
            for i in 1..V {
                if *w.add(i) > *w.add(heaviest) {
                    heaviest = i;
                }
            }
            let x = *w.add(heaviest);
            // The best character has weight 1, so min-p compares against 1.
            if count > 0.0 && (top_k > 0.0 && count >= top_k || top_p < 1.0 && mass >= top_p * total || x < min_p) {
                break;
            }
            mass += x;
            count += 1.0;
            kept[heaviest] = x;
            *w.add(heaviest) = -1.0;
        }
        weights.0 = kept;
        total = 0.0;
        for x in weights.0 {
            total += x;
        }
    }

    let mut left = random * total;
    for i in 0..V {
        left -= weights.0[i];
        if left < 0.0 {
            return i as i32;
        }
    }
    best as i32
}

/// Draw from an answer that was given before, with details.
#[no_mangle]
pub unsafe extern "C" fn sample(answer: usize, random: f64, recent: usize) -> i32 {
    draw(&ANSWERS.0[answer].logs, random, RECENT.0[..recent].iter().copied())
}

/// Where JavaScript finds things.
#[no_mangle]
pub unsafe extern "C" fn address(of: usize) -> usize {
    [
        addr_of!(JOBS) as usize,
        addr_of!(TARGETS) as usize,
        addr_of!(PATHS) as usize,
        addr_of!(INBOX) as usize,
        addr_of!(SHIFTS) as usize,
        addr_of!(ANSWERS) as usize,
        addr_of!(SAMPLER) as usize,
        addr_of!(RANDOM) as usize,
        addr_of!(DRAWN) as usize,
        addr_of!(RECENT) as usize,
        addr_of!(TASKS) as usize,
        addr_of!(STACKS) as usize,
    ][of]
}
