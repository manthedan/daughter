import { UNKNOWN, type Distribution, type SampleOptions } from "./backend.ts";
import { POEM_START } from "./daughter.ts";
import type { StopMode } from "../types.ts";

/** The random numbers of OpenAI's sampler page, so a seed gives the same poem in both. */
export function generator(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let z = Math.imul(s ^ (s >>> 15), 1 | s);
    z ^= z + Math.imul(z ^ (z >>> 7), 61 | z);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

/** Draw one character id: `Backend.sample` in TypeScript. */
export function sample(
  dist: Distribution,
  opts: SampleOptions,
  recent: readonly number[],
  random: number
): number {
  const logp = dist.detail!.logs.slice();
  logp[UNKNOWN] = -Infinity;
  if (opts.repetitionPenalty !== 1) {
    // Log-probabilities are never positive, so multiplying lowers them.
    for (const id of new Set(recent)) if (id > UNKNOWN) logp[id] *= opts.repetitionPenalty;
  }

  let best = 0;
  for (let i = 1; i < logp.length; i++) if (logp[i] > logp[best]) best = i;
  const max = logp[best];
  if (!Number.isFinite(max)) throw new Error("The model returned unusable probabilities");
  if (opts.temperature <= 0) return best;

  const weights = new Float64Array(logp.length);
  for (let i = 0; i < weights.length; i++) weights[i] = Math.exp((logp[i] - max) / opts.temperature);
  let total = weights.reduce((a, b) => a + b, 0);

  if (opts.minP > 0 || opts.topP < 1 || opts.topK > 0) {
    const order = Array.from(weights.keys()).sort((a, b) => weights[b] - weights[a]);
    let kept = 0;
    let mass = 0;
    for (const id of order) {
      const enough =
        kept > 0 &&
        ((opts.topK > 0 && kept >= opts.topK) ||
          (opts.topP < 1 && mass >= opts.topP * total) ||
          // The best character has weight 1, so min-p compares against 1.
          weights[id] < opts.minP);
      if (enough) break;
      mass += weights[id];
      kept++;
    }
    for (const id of order.slice(kept)) weights[id] = 0;
    total = weights.reduce((a, b) => a + b, 0);
  }

  let draw = random * total;
  for (let i = 0; i < weights.length; i++) {
    draw -= weights[i];
    if (draw < 0) return i;
  }
  return best;
}

const LINE_END = /[。！？\n]$/;

export interface PaceState {
  written: string;
  count: number;
  maxTokens: number;
  minTokens?: number;
  mode: StopMode;
  /** Entropy of every step so far in this branch, oldest first. */
  entropies: readonly number[];
}

/** Decide whether to stop with the cursor in front of `nextId`, before writing it. */
export function stopBefore(
  s: PaceState,
  nextId: number,
  entropy: number,
  /** Two best probabilities among visible characters. */
  top: readonly [number, number]
): "natural" | "fork" | null {
  if (s.mode === "exact") return null;
  // "~" begins another poem, so the one being written is complete.
  const minPoem = s.minTokens ? 2 : Math.max(4, Math.floor(s.maxTokens * 0.25));
  if (nextId === POEM_START && s.count >= minPoem) return "natural";
  if (s.mode !== "fork") return null;

  // A crossroads: unusually uncertain for this branch, with a real rival to the favourite.
  const minFork = Math.min(14, Math.max(4, Math.floor(s.maxTokens / 4)));
  if (s.count < minFork || s.entropies.length < 4) return null;
  const [first, second] = top;
  if (first > 0.65 || first <= 1e-6 || second / first < 0.3) return null;
  const recent = s.entropies.slice(-48);
  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  const variance = recent.reduce((a, h) => a + (h - mean) ** 2, 0) / recent.length;
  const spread = Math.max(Math.sqrt(variance), 0.18 * mean, 0.08);
  return (entropy - mean) / spread >= 1.0 ? "fork" : null;
}

/** Decide whether to stop now that `written` ends where it does. */
export function stopAfter(s: PaceState): "natural" | null {
  if (s.mode !== "natural") return null;
  const minLine = s.minTokens ?? Math.max(6, Math.floor(s.maxTokens * 0.58));
  return s.count >= minLine && LINE_END.test(s.written) ? "natural" : null;
}
