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
import { BATCH, type Distribution } from "./backend.ts";
import { Context, Daughter, POEM_START } from "./daughter.ts";
import { generator, stopAfter, stopBefore, type PaceState } from "./sampling.ts";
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

  private topK(dist: Distribution, k: number): TopKOption[] {
    const options: TopKOption[] = [];
    for (let i = 0; i < k && i < dist.top.length; i++) options.push(this.option(dist, dist.top[i]));
    return options;
  }

  private nextOf(at: readonly { ctx: Context }[], copy: number, detail: boolean): Distribution[] {
    return this.model.next(
      at.map((a) => a.ctx),
      at.map(() => copy),
      detail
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
    for (let { at } = ctx; at.size > 0; at = at.before!) {
      const weight = dist.pointer[at.size - 1];
      if (at.id === id && weight >= 0.01 * prob) {
        sources.push({ back: ctx.size - at.size + 1, weight: weight / prob });
      }
    }
    // Of equals, the one further back.
    sources.reverse().sort((a, b) => b.weight - a.weight);
    return {
      tokenId: id,
      text: this.model.chars[id],
      prob,
      logprob,
      entropy: dist.detail!.entropy,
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
        weights: Array.from(pointer.subarray(0, ctx.size), (x) => x / copyMass),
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
    const dist = ctx.next(opts.copy, true);
    const branches = this.topK(dist, opts.k).map((option) => {
      const branch = ctx.fork();
      branch.write(option.id);
      return { ctx: branch, done: false, item: { ...option, continuation: "" } };
    });
    for (let i = 0; i < opts.rolloutTokens; i++) {
      await tick();
      const live = branches.filter((b) => !b.done);
      const dists = this.nextOf(live, opts.copy, false);
      live.forEach((b, n) => {
        const best = dists[n].top[0];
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
      entropy: dist.detail!.entropy,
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
      const dists = this.nextOf(level, opts.copy, true);
      level = level.flatMap(({ ctx: at, cumProb, node }, n) => {
        const dist = dists[n];
        node.entropy = dist.detail!.entropy;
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
      const dists = this.nextOf(some, opts.copy, true);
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
        minTokens: sampler.minTokens,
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
      const forced = step === 0 ? opts.forcedFirstId : undefined;
      const { dists, ids } = this.model.draw(
        live.map((b) => b.ctx),
        live.map((b) => b.copy),
        { opts: sampler, randoms: live.map((b) => (forced === undefined ? b.rand() : -1)) }
      );
      for (const [n, b] of live.entries()) {
        const { branchIndex } = b;
        const dist = dists[n];
        const id = forced ?? ids[n];
        const span = this.span(b.ctx, dist, id, sampler.topLogprobs);

        if (forced === undefined) {
          const visible =
            sampler.stopMode === "fork" ? span.topK.filter((o) => o.text.trim() !== "") : [];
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
