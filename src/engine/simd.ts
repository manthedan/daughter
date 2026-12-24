/**
 * The model's arithmetic in WebAssembly, two numbers at a time. The code is in
 * `kernel/kernel.rs`; this file hands it the weights and looks at its memory.
 */
import { BATCH, JOB, type Backend, type DaughterConfig, type Distribution } from "./backend.ts";
import { KERNEL } from "./kernel.wasm.ts";
import type { Tensor } from "./safetensors.ts";

/** The sizes compiled into the kernel. */
const SHAPE: DaughterConfig = { vocab: 384, width: 128, period: 128, heads: 2, layers: 2 };
const SLOTS = 3072;

/** The order in which the kernel expects the weights. */
const TENSORS = [
  ...[0, 1].flatMap((layer) => [
    ...[0, 1].flatMap((head) => ["q", "k", "v", "o"].map((m) => `layers.${layer}.heads.${head}.${m}`)),
    `layers.${layer}.first`,
    `layers.${layer}.second`,
  ]),
  ...["pointer.q", "pointer.k", "position.0", "position.1", "position.2", "bias"],
  ...["descriptors", "input.meaning", "input.word", "output.meaning", "output.word"],
];

interface Kernel {
  memory: WebAssembly.Memory;
  /** Take the tensor with this number out of the inbox. */
  load(tensor: number): void;
  read(count: number): void;
  odds(count: number): void;
  exp_all(count: number): void;
  log_all(count: number): void;
  entropy_bits(count: number): number;
  /** Where in memory the kernel keeps something. */
  address(of: number): number;
}

const bytes = () => Uint8Array.from(atob(KERNEL), (c) => c.charCodeAt(0));
let compiled: WebAssembly.Module | undefined;

export class Simd implements Backend {
  readonly slots: number;
  readonly jobs: Int32Array;
  readonly paths: Int32Array;
  private readonly kernel: Kernel;
  private readonly shifts: Float64Array;
  private readonly p: Float64Array;
  private readonly copied: Float64Array;
  private readonly pointer: Float64Array;
  private readonly copyMass: Float64Array;
  private readonly numbers: Float64Array;

  /** Whether this browser can run the kernel, and the kernel this model. */
  static runs(config: DaughterConfig): boolean {
    const fits = (Object.keys(SHAPE) as (keyof DaughterConfig)[]).every((k) => config[k] === SHAPE[k]);
    return fits && typeof WebAssembly === "object" && WebAssembly.validate(bytes());
  }

  constructor(tensors: Record<string, Tensor>, _config: DaughterConfig, slots: number) {
    if (slots > SLOTS) throw new Error(`The kernel has room for ${SLOTS} characters`);
    this.slots = slots;
    compiled ??= new WebAssembly.Module(bytes());
    this.kernel = new WebAssembly.Instance(compiled).exports as unknown as Kernel;
    const { memory, address } = this.kernel;
    const { vocab, period } = SHAPE;
    const f64 = (of: number, length: number) => new Float64Array(memory.buffer, address(of), length);
    this.jobs = new Int32Array(memory.buffer, address(0), SLOTS * JOB);
    this.paths = new Int32Array(memory.buffer, address(1), BATCH * period);
    const inbox = new Float32Array(memory.buffer, address(2), period * vocab);
    this.shifts = f64(3, BATCH);
    this.p = f64(4, BATCH * vocab);
    this.copied = f64(5, BATCH * vocab);
    this.pointer = f64(6, BATCH * period);
    this.copyMass = f64(7, BATCH);
    this.numbers = f64(8, vocab);
    TENSORS.forEach((name, i) => {
      inbox.set(tensors[name].data);
      this.kernel.load(i);
    });
  }

  read(count: number): void {
    this.kernel.read(count);
  }

  odds(count: number, shifts: readonly number[]): Distribution[] {
    this.shifts.set(shifts);
    this.kernel.odds(count);
    const { vocab, period } = SHAPE;
    return Array.from({ length: count }, (_, i) => ({
      p: this.p.slice(i * vocab, (i + 1) * vocab),
      copied: this.copied.slice(i * vocab, (i + 1) * vocab),
      copyMass: this.copyMass[i],
      pointer: this.pointer.slice(i * period, i * period + this.jobs[i * JOB + 3]),
    }));
  }

  exp(xs: Float64Array): Float64Array {
    this.numbers.set(xs);
    this.kernel.exp_all(xs.length);
    return this.numbers.subarray(0, xs.length);
  }

  log(xs: Float64Array): Float64Array {
    this.numbers.set(xs);
    this.kernel.log_all(xs.length);
    return this.numbers.subarray(0, xs.length);
  }

  entropyBits(p: Float64Array): number {
    this.numbers.set(p);
    return this.kernel.entropy_bits(p.length);
  }
}
