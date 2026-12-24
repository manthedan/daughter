/** Runs the JavaScript engine from OpenAI's sampler page, as published, for comparison. */
import { readFileSync } from "node:fs";

export interface ReferenceContext {
  write(text: string): void;
  logProbs(): Float32Array;
}

export function loadReference(pagePath: string): {
  chars: string[];
  context: () => ReferenceContext;
  sample: (logp: Float32Array, temperature: number, rand: () => number) => number;
  generator: (seed: number) => () => number;
} {
  const html = readFileSync(pagePath, "utf8");
  const pick = (re: RegExp) => {
    const m = html.match(re);
    if (!m) throw new Error(`Could not find ${re} in ${pagePath}`);
    return m[1];
  };
  const source = pick(/<script type="text\/plain" id="worker">([\s\S]*?)<\/script>/);
  const body = source.split("let model;")[0];
  const meta = JSON.parse(pick(/const meta = (\{.*\});/));
  const bytes = Uint8Array.from(Buffer.from(pick(/const packed = '([^']+)'/), "base64")).buffer;
  const api = new Function(`${body}; return { createModel, sample, generator };`)();
  const model = api.createModel(meta, bytes);
  return { chars: Array.from(meta.page), context: model.context, sample: api.sample, generator: api.generator };
}
