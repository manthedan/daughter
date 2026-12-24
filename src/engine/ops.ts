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
import { Context, Daughter, POEM_START, UNKNOWN, type Distribution } from "./daughter.ts";
import { entropyBits, generator, sample, stopAfter, stopBefore, type PaceState } from "./sampling.ts";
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
    const order = Array.from(dist.p.keys())
      .filter((i) => i !== UNKNOWN)
      .sort((a, b) => dist.p[b] - dist.p[a])
      .slice(0, k);
    return order.map((id) => this.option(dist, id));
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
    for (let i = 0; i < ctx.size; i++) {
      if (ctx.idAt(i) === id && dist.pointer[i] >= 0.01 * prob) {
        sources.push({ back: ctx.size - i, weight: dist.pointer[i] / prob });
      }
    }
    sources.sort((a, b) => b.weight - a.weight);
    return {
      tokenId: id,
      text: this.model.chars[id],
      prob,
      logprob,
      entropy: entropyBits(dist.p),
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
        ids: Array.from({ length: ctx.size }, (_, i) => ctx.idAt(i)),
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
    const items = [];
    for (const option of this.topK(dist, opts.k)) {
      await tick();
      const branch = ctx.fork();
      branch.write(option.id);
      let continuation = "";
      for (let i = 0; i < opts.rolloutTokens; i++) {
        const best = this.topK(branch.next(opts.copy), 1)[0];
        if (best.id === POEM_START && continuation !== "") break;
        continuation += best.text;
        branch.write(best.id);
      }
      items.push({ ...option, continuation });
    }
    return {
      elapsedMs: performance.now() - t0,
      copy: opts.copy,
      copyMass: dist.copyMass,
      entropy: entropyBits(dist.p),
      items,
    };
  }

  /** A small tree of likely paths: at each node, the best few that together reach top-p. */
  async cone(
    opts: PromptOptions & { depth: number; maxChildren: number; topP: number; copy: number },
    tick: Tick
  ): Promise<ConeResponse> {
    const t0 = performance.now();
    const { ctx } = this.read(opts);
    const expand = async (
      at: Context,
      depth: number,
      cumProb: number
    ): Promise<{ entropy: number; children: ConeNode[] }> => {
      await tick();
      const dist = at.next(opts.copy);
      const children: ConeNode[] = [];
      let mass = 0;
      for (const option of this.topK(dist, opts.maxChildren)) {
        if (children.length > 0 && mass >= opts.topP) break;
        mass += option.prob;
        const node: ConeNode = {
          tokenId: option.id,
          text: option.text,
          prob: option.prob,
          cumProb: cumProb * option.prob,
          copyShare: option.copyShare ?? 0,
          entropy: null,
          children: [],
        };
        if (depth > 1) {
          const next = at.fork();
          next.write(option.id);
          const below = await expand(next, depth - 1, node.cumProb);
          node.entropy = below.entropy;
          node.children = below.children;
        }
        children.push(node);
      }
      return { entropy: entropyBits(dist.p), children };
    };
    const { entropy, children } = await expand(ctx, opts.depth, 1);
    return { elapsedMs: performance.now() - t0, copy: opts.copy, entropy, children };
  }

  /** What the model made of text somebody else wrote: one entry per character. */
  async score(
    opts: PromptOptions & { text: string; topK: number; copy: number },
    tick: Tick
  ): Promise<TokenSpan[]> {
    const lead = leadLength({ prompt: opts.prompt + opts.text, startPoem: opts.startPoem });
    const before = this.model.encode((lead ? "~" : "") + opts.prompt);
    const chars = Array.from(opts.text);
    const spans: TokenSpan[] = [];
    // With nothing at all in front, the model has no opinion on the first character.
    let ctx = before.length ? this.model.read(before) : null;
    for (const ch of chars) {
      await tick();
      const id = this.model.encode(ch)[0];
      if (ctx) {
        spans.push({ ...this.span(ctx, ctx.next(opts.copy), id, opts.topK), text: ch });
        ctx.write(id);
      } else {
        spans.push({ tokenId: id, text: ch, prob: 1, logprob: 0, entropy: 0, topK: [] });
        ctx = this.model.read([id]);
      }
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
      for (const [branchIndex, b] of branches.entries()) {
        if (b.done) continue;
        await tick();
        const dist = b.ctx.next(b.copy);
        const recent = new Set<number>();
        if (sampler.repetitionPenalty !== 1) {
          for (let i = 0; i < b.ctx.size; i++) recent.add(b.ctx.idAt(i));
        }
        const forced = step === 0 ? opts.forcedFirstId : undefined;
        const id = forced ?? sample(dist, sampler, recent, b.rand);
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
      if (items.length === 0) break;
      onStep(items);
    }
    return { totalTokens, elapsedSec: (performance.now() - t0) / 1000, promptTokens: total };
  }
}
