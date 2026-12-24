import { existsSync, readFileSync } from "node:fs";
import type { Backend } from "../src/engine/backend.ts";
import { Daughter } from "../src/engine/daughter.ts";
import { Plain } from "../src/engine/plain.ts";
import { parseSafetensors } from "../src/engine/safetensors.ts";

const dir = new URL("../public/model/", import.meta.url);
/** Tests that need the weights are skipped until `npm run model` has fetched them. */
export const skip = !existsSync(new URL("model.safetensors", dir)) && "run `npm run model` first";

const file = skip ? null : readFileSync(new URL("model.safetensors", dir));
const parsed = skip ? null : JSON.parse(readFileSync(new URL("config.json", dir), "utf8"));
const tensors =
  file && parseSafetensors(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);

export const vocab: string[] = parsed?.vocab ?? [];
export type Create = ConstructorParameters<typeof Daughter>[3];
export const plain: Create = (...args): Backend => new Plain(...args);

/** A model that has read nothing yet. */
export function freshModel(create: Create = plain, slots?: number): Daughter {
  return new Daughter(tensors!, parsed.config, vocab, create, slots);
}
