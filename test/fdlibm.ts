/**
 * Replaces Math.exp, Math.log and Math.log2 by fdlibm's algorithms, written out in JavaScript.
 *
 * Engines use the same algorithms. But where the engine was compiled for ARM, the compiler may
 * have fused multiplications with additions, which rounds once instead of twice: the last bit
 * can differ, and with it the last digits of every answer. Tests and digests that compare bits
 * load this file first, so that they compare engines and not compilers.
 */
const word = new Float64Array(1);
const halves = new Uint32Array(word.buffer);
const high = (x: number) => ((word[0] = x), halves[1]);
const withHigh = (x: number, h: number) => ((word[0] = x), (halves[1] = h), word[0]);
const withoutLow = (x: number) => ((word[0] = x), (halves[0] = 0), word[0]);

const native = { exp: Math.exp, log: Math.log, log2: Math.log2 };
const LN2_HIGH = 6.9314718036912381649e-1;
const LN2_LOW = 1.90821492927058770002e-10;

function exp(x: number): number {
  if (!(x <= 0)) return native.exp(x); // the model has no use for these
  if (x < -745.1332191019411) return 0;
  const size = high(x) & 0x7fffffff;
  let k = 0;
  let hi = 0;
  let lo = 0;
  if (size > 0x3fd62e42) {
    k = size < 0x3ff0a2b2 ? -1 : Math.trunc(1.442695040888963387 * x - 0.5);
    hi = x - k * LN2_HIGH;
    lo = k * LN2_LOW;
    x = hi - lo;
  } else if (size < 0x3e300000) return 1 + x;
  const t = x * x;
  let p = 4.13813679705723846039e-8;
  for (const c of [-1.6533902205465251539e-6, 6.61375632143793436117e-5, -2.77777777770155933842e-3, 1.66666666666666019037e-1]) {
    p = c + t * p;
  }
  const c = x - t * p;
  if (k === 0) return 1 - ((x * c) / (c - 2) - x);
  const y = 1 - (lo - (x * c) / (2 - c) - hi);
  return k >= -1021 ? y * 2 ** k : y * 2 ** (k + 1000) * 2 ** -1000;
}

/** x = 2^k (1 + f); m is the high part of x's mantissa. The rest is the series both logarithms use. */
function parts(x: number) {
  const tiny = x < 2 ** -1022;
  if (tiny) x *= 2 ** 54;
  const m = high(x) & 0xfffff;
  const i = (m + 0x95f64) & 0x100000;
  const k = (high(x) >> 20) - 1023 + (i >> 20) - (tiny ? 54 : 0);
  const f = withHigh(x, m | (i ^ 0x3ff00000)) - 1;
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const even = w * (3.999999999940941908e-1 + w * (2.222219843214978396e-1 + w * 1.531383769920937332e-1));
  const odd =
    z * (6.66666666666673513e-1 + w * (2.857142874366239149e-1 + w * (1.818357216161805012e-1 + w * 1.479819860511658591e-1)));
  return { k, m, f, s, r: odd + even, half: 0.5 * f * f };
}

function log(x: number): number {
  if (!(x > 0) || x === Infinity) return native.log(x);
  const { k, m, f, s, r, half } = parts(x);
  const lo = k * LN2_LOW;
  if ((0xfffff & (2 + m)) < 3) return k * LN2_HIGH - (f * f * (0.5 - 0.33333333333333333 * f) - lo - f);
  if (m >= 0x6147a && m <= 0x6b851) return k * LN2_HIGH - (half - (s * (half + r) + lo) - f);
  return k * LN2_HIGH - (s * (f - r) - lo - f);
}

function log2(x: number): number {
  if (!(x > 0) || x === Infinity) return native.log2(x);
  if (x === 1) return 0;
  const { k, f, s, r, half } = parts(x);
  const hi = withoutLow(f - half);
  const lo = f - hi - half + s * (half + r);
  const main = hi * 1.44269504072144627571;
  const rest = (lo + hi) * 1.67517131648865118353e-10 + lo * 1.44269504072144627571;
  const sum = k + main;
  return rest + (k - sum + main) + sum;
}

Object.assign(Math, { exp, log, log2 });

/** How often each differs from the engine's own, for `n` numbers of the kinds the model meets. */
export function differences(n: number): Record<keyof typeof native, number> {
  const count = { exp: 0, log: 0, log2: 0 };
  for (let i = 0; i < n; i++) {
    const x = -Math.random() * [1, 20, 745][i % 3];
    const p = [Math.random(), native.exp(x), 1 - Math.random() ** 8][i % 3];
    count.exp += +!Object.is(exp(x), native.exp(x));
    count.log += +!Object.is(log(p), native.log(p));
    count.log2 += +!Object.is(log2(p), native.log2(p));
  }
  return count;
}
