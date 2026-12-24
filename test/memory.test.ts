/** Sharing and forgetting may change how long an answer takes, never the answer. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context, Daughter } from "../src/engine/daughter.ts";
import { generator } from "../src/engine/sampling.ts";
import { freshModel, plain, simd, skip, vocab } from "./model.ts";

const rand = generator(2026);
const below = (n: number) => Math.floor(rand() * n);
const text = (length: number) => Array.from({ length }, () => below(vocab.length));

/** What a model that has never read anything else says about the same window. */
function alone(ctx: Context, copy: number) {
  const other = freshModel(simd).read(ctx.ids());
  return other.next(copy);
}

for (const [name, create] of Object.entries({ plain, simd }))
test(`answers do not depend on what was read before, or on how little fits in memory (${name})`, { skip }, () => {
  // 128 slots is a single full window: nearly everything is forgotten all the time.
  for (const slots of [128, 200, 700]) {
    let reads = 0;
    const model: Daughter = freshModel((...args) => {
      const backend = create(...args);
      const read = backend.read.bind(backend);
      backend.read = (count) => (reads++, read(count));
      return backend;
    }, slots);
    const open = [model.read(text(3)), model.read(text(126))];
    for (let move = 0; move < 60; move++) {
      const ctx = open[below(open.length)];
      if (rand() < 0.25 && open.length < 6) open.push(ctx.fork());
      else for (let n = below(6); n >= 0; n--) ctx.write(below(8));
      if (move % 5 > 0) continue;
      const some = open.filter(() => rand() < 0.7);
      const copies = some.map(() => [0, 0.25, 1, 4][below(4)]);
      model.next(some, copies).forEach((dist, i) => {
        assert.deepEqual(dist, alone(some[i], copies[i]), `move ${move} with ${slots} slots`);
      });
    }
    assert.ok(reads > 5, "something was read");
  }
});

test("a shared beginning is read once", { skip }, () => {
  const jobs: number[] = [];
  const model = freshModel((...args) => {
    const backend = plain(...args);
    const read = backend.read.bind(backend);
    backend.read = (count) => (jobs.push(count), read(count));
    return backend;
  });
  const start = text(40);
  const a = model.read(start);
  a.next();
  const b = a.fork();
  a.write(5);
  b.write(6);
  model.next([a, b, model.read([...start, 5])], [1, 1, 1]);
  assert.deepEqual(jobs, [40, 2]);
});
