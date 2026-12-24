/** Sharing and forgetting may change how long an answer takes, never the answer. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context, Daughter } from "../src/engine/daughter.ts";
import { generator } from "../src/engine/sampling.ts";
import { content, freshModel, gather, plain, simd, skip, team, vocab } from "./model.ts";

const rand = generator(2026);
const below = (n: number) => Math.floor(rand() * n);
const text = (length: number) => Array.from({ length }, () => below(vocab.length));

/** What a model that has never read anything else says about the same window. */
function alone(ctx: Context, copy: number) {
  const other = freshModel(simd).read(ctx.ids());
  return content(other.next(copy), ctx.size);
}

for (const [name, create] of Object.entries({ plain, simd, team }))
test(`answers do not depend on what was read before, or on how little fits in memory (${name})`, { skip }, async () => {
  // 128 slots is a single full window: nearly everything is forgotten all the time.
  for (const slots of [128, 200, 700]) {
    let reads = 0;
    const model: Daughter = await gather(freshModel((...args) => {
      const backend = create(...args);
      const answer = backend.answer.bind(backend);
      backend.answer = (count, ...rest) => ((reads += count), answer(count, ...rest));
      return backend;
    }, slots));
    const open = [model.read(text(3)), model.read(text(126))];
    for (let move = 0; move < 60; move++) {
      const ctx = open[below(open.length)];
      if (rand() < 0.25 && open.length < 6) open.push(ctx.fork());
      else for (let n = below(6); n >= 0; n--) ctx.write(below(8));
      if (move % 5 > 0) continue;
      const some = open.filter(() => rand() < 0.7);
      const copies = some.map(() => [0, 0.25, 1, 4][below(4)]);
      model.next(some, copies).forEach((dist, i) => {
        assert.deepEqual(content(dist, some[i].size), alone(some[i], copies[i]), `move ${move} with ${slots} slots`);
      });
    }
    assert.ok(reads > 100, "much was read");
  }
});

test("a shared beginning is read once", { skip }, () => {
  const jobs: number[] = [];
  const model = freshModel((...args) => {
    const backend = plain(...args);
    const answer = backend.answer.bind(backend);
    backend.answer = (count, ...rest) => (jobs.push(count), answer(count, ...rest));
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

test("odds are remembered until their memory is needed, and never mixed up", { skip }, () => {
  let answers = 0;
  // Room for 128 answers.
  const model = freshModel((...args) => {
    const backend = simd(...args);
    const answer = backend.answer.bind(backend);
    backend.answer = (...all) => (answers++, answer(...all));
    return backend;
  }, 128);
  const [a, b] = [model.read([5]), model.read([6])];
  const expected = [a, b].map((ctx) => alone(ctx, 1));
  const both = () => model.next([a, b], [1, 1]).map((dist) => content(dist, 1));
  assert.deepEqual(both(), expected);
  assert.deepEqual(both(), expected);
  assert.equal(answers, 2, "the second time from memory");
  // One more than fits: the last takes the place of a's.
  for (let n = 1; n <= 127; n++) b.next(n / 1000);
  assert.equal(answers, 2 + 127);
  // And to answer a again, b's has to go, although it is wanted in the same breath.
  assert.deepEqual(both(), expected);
  assert.equal(answers, 2 + 127 + 2);
});

test("each of the kernel's answers has a place of its own", { skip }, async () => {
  const start = text(9);
  const [expected, got] = (await Promise.all([simd, team].map((create) => gather(freshModel(create))))).map((model) => {
    const ctx = model.read(start);
    // Five times 480 answers. There is room for 2048, so the first ones make way.
    const dists = Array.from({ length: 5 }, (_, round) => {
      const copies = Array.from({ length: 480 }, (_, n) => (round * 480 + n) / 1000);
      return model.next(copies.map(() => ctx), copies);
    }).flat();
    assert.ok(dists[0].gone && !dists[480].gone);
    return dists.slice(480).map((dist) => JSON.stringify(content(dist, ctx.size)));
  });
  assert.equal(new Set(expected).size, expected.length);
  // Not deepEqual on all of it: describing the difference would take more memory than there is.
  assert.equal(got.findIndex((answer, n) => answer !== expected[n]), -1, "the first that is wrong");
});
