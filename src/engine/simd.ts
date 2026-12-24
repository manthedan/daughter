/**
 * The model's arithmetic in WebAssembly, two numbers at a time and on several threads where
 * the browser allows it. The code is in `kernel/kernel.rs`; this file hands it the weights
 * and the requests, and looks at its memory.
 */
import { BATCH, JOB, TOP } from "./backend.ts";
import type { Backend, DaughterConfig, Distribution, Draws, SampleOptions } from "./backend.ts";
import { KERNEL, LIMITS_FLAG, PAGES } from "./kernel.wasm.ts";
import type { Tensor } from "./safetensors.ts";

/** The sizes compiled into the kernel. */
const SHAPE: DaughterConfig = { vocab: 384, width: 128, period: 128, heads: 2, layers: 2 };
const SLOTS = 3072;
const HELPERS = 15;
const STACK = 1 << 18;
const WORD = 128;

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

/** What the kernel's `address` knows, in its order. */
const PLACES = [
  ...(["jobs", "targets", "paths", "inbox", "shifts", "answers"] as const),
  ...(["sampler", "random", "drawn", "recent", "tasks", "stacks"] as const),
];

const { vocab: V, period: W } = SHAPE;
/** Answers the kernel has room for. */
const ANSWERS = 2048;
/** Where in an answer things are, in bytes. In front come p and copied, `V` f64 each. */
const POINTER = 2 * V * 8;
const SUMS = POINTER + W * 8;
const LOGS = SUMS + 2 * 8;
const LIKELIEST = LOGS + V * 4;
const ANSWER = LIKELIEST + TOP * 4;

interface Kernel {
  __stack_pointer: WebAssembly.Global;
  /** Take the tensor with this number out of the inbox. */
  load(tensor: number): void;
  /** Read, then put answers from number `first` on. */
  answer(reads: number, targets: number, first: number, detail: boolean): void;
  sample(answer: number, random: number, recent: number): number;
  /** Say how many threads will `assist`, before any does. */
  hire(helpers: number): void;
  /** Help with answers, as number `rank`, until there has been nothing to do for `patience` looks. */
  assist(rank: number, patience: number): void;
  /** Where in memory the kernel keeps something. */
  address(of: number): number;
}

const bytes = () => Uint8Array.from(atob(KERNEL), (c) => c.charCodeAt(0));
const instantiate = (module: WebAssembly.Module, memory: WebAssembly.Memory) =>
  new WebAssembly.Instance(module, { env: { memory } }).exports as unknown as Kernel;
const place = (kernel: Kernel, name: (typeof PLACES)[number]) => kernel.address(PLACES.indexOf(name));

/** What a helping thread is sent, once. */
export interface Post {
  module: WebAssembly.Module;
  memory: WebAssembly.Memory;
  /** Calls to wake up, and how many helpers are asleep. */
  bell: Int32Array;
  /** Counts from 1. */
  rank: number;
  /** Top of a stack of its own. Until it is in use, no function of the kernel may be called. */
  stack: number;
}
/** Starts a thread that calls `assist` with this. */
export type Spawn = (post: Post) => void;

/** All that a helping thread does. It dozes off when there has been nothing to do for about 1 ms. */
export function assist({ module, memory, bell, rank, stack }: Post): never {
  const kernel = instantiate(module, memory);
  kernel.__stack_pointer.value = stack;
  for (;;) {
    const calls = Atomics.load(bell, 0);
    kernel.assist(rank, 1 << 20);
    Atomics.add(bell, 1, 1);
    Atomics.wait(bell, 0, calls);
    Atomics.sub(bell, 1, 1);
  }
}

export class Simd implements Backend {
  readonly slots: number;
  readonly jobs: Int32Array;
  readonly targets: Int32Array;
  readonly paths: Int32Array;
  readonly drawn: Int32Array;
  private readonly kernel: Kernel;
  private readonly shifts: Float64Array;
  private readonly sampler: Float64Array;
  private readonly random: Float64Array;
  private readonly recent: Int32Array;
  /** Address of the answers, and who has been given each. The oldest make room for new ones. */
  private readonly answers: number;
  private readonly given: Distribution[] = [];
  private readonly views: ReturnType<Simd["view"]>[] = [];
  private next = 0;
  private readonly team: number;
  private readonly bell: Int32Array | null = null;

  /** Whether this browser can run the kernel, and the kernel this model. */
  static runs(config: DaughterConfig): boolean {
    const fits = (Object.keys(SHAPE) as (keyof DaughterConfig)[]).every((k) => config[k] === SHAPE[k]);
    return fits && typeof WebAssembly === "object" && WebAssembly.validate(bytes());
  }

  constructor(
    tensors: Record<string, Tensor>,
    _config: DaughterConfig,
    slots: number,
    helpers = 0,
    spawn?: Spawn
  ) {
    if (slots > SLOTS) throw new Error(`The kernel has room for ${SLOTS} characters`);
    this.slots = slots;
    helpers = Math.min(helpers, HELPERS);
    this.team = 1 + helpers;
    const shared = helpers > 0;
    const code = bytes();
    if (shared) code[LIMITS_FLAG] = 3;
    const module = new WebAssembly.Module(code);
    const memory = new WebAssembly.Memory({ initial: PAGES, maximum: PAGES, shared });
    const kernel = (this.kernel = instantiate(module, memory));
    const { buffer } = memory;
    this.jobs = new Int32Array(buffer, place(kernel, "jobs"), SLOTS * JOB);
    this.targets = new Int32Array(buffer, place(kernel, "targets"), BATCH * JOB);
    this.paths = new Int32Array(buffer, place(kernel, "paths"), BATCH * W);
    this.shifts = new Float64Array(buffer, place(kernel, "shifts"), BATCH);
    this.sampler = new Float64Array(buffer, place(kernel, "sampler"), 5);
    this.random = new Float64Array(buffer, place(kernel, "random"), BATCH);
    this.drawn = new Int32Array(buffer, place(kernel, "drawn"), BATCH);
    this.recent = new Int32Array(buffer, place(kernel, "recent"), W);
    this.answers = place(kernel, "answers");
    const inbox = new Float32Array(buffer, place(kernel, "inbox"), W * V);
    TENSORS.forEach((name, i) => {
      inbox.set(tensors[name].data);
      kernel.load(i);
    });
    if (!shared) return;
    const bell = (this.bell = new Int32Array(new SharedArrayBuffer(8)));
    kernel.hire(helpers);
    for (let rank = 1; rank <= helpers; rank++) {
      spawn!({ module, memory, bell, rank, stack: place(kernel, "stacks") + rank * STACK });
    }
  }

  /** How many pieces of work each thread has done so far, this one first. For tests. */
  get tasks(): number[] {
    const at = place(this.kernel, "tasks");
    const words = new Uint32Array(this.jobs.buffer, at, (1 + HELPERS) * (WORD / 4));
    return Array.from({ length: this.team }, (_, rank) => words[rank * (WORD / 4)]);
  }

  answer(reads: number, shifts: readonly number[], detail: boolean, draws: Draws | null): Distribution[] {
    const { bell } = this;
    if (bell && Atomics.load(bell, 1) > 0) {
      Atomics.add(bell, 0, 1);
      Atomics.notify(bell, 0);
    }
    // No more answers than places, so that a small memory for one is a small one for both.
    if (this.next + shifts.length > Math.min(ANSWERS, this.slots)) this.next = 0;
    const first = this.next;
    this.next += shifts.length;
    this.shifts.set(shifts);
    if (draws) {
      this.settle(draws.opts);
      this.random.set(draws.randoms);
    } else this.random.fill(-1);
    this.kernel.answer(reads, shifts.length, first, detail);
    return shifts.map((_, n) => {
      if (draws && draws.randoms[n] >= 0) this.usable(this.drawn[n]);
      const at = first + n;
      const { p, copied, pointer, sums, logs, top } = (this.views[at] ??= this.view(at));
      if (this.given[at]) this.given[at].gone = true;
      return (this.given[at] = {
        p,
        copied,
        copyMass: sums[0],
        pointer,
        top,
        detail: detail ? { logs, entropy: sums[1] } : null,
        gone: false,
      });
    });
  }

  private view(answer: number) {
    const { buffer } = this.shifts;
    const at = this.answers + answer * ANSWER;
    return {
      p: new Float64Array(buffer, at, V),
      copied: new Float64Array(buffer, at + V * 8, V),
      pointer: new Float64Array(buffer, at + POINTER, W),
      sums: new Float64Array(buffer, at + SUMS, 2),
      logs: new Float32Array(buffer, at + LOGS, V),
      top: new Int32Array(buffer, at + LIKELIEST, TOP),
    };
  }

  sample(dist: Distribution, opts: SampleOptions, recent: readonly number[], random: number): number {
    this.settle(opts);
    this.recent.set(recent);
    return this.usable(this.kernel.sample((dist.p.byteOffset - this.answers) / ANSWER, random, recent.length));
  }

  private settle({ temperature, topP, minP, topK, repetitionPenalty }: SampleOptions): void {
    this.sampler.set([temperature, topP, minP, topK, repetitionPenalty]);
  }

  private usable(id: number): number {
    if (id < 0) throw new Error("The model returned unusable probabilities");
    return id;
  }
}
