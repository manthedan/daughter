import { Daughter } from "./daughter.ts";
import { Engine } from "./ops.ts";
import { Plain } from "./plain.ts";
import { parseSafetensors } from "./safetensors.ts";
import { Simd, type Spawn } from "./simd.ts";

/**
 * An engine from the two files on Hugging Face. `spawn` starts one of `helpers` threads,
 * which have to call `assist` with what they are sent.
 */
export async function createEngine(
  config: ArrayBuffer,
  weights: ArrayBuffer,
  helpers = 0,
  spawn?: Spawn
): Promise<Engine> {
  const { config: shape, vocab } = JSON.parse(new TextDecoder().decode(config));
  const tensors = parseSafetensors(weights);
  const model = new Daughter(tensors, shape, vocab, (...args) =>
    Simd.runs(shape) ? new Simd(...args, helpers, spawn) : new Plain(...args)
  );
  return new Engine(model);
}
