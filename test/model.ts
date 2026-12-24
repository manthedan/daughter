import "./fdlibm.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "../bench/helper.ts";
import type { Backend, Distribution } from "../src/engine/backend.ts";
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
/** With three helping threads. */
export const team: Create = (...args): Backend => new Simd(...args, 3, spawn);

/** What an answer says, apart from the memory it is in. */
export const content = ({ p, copied, copyMass, pointer, top, detail }: Distribution, size: number) => ({
  ...{ p: [...p], copied: [...copied], copyMass, pointer: [...pointer.subarray(0, size)], top: [...top] },
  detail: detail && { logs: [...detail.logs], entropy: detail.entropy },
});

/** A model that has read nothing yet. */
export function freshModel(create: Create = plain, slots?: number): Daughter {
  return new Daughter(tensors!, parsed.config, vocab, create, slots);
}

/**
 * Wait until all of its threads take part. They start only when this one pauses, so without
 * this a test may be over before they come.
 */
export async function gather(model: Daughter): Promise<Daughter> {
  const working = () => !(model.backend instanceof Simd) || model.backend.tasks.slice(1).every((n) => n > 0);
  const deadline = performance.now() + 20_000;
  for (let n = 1; !working(); n++) {
    assert.ok(performance.now() < deadline, "some thread has done nothing");
    model.read([2]).next(100 + n);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  return model;
}
