import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { Translator } from "../src/fluent/model.ts";
import { GLOSSES } from "../src/lang/gloss.ts";

const file = readFileSync(new URL("../src/fluent/english.bin", import.meta.url));
const plain = gunzipSync(file);
const open = (bytes: Uint8Array) => new Translator(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
const translator = open(plain);

test("the translator is as light as the README says", () => {
  assert.ok(file.length < 175_000, `${file.length} bytes`);
});

test("lines of hers that the rules read badly", () => {
  const lines = JSON.parse(readFileSync(new URL("./fluent.json", import.meta.url), "utf8")) as [string, string][];
  // What the network said where it was trained. Other arithmetic may tip a close choice.
  const same = lines.filter(([zh, en]) => translator.translate(zh) === en).length;
  assert.ok(same >= lines.length * 0.98, `${same} of ${lines.length}`);
});

test("any line at all, of any length, gets some English", () => {
  let state = 7;
  const roll = (n: number) => (state = (state * 1103515245 + 12345) & 0x7fffffff) % n;
  const all = [...GLOSSES.map((g) => g.char), "，", "，", "。", "？", "龍", "A", " ", "~"];
  for (let n = 0; n < 150; n++) {
    const line = Array.from({ length: 1 + roll(n % 10 ? 20 : 130) }, () => all[roll(all.length)]).join("");
    const text = translator.translate(line);
    assert.doesNotMatch(text, /undefined|NaN|<|\p{Script=Han}/u, line);
    if (/[^\s~]/.test(line)) assert.match(text, /\S/, line);
  }
  assert.equal(translator.translate(""), "");
});

test("a damaged file is noticed", () => {
  assert.throws(() => open(plain.subarray(0, plain.length - 9)));
});
