import { Daughter } from "./daughter.ts";
import { Engine } from "./ops.ts";
import { Plain } from "./plain.ts";
import { parseSafetensors } from "./safetensors.ts";
import { Simd } from "./simd.ts";

/** An engine from the two files on Hugging Face. */
export async function createEngine(config: ArrayBuffer, weights: ArrayBuffer): Promise<Engine> {
  const { config: shape, vocab } = JSON.parse(new TextDecoder().decode(config));
  const tensors = parseSafetensors(weights);
  const Backend = Simd.runs(shape) ? Simd : Plain;
  return new Engine(new Daughter(tensors, shape, vocab, (...args) => new Backend(...args)));
}
