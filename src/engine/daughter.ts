/**
 * Daughter (EIM1) in TypeScript.
 *
 * A 2-layer, 2-head character transformer with one unusual part: its output softmax
 * runs over the 384 characters it knows AND over every character already in view.
 * Choosing one of the latter means "copy that character again". Those copy scores are
 * kept separate here so the app can show them and turn them up or down.
 *
 * The arithmetic follows the JavaScript on OpenAI's sampler page; test/parity.test.ts
 * checks the two against each other.
 */
import type { Tensor } from "./safetensors.ts";
import { windowStart } from "./window.ts";

export const POEM_START = 0; // "~"
export const UNKNOWN = 1; // "＊", stands in for characters outside the vocabulary

export interface DaughterConfig {
  vocab: number;
  width: number;
  /** Characters of context. */
  period: number;
  heads: number;
  layers: number;
}

/** What one written character leaves behind for later ones to attend to. Never mutated. */
interface Note {
  id: number;
  /** One key per attention (layer heads first, pointer last), `width` numbers each. */
  keys: Float64Array;
  /** One value per layer head, `width` numbers each. */
  values: Float64Array;
  /** First halves of this character's own keys, which belong to the character after it. */
  handOver: Float64Array;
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

function matvec(m: Float32Array, v: Float64Array, out: Float64Array): void {
  const n = v.length;
  for (let i = 0, p = 0; i < out.length; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++, p++) sum += m[p] * v[j];
    out[i] = sum;
  }
}

function rmsNorm(x: Float64Array, out: Float64Array): void {
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
  const norm = Math.sqrt(sum / x.length + 1e-6);
  for (let i = 0; i < x.length; i++) out[i] = x[i] / norm;
}

function softmaxInPlace(x: Float64Array): void {
  let max = -Infinity;
  for (let i = 0; i < x.length; i++) if (x[i] > max) max = x[i];
  let total = 0;
  for (let i = 0; i < x.length; i++) total += x[i] = Math.exp(x[i] - max);
  for (let i = 0; i < x.length; i++) x[i] /= total;
}

export class Daughter {
  readonly chars: readonly string[];
  readonly config: DaughterConfig;
  private readonly ids: Map<string, number>;
  private readonly w: Record<string, Float32Array> = {};
  private readonly embed: Float64Array[];
  private readonly unembed: Float64Array[];

  constructor(tensors: Record<string, Tensor>, config: DaughterConfig, chars: readonly string[]) {
    this.config = config;
    this.chars = chars;
    this.ids = new Map(chars.map((ch, i) => [ch, i]));

    const { width, vocab, period, layers, heads } = config;
    if (chars.length !== vocab || this.ids.size !== vocab) {
      throw new Error(`Expected ${vocab} distinct characters, got ${this.ids.size}`);
    }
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
      this.w[name] = t.data;
    }

    this.embed = this.buildEmbedding("input");
    this.unembed = this.buildEmbedding("output");
  }

  /** Each character's vector is its own plus a projection of a fixed descriptor. */
  private buildEmbedding(name: "input" | "output"): Float64Array[] {
    const { vocab, width } = this.config;
    const word = this.w[`${name}.word`];
    const meaning = this.w[`${name}.meaning`];
    const descriptors = this.w.descriptors;
    const descriptor = new Float64Array(width);
    return Array.from({ length: vocab }, (_, id) => {
      const x = new Float64Array(width);
      for (let i = 0; i < width; i++) descriptor[i] = descriptors[i * vocab + id];
      matvec(meaning, descriptor, x);
      for (let i = 0; i < width; i++) x[i] += word[i * vocab + id];
      return x;
    });
  }

  encode(text: string): number[] {
    return Array.from(text, (ch) => this.ids.get(ch) ?? UNKNOWN);
  }

  has(ch: string): boolean {
    return this.ids.has(ch);
  }

  /** Read a text. However long it is, this costs at most 128 steps. */
  read(ids: readonly number[]): Context {
    const origin = windowStart(ids.length, this.config.period);
    const ctx = new Context(this, origin);
    for (let i = origin; i < ids.length; i++) ctx.write(ids[i], i === ids.length - 1);
    return ctx;
  }

  /** Append one character to `notes`; returns raw output scores if asked for. */
  step(id: number, notes: Note[], wantScores: boolean): RawScores | null {
    const { width: W, layers, heads, vocab } = this.config;
    const nAtt = layers * heads;
    const note: Note = {
      id,
      keys: new Float64Array((nAtt + 1) * W),
      values: new Float64Array(nAtt * W),
      handOver: new Float64Array(((nAtt + 1) * W) / 2),
    };
    notes.push(note);
    const now = notes.length - 1;

    const x = this.embed[id].slice();
    const h = new Float64Array(W);
    const v = new Float64Array(W);
    const out = new Float64Array(W);

    for (let l = 0; l < layers; l++) {
      rmsNorm(x, h);
      for (let i = 0; i < heads; i++) {
        const name = `layers.${l}.heads.${i}`;
        const slot = l * heads + i;
        const weights = this.affinity(h, notes, name, slot, i);
        softmaxInPlace(weights);
        matvec(this.w[`${name}.v`], h, note.values.subarray(slot * W, (slot + 1) * W));
        v.fill(0);
        for (let then = 0; then <= now; then++) {
          const values = notes[then].values;
          const weight = weights[then];
          for (let j = 0, p = slot * W; j < W; j++, p++) v[j] += values[p] * weight;
        }
        matvec(this.w[`${name}.o`], v, out);
        for (let j = 0; j < W; j++) x[j] += out[j];
      }
      rmsNorm(x, h);
      matvec(this.w[`layers.${l}.first`], h, v);
      for (let j = 0; j < W; j++) if (v[j] < 0) v[j] = 0;
      matvec(this.w[`layers.${l}.second`], v, out);
      for (let j = 0; j < W; j++) x[j] += out[j];
    }

    rmsNorm(x, h);
    // The pointer key has to be stored even when nobody asks for scores.
    const pointer = this.affinity(h, notes, "pointer", nAtt, heads);
    if (!wantScores) return null;

    const logits = new Float64Array(vocab);
    const bias = this.w.bias;
    for (let i = 0; i < vocab; i++) {
      const row = this.unembed[i];
      let sum = 0;
      for (let j = 0; j < W; j++) sum += row[j] * h[j];
      logits[i] = sum + bias[now * vocab + i];
    }
    return { logits, pointer };
  }

  /**
   * Attention scores of the newest character against all in view. The first half of a
   * key comes from the character before, which lets one head match "what followed X".
   */
  private affinity(
    x: Float64Array,
    notes: Note[],
    name: string,
    slot: number,
    positionIndex: number
  ): Float64Array {
    const { width: W, period } = this.config;
    const half = W / 2;
    const now = notes.length - 1;
    const q = new Float64Array(W);
    const k = new Float64Array(W);
    matvec(this.w[`${name}.q`], x, q);
    matvec(this.w[`${name}.k`], x, k);

    const note = notes[now];
    const base = slot * W;
    note.handOver.set(k.subarray(0, half), slot * half);
    note.keys.set(k.subarray(half), base + half);
    if (now > 0) {
      note.keys.set(notes[now - 1].handOver.subarray(slot * half, (slot + 1) * half), base);
    }

    const positions = this.w[`position.${positionIndex}`];
    const scale = 1 / Math.sqrt(W);
    const scores = new Float64Array(now + 1);
    for (let then = 0; then <= now; then++) {
      const keys = notes[then].keys;
      let sum = 0;
      for (let j = 0, p = base; j < W; j++, p++) sum += q[j] * keys[p];
      scores[then] = sum * scale + positions[now * period + then];
    }
    return scores;
  }
}

interface RawScores {
  logits: Float64Array;
  pointer: Float64Array;
}

/** A text as the model remembers it. Cheap to fork: forks share all earlier notes. */
export class Context {
  /** Index, in the whole text, of the first character still in view. */
  origin: number;
  private readonly model: Daughter;
  private notes: Note[] = [];
  private scores: RawScores | null = null;

  constructor(model: Daughter, origin = 0) {
    this.model = model;
    this.origin = origin;
  }

  /** Number of characters in view. */
  get size(): number {
    return this.notes.length;
  }

  /** Vocabulary id of the character at `index` in view. */
  idAt(index: number): number {
    return this.notes[index].id;
  }

  write(id: number, wantScores = true): void {
    const { period } = this.model.config;
    if (this.notes.length === period) {
      const kept = this.notes.slice(period / 2);
      this.notes = [];
      this.origin += period / 2;
      for (const note of kept) this.model.step(note.id, this.notes, false);
    }
    this.scores = this.model.step(id, this.notes, wantScores);
  }

  fork(): Context {
    const copy = new Context(this.model, this.origin);
    copy.notes = this.notes.slice();
    copy.scores = this.scores;
    return copy;
  }

  /**
   * Next-character probabilities. `copy` multiplies the odds of copying against writing
   * afresh: 1 is the model as trained, 0 forbids copying.
   */
  next(copy = 1): Distribution {
    if (!this.scores) throw new Error("Nothing has been read yet");
    const { logits, pointer: raw } = this.scores;
    const V = logits.length;
    const T = raw.length;
    const shift = Math.log(copy); // -Infinity when copy is 0, which softmax turns into 0
    const both = new Float64Array(V + T);
    both.set(logits);
    for (let i = 0; i < T; i++) both[V + i] = raw[i] + shift;
    softmaxInPlace(both);

    const p = both.slice(0, V);
    const pointer = both.slice(V);
    const copied = new Float64Array(V);
    let copyMass = 0;
    for (let i = 0; i < T; i++) {
      copied[this.notes[i].id] += pointer[i];
      copyMass += pointer[i];
    }
    for (let i = 0; i < V; i++) p[i] += copied[i];
    return { p, copied, copyMass, pointer };
  }
}
