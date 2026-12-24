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
import { BATCH, JOB, type Backend, type DaughterConfig, type Distribution } from "./backend.ts";
import type { Tensor } from "./safetensors.ts";
import { windowStart } from "./window.ts";

export type { DaughterConfig, Distribution };

export const POEM_START = 0; // "~"
export const UNKNOWN = 1; // "＊", stands in for characters outside the vocabulary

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
}

const place = (id: number, before: Place | null, used: number): Place => ({
  id,
  before,
  size: before ? before.size + 1 : 0,
  after: new Map(),
  slot: -1,
  used,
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

/** Slots for about 25 full windows; each takes 13 kB. */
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
    return Array.from(text, (ch) => this.ids.get(ch) ?? UNKNOWN);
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
   * against writing afresh: 1 is the model as trained, 0 forbids copying.
   */
  next(contexts: readonly Context[], copies: readonly number[]): Distribution[] {
    const { period } = this.config;
    // Together their windows have to fit in memory, or one would push out another.
    const batch = Math.min(BATCH, Math.floor(this.backend.slots / period));
    const all: Distribution[] = [];
    for (let i = 0; i < contexts.length; i += batch) {
      const targets = contexts.slice(i, i + batch).map((ctx) => ctx.at);
      this.recall(targets);
      targets.forEach((at, n) => this.job(n, at, n * period));
      // Math.log(0) is -Infinity, which softmax turns into 0.
      all.push(...this.backend.odds(targets.length, copies.slice(i, i + batch).map(Math.log)));
    }
    return all;
  }

  private job(n: number, at: Place, path: number): void {
    const { jobs } = this.backend;
    jobs[n * JOB] = at.id;
    jobs[n * JOB + 1] = at.slot;
    jobs[n * JOB + 2] = at.size > 1 ? at.before!.slot : -1;
    jobs[n * JOB + 3] = at.size;
    jobs[n * JOB + 4] = path;
  }

  /** Write down the paths to `targets`, and read whatever on them is not in memory. */
  private recall(targets: readonly Place[]): void {
    const { period } = this.config;
    const { paths } = this.backend;
    const now = ++this.clock;
    const missing: Place[] = [];
    const pathOf: number[] = [];
    targets.forEach((target, n) => {
      const first = missing.length;
      for (let at = target; at.size > 0; at = at.before!) {
        if (at.slot < 0 && at.used !== now) {
          missing.push(at);
          pathOf.push(n * period);
        }
        at.used = now;
      }
      // Collected back to front, but a character can only be read after those before it.
      const run = missing.splice(first).reverse();
      missing.push(...run);
    });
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
    targets.forEach((target, n) => {
      for (let at = target; at.size > 0; at = at.before!) paths[n * period + at.size - 1] = at.slot;
    });
    if (missing.length === 0) return;
    missing.forEach((at, n) => this.job(n, at, pathOf[n]));
    this.backend.read(missing.length);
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
  next(copy = 1): Distribution {
    if (this.size === 0) throw new Error("Nothing has been read yet");
    return this.model.next([this], [copy])[0];
  }
}
