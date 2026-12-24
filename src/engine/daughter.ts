/**
 * Daughter (EIM1): vocabulary, context and memory. The arithmetic is in `plain.ts` and
 * `simd.ts`.
 *
 * The model's output softmax runs over the 384 characters it knows AND over every
 * character already in view. Choosing one of the latter means "copy that character
 * again". Those copy scores are kept separate so the app can show them and turn them up
 * or down.
 *
 * What the model makes of a character depends only on the characters before it in the
 * window. So all texts live in one tree, and a beginning they share is read once: by the
 * branches of one request, and by every later request.
 */
import { BATCH, JOB, UNKNOWN } from "./backend.ts";
import type { Backend, DaughterConfig, Distribution, Draws } from "./backend.ts";
import type { Tensor } from "./safetensors.ts";
import { windowStart } from "./window.ts";

export const POEM_START = 0; // "~"

/** A character in one particular window. */
interface Place {
  id: number;
  before: Place | null;
  /** Characters in view, this one included. */
  size: number;
  after: Map<number, Place>;
  /** Where the backend keeps its notes on this character; -1 if they are not in memory. */
  slot: number;
  /** When it was last needed. */
  used: number;
  /** Odds that have been worked out here, by copy setting. */
  odds: Map<number, Distribution>;
}

const place = (id: number, before: Place | null, used: number): Place => ({
  id,
  before,
  size: before ? before.size + 1 : 0,
  after: new Map(),
  slot: -1,
  used,
  odds: new Map(),
});

function checkShapes(tensors: Record<string, Tensor>, config: DaughterConfig): void {
  const { width, vocab, period, layers, heads } = config;
  const shapes: [string, number, number][] = [
    ["descriptors", width, vocab],
    ["bias", period, vocab],
    ["input.word", width, vocab],
    ["input.meaning", width, width],
    ["output.word", width, vocab],
    ["output.meaning", width, width],
    ["pointer.q", width, width],
    ["pointer.k", width, width],
  ];
  for (let i = 0; i <= heads; i++) shapes.push([`position.${i}`, period, period]);
  for (let l = 0; l < layers; l++) {
    shapes.push([`layers.${l}.first`, width, width], [`layers.${l}.second`, width, width]);
    for (let h = 0; h < heads; h++) {
      for (const part of "qkvo") shapes.push([`layers.${l}.heads.${h}.${part}`, width, width]);
    }
  }
  for (const [name, rows, cols] of shapes) {
    const t = tensors[name];
    if (!t) throw new Error(`The weights have no tensor called ${name}`);
    if (t.rows !== rows || t.cols !== cols) {
      throw new Error(`${name} is ${t.rows}×${t.cols}, expected ${rows}×${cols}`);
    }
  }
}

/** Slots for 24 full windows; each takes about 16 kB. */
const SLOTS = 3072;

export class Daughter {
  readonly chars: readonly string[];
  readonly config: DaughterConfig;
  readonly backend: Backend;
  private readonly ids: Map<string, number>;
  private readonly root = place(-1, null, 0);
  /** Every place in the tree. */
  private places: Place[] = [];
  private readonly free: number[];
  private clock = 0;

  constructor(
    tensors: Record<string, Tensor>,
    config: DaughterConfig,
    chars: readonly string[],
    createBackend: (
      tensors: Record<string, Tensor>,
      config: DaughterConfig,
      slots: number
    ) => Backend,
    slots = SLOTS
  ) {
    this.config = config;
    this.chars = chars;
    this.ids = new Map(chars.map((ch, i) => [ch, i]));
    if (chars.length !== config.vocab || this.ids.size !== config.vocab) {
      throw new Error(`Expected ${config.vocab} distinct characters, got ${this.ids.size}`);
    }
    if (slots < config.period) throw new Error("A full window has to fit in memory");
    checkShapes(tensors, config);
    this.backend = createBackend(tensors, config, slots);
    this.free = Array.from({ length: slots }, (_, i) => slots - 1 - i);
  }

  encode(text: string): number[] {
    const ids: number[] = [];
    for (const ch of text) ids.push(this.ids.get(ch) ?? UNKNOWN);
    return ids;
  }

  has(ch: string): boolean {
    return this.ids.has(ch);
  }

  /** Take in a text. The reading itself happens when somebody asks for odds. */
  read(ids: readonly number[]): Context {
    const ctx = new Context(this, windowStart(ids.length, this.config.period));
    for (let i = ctx.origin; i < ids.length; i++) ctx.write(ids[i]);
    return ctx;
  }

  /** The place reached from `from` by writing `id`. */
  step(from: Place | null, id: number): Place {
    const before = from ?? this.root;
    let next = before.after.get(id);
    if (!next) {
      next = place(id, before, this.clock);
      before.after.set(id, next);
      this.places.push(next);
    }
    return next;
  }

  /**
   * Next-character odds for several texts at once. `copies` multiplies the odds of copying
   * against writing afresh: 1 is the model as trained, 0 forbids copying. Use the answers
   * at once: when many others have been given, their memory is used again.
   */
  next(contexts: readonly Context[], copies: readonly number[], detail = false): Distribution[] {
    return this.ask(contexts, copies, detail, null);
  }

  /** The same in detail, and for each text a character drawn from its odds; see `Draws`. */
  draw(contexts: readonly Context[], copies: readonly number[], draws: Draws) {
    const ids = Array<number>(contexts.length).fill(-1);
    const dists = this.ask(contexts, copies, true, draws, ids);
    const { opts, randoms } = draws;
    contexts.forEach((ctx, n) => {
      if (ids[n] >= 0 || randoms[n] < 0) return;
      ids[n] = this.backend.sample(dists[n], opts, opts.repetitionPenalty === 1 ? [] : ctx.ids(), randoms[n]);
    });
    return { dists, ids };
  }

  private ask(
    contexts: readonly Context[],
    copies: readonly number[],
    detail: boolean,
    draws: Draws | null,
    drawn: number[] = []
  ): Distribution[] {
    const { backend, config } = this;
    // Together their windows have to fit in memory, or one would push out another.
    const batch = Math.min(BATCH, Math.floor(backend.slots / config.period));
    const known = contexts.map(({ at }, n) => at.odds.get(copies[n]));
    const open = (n: number) => known[n] === undefined || known[n].gone || (detail && !known[n].detail);
    for (;;) {
      const some: number[] = [];
      for (let n = 0; n < contexts.length && some.length < batch; n++) if (open(n)) some.push(n);
      if (some.length === 0) return known as Distribution[];
      const reads = this.recall(some.map((n) => contexts[n].at));
      some.forEach((n, b) => this.job(backend.targets, b, contexts[n].at, b * config.period));
      // Math.log(0) is -Infinity, which softmax turns into 0.
      const shifts = some.map((n) => Math.log(copies[n]));
      const randoms = draws && some.map((n) => draws.randoms[n]);
      const dists = backend.answer(reads, shifts, detail, draws && { opts: draws.opts, randoms: randoms! });
      some.forEach((n, b) => {
        known[n] = dists[b];
        if (draws && draws.randoms[n] >= 0) drawn[n] = backend.drawn[b];
        contexts[n].at.odds.set(copies[n], dists[b]);
      });
    }
  }

  private job(list: Int32Array, n: number, at: Place, path: number): void {
    list[n * JOB] = at.id;
    list[n * JOB + 1] = at.slot;
    list[n * JOB + 2] = at.size > 1 ? at.before!.slot : -1;
    list[n * JOB + 3] = at.size;
    list[n * JOB + 4] = path;
  }

  /**
   * Write down the paths to `targets`, and as jobs whatever on them is not in memory.
   * Returns the number of jobs.
   */
  private recall(targets: readonly Place[]): number {
    const { period } = this.config;
    const { jobs, paths } = this.backend;
    const now = ++this.clock;
    const missing: Place[] = [];
    const pathOf: number[] = [];
    for (let n = 0; n < targets.length; n++) {
      const first = missing.length;
      for (let at = targets[n]; at.size > 0; at = at.before!) {
        if (at.slot < 0 && at.used !== now) {
          missing.push(at);
          pathOf.push(n * period);
        }
        at.used = now;
      }
      // Collected back to front, but a character can only be read after those before it.
      for (let i = first, j = missing.length - 1; i < j; i++, j--) {
        [missing[i], missing[j]] = [missing[j], missing[i]];
      }
    }
    if (missing.length > this.free.length) this.forget(missing.length);
    for (const at of missing) {
      at.slot = this.free.pop()!;
      const siblings = at.before!.after;
      if (siblings.get(at.id) !== at) {
        // It was forgotten while some text still ended there. Back into the tree with it.
        siblings.set(at.id, at);
        this.places.push(at);
      }
    }
    for (let n = 0; n < targets.length; n++) {
      for (let at = targets[n]; at.size > 0; at = at.before!) paths[n * period + at.size - 1] = at.slot;
    }
    for (let n = 0; n < missing.length; n++) this.job(jobs, n, missing[n], pathOf[n]);
    return missing.length;
  }

  /**
   * Make room by dropping what has gone unused longest, at least a quarter of it all. This
   * only costs time: a text whose notes are gone is read again when needed.
   */
  private forget(wanted: number): void {
    // Later characters first, so a text never loses its beginning before its end.
    const byAge = this.places.sort((a, b) => a.used - b.used || b.size - a.size);
    const goal = Math.max(wanted, this.backend.slots >> 2);
    let n = 0;
    for (; n < byAge.length && this.free.length < goal && byAge[n].used !== this.clock; n++) {
      const old = byAge[n];
      if (old.slot >= 0) this.free.push(old.slot);
      old.slot = -1;
      old.odds.clear();
      if (old.before!.after.get(old.id) === old) old.before!.after.delete(old.id);
    }
    this.places = byAge.slice(n);
  }
}

/** A text as the model sees it. */
export class Context {
  /** Index, in the whole text, of the first character still in view. */
  origin: number;
  /** The newest character, in its window. */
  at: Place;
  private readonly model: Daughter;

  constructor(model: Daughter, origin = 0, at: Place = place(-1, null, 0)) {
    this.model = model;
    this.origin = origin;
    this.at = at;
  }

  /** Number of characters in view. */
  get size(): number {
    return this.at.size;
  }

  /** Vocabulary ids of the characters in view. */
  ids(): number[] {
    const ids = Array<number>(this.size);
    for (let at = this.at; at.size > 0; at = at.before!) ids[at.size - 1] = at.id;
    return ids;
  }

  write(id: number): void {
    const { period } = this.model.config;
    if (this.size === period) {
      const kept = this.ids().slice(period / 2);
      this.origin += period / 2;
      this.at = kept.reduce<Place | null>((at, id) => this.model.step(at, id), null)!;
    }
    this.at = this.model.step(this.size === 0 ? null : this.at, id);
  }

  fork(): Context {
    return new Context(this.model, this.origin, this.at);
  }

  /** Next-character odds; see `Daughter.next`. */
  next(copy = 1, detail = false): Distribution {
    if (this.size === 0) throw new Error("Nothing has been read yet");
    return this.model.next([this], [copy], detail)[0];
  }
}
