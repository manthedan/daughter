import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fitToVocabulary } from "../src/lang/fit.ts";
import { GLOSSES, searchGlosses } from "../src/lang/gloss.ts";

const found = (q: string) => searchGlosses(q).map((g) => g.char);

test("every character has an entry, in the model's own order", (t) => {
  let vocab: string[];
  try {
    vocab = JSON.parse(readFileSync(new URL("../public/model/config.json", import.meta.url), "utf8")).vocab;
  } catch {
    return t.skip("no local model; run npm run model");
  }
  assert.deepEqual(GLOSSES.map((g) => g.char), vocab);
});

test("search finds characters by meaning, by reading and by themselves", () => {
  assert.equal(found("moon")[0], "月");
  assert.equal(found("yuè")[0], "月");
  assert.ok(found("yue").includes("越"));
  assert.ok(found("nü").includes("女"));
  assert.ok(found("nv").includes("女"));
  assert.equal(found("花")[0], "花");
  assert.deepEqual(found("zzzz"), []);
  assert.ok(!found("").includes("＊"));
});

test("text is brought into the vocabulary where possible", () => {
  assert.deepEqual(fitToVocabulary("我爱你."), {
    text: "我愛你。",
    swaps: [{ from: "爱", to: "愛" }, { from: ".", to: "。" }],
    unknown: [],
  });
  assert.deepEqual(fitToVocabulary("月\r\n龍hi"), { text: "月\n龍hi", swaps: [], unknown: ["龍", "h", "i"] });
  // Characters that are known in their own right are never swapped.
  assert.equal(fitToVocabulary("里裏裡～").text, "里裏裡~");
  assert.deepEqual(fitToVocabulary("＊").unknown, ["＊"]);
});
