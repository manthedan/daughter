/**
 * Her lines, as somebody singing with her would get them, with how often each came.
 *   node scripts/translator/lines.ts <seed> <seconds> <out.jsonl>
 * Needs the saved model (npm run model). Rows are [line, times shown, times tried].
 */
import { readFileSync, writeFileSync } from "node:fs";
import { collect, pickAnswers, samplerFor, TRIES, type Answer } from "../../src/duet/manner.ts";
import { createEngine } from "../../src/engine/create.ts";
import { readText } from "../../src/lang/english.ts";
import { SAYABLE } from "../../src/lang/phrases.ts";

const [seed, seconds] = process.argv.slice(2, 4).map(Number);
const out = process.argv[4];
const model = (name: string) => {
  const { buffer, byteOffset, byteLength } = readFileSync(new URL(`../../public/model/${name}`, import.meta.url));
  return buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer;
};
const engine = await createEngine(model("config.json"), model("model.safetensors"));

let state = seed * 7919 + 13;
const roll = () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const one = <T>(all: readonly T[]) => all[Math.floor(roll() * all.length)];
for (let i = 0; i < 20; i++) roll();

const lines = new Map<string, [shown: number, tried: number]>();
const add = (text: string, which: 0 | 1) => {
  for (const { zh } of readText(text)) {
    const line = zh.replace(/[~\s]/g, "");
    if (!/\p{Script=Han}/u.test(line)) continue;
    if (!lines.has(line)) lines.set(line, [0, 0]);
    lines.get(line)![which]++;
  }
};

const end = Date.now() + seconds * 1000;
for (let poem = 1; Date.now() < end; poem++) {
  const manner = {
    wander: roll() < 0.6 ? 1.15 : 0.7 + roll() * 0.8,
    echo: roll() < 0.7 ? 1 : one([0, 0.25, 0.5, 2]),
    breath: roll() < 0.8 ? ("short" as const) : ("middling" as const),
  };
  let text = "";
  for (let turn = 0, turns = 3 + Math.floor(roll() * 12); turn < turns; turn++) {
    if (roll() < 0.55) text += one(SAYABLE).zh;
    const tries: Answer[] = Array.from({ length: TRIES }, () => ({ text: "", tokens: [] }));
    await engine.generate(
      { prompt: text, startPoem: true, n: TRIES, race: false, seed: seed * 1e6 + poem * 97 + turn, sampler: samplerFor(manner) },
      (step) => collect(tries, [step]),
      async () => {}
    );
    for (const { text } of tries) add(text, 1);
    const shown = pickAnswers(tries, text);
    for (const { text } of shown) add(text, 0);
    text += one(shown).text;
  }
}
writeFileSync(out, [...lines].map(([line, n]) => JSON.stringify([line, ...n])).join("\n") + "\n");
process.exit(0); // the engine's threads would keep it alive
