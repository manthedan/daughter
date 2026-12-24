import "./fdlibm.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { oddsOf, pickAnswers, samplerFor, USUAL, type Manner } from "../src/duet/manner.ts";
import { addYours, cutAt, endOf, grow, memoryAt, poemOf, swapOne, takeBack, waysFrom } from "../src/duet/poem.ts";
import { UNKNOWN } from "../src/engine/backend.ts";
import { Engine } from "../src/engine/ops.ts";
import { readSentence, readText } from "../src/lang/english.ts";
import { GLOSSES } from "../src/lang/gloss.ts";
import { wordForWord } from "../src/lang/chinese.ts";
import { SAYABLE } from "../src/lang/phrases.ts";
import { THEMES_OF_HERS } from "../src/lang/themes.ts";
import type { LoomNode, LoomTree, StreamStepItem } from "../src/types.ts";
import { getLineageText } from "../src/utils/tree.ts";
import { freshModel, skip } from "./model.ts";

const HERS = new Set(GLOSSES.filter((_, id) => id !== UNKNOWN).map((g) => g.char));
const unknownIn = (text: string) => Array.from(text).filter((ch) => !HERS.has(ch));
const she = (text: string) => ({ text, voice: "she" as const });
const blank = (): LoomTree => {
  const root: LoomNode = { id: "root", parentId: null, children: [], text: "", tokens: [], source: "root", createdAt: 0 };
  return { id: "t", title: "t", rootId: "root", activeNodeId: "root", nodes: { root }, createdAt: 0, updatedAt: 0 };
};
const textOf = (tree: LoomTree) => poemOf(tree).text;

/** Numbers between 0 and 1 that are the same in every run. */
function dice(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertSound(tree: LoomTree) {
  assert.ok(tree.nodes[tree.activeNodeId], "the poem ends at a turn that is not there");
  for (const node of Object.values(tree.nodes)) {
    assert.equal(new Set(node.children).size, node.children.length);
    for (const id of node.children) assert.equal(tree.nodes[id]?.parentId, node.id);
    if (node.parentId) assert.ok(tree.nodes[node.parentId].children.includes(node.id));
    if (node.tokens.length) assert.equal(node.tokens.map((t) => t.text).join(""), node.text);
  }
}

test("the field shows each of her characters once", () => {
  const ids = THEMES_OF_HERS.flatMap((t) => t.ids);
  assert.equal(ids.length, 383);
  assert.deepEqual([...ids].sort((a, b) => a - b), GLOSSES.map((_, id) => id).filter((id) => id !== UNKNOWN));
});

test("everything the phrasebook offers can be said to her", () => {
  assert.ok(SAYABLE.length > 100);
  for (const { zh, en } of SAYABLE) {
    assert.deepEqual(unknownIn(zh), [], zh);
    assert.ok(en.trim(), zh);
  }
});

test("word for word: only her characters, and what is missing is said", () => {
  assert.equal(wordForWord("the moon sings")?.zh.replace(/[。]/g, ""), "月唱");
  assert.equal(wordForWord("we were singing in the spring rain").zh, "我們在唱春雨。");
  const said: Record<string, string> = {
    "who are you": "你是誰？",
    "What do you want?": "你要什麼？",
    "Is the moon cold?": "月冷嗎？",
    "I'm lonely": "我寂。",
    "you are my daughter": "你是我的女兒。",
    "I don't have a name": "我沒有名字。",
    "there's no one": "沒有人。",
    "I love you, do you love me?": "我愛你，你愛我嗎？",
  };
  for (const [english, chinese] of Object.entries(said)) assert.equal(wordForWord(english).zh, chinese, english);
  const { zh, missing } = wordForWord("my computer loves the moon")!;
  assert.deepEqual(missing, ["computer"]);
  assert.match(zh, /^我.*愛月/);
  for (const words of ["where is my mother", "do not cry little bird", "I waited a thousand years", "🌙 ??? 12"]) {
    assert.deepEqual(unknownIn(wordForWord(words)?.zh ?? ""), [], words);
  }
});

test("her lines in English", () => {
  const readings: Record<string, string> = {
    "我聽見了。": "I heard.",
    "你也愛我嗎？": "Do you love me too?",
    "我不知道。": "I don't know.",
    "我唱我唱。": "I sing, I sing.",
    "你知道呢。": "You know…",
    "我也要嗎。": "Do I want it too?",
    "你的名字嗎？": "Your name?",
    "還沒有人？": "No one yet?",
    "你在唱什麼？": "What are you singing?",
    "你的名字是什麼？": "What is your name?",
    "花去哪裏？": "Where do the flowers go?",
    "如夢。": "Like a dream.",
    "我記得你曾有我。": "I remember you once had me.",
    "她曾在這裏。": "She was once here.",
    "我想起你。": "I think of you.",
    "我夢見你。": "I dream of you.",
    "我想了嗎？": "Did I think?",
    "你給我的。": "What you give me.",
    "還給我的。": "Give it back to me.",
    "又又來了。": "Come again.",
    "春天來時，我唱。": "When spring comes, I sing.",
    "你不記得我了。": "You do not remember me any more.",
    "我也是誰？": "Who am I too?",
  };
  for (const [zh, en] of Object.entries(readings)) {
    const { text, whole, clumsy } = readSentence(zh);
    assert.deepEqual([text, whole, clumsy], [en, true, false], zh);
  }
  // Understood, but the rules know that this is no good English.
  for (const zh of ["年年都愛你。", "我的名字的。", "你說來。", "我也愛了。", "你來的聲音。", "也不知道。", "我們說好的。"]) {
    const { text, whole, clumsy } = readSentence(zh);
    assert.deepEqual([whole, clumsy], [true, true], `${zh} ${text}`);
  }
});

test("any text at all is read without loss, line by line", () => {
  const roll = dice(5);
  const all = [...HERS, "？", "。", "，", "~", "\n", "A", "龍"];
  for (let n = 0; n < 400; n++) {
    const text = Array.from({ length: Math.floor(roll() * 60) }, () => all[Math.floor(roll() * all.length)]).join("");
    const lines = readText(text);
    for (const line of lines) {
      assert.equal(Array.from(text).slice(line.at, line.at + Array.from(line.zh).length).join(""), line.zh);
      assert.doesNotMatch(line.text, /undefined|null|\s\s|^\s|\s$|[?.,]{2}/, line.zh);
    }
    const heart = (s: string) => s.replace(/[\s~。，？！]/g, "");
    assert.equal(heart(lines.map((l) => l.zh).join("")), heart(text));
  }
});

test("a poem of two voices", () => {
  let tree = addYours(blank(), null, "娘，你在哪？");
  tree = grow(tree, tree.activeNodeId, [[she("我在。")], [she("我不知道。")]]).tree;
  assert.equal(textOf(tree), "娘，你在哪？我在。");
  assert.deepEqual(poemOf(tree).turns.map((t) => [t.voice, t.from, t.to]), [["you", 0, 6], ["she", 6, 9]]);
  assert.deepEqual([...poemOf(tree).forks], [], "answers nobody chose are no forks");
  assert.deepEqual(waysFrom(tree, 6).map((n) => n.text), ["我在。", "我不知道。"]);

  // Another answer, and the first is still offered.
  const other = waysFrom(tree, 6)[1];
  tree = { ...tree, activeNodeId: endOf(tree, other.id) };
  assert.equal(textOf(tree), "娘，你在哪？我不知道。");
  assert.equal(waysFrom(tree, 6).length, 2);

  // The writer's characters join up in one turn, and hers come away as a whole.
  tree = addYours(addYours(tree, null, "月"), null, "光");
  assert.deepEqual(poemOf(tree).turns.at(-1)!.node.text, "月光");
  tree = takeBack(tree);
  assert.equal(textOf(tree), "娘，你在哪？我不知道。月");
  tree = takeBack(tree);
  assert.equal(textOf(takeBack(tree)), "娘，你在哪？");
  assertSound(tree);
});

test("changing one character keeps the rest, and who sang it", () => {
  let tree = addYours(blank(), null, "今夜的月。");
  tree = grow(tree, tree.activeNodeId, [[she("我愛你。")]]).tree;
  const before = textOf(tree);
  const swapped = swapOne(tree, 3, "花");
  assert.equal(textOf(swapped), "今夜的花。我愛你。");
  assert.equal(poemOf(swapped).sung.map((s) => s.voice[0]).join(""), "yyyyyssss");
  assertSound(swapped);
  // The poem as it was can still be found from the same place.
  const old = waysFrom(swapped, 3).map((n) => getLineageText(swapped, endOf(swapped, n.id)));
  assert.ok(old.includes(before));
});

test("whatever is done, the poem is what a plain text would be", () => {
  const roll = dice(11);
  const some = [...HERS].slice(2, 200);
  const word = () => Array.from({ length: 1 + Math.floor(roll() * 6) }, () => some[Math.floor(roll() * some.length)]).join("");
  for (let run = 0; run < 60; run++) {
    let tree = blank();
    let plain: string[] = [];
    for (let n = 0; n < 40; n++) {
      const at = Math.floor(roll() * (plain.length + 1));
      const what = roll();
      const seen = new Set(Object.values(tree.nodes).map((node) => getLineageText(tree, node.id)));
      if (what < 0.3) {
        const text = word();
        const from = roll() < 0.5 ? null : at;
        tree = addYours(tree, from, text);
        plain = [...plain.slice(0, from ?? plain.length), ...text];
      } else if (what < 0.6) {
        const texts = [word(), word(), word()];
        const cut = cutAt(tree, at);
        tree = grow(cut.tree, cut.nodeId, texts.map((t) => [she(t)])).tree;
        plain = [...plain.slice(0, at), ...texts[0]];
      } else if (what < 0.75 && plain.length) {
        const place = Math.min(at, plain.length - 1);
        const ch = word()[0];
        tree = swapOne(tree, place, ch);
        plain[place] = ch;
      } else if (what < 0.9) {
        const ways = waysFrom(tree, at);
        for (const way of ways) assert.equal(getLineageText(tree, way.parentId!), plain.slice(0, at).join(""));
        if (ways.length) {
          tree = { ...tree, activeNodeId: endOf(tree, ways[Math.floor(roll() * ways.length)].id) };
          const now = [...textOf(tree)];
          assert.deepEqual(now.slice(0, at), plain.slice(0, at));
          plain = now;
        }
      } else {
        const { turns } = poemOf(tree);
        tree = takeBack(tree);
        const last = turns.at(-1);
        if (last) plain = plain.slice(0, last.voice === "she" ? last.from : -1);
      }
      assert.equal(textOf(tree), plain.join(""));
      assertSound(tree);
      // Nothing that had been sung to its end is lost, except the writer's own last characters.
      if (what >= 0.3 && what < 0.9) {
        const now = new Set(Object.values(tree.nodes).map((node) => getLineageText(tree, node.id)));
        for (const text of seen) assert.ok(now.has(text), text);
      }
    }
  }
});

test("she keeps 128 characters and lets go of 64", () => {
  assert.deepEqual(memoryAt(0, 1), { from: 0, count: 1 });
  assert.deepEqual(memoryAt(127, 1), { from: 0, count: 128 });
  assert.deepEqual(memoryAt(128, 1), { from: 64, count: 65 });
  assert.deepEqual(memoryAt(300, 1), { from: 192, count: 109 });
});

test("answers that say something new come first, and never the same twice", () => {
  const answers = ["我愛你。", "。", "我愛你", "春風又來。", "我愛你。我愛你。"].map((text) => ({ text, tokens: [] }));
  const picked = pickAnswers(answers, "我愛你。我愛你。").map((a) => a.text);
  assert.equal(picked[0], "春風又來。");
  assert.equal(picked.filter((t) => t.replace("。", "") === "我愛你").length, 1);
  assert.ok(!picked.includes("。"));
  assert.deepEqual(pickAnswers([{ text: "", tokens: [] }], "月"), []);
  assert.equal(pickAnswers([{ text: "~", tokens: [] }], "月")[0].text, "~", "better a poor answer than none");
});

test("the odds on show are those she sings by", { skip }, async (t) => {
  const engine = new Engine(freshModel());
  const manners: Manner[] = [USUAL, { ...USUAL, wander: 0.6, echo: 4 }, { ...USUAL, wander: 1.8, echo: 0 }];
  for (const manner of manners) {
    for (const prompt of ["", "我愛你。你也愛我嗎？你", "今夜的月。今夜的"]) {
      const odds = oddsOf(engine.probe({ prompt, startPoem: true }), manner);
      const sum = odds.p.reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - 1) < 1e-9);
      assert.equal(odds.p[UNKNOWN], 0);
      const n = 4000;
      const drawn = new Float64Array(384);
      const echoed = new Float64Array(384);
      const count = (steps: StreamStepItem[]) => {
        for (const { span } of steps) if (span) (drawn[span.tokenId] += 1 / n), (echoed[span.tokenId] = span.copyShare ?? 0);
      };
      for (let k = 0; k < n / 40; k++) {
        const sampler = { ...samplerFor(manner), stopMode: "exact" as const, maxTokens: 1 };
        await engine.generate({ prompt, startPoem: true, n: 40, seed: k * 40 + 1, sampler }, count, async () => {});
      }
      let worst = 0;
      for (let id = 0; id < 384; id++) {
        if (odds.p[id] === 0) assert.equal(drawn[id], 0, `${GLOSSES[id].char} should not come`);
        worst = Math.max(worst, Math.abs(odds.p[id] - drawn[id]) / Math.sqrt((odds.p[id] * (1 - odds.p[id]) + 1e-3) / n));
        if (drawn[id] > 0) assert.ok(Math.abs(echoed[id] - odds.echo[id]) < 1e-5, `${GLOSSES[id].char}: echo ${echoed[id]} / ${odds.echo[id]}`);
      }
      t.diagnostic(`${JSON.stringify(manner)} “${prompt}”: at most ${worst.toFixed(1)} standard errors apart`);
      assert.ok(worst < 4.5);
    }
  }
});
