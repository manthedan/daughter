/**
 * A very small translator that knows only her characters: an encoder and a decoder, read
 * from one file. It was taught on her own lines; see README. It takes a few million
 * multiplications a word, so plain TypeScript is fast enough.
 */
import { GLOSSES } from "../lang/gloss.ts";

interface Shape {
  /** Numbers per character or word piece. */
  d: number;
  /** Layers that read the Chinese, and layers that write the English. */
  enc: number;
  dec: number;
  ff: number;
  heads: number;
  bits: number;
  /** So many weights in a row share a scale. */
  group: number;
  /** The longest line it was taught, with its end mark, and the longest English. */
  source: number;
  target: number;
  pieces: string[];
}

type Matrix = { rows: number; cols: number; data: Float32Array };
interface Attention { q: Matrix; k: Matrix; v: Matrix; o: Matrix; scale: Float32Array }
interface Feed { i: Matrix; o: Matrix; bias: Float32Array; scale: Float32Array }
/** What a layer has seen so far: a row of keys and a row of values for each place. */
interface Memory { keys: Float32Array; values: Float32Array; length: number }

const BEGIN = 1;
const END = 2;
const IDS = new Map(GLOSSES.map((g, i) => [g.char, i]));
const LINE_END = 0; // "~"
const UNKNOWN = 1; // "＊"

/** Reads the file: a length, a description in JSON, then the numbers in a fixed order. */
class Reader {
  readonly shape: Shape;
  private at: number;
  private readonly bytes: Uint8Array;
  private readonly view: DataView;

  constructor(buffer: ArrayBuffer) {
    this.bytes = new Uint8Array(buffer);
    this.view = new DataView(buffer);
    const head = this.view.getUint32(0, true);
    this.shape = JSON.parse(new TextDecoder().decode(this.bytes.subarray(4, 4 + head)));
    this.at = 4 + head;
  }

  matrix(rows: number, cols: number): Matrix {
    const { bits, group } = this.shape;
    const groups = Math.ceil(cols / group);
    const scales = this.bytes.subarray(this.at, (this.at += rows * groups));
    const data = new Float32Array(rows * cols);
    const zero = 2 ** (bits - 1) - 1;
    let held = 0;
    let have = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (have < bits) {
          held |= this.bytes[this.at++] << have;
          have += 8;
        }
        const scale = 2 ** ((scales[r * groups + Math.floor(c / group)] - 200) / 8);
        data[r * cols + c] = ((held & (2 ** bits - 1)) - zero) * scale;
        held >>>= bits;
        have -= bits;
      }
    }
    return { rows, cols, data };
  }

  vector(length: number): Float32Array {
    const scale = this.view.getFloat32(this.at, true);
    const out = Float32Array.from({ length }, (_, i) => this.view.getInt16(this.at + 4 + 2 * i, true) * scale);
    this.at += 4 + 2 * length;
    return out;
  }

  done(): void {
    if (this.at !== this.bytes.length) throw new Error("The translator's file does not have the expected length");
  }
}

/** out = m · x, both of them parts of longer rows of numbers. */
function times(m: Matrix, x: Float32Array, from: number, out: Float32Array, to: number): void {
  const { rows, cols, data } = m;
  for (let r = 0, w = 0; r < rows; r++) {
    let a = 0, b = 0, c = 0, d = 0;
    for (let i = from; i < from + cols; i += 4, w += 4) {
      a += data[w] * x[i];
      b += data[w + 1] * x[i + 1];
      c += data[w + 2] * x[i + 2];
      d += data[w + 3] * x[i + 3];
    }
    out[to + r] = a + b + c + d;
  }
}

/** Root-mean-square normalisation of the rows of `x`. */
function normal(x: Float32Array, scale: Float32Array): Float32Array {
  const d = scale.length;
  const out = new Float32Array(x.length);
  for (let at = 0; at < x.length; at += d) {
    let sum = 0;
    for (let i = 0; i < d; i++) sum += x[at + i] * x[at + i];
    const by = 1 / Math.sqrt(sum / d + 1e-6);
    for (let i = 0; i < d; i++) out[at + i] = x[at + i] * by * scale[i];
  }
  return out;
}

const add = (x: Float32Array, y: Float32Array) => {
  for (let i = 0; i < x.length; i++) x[i] += y[i];
};

export class Translator {
  private readonly shape: Shape;
  private readonly src: Matrix;
  private readonly tgt: Matrix;
  private readonly srcPlace: Matrix;
  private readonly tgtPlace: Matrix;
  private readonly bias: Float32Array;
  private readonly readers: { self: Attention; feed: Feed }[];
  private readonly writers: { self: Attention; cross: Attention; feed: Feed }[];
  private readonly srcScale: Float32Array;
  private readonly tgtScale: Float32Array;

  constructor(buffer: ArrayBuffer) {
    const r = new Reader(buffer);
    const { d, ff, enc, dec, source, target, pieces } = (this.shape = r.shape);
    const attention = (): Attention => ({ q: r.matrix(d, d), k: r.matrix(d, d), v: r.matrix(d, d), o: r.matrix(d, d), scale: r.vector(d) });
    const feed = (): Feed => ({ i: r.matrix(ff, d), o: r.matrix(d, ff), bias: r.vector(ff), scale: r.vector(d) });
    this.src = r.matrix(GLOSSES.length, d);
    this.tgt = r.matrix(pieces.length, d);
    this.srcPlace = r.matrix(source, d);
    this.tgtPlace = r.matrix(target, d);
    this.bias = r.vector(pieces.length);
    this.readers = Array.from({ length: enc }, () => ({ self: attention(), feed: feed() }));
    this.writers = Array.from({ length: dec }, () => ({ self: attention(), cross: attention(), feed: feed() }));
    this.srcScale = r.vector(d);
    this.tgtScale = r.vector(d);
    r.done();
  }

  private embed(m: Matrix, id: number, places: Matrix, place: number, out: Float32Array, to: number): void {
    const { d } = this.shape;
    const by = Math.sqrt(d);
    for (let i = 0; i < d; i++) out[to + i] = (m.data[id * d + i] + places.data[place * d + i]) * by;
  }

  private remember(a: Attention, x: Float32Array, memory: Memory): void {
    const { d } = this.shape;
    for (let at = 0; at < x.length; at += d, memory.length++) {
      times(a.k, x, at, memory.keys, memory.length * d);
      times(a.v, x, at, memory.values, memory.length * d);
    }
  }

  private attend(a: Attention, x: Float32Array, { keys, values, length }: Memory): Float32Array {
    const { d, heads } = this.shape;
    const h = d / heads;
    const out = new Float32Array(x.length);
    const q = new Float32Array(d);
    const mix = new Float32Array(d);
    const share = new Float64Array(length);
    for (let at = 0; at < x.length; at += d) {
      times(a.q, x, at, q, 0);
      mix.fill(0);
      for (let head = 0; head < d; head += h) {
        let most = -Infinity;
        for (let k = 0; k < length; k++) {
          let dot = 0;
          for (let i = head; i < head + h; i++) dot += q[i] * keys[k * d + i];
          share[k] = dot / Math.sqrt(h);
          if (share[k] > most) most = share[k];
        }
        let sum = 0;
        for (let k = 0; k < length; k++) sum += share[k] = Math.exp(share[k] - most);
        for (let k = 0; k < length; k++) {
          const w = share[k] / sum;
          for (let i = head; i < head + h; i++) mix[i] += w * values[k * d + i];
        }
      }
      times(a.o, mix, 0, out, at);
    }
    return out;
  }

  private feed(f: Feed, x: Float32Array): Float32Array {
    const { d, ff } = this.shape;
    const out = new Float32Array(x.length);
    const mid = new Float32Array(ff);
    for (let at = 0; at < x.length; at += d) {
      times(f.i, x, at, mid, 0);
      for (let i = 0; i < ff; i++) mid[i] = Math.max(0, mid[i] + f.bias[i]);
      times(f.o, mid, 0, out, at);
    }
    return out;
  }

  private memory(places: number): Memory {
    return { keys: new Float32Array(places * this.shape.d), values: new Float32Array(places * this.shape.d), length: 0 };
  }

  /** One sentence of hers, without line breaks. Always takes the likeliest piece. */
  private sentence(zh: readonly string[]): string {
    const { d, target, pieces } = this.shape;
    const ids = [...zh.map((ch) => IDS.get(ch) ?? UNKNOWN), LINE_END];
    const x = new Float32Array(ids.length * d);
    ids.forEach((id, i) => this.embed(this.src, id, this.srcPlace, i, x, i * d));
    for (const { self, feed } of this.readers) {
      const y = normal(x, self.scale);
      const memory = this.memory(ids.length);
      this.remember(self, y, memory);
      add(x, this.attend(self, y, memory));
      add(x, this.feed(feed, normal(x, feed.scale)));
    }
    const read = normal(x, this.srcScale);
    const layers = this.writers.map((w) => {
      const seen = this.memory(ids.length);
      this.remember(w.cross, read, seen);
      return { ...w, seen, own: this.memory(target) };
    });
    const y = new Float32Array(d);
    const odds = new Float32Array(pieces.length);
    let text = "";
    for (let at = 0, id = BEGIN; at < target - 1; at++) {
      this.embed(this.tgt, id, this.tgtPlace, at, y, 0);
      for (const { self, cross, feed, seen, own } of layers) {
        const n = normal(y, self.scale);
        this.remember(self, n, own);
        add(y, this.attend(self, n, own));
        add(y, this.attend(cross, normal(y, cross.scale), seen));
        add(y, this.feed(feed, normal(y, feed.scale)));
      }
      times(this.tgt, normal(y, this.tgtScale), 0, odds, 0);
      id = END;
      for (let i = END; i < pieces.length; i++) if (odds[i] + this.bias[i] > odds[id] + this.bias[id]) id = i;
      if (id === END) break;
      text += pieces[id];
    }
    text = text.trim();
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  /** A line of any length: what is too long for it is cut, at a comma if there is one. */
  translate(line: string): string {
    const room = this.shape.source - 1;
    let rest = Array.from(line.replace(/[~\s]+/g, ""));
    const parts: string[] = [];
    while (rest.length > 0) {
      const comma = rest.length > room ? rest.lastIndexOf("，", room - 1) : -1;
      const cut = rest.length <= room ? rest.length : comma > 0 ? comma + 1 : room;
      parts.push(this.sentence(rest.slice(0, cut)));
      rest = rest.slice(cut);
    }
    return parts.join(" ");
  }
}
