/**
 * The model's arithmetic in TypeScript: a 2-layer, 2-head character transformer with a
 * pointer. It follows the JavaScript on OpenAI's sampler page, sum by sum. Browsers that
 * have WebAssembly use `simd.ts` instead, and the tests hold the two to the same bits.
 */
import { BATCH, JOB, type Backend, type DaughterConfig, type Distribution } from "./backend.ts";
import type { Tensor } from "./safetensors.ts";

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

interface QKV {
  q: Float64Array;
  k: Float64Array;
  v: Float64Array;
}

export class Plain implements Backend {
  readonly slots: number;
  readonly jobs: Int32Array;
  readonly paths: Int32Array;
  private readonly config: DaughterConfig;
  private readonly w: Record<string, Float32Array>;
  private readonly embed: Float64Array[];
  private readonly unembed: Float64Array[];
  /** What each character leaves behind for later ones, by slot. */
  private readonly ids: Int32Array;
  /** One key per attention (layer heads first, pointer last), `width` numbers each. */
  private readonly keys: Float64Array;
  /** One value per layer head, `width` numbers each. */
  private readonly values: Float64Array;
  /** First halves of a character's own keys, which belong to the character after it. */
  private readonly handOver: Float64Array;
  /** What the last layer made of the character: all that its odds depend on. */
  private readonly final: Float64Array;
  /** The first layer sees a bare character, so its q, k and v depend on nothing else. */
  private readonly first: QKV[][];
  private readonly scratch: Float64Array;

  constructor(tensors: Record<string, Tensor>, config: DaughterConfig, slots: number) {
    const { width: W, layers, heads, period } = config;
    const nAtt = layers * heads;
    this.config = config;
    this.slots = slots;
    this.jobs = new Int32Array(slots * JOB);
    this.paths = new Int32Array(BATCH * period);
    this.w = Object.fromEntries(Object.entries(tensors).map(([name, t]) => [name, t.data]));
    this.embed = this.buildEmbedding("input");
    this.unembed = this.buildEmbedding("output");
    this.ids = new Int32Array(slots);
    this.keys = new Float64Array(slots * (nAtt + 1) * W);
    this.values = new Float64Array(slots * nAtt * W);
    this.handOver = new Float64Array((slots * (nAtt + 1) * W) / 2);
    this.final = new Float64Array(slots * W);
    this.first = [];
    this.scratch = new Float64Array(config.vocab);
  }

  /** Each character's vector is its own plus a projection of a fixed descriptor. */
  private buildEmbedding(name: "input" | "output"): Float64Array[] {
    const { vocab, width } = this.config;
    const word = this.w[`${name}.word`];
    const descriptor = new Float64Array(width);
    return Array.from({ length: vocab }, (_, id) => {
      const x = new Float64Array(width);
      for (let i = 0; i < width; i++) descriptor[i] = this.w.descriptors[i * vocab + id];
      matvec(this.w[`${name}.meaning`], descriptor, x);
      for (let i = 0; i < width; i++) x[i] += word[i * vocab + id];
      return x;
    });
  }

  private project(name: string, h: Float64Array): QKV {
    const { width } = this.config;
    const [q, k, v] = [new Float64Array(width), new Float64Array(width), new Float64Array(width)];
    matvec(this.w[`${name}.q`], h, q);
    matvec(this.w[`${name}.k`], h, k);
    if (name !== "pointer") matvec(this.w[`${name}.v`], h, v);
    return { q, k, v };
  }

  read(count: number): void {
    const { width: W, layers, heads } = this.config;
    const h = new Float64Array(W);
    const v = new Float64Array(W);
    const out = new Float64Array(W);
    for (let job = 0; job < count; job++) {
      const [id, slot, before, size, path] = this.jobs.subarray(job * JOB, (job + 1) * JOB);
      this.ids[slot] = id;
      const x = this.embed[id].slice();
      for (let l = 0; l < layers; l++) {
        rmsNorm(x, h);
        for (let i = 0; i < heads; i++) {
          const name = `layers.${l}.heads.${i}`;
          const a = l * heads + i;
          const qkv =
            l === 0
              ? ((this.first[id] ??= Array.from({ length: heads }, (_, i) =>
                  this.project(`layers.0.heads.${i}`, h)
                ))[i])
              : this.project(name, h);
          this.leaveKey(a, slot, before, qkv.k);
          this.values.set(qkv.v, (a * this.slots + slot) * W);
          const weights = this.affinity(qkv.q, a, i, size, path);
          softmaxInPlace(weights);
          v.fill(0);
          for (let then = 0; then < size; then++) {
            const weight = weights[then];
            const base = (a * this.slots + this.paths[path + then]) * W;
            for (let j = 0, p = base; j < W; j++, p++) v[j] += this.values[p] * weight;
          }
          matvec(this.w[`${name}.o`], v, out);
          for (let j = 0; j < W; j++) x[j] += out[j];
        }
        rmsNorm(x, h);
        matvec(this.w[`layers.${l}.first`], h, v);
        this.addActive(this.w[`layers.${l}.second`], v, x);
      }
      rmsNorm(x, h);
      this.final.set(h, slot * W);
      const k = new Float64Array(W);
      matvec(this.w["pointer.k"], h, k);
      this.leaveKey(layers * heads, slot, before, k);
    }
  }

  /** x += m · max(0, v). Most of `v` is negative, and what is multiplied by 0 can be skipped. */
  private addActive(m: Float32Array, v: Float64Array, x: Float64Array): void {
    const n = v.length;
    const active: number[] = [];
    for (let j = 0; j < n; j++) if (v[j] > 0) active.push(j);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (const j of active) sum += m[i * n + j] * v[j];
      x[i] += sum;
    }
  }

  /**
   * The first half of a key comes from the character before, which lets one head match
   * "what followed X".
   */
  private leaveKey(a: number, slot: number, before: number, k: Float64Array): void {
    const W = this.config.width;
    const half = W / 2;
    const key = (a * this.slots + slot) * W;
    this.handOver.set(k.subarray(0, half), (a * this.slots + slot) * half);
    this.keys.set(k.subarray(half), key + half);
    if (before < 0) this.keys.fill(0, key, key + half);
    else {
      const from = (a * this.slots + before) * half;
      this.keys.set(this.handOver.subarray(from, from + half), key);
    }
  }

  /** Attention scores of one character against all in its view. */
  private affinity(q: Float64Array, a: number, position: number, size: number, path: number) {
    const { width: W, period } = this.config;
    const positions = this.w[`position.${position}`];
    const scale = 1 / Math.sqrt(W);
    const scores = new Float64Array(size);
    for (let then = 0; then < size; then++) {
      const base = (a * this.slots + this.paths[path + then]) * W;
      let sum = 0;
      for (let j = 0, p = base; j < W; j++, p++) sum += q[j] * this.keys[p];
      scores[then] = sum * scale + positions[(size - 1) * period + then];
    }
    return scores;
  }

  odds(count: number, shifts: readonly number[]): Distribution[] {
    const { width: W, vocab: V, layers, heads } = this.config;
    return Array.from({ length: count }, (_, job) => {
      const [, slot, , size, path] = this.jobs.subarray(job * JOB, (job + 1) * JOB);
      const h = this.final.subarray(slot * W, (slot + 1) * W);
      const both = new Float64Array(V + size);
      for (let i = 0; i < V; i++) {
        const row = this.unembed[i];
        let sum = 0;
        for (let j = 0; j < W; j++) sum += row[j] * h[j];
        both[i] = sum + this.w.bias[(size - 1) * V + i];
      }
      const q = new Float64Array(W);
      matvec(this.w["pointer.q"], h, q);
      const raw = this.affinity(q, layers * heads, heads, size, path);
      for (let i = 0; i < size; i++) both[V + i] = raw[i] + shifts[job];
      softmaxInPlace(both);

      const p = both.slice(0, V);
      const pointer = both.slice(V);
      const copied = new Float64Array(V);
      let copyMass = 0;
      for (let i = 0; i < size; i++) {
        copied[this.ids[this.paths[path + i]]] += pointer[i];
        copyMass += pointer[i];
      }
      for (let i = 0; i < V; i++) p[i] += copied[i];
      return { p, copied, copyMass, pointer };
    });
  }

  exp(xs: Float64Array): Float64Array {
    for (let i = 0; i < xs.length; i++) this.scratch[i] = Math.exp(xs[i]);
    return this.scratch.subarray(0, xs.length);
  }

  log(xs: Float64Array): Float64Array {
    for (let i = 0; i < xs.length; i++) this.scratch[i] = Math.log(xs[i]);
    return this.scratch.subarray(0, xs.length);
  }

  entropyBits(p: Float64Array): number {
    let h = 0;
    for (let i = 0; i < p.length; i++) if (p[i] > 0) h -= p[i] * Math.log2(p[i]);
    return h;
  }
}
