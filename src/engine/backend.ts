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
/** Texts that can be asked about in one go. */
export const BATCH = 32;
/** How many of the likeliest characters an answer names. */
export const TOP = 16;
export const UNKNOWN = 1; // "＊", stands in for characters outside the vocabulary

export interface Backend {
  /** Characters whose notes can be held at once. */
  readonly slots: number;
  /** Characters to read, `JOB` numbers each. "Place" counts from 1; "path" is an index into `paths`. */
  readonly jobs: Int32Array;
  /** Characters whose odds are wanted, in the same form. */
  readonly targets: Int32Array;
  /** Slots of the characters in view, oldest first. */
  readonly paths: Int32Array;
  /**
   * Read the first `reads` of `jobs`, each after the one it follows, then give the odds
   * after each of `targets`: one per number in `shifts`, which is added to its copy scores.
   * If `draws` is given, also `sample` a character for each target; this needs `detail`.
   */
  answer(reads: number, shifts: readonly number[], detail: boolean, draws: Draws | null): Distribution[];
  /** What `answer` drew for each target. */
  readonly drawn: Int32Array;
  /**
   * Draw a character from odds that were given in detail. `random` is from 0 up to 1;
   * `recent` is what the repetition penalty looks at.
   */
  sample(dist: Distribution, opts: SampleOptions, recent: readonly number[], random: number): number;
}

export interface Draws {
  opts: SampleOptions;
  /** A number from 0 up to 1 for each target, or -1 where nothing is to be drawn. */
  randoms: readonly number[];
}

export interface SampleOptions {
  temperature: number;
  topP: number;
  minP: number;
  topK: number;
  repetitionPenalty: number;
}

/** Must not be changed: it is shared with whoever asks the same again. */
export interface Distribution {
  /** Probability of each vocabulary character, written afresh or copied. */
  p: Float64Array;
  /** The part of `p` that came from copying. */
  copied: Float64Array;
  /** Total probability of copying something. */
  copyMass: number;
  /** Probability of copying from each character in view, oldest first. What follows is void. */
  pointer: Float64Array;
  /** The `TOP` likeliest characters except `UNKNOWN`, likeliest first; of equals, the lower id. */
  top: Int32Array;
  /** If asked for in detail: Math.log of `p`, and its entropy in bits. */
  detail: { logs: Float32Array; entropy: number } | null;
  /** The backend has used the memory for something else. Happens only to old answers. */
  gone: boolean;
}
