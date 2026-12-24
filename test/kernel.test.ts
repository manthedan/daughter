/** The WebAssembly kernel has to give what the TypeScript gives, to the last bit. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { spawn } from "../bench/helper.ts";
import { createEngine } from "../src/engine/create.ts";
import type { Daughter } from "../src/engine/daughter.ts";
import { SOURCE_SHA256 } from "../src/engine/kernel.wasm.ts";
import { Plain } from "../src/engine/plain.ts";
import { generator } from "../src/engine/sampling.ts";
import { Simd, type Post } from "../src/engine/simd.ts";
import { content, files, freshModel, gather, plain, simd, skip, team, vocab } from "./model.ts";

const rand = generator(7);
const below = (n: number) => Math.floor(rand() * n);

test("the kernel was built from the source next to it", () => {
  const source = readFileSync(new URL("../kernel/kernel.rs", import.meta.url));
  assert.equal(createHash("sha256").update(source).digest("hex"), SOURCE_SHA256);
});

test("the engine uses the kernel where it can, and TypeScript where it cannot", { skip }, async () => {
  const { config, weights } = files();
  assert.ok((await createEngine(config, weights)).model.backend instanceof Simd);
  const { validate } = WebAssembly;
  WebAssembly.validate = () => false; // a browser without SIMD
  try {
    assert.ok((await createEngine(config, weights)).model.backend instanceof Plain);
  } finally {
    WebAssembly.validate = validate;
  }
});

test("softmax, logarithms and entropy are those of Math", { skip }, () => {
  const { kernel, jobs } = freshModel(simd).backend as any;
  const scratch = kernel.address(3); // the inbox, which only loading uses
  const x = new Float64Array(jobs.buffer, scratch, 512);
  const logs = new Float32Array(jobs.buffer, scratch + 512 * 8, 384);
  const same = (got: Float64Array | Float32Array, expected: Float64Array | Float32Array, what: string) =>
    expected.forEach((y, i) => {
      if (!Object.is(got[i], y)) assert.fail(`${what}, number ${i}: ${got[i]} instead of ${y}`);
    });
  const tiny = Number.MIN_VALUE;
  const scores = [0, -0, -Infinity, -tiny, -(2 ** -28), -0.3465735, -0.3465736, -1.0397207, -1.0397208, -708.4, -745.13, -745.14, -1e300];
  const odds = [0, tiny, 2 ** -1022, 1, 1 - 2 ** -53, 1 - 2 ** -20, Math.SQRT1_2, 0.5, 1 + 2 ** -52];
  for (let round = 0; round < 2000; round++) {
    // Odd lengths too: the last number then has no partner.
    const length = 1 + below(512);
    x.set(Float64Array.from({ length }, (_, i) => scores[round + i] ?? -rand() * [1, 40, 760][(i + round) % 3]));
    const max = Math.max(...x.subarray(0, length));
    const e = x.slice(0, length).map((x) => Math.exp(x - max));
    const total = e.reduce((a, b) => a + b);
    kernel.softmax(x.byteOffset, length);
    same(x, e.map((y) => y / total), "softmax");

    x.set(Float64Array.from({ length: 384 }, (_, i) =>
      odds[round + i] ?? [rand(), Math.exp(-745 * rand()), 1 - 2 ** (-53 * rand())][i % 3]
    ));
    const p = x.slice(0, 384);
    const entropy = kernel.describe(x.byteOffset, logs.byteOffset);
    same(logs, Float32Array.from(p, Math.log), "logarithm");
    let h = 0;
    for (const x of p) if (x > 0) h -= x * Math.log2(x);
    assert.ok(Object.is(entropy, h), "entropy");
  }
});

const texts = (lengths: number[]) => lengths.map((length) => Array.from({ length }, () => below(vocab.length)));

test("the kernel's answers are those of the TypeScript, to the last bit", { skip }, async () => {
  const models = await Promise.all([plain, simd, team].map((create) => gather(freshModel(create))));
  const open = texts([1, 2, 3, 40, 63, 64, 65, 127, 128, 129, 200, 300]);
  for (let round = 0; round < 16; round++) {
    // Copy settings and the number of texts vary, and so the size of the batches does.
    const some = open.filter(() => rand() < 0.5);
    const copies = some.map(() => [0, 0.25, 1, 4][below(4)]);
    const [expected, ...others] = models.map((model) => {
      const contexts = some.map((t) => model.read(t));
      return model.next(contexts, copies, round % 2 === 1).map((d, i) => content(d, contexts[i].size));
    });
    for (const got of others) assert.deepEqual(got, expected);
    open.forEach((t) => t.push(below(vocab.length)));
  }
});

test("the kernel draws what the TypeScript draws", { skip }, () => {
  const models = [plain, simd].map((create) => freshModel(create));
  const one = (choices: number[]) => choices[below(choices.length)];
  const seen = new Set<number>();
  for (let round = 0; round < 200; round++) {
    const opts = {
      temperature: one([0, 0.3, 0.85, 1.7]),
      topP: one([1, 1, 0.95, 0.5, 0.01]),
      minP: one([0, 0, 0.02, 0.3]),
      topK: one([0, 0, 1, 5, 500]),
      repetitionPenalty: one([1, 1, 1.1, 1.9]),
    };
    const some = texts([1, 1 + below(20), 1 + below(20)]);
    // In the course of an answer, or afterwards if the odds were known already.
    const randoms = some.map((_, i) => (i === round % 4 ? -1 : one([rand(), rand(), 0, 1 - 2 ** -32])));
    const [expected, got] = models.map((model) => {
      const contexts = some.map((t) => model.read(t));
      const copies = [1, 0.5, 2];
      if (round % 3 === 0) model.next(contexts.slice(1), copies.slice(1), true);
      return model.draw(contexts, copies, { opts, randoms }).ids;
    });
    assert.deepEqual(got, expected, JSON.stringify({ opts, randoms }));
    got.forEach((id) => seen.add(id));
  }
  assert.ok(seen.size > 40, "many different characters");
});

test("threads may come late or never, and those that are there do their part", { skip }, async () => {
  const some = texts([30, 31, 32, 33, 34]);
  const ask = (model: Daughter) => {
    const contexts = some.map((t) => model.read(t));
    return model.next(contexts, [1, 1, 1, 1, 1], true).map((d, i) => content(d, contexts[i].size));
  };
  const expected = ask(freshModel(plain));
  const absent = freshModel((...args) => new Simd(...args, 3, () => {}));
  assert.deepEqual(ask(absent), expected, "nobody came");

  // Ask all the while three threads are starting, and then until each has done something.
  const posts: Post[] = [];
  const late = freshModel((...args) => new Simd(...args, 3, (post) => posts.push(post)));
  const { backend } = late;
  const deadline = performance.now() + 20_000;
  let tasks = (backend as Simd).tasks;
  for (let round = 0; tasks.some((n) => n === 0); round++) {
    if (posts.length && round % 3 === 0) spawn(posts.pop()!);
    // The same arithmetic again: a tree that remembers nothing, on the same threads.
    const again = freshModel(() => backend);
    assert.deepEqual(ask(again), expected, `round ${round}, tasks ${tasks}`);
    tasks = (backend as Simd).tasks;
    assert.ok(performance.now() < deadline, `some thread has done nothing: ${tasks}`);
    if (round % 10 === 9) await new Promise((resolve) => setTimeout(resolve, 1));
  }
});
