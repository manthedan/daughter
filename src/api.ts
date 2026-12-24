/** What the interface asks of the model. Same shape as Inky's API client, minus the server. */
import { call } from "./engine/client";
import type { PromptOptions } from "./engine/window";
import type {
  ConeResponse,
  HorizonResponse,
  ProbeResponse,
  SamplerConfig,
  StreamStepItem,
  TokenSpan,
} from "./types";

type Request = PromptOptions & { signal?: AbortSignal };

export function probeNext({ signal, ...args }: Request): Promise<ProbeResponse> {
  return call("probe", args, { signal });
}

export function fetchHorizon({
  signal,
  ...args
}: Request & { k: number; rolloutTokens: number; copy: number }): Promise<HorizonResponse> {
  return call("horizon", args, { signal });
}

export function fetchCone({
  signal,
  ...args
}: Request & { depth: number; maxChildren: number; topP: number; copy: number }): Promise<ConeResponse> {
  return call("cone", args, { signal });
}

/** Judge text the model did not write, as if it had. */
export function scoreText({
  signal,
  ...args
}: Request & { text: string; topK: number; copy: number }): Promise<TokenSpan[]> {
  return call("score", args, { signal });
}

export async function streamGenerate(
  prompt: string,
  sampler: SamplerConfig,
  onSteps: (steps: StreamStepItem[][]) => void,
  options: { n?: number; race?: boolean; forcedFirstId?: number; signal?: AbortSignal } = {}
): Promise<{ totalTokens: number; elapsedSec: number }> {
  const seed = sampler.seed ?? crypto.getRandomValues(new Uint32Array(1))[0];
  return call(
    "generate",
    {
      prompt,
      startPoem: sampler.startPoem,
      sampler,
      n: options.n ?? sampler.n,
      race: options.race ?? false,
      seed,
      forcedFirstId: options.forcedFirstId,
    },
    { signal: options.signal, onSteps }
  );
}
