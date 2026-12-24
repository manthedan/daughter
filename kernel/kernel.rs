//! The arithmetic of `src/engine/plain.ts` with WebAssembly SIMD, to the same bits.
//!
//! Floating-point sums depend on their order, so nothing here adds up a row in pieces.
//! Two lanes always hold two *different* sums (two rows, or two characters in view), and
//! each goes through the same additions in the same order as the plain loop.
//!
//! Build: `npm run kernel`. Nothing is allocated; all memory is in the statics below.
#![no_std]
#![allow(static_mut_refs)]
use core::arch::wasm32::*;
use core::hint::black_box;
use core::mem::MaybeUninit;
use core::ptr::{addr_of, addr_of_mut, copy_nonoverlapping as copy};

const W: usize = 128; // width, and also the number of characters in view
const HALF: usize = W / 2;
const V: usize = 384; // vocabulary
const HEADS: usize = 2;
const LAYERS: usize = 2;
const POINTER: usize = LAYERS * HEADS; // attentions are numbered; the pointer is the last
const SLOTS: usize = 3072;
const JOB: usize = 5;
const BATCH: usize = 32;
/// Characters read in one go. Few enough for their vectors to stay in the fast caches.
const CHUNK: usize = 16;
/// Rows of a matrix that are stored together, column by column.
const PANEL: usize = 8;

type Vector = [f64; W];
type Matrix = [f32; W * W];

#[repr(C, align(64))]
struct Aligned<T>(T);

macro_rules! statics { ($($(#[$doc:meta])* $name:ident: $t:ty;)*) => { $($(#[$doc])* static mut $name: Aligned<$t> = unsafe { core::mem::zeroed() };)* } }
statics! {
    JOBS: [i32; SLOTS * JOB];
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
    SHIFTS: [f64; BATCH];
    P: [[f64; V]; BATCH];
    COPIED: [[f64; V]; BATCH];
    POINTER_ODDS: [Vector; BATCH];
    COPY_MASS: [f64; BATCH];
    NUMBERS: [f64; V];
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

/// Weights stay f32 where the file has them as f32, so that more of them fit in the caches.
trait Weight: Copy {
    unsafe fn two(p: *const Self) -> v128;
}
impl Weight for f32 {
    #[inline(always)]
    unsafe fn two(p: *const f32) -> v128 { f64x2_promote_low_f32x4(v128_load64_zero(p as *const u64)) }
}
impl Weight for f64 {
    #[inline(always)]
    unsafe fn two(p: *const f64) -> v128 { get(p) }
}

/// Reorder a row-by-row matrix with `W` columns into panels.
unsafe fn pack<T: Copy>(rows: usize, from: *const T, to: *mut T) {
    for i in 0..rows {
        for j in 0..W {
            *to.add((i / PANEL * W + j) * PANEL + i % PANEL) = *from.add(i * W + j);
        }
    }
}

/// `out[b] = m · x[b]` for `n` vectors. Each panel is used for all of them while it is in cache.
#[inline(never)]
unsafe fn multiply<T: Weight>(m: *const T, rows: usize, x: *const Vector, n: usize, out: *mut f64) {
    let x = x as *const f64;
    let zero = f64x2_splat(0.0);
    let pairs = n & !1;
    for i in (0..rows).step_by(PANEL) {
        let panel = m.add(i * W);
        for b in (0..pairs).step_by(2) {
            let (x0, x1) = (x.add(b * W), x.add((b + 1) * W));
            let mut s = [zero; 8];
            for j in 0..W {
                let column = panel.add(j * PANEL);
                let (a, c) = (splat(x0.add(j)), splat(x1.add(j)));
                for r in 0..4 {
                    let w = T::two(column.add(r * 2));
                    s[r] = add_product(s[r], w, a);
                    s[r + 4] = add_product(s[r + 4], w, c);
                }
            }
            for r in 0..4 {
                put(out.add(b * rows + i + r * 2), s[r]);
                put(out.add((b + 1) * rows + i + r * 2), s[r + 4]);
            }
        }
    }
    if n > pairs {
        // One vector alone: two panels at a time, to keep as many sums going at once.
        let (x, out) = (x.add(pairs * W), out.add(pairs * rows));
        for i in (0..rows).step_by(PANEL * 2) {
            let panel = m.add(i * W);
            let mut s = [zero; 8];
            for j in 0..W {
                let (upper, lower) = (panel.add(j * PANEL), panel.add((W + j) * PANEL));
                let a = splat(x.add(j));
                for r in 0..4 {
                    s[r] = add_product(s[r], T::two(upper.add(r * 2)), a);
                    s[r + 4] = add_product(s[r + 4], T::two(lower.add(r * 2)), a);
                }
            }
            for r in 0..8 {
                put(out.add(i + r * 2), s[r]);
            }
        }
    }
}

/// `x += m · max(0, u)`, skipping the columns that would be multiplied by zero.
#[inline(never)]
unsafe fn add_active(m: *const f32, u: *const f64, x: *mut f64) {
    let mut active = [0u32; W];
    let mut n = 0;
    for j in 0..W {
        active[n] = j as u32;
        n += (*u.add(j) > 0.0) as usize;
    }
    for i in (0..W).step_by(PANEL * 2) {
        let panel = m.add(i * W);
        let mut s = [f64x2_splat(0.0); 8];
        for &j in active.get_unchecked(..n) {
            let j = j as usize;
            let (upper, lower) = (panel.add(j * PANEL), panel.add((W + j) * PANEL));
            let a = splat(u.add(j));
            for r in 0..4 {
                s[r] = add_product(s[r], f32::two(upper.add(r * 2)), a);
                s[r + 4] = add_product(s[r + 4], f32::two(lower.add(r * 2)), a);
            }
        }
        for r in 0..8 {
            let p = x.add(i + r * 2);
            put(p, f64x2_add(get(p), s[r]));
        }
    }
}

unsafe fn add(x: *mut f64, y: *const f64) {
    for j in (0..W).step_by(2) {
        put(x.add(j), f64x2_add(get(x.add(j)), get(y.add(j))));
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

/// Interleave the keys of character `then` and the one after it. Half of a key comes from
/// the character before, which lets one head match "what followed X".
unsafe fn interleave(a: usize, path: *const i32, then: usize, size: usize, out: *mut v128) {
    static NOTHING: Aligned<Vector> = Aligned([0.0; W]);
    let key = |then: usize| if then < size { own(a, 1, slot(path, then)) } else { at!(NOTHING.0) };
    let before = if then > 0 { key(then - 1) } else { at!(NOTHING.0) };
    let (this, after) = (key(then), key(then + 1));
    for (upper, lower, from) in [(before, this, 0), (this, after, HALF)] {
        for j in (from..from + HALF).step_by(2) {
            let (x, y) = (get(upper.add(j)), get(lower.add(j)));
            *out.add(j) = i64x2_shuffle::<0, 2>(x, y);
            *out.add(j + 1) = i64x2_shuffle::<1, 3>(x, y);
        }
    }
}

/// Once `size` characters have their own keys: what later ones need to find the last two.
unsafe fn leave_pair(a: usize, path: *const i32, size: usize) {
    if size % 2 == 0 {
        interleave(a, path, size - 2, size, at_mut!(PAIRS.0[a][slot(path, size - 1)]));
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
        interleave(a, path, size - 1, size, last as *mut v128);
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

/// Math.exp for numbers up to 0: fdlibm's algorithm, as in V8 and SpiderMonkey, on two lanes.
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

/// What log and log2 start with: `x = 2^k (1 + f)`. Also returns the mantissa's high bits.
#[inline(always)]
unsafe fn split(c: *const f64, x: v128) -> (v128, v128, v128) {
    let c = |i: usize| splat(c.add(i));
    let tiny = f64x2_lt(x, c(3));
    let x = v128_bitselect(f64x2_mul(x, c(4)), x, tiny);
    let high = u64x2_shr(x, 32);
    let m = v128_and(high, c(5));
    let i = v128_and(i64x2_add(m, c(6)), c(7));
    let k = i64x2_add(u64x2_shr(high, 20), u64x2_shr(i, 20));
    let k = f64x2_sub(i64x2_add(k, c(8)), c(8));
    let k = f64x2_sub(k, v128_bitselect(c(9), c(10), tiny));
    let top = i64x2_shl(v128_or(m, v128_xor(i, c(11))), 32);
    let x = v128_or(top, v128_and(x, c(12)));
    (k, f64x2_sub(x, c(0)), m)
}

/// `s = f / (2 + f)` and fdlibm's polynomial R in it.
#[inline(always)]
unsafe fn series(c: *const f64, f: v128) -> (v128, v128) {
    let c = |i: usize| splat(c.add(i));
    let (mul, sum) = (f64x2_mul, f64x2_add);
    let s = f64x2_div(f, sum(c(1), f));
    let z = mul(s, s);
    let w = mul(z, z);
    let even = sum(c(15), mul(w, sum(c(14), mul(w, c(13)))));
    let odd = sum(c(19), mul(w, sum(c(18), mul(w, sum(c(17), mul(w, c(16)))))));
    (s, sum(mul(z, odd), mul(w, even)))
}

/// Math.log for finite numbers from 0.
#[inline(always)]
unsafe fn log(table: *const f64, x: v128) -> v128 {
    let c = |i: usize| splat(table.add(i));
    let (mul, sub, sum) = (f64x2_mul, f64x2_sub, f64x2_add);
    let (k, f, m) = split(table, x);
    let (hi, lo) = (mul(k, c(20)), mul(k, c(21)));
    let (s, r) = series(table, f);
    let half = mul(mul(c(2), f), f);
    let wide = sub(half, sum(mul(s, sum(half, r)), lo));
    let narrow = sub(mul(s, sub(f, r)), lo);
    let near = v128_and(i64x2_ge(m, c(22)), i64x2_le(m, c(23)));
    let rest = v128_bitselect(wide, narrow, near);
    let flat = sub(mul(mul(f, f), sub(c(2), mul(c(24), f))), lo);
    let is_flat = i64x2_lt(v128_and(i64x2_add(m, c(25)), c(5)), c(26));
    let y = sub(hi, sub(v128_bitselect(flat, rest, is_flat), f));
    v128_bitselect(c(27), y, f64x2_eq(x, f64x2_splat(0.0)))
}

/// Math.log2 for finite numbers above 0.
#[inline(always)]
unsafe fn log2(table: *const f64, x: v128) -> v128 {
    let c = |i: usize| splat(table.add(i));
    let (mul, sub, sum) = (f64x2_mul, f64x2_sub, f64x2_add);
    let (y, f, _) = split(table, x);
    let half = mul(mul(c(2), f), f);
    let (s, r) = series(table, f);
    let r = mul(s, sum(half, r));
    let hi = v128_and(sub(f, half), c(28));
    let lo = sum(sub(sub(f, hi), half), r);
    let val_hi = mul(hi, c(29));
    let val_lo = sum(mul(sum(lo, hi), c(30)), mul(lo, c(29)));
    let w = sum(y, val_hi);
    sum(sum(val_lo, sum(sub(y, w), val_hi)), w)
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

#[inline(never)]
unsafe fn softmax(x: *mut f64, n: usize) {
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

// ---------------------------------------------------------------- the model

const fn matrix(layer: usize, part: usize) -> usize { layer * (HEADS * 4 + 2) + part }
const FIRST_PART: usize = HEADS * 4;
const POINTER_Q: usize = matrix(LAYERS, 0);
const POINTER_K: usize = POINTER_Q + 1;

unsafe fn apply(m: usize, x: *const Vector, n: usize, out: *mut Vector) {
    multiply::<f32>(at!(MATRICES.0[m]), W, x, n, out as *mut f64);
}

/// Take a tensor out of the inbox. The numbering is in `simd.ts`.
#[no_mangle]
pub unsafe extern "C" fn load(tensor: usize) {
    let inbox: *const f32 = at!(INBOX.0);
    let widen = |to: *mut f64, n: usize| {
        for i in 0..n {
            *to.add(i) = *inbox.add(i) as f64;
        }
    };
    // Projection of the descriptors, on top of which come the characters' own vectors.
    let project = |to: *mut Vector| {
        pack(W, inbox, at_mut!(MEANING.0));
        for id in (0..V).step_by(CHUNK) {
            multiply::<f32>(at!(MEANING.0), W, at!(DESCRIPTORS.0[id]), CHUNK, to.add(id) as *mut f64);
        }
    };
    let add_own = |to: *mut Vector| {
        for i in 0..W {
            for id in 0..V {
                (*to.add(id))[i] += *inbox.add(i * V + id) as f64;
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
                        apply(matrix(0, head * 4 + part), h as *const Vector, CHUNK, at_mut!(FIRST.0[head][part][id]));
                    }
                }
            }
        }
        7 => project(at_mut!(UNEMBED.0)),
        8 => {
            add_own(at_mut!(UNEMBED.0));
            pack::<f64>(V, at!(UNEMBED.0), at_mut!(UNEMBED_PACKED.0));
        }
        _ => pack(W, inbox, at_mut!(MATRICES.0[tensor])),
    }
}

#[inline(always)]
unsafe fn job(b: usize) -> (usize, usize, usize, *const i32) {
    let j: *const i32 = at!(JOBS.0[b * JOB]);
    (*j as usize, *j.add(1) as usize, *j.add(3) as usize, at!(PATHS.0[*j.add(4) as usize]))
}

/// Read characters. They may follow one another: by the time a layer looks back, all of
/// a chunk have left their keys and values there.
#[no_mangle]
pub unsafe extern "C" fn read(count: usize) {
    for from in (0..count).step_by(CHUNK) {
        let to = count.min(from + CHUNK);
        for b in from..to {
            let (id, slot, ..) = job(b);
            IDS.0[slot] = id as i32;
        }
        leave_pairs(0..HEADS, from, to);
        first_layer(from, to);
        leave_pairs(HEADS..POINTER, from, to);
        second_layer(from, to);
        leave_pairs(POINTER..POINTER + 1, from, to);
    }
}

unsafe fn leave_pairs(attentions: core::ops::Range<usize>, from: usize, to: usize) {
    for a in attentions {
        for b in from..to {
            let (_, _, size, path) = job(b);
            leave_pair(a, path, size);
        }
    }
}

/// Attention, then the rest of the layer: `x += attention(x)`, `x += second · relu(first · x)`.
/// `query(head, b)` is the q of job `from + b`.
#[inline(always)]
unsafe fn layer(l: usize, from: usize, n: usize, x: *mut Vector, h: *mut Vector, query: impl Fn(usize, usize) -> *const f64) {
    room!(u: [Vector; CHUNK]);
    let u = u as *mut Vector;
    for head in 0..HEADS {
        let a = l * HEADS + head;
        for b in 0..n {
            let (_, _, size, path) = job(from + b);
            room!(weights: [f64; W + 1]);
            let weights = weights as *mut f64;
            affinity(query(head, b), a, head, size, path, weights);
            softmax(weights, size);
            gather(a, weights, size, path, u.add(b) as *mut f64);
        }
        apply(matrix(l, head * 4 + 3), u, n, h);
        for b in 0..n {
            add(x.add(b) as *mut f64, h.add(b) as *const f64);
        }
    }
    normalise(x, n, h);
    apply(matrix(l, FIRST_PART), h, n, u);
    for b in 0..n {
        add_active(at!(MATRICES.0[matrix(l, FIRST_PART + 1)]), u.add(b) as *const f64, x.add(b) as *mut f64);
    }
    normalise(x, n, h);
}

unsafe fn normalise(x: *const Vector, n: usize, h: *mut Vector) {
    for b in 0..n {
        rms_norm(x.add(b) as *const f64, h.add(b) as *mut f64);
    }
}

unsafe fn first_layer(from: usize, to: usize) {
    let n = to - from;
    let x: *mut Vector = at_mut!(X.0[from % CHUNK]);
    room!(h: [Vector; CHUNK]);
    room!(out: [Vector; CHUNK]);
    let (h, out) = (h as *mut Vector, out as *mut Vector);
    for b in 0..n {
        copy(at!(EMBED.0[job(from + b).0]), x.add(b), 1);
    }
    layer(0, from, n, x, h, |head, b| at!(FIRST.0[head][0][job(from + b).0]));
    for head in 0..HEADS {
        apply(matrix(1, head * 4), h, n, at_mut!(Q.0[head][from % CHUNK]));
        for (part, to) in [(1, at_mut!(KEYS.0[head])), (2, at_mut!(VALUES.0[head]))] {
            let to: *mut Vector = to;
            apply(matrix(1, head * 4 + part), h, n, out);
            for b in 0..n {
                copy(out.add(b), to.add(job(from + b).1), 1);
            }
        }
    }
}

unsafe fn second_layer(from: usize, to: usize) {
    let n = to - from;
    room!(h: [Vector; CHUNK]);
    room!(out: [Vector; CHUNK]);
    let (h, out) = (h as *mut Vector, out as *mut Vector);
    layer(1, from, n, at_mut!(X.0[from % CHUNK]), h, |head, b| at!(Q.0[head][from % CHUNK + b]));
    apply(POINTER_K, h, n, out);
    for b in 0..n {
        let slot = job(from + b).1;
        copy(h.add(b), at_mut!(FINAL.0[slot]), 1);
        copy(out.add(b), at_mut!(KEYS.0[POINTER - HEADS][slot]), 1);
    }
}

#[no_mangle]
pub unsafe extern "C" fn odds(count: usize) {
    for from in (0..count).step_by(CHUNK) {
        some_odds(from, count.min(from + CHUNK));
    }
}

unsafe fn some_odds(from: usize, to: usize) {
    let n = to - from;
    room!(h: [Vector; CHUNK]);
    room!(q: [Vector; CHUNK]);
    room!(logits: [[f64; V]; CHUNK]);
    let (h, q, logits) = (h as *mut Vector, q as *mut Vector, logits as *mut [f64; V]);
    for b in 0..n {
        copy(at!(FINAL.0[job(from + b).1]), h.add(b), 1);
    }
    multiply::<f64>(at!(UNEMBED_PACKED.0), V, h, n, logits as *mut f64);
    apply(POINTER_Q, h, n, q);
    for b in 0..n {
        let (_, _, size, path) = job(from + b);
        let b_all = from + b;
        room!(both: [f64; V + W + 1]);
        let both = both as *mut f64;
        let (fresh, bias): (*const f64, *const f64) = (at!((*logits.add(b))[0]), at!(BIAS.0[(size - 1) * V]));
        for i in (0..V).step_by(2) {
            put(both.add(i), f64x2_add(get(fresh.add(i)), get(bias.add(i))));
        }
        affinity(q.add(b) as *const f64, POINTER, HEADS, size, path, both.add(V));
        for i in 0..size {
            *both.add(V + i) += SHIFTS.0[b_all];
        }
        softmax(both, V + size);

        let copied: *mut f64 = at_mut!(COPIED.0[b_all]);
        copied.write_bytes(0, V);
        let mut mass = 0.0;
        for i in 0..size {
            let share = *both.add(V + i);
            *copied.add(IDS.0[slot(path, i)] as usize) += share;
            mass += share;
            POINTER_ODDS.0[b_all][i] = share;
        }
        COPY_MASS.0[b_all] = mass;
        let p: *mut f64 = at_mut!(P.0[b_all]);
        for i in (0..V).step_by(2) {
            put(p.add(i), f64x2_add(get(both.add(i)), get(copied.add(i))));
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn exp_all(n: usize) {
    let constants = table(&EXP);
    each(at_mut!(NUMBERS.0), n, |x| exp(constants, x))
}

#[no_mangle]
pub unsafe extern "C" fn log_all(n: usize) {
    let constants = table(&LOG);
    each(at_mut!(NUMBERS.0), n, |x| log(constants, x))
}

#[no_mangle]
pub unsafe extern "C" fn entropy_bits(n: usize) -> f64 {
    let p: *const f64 = at!(NUMBERS.0);
    room!(logs: [f64; V]);
    let logs = logs as *mut f64;
    copy(p, logs, n);
    let constants = table(&LOG);
    each(logs, n, |x| log2(constants, x));
    let mut h = 0.0;
    for i in 0..n {
        if *p.add(i) > 0.0 {
            h -= *p.add(i) * *logs.add(i);
        }
    }
    h
}

/// Where JavaScript finds things.
#[no_mangle]
pub unsafe extern "C" fn address(of: usize) -> usize {
    [
        addr_of!(JOBS) as usize,
        addr_of!(PATHS) as usize,
        addr_of!(INBOX) as usize,
        addr_of!(SHIFTS) as usize,
        addr_of!(P) as usize,
        addr_of!(COPIED) as usize,
        addr_of!(POINTER_ODDS) as usize,
        addr_of!(COPY_MASS) as usize,
        addr_of!(NUMBERS) as usize,
    ][of]
}
