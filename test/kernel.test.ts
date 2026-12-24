/** The WebAssembly kernel has to give what the TypeScript gives, to the last bit. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createEngine } from "../src/engine/create.ts";
import { SOURCE_SHA256 } from "../src/engine/kernel.wasm.ts";
import { Plain } from "../src/engine/plain.ts";
import { generator } from "../src/engine/sampling.ts";
import { Simd } from "../src/engine/simd.ts";
import { files, freshModel, plain, simd, skip, vocab } from "./model.ts";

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

test("exp, log and entropy are those of Math", { skip }, () => {
  const { backend } = freshModel(simd);
  const same = (got: Float64Array, xs: Float64Array, f: (x: number) => number) =>
    got.forEach((y, i) => {
      if (!Object.is(y, f(xs[i]))) assert.fail(`${xs[i]}: ${y} instead of ${f(xs[i])}`);
    });
  const tiny = Number.MIN_VALUE;
  const exps = [0, -0, -Infinity, -tiny, -(2 ** -28), -0.3465735, -0.3465736, -1.0397207, -1.0397208, -708.4, -745.13, -745.14, -1e300];
  const logs = [0, tiny, 2 ** -1022, 1, 1 - 2 ** -53, 1 - 2 ** -20, Math.SQRT1_2, 0.5, 1 + 2 ** -52];
  for (let round = 0; round < 2000; round++) {
    // Odd lengths too: the last number then has no partner.
    const length = 1 + below(384);
    const x = Float64Array.from({ length }, (_, i) => exps[round + i] ?? -rand() * [1, 40, 760][i % 3]);
    same(backend.exp(x), x, Math.exp);
    const p = Float64Array.from({ length }, (_, i) =>
      logs[round + i] ?? [rand(), Math.exp(-745 * rand()), 1 - 2 ** (-53 * rand())][i % 3]
    );
    same(backend.log(p), p, Math.log);
    let h = 0;
    for (const x of p) if (x > 0) h -= x * Math.log2(x);
    assert.ok(Object.is(backend.entropyBits(p), h), "entropy");
  }
});

test("the kernel's odds are those of the TypeScript, to the last bit", { skip }, () => {
  const models = [freshModel(plain), freshModel(simd)];
  const texts = [1, 2, 3, 40, 63, 64, 65, 127, 128, 129, 200, 300].map((length) =>
    Array.from({ length }, () => below(vocab.length))
  );
  for (let round = 0; round < 12; round++) {
    // Copy settings and the number of texts vary, and so the size of the batches does.
    const some = texts.filter(() => rand() < 0.5);
    const copies = some.map(() => [0, 0.25, 1, 4][below(4)]);
    const [expected, got] = models.map((model) => model.next(some.map((t) => model.read(t)), copies));
    assert.deepEqual(got, expected);
    texts.forEach((t) => t.push(below(vocab.length)));
  }
});
