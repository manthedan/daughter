/** Everything the app asks of the model. Runs inside the worker; has no browser APIs. */
import type {
  ConeNode,
  ConeResponse,
  HorizonResponse,
  ProbeResponse,
  SamplerConfig,
  StreamStepItem,
  TokenSpan,
  TopKOption,
} from "../types.ts";
import { COPY_LANES } from "../types.ts";
import { BATCH } from "./backend.ts";
import { Context, Daughter, POEM_START, UNKNOWN, type Distribution } from "./daughter.ts";
import { generator, sample, stopAfter, stopBefore, type PaceState } from "./sampling.ts";
import { leadLength, type PromptOptions } from "./window.ts";

/** Lets the worker notice a cancellation. Throws once the caller has given up. */
export type Tick = () => Promise<void>;

export class Engine {
  readonly model: Daughter;

  constructor(model: Daughter) {
    this.model = model;
  }

  private read(opts: PromptOptions): { ctx: Context; total: number } {
    const text = (leadLength(opts) ? "~" : "") + opts.prompt;
    const ids = this.model.encode(text);
    return { ctx: this.model.read(ids), total: ids.length };
  }

  /** The `k` likeliest characters, likeliest first; of equals, the lower id. */
  private topIds({ p }: Distribution, k: number): number[] {
    const top: number[] = [];
    let least = -1;
    for (let id = 0; id < p.length; id++) {
      if (id === UNKNOWN || (top.length === k && p[id] <= least)) continue;
      let at = top.length < k ? top.length : k - 1;
      for (; at > 0 && p[top[at - 1]] < p[id]; at--) top[at] = top[at - 1];
      top[at] = id;
      least = p[top[top.length - 1]];
    }
    return top;
  }

  private topK(dist: Distribution, k: number): TopKOption[] {
    return this.topIds(dist, k).map((id) => this.option(dist, id));
  }

  private nextOf(at: readonly { ctx: Context }[], copy: number): Distribution[] {
    return this.model.next(
      at.map((a) => a.ctx),
      at.map(() => copy)
    );
  }

  private option(dist: Distribution, id: number): TopKOption {
    const prob = dist.p[id];
    return {
      id,
      text: this.model.chars[id],
      prob,
      logprob: Math.log(prob),
      copyShare: prob > 0 ? dist.copied[id] / prob : 0,
      noCopyProb: (prob - dist.copied[id]) / Math.max(1e-12, 1 - dist.copyMass),
    };
  }

  /** Describe the character `id` as the continuation of `ctx`. */
  private span(ctx: Context, dist: Distribution, id: number, k: number): TokenSpan {
    const { prob, logprob, copyShare } = this.option(dist, id);
    const sources: { back: number; weight: number }[] = [];
    ctx.ids().forEach((seen, i) => {
      if (seen === id && dist.pointer[i] >= 0.01 * prob) {
        sources.push({ back: ctx.size - i, weight: dist.pointer[i] / prob });
      }
    });
    sources.sort((a, b) => b.weight - a.weight);
    return {
      tokenId: id,
      text: this.model.chars[id],
      prob,
      logprob,
      entropy: this.model.backend.entropyBits(dist.p),
      topK: this.topK(dist, k),
      copyShare,
      copyMass: dist.copyMass,
      sources: sources.slice(0, 4),
    };
  }

  /**
   * Next-character odds in a form the page can re-weight itself while a dial is turned:
   * what the model would write afresh, what it would copy, and how likely copying is.
   */
  probe(opts: PromptOptions): ProbeResponse {
    const { ctx } = this.read(opts);
    const { p, copied, copyMass, pointer } = ctx.next(1);
    return {
      fresh: Array.from(p, (x, i) => (x - copied[i]) / (1 - copyMass)),
      copied: Array.from(copied, (x) => x / copyMass),
      copyMass,
      view: {
        from: ctx.origin - leadLength(opts),
        ids: ctx.ids(),
        weights: Array.from(pointer, (x) => x / copyMass),
      },
    };
  }

  /** The few likeliest next characters, each with a greedy glimpse of what follows. */
  async horizon(
    opts: PromptOptions & { k: number; rolloutTokens: number; copy: number },
    tick: Tick
  ): Promise<HorizonResponse> {
    const t0 = performance.now();
    const { ctx } = this.read(opts);
    const dist = ctx.next(opts.copy);
    const branches = this.topK(dist, opts.k).map((option) => {
      const branch = ctx.fork();
      branch.write(option.id);
      return { ctx: branch, done: false, item: { ...option, continuation: "" } };
    });
    for (let i = 0; i < opts.rolloutTokens; i++) {
      await tick();
      const live = branches.filter((b) => !b.done);
      const dists = this.nextOf(live, opts.copy);
      live.forEach((b, n) => {
        const [best] = this.topIds(dists[n], 1);
        b.done = best === POEM_START && b.item.continuation !== "";
        if (b.done) return;
        b.item.continuation += this.model.chars[best];
        b.ctx.write(best);
      });
    }
    return {
      elapsedMs: performance.now() - t0,
      copy: opts.copy,
      copyMass: dist.copyMass,
      entropy: this.model.backend.entropyBits(dist.p),
      items: branches.map((b) => b.item),
    };
  }

  /** A small tree of likely paths: at each node, the best few that together reach top-p. */
  async cone(
    opts: PromptOptions & { depth: number; maxChildren: number; topP: number; copy: number },
    tick: Tick
  ): Promise<ConeResponse> {
    const t0 = performance.now();
    const { ctx } = this.read(opts);
    const root = { entropy: 0, children: [] as ConeNode[] };
    let level: { ctx: Context; cumProb: number; node: { entropy: number | null; children: ConeNode[] } }[] =
      [{ ctx, cumProb: 1, node: root }];
    for (let depth = opts.depth; depth > 0; depth--) {
      await tick();
      const dists = this.nextOf(level, opts.copy);
      level = level.flatMap(({ ctx: at, cumProb, node }, n) => {
        const dist = dists[n];
        node.entropy = this.model.backend.entropyBits(dist.p);
        const below: typeof level = [];
        let mass = 0;
        for (const option of this.topK(dist, opts.maxChildren)) {
          if (node.children.length > 0 && mass >= opts.topP) break;
          mass += option.prob;
          const child: ConeNode = {
            tokenId: option.id,
            text: option.text,
            prob: option.prob,
            cumProb: cumProb * option.prob,
            copyShare: option.copyShare ?? 0,
            entropy: null,
            children: [],
          };
          node.children.push(child);
          if (depth === 1) continue;
          const next = at.fork();
          next.write(option.id);
          below.push({ ctx: next, cumProb: child.cumProb, node: child });
        }
        return below;
      });
    }
    return { elapsedMs: performance.now() - t0, copy: opts.copy, ...root };
  }

  /** What the model made of text somebody else wrote: one entry per character. */
  async score(
    opts: PromptOptions & { text: string; topK: number; copy: number },
    tick: Tick
  ): Promise<TokenSpan[]> {
    const lead = leadLength({ prompt: opts.prompt + opts.text, startPoem: opts.startPoem });
    const before = this.model.encode((lead ? "~" : "") + opts.prompt);
    const chars = Array.from(opts.text);
    const ids = this.model.encode(opts.text);
    const ctx = this.model.read(before);
    const moments = ids.map((id, i) => {
      const at = { ctx: ctx.fork(), id, text: chars[i] };
      ctx.write(id);
      return at;
    });
    const spans: TokenSpan[] = [];
    if (moments.length && moments[0].ctx.size === 0) {
      // With nothing at all in front, the model has no opinion on the first character.
      const { id, text } = moments.shift()!;
      spans.push({ tokenId: id, text, prob: 1, logprob: 0, entropy: 0, topK: [] });
    }
    for (let i = 0; i < moments.length; i += BATCH) {
      await tick();
      const some = moments.slice(i, i + BATCH);
      const dists = this.nextOf(some, opts.copy);
      some.forEach(({ ctx, id, text }, n) => {
        spans.push({ ...this.span(ctx, dists[n], id, opts.topK), text });
      });
    }
    return spans;
  }

  /**
   * Write several branches side by side. In a normal run they differ by seed; in a race
   * they share one seed and differ by how much copying is allowed.
   */
  async generate(
    opts: PromptOptions & {
      sampler: SamplerConfig;
      n: number;
      race: boolean;
      seed: number;
      forcedFirstId?: number;
    },
    onStep: (items: StreamStepItem[]) => void,
    tick: Tick
  ): Promise<{ totalTokens: number; elapsedSec: number; promptTokens: number }> {
    const { sampler } = opts;
    const { ctx, total } = this.read(opts);
    const t0 = performance.now();
    const copies = opts.race ? [...COPY_LANES] : Array<number>(opts.n).fill(sampler.copy);
    const branches = copies.map((copy, i) => ({
      branchIndex: i,
      copy,
      ctx: ctx.fork(),
      rand: generator(opts.race ? opts.seed : opts.seed + i),
      pace: {
        written: "",
        count: 0,
        maxTokens: sampler.maxTokens,
        mode: sampler.stopMode,
        entropies: [] as number[],
      } satisfies PaceState,
      done: false,
    }));

    let totalTokens = 0;
    for (let step = 0; step < sampler.maxTokens; step++) {
      const items: StreamStepItem[] = [];
      const live = branches.filter((b) => !b.done);
      if (live.length === 0) break;
      await tick();
      const dists = this.model.next(
        live.map((b) => b.ctx),
        live.map((b) => b.copy)
      );
      for (const [n, b] of live.entries()) {
        const { branchIndex } = b;
        const dist = dists[n];
        const recent = new Set(sampler.repetitionPenalty !== 1 ? b.ctx.ids() : []);
        const forced = step === 0 ? opts.forcedFirstId : undefined;
        const id = forced ?? sample(dist, sampler, recent, b.rand, this.model.backend);
        const span = this.span(b.ctx, dist, id, sampler.topLogprobs);

        if (forced === undefined) {
          const visible = span.topK.filter((o) => o.text.trim() !== "");
          const reason = stopBefore(b.pace, id, span.entropy, [
            visible[0]?.prob ?? 0,
            visible[1]?.prob ?? 0,
          ]);
          if (reason) {
            b.done = true;
            items.push({ branchIndex, span: null, finishReason: reason });
            continue;
          }
        }

        b.pace.written += span.text;
        b.pace.count++;
        b.pace.entropies.push(span.entropy);
        totalTokens++;
        const last = step === sampler.maxTokens - 1;
        const finishReason = stopAfter(b.pace) ?? (last ? "length" : null);
        b.done = finishReason !== null;
        items.push({ branchIndex, span, finishReason });
        if (!b.done) b.ctx.write(id);
      }
      onStep(items);
    }
    return { totalTokens, elapsedSec: (performance.now() - t0) / 1000, promptTokens: total };
  }
}
