/**
 * What the model needs from whatever does its arithmetic. `plain.ts` is ordinary
 * TypeScript, `simd.ts` is WebAssembly; both give the same results to the last bit.
 */
export interface DaughterConfig {
  vocab: number;
  width: number;
  /** Characters of context. */
  period: number;
  heads: number;
  layers: number;
}

/** Numbers per job: character id, slot, slot of the character before (or -1), place, path. */
export const JOB = 5;
/** Score requests answered in one go. */
export const BATCH = 32;

export interface Backend {
  /** Characters whose notes can be held at once. */
  readonly slots: number;
  /** Requests, `JOB` numbers each. "Place" counts from 1; "path" is an index into `paths`. */
  readonly jobs: Int32Array;
  /** Slots of the characters in view, oldest first. */
  readonly paths: Int32Array;
  /** Read characters 0..count-1 of `jobs`, each after the one it follows. */
  read(count: number): void;
  /** Odds after each of `jobs`, which must have been read. `shifts` is added to copy scores. */
  odds(count: number, shifts: readonly number[]): Distribution[];
  /** Math.exp of numbers that are not above 0. The result is overwritten by the next call. */
  exp(xs: Float64Array): Float64Array;
  /** Math.log of probabilities. The result is overwritten by the next call. */
  log(xs: Float64Array): Float64Array;
  entropyBits(p: Float64Array): number;
}

export interface Distribution {
  /** Probability of each vocabulary character, written afresh or copied. */
  p: Float64Array;
  /** The part of `p` that came from copying. */
  copied: Float64Array;
  /** Total probability of copying something. */
  copyMass: number;
  /** Probability of copying from each character in view. Index 0 is `origin`. */
  pointer: Float64Array;
}
