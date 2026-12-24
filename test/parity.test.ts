/**
 * Compares this engine with the JavaScript on OpenAI's sampler page.
 * Needs that page on disk: DAUGHTER_PAGE=/path/to/index.html npm test
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { Daughter } from "../src/engine/daughter.ts";
import { Engine } from "../src/engine/ops.ts";
import { parseSafetensors } from "../src/engine/safetensors.ts";
import { DEFAULT_SAMPLER } from "../src/types.ts";
import { loadReference } from "./reference.ts";

const page = process.env.DAUGHTER_PAGE;
const dir = new URL("../public/model/", import.meta.url);

test("matches the published engine", { skip: !page || !existsSync(page) }, async (t) => {
  const ref = loadReference(page!);
  const { config, vocab } = JSON.parse(readFileSync(new URL("config.json", dir), "utf8"));
  const file = readFileSync(new URL("model.safetensors", dir));
  const model = new Daughter(
    parseSafetensors(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer),
    config,
    vocab
  );

  await t.test("same vocabulary", () => assert.deepEqual(vocab, ref.chars));

  await t.test("same log-probabilities, also past 128 characters", () => {
    const rand = ref.generator(7);
    let worst = 0;
    let positions = 0;
    for (let trial = 0; trial < 8; trial++) {
      const ids = [0, ...Array.from({ length: 330 }, () => Math.floor(rand() * vocab.length))];
      const theirs = ref.context();
      const ours = model.read(ids.slice(0, 1));
      ids.forEach((id, n) => {
        theirs.write(vocab[id]);
        if (n > 0) ours.write(id);
        const a = theirs.logProbs();
        const b = ours.next(1).p;
        for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - Math.log(b[i])));
        positions++;
      });
    }
    t.diagnostic(`${positions} positions, largest log-probability difference ${worst.toExponential(1)}`);
    assert.ok(worst < 1e-5, `worst difference ${worst}`);
  });

  await t.test("jumping straight to the visible window changes nothing", () => {
    const rand = ref.generator(11);
    for (const length of [1, 64, 127, 128, 129, 192, 193, 256, 257, 700]) {
      const ids = Array.from({ length }, () => Math.floor(rand() * vocab.length));
      const slow = model.read(ids.slice(0, 1));
      for (const id of ids.slice(1)) slow.write(id);
      const fast = model.read(ids);
      assert.equal(fast.origin, slow.origin, `origin at ${length}`);
      assert.equal(fast.size, slow.size, `size at ${length}`);
      assert.deepEqual(fast.next(1).p, slow.next(1).p, `odds at ${length}`);
    }
  });

  await t.test("the same seed writes the same poem", async () => {
    const engine = new Engine(model);
    for (const [prompt, seed] of [["今夜的月", 0], ["花兒", 12345], ["", 99]] as const) {
      const theirs = [0, 1, 2].map((i) => {
        const rand = ref.generator(seed + i);
        const ctx = ref.context();
        ctx.write("~" + prompt);
        let text = "";
        for (let n = 0; n < 200; n++) {
          const ch = vocab[ref.sample(ctx.logProbs(), 0.85, rand)];
          text += ch;
          ctx.write(ch);
        }
        return text;
      });
      const ours = ["", "", ""];
      await engine.generate(
        {
          prompt,
          startPoem: true,
          sampler: { ...DEFAULT_SAMPLER, maxTokens: 200, stopMode: "exact" },
          n: 3,
          race: false,
          seed,
        },
        (items) => {
          for (const it of items) ours[it.branchIndex] += it.span?.text ?? "";
        },
        async () => {}
      );
      assert.deepEqual(ours, theirs);
    }
  });
});
