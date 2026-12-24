import { existsSync, readFileSync } from "node:fs";
import type { Backend } from "../src/engine/backend.ts";
import { Daughter } from "../src/engine/daughter.ts";
import { Plain } from "../src/engine/plain.ts";
import { parseSafetensors } from "../src/engine/safetensors.ts";
import { Simd } from "../src/engine/simd.ts";

const dir = new URL("../public/model/", import.meta.url);
/** Tests that need the weights are skipped until `npm run model` has fetched them. */
export const skip = !existsSync(new URL("model.safetensors", dir)) && "run `npm run model` first";

const load = (name: string) => {
  const data = readFileSync(new URL(name, dir));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
};
export const files = () => ({ config: load("config.json"), weights: load("model.safetensors") });
const tensors = skip ? null : parseSafetensors(load("model.safetensors"));
const parsed = skip ? null : JSON.parse(readFileSync(new URL("config.json", dir), "utf8"));

export const vocab: string[] = parsed?.vocab ?? [];
export type Create = ConstructorParameters<typeof Daughter>[3];
export const plain: Create = (...args): Backend => new Plain(...args);
export const simd: Create = (...args): Backend => new Simd(...args);

/** A model that has read nothing yet. */
export function freshModel(create: Create = plain, slots?: number): Daughter {
  return new Daughter(tensors!, parsed.config, vocab, create, slots);
}
