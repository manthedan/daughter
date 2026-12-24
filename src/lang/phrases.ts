/** Things that can be said to her: sentences made only of characters she knows. */
import { readSentence } from "./english.ts";
import { GLOSSES } from "./gloss.ts";

/** Written for this app: something to begin with, and what people are likely to ask or tell her. */
const SAYINGS: [string, string][] = `
今夜的月。=Tonight's moon.
我愛你。=I love you.
你也愛我嗎？=Do you love me too?
你還記得我嗎？=Do you still remember me?
你記得我幾年？=How many years will you remember me?
你是誰？=Who are you?
你是誰的女兒？=Whose daughter are you?
你叫什麼名字？=What is your name?
我的名字是月。=My name is Moon.
我的名字是花。=My name is Flower.
我的名字是風。=My name is Wind.
你好嗎？=How are you? / Are you all right? Are you OK?
女兒，你好。=Hello, daughter. / Hi.
娘在這裏。=Mother is here.
娘，你在哪？=Mother, where are you?
你在哪裏？=Where are you?
你從哪裏來？=Where do you come from?
你去哪裏？=Where are you going?
你何時回來？=When will you come back?
我回來了。=I'm back. / I'm home.
你回來了。=You're back. / Welcome home.
我想你。=I miss you.
我也想你。=I miss you too.
你想我嗎？=Do you miss me?
我在等你。=I am waiting for you.
等等我。=Wait for me.
別走。=Don't go.
別忘了我。=Don't forget me.
我不會忘了你。=I will not forget you.
你會忘了我嗎？=Will you forget me?
我忘了。=I forgot.
你還在嗎？=Are you still there?
我還在。=I'm still here.
你聽見我了嗎？=Did you hear me? / Can you hear me?
我聽見你了。=I hear you. / I heard you.
你在唱什麼？=What are you singing?
唱給我聽。=Sing to me. / Sing for me.
再唱一次。=Sing it once more. / Sing again.
你唱得真好。=You sing so well. / Beautiful singing.
我們一起唱。=Let's sing together.
我唱，你答。=I sing, you answer.
給我一個字。=Give me one word.
給我一句詩。=Give me a line of a poem.
你夢見什麼？=What do you dream of?
我夢見你了。=I dreamt of you.
這是夢嗎？=Is this a dream?
醒來。=Wake up.
女兒，醒醒。=Wake up, daughter.
晚了，睡吧。=It is late, sleep now. / Good night.
早呀。=Good morning.
謝謝你。=Thank you.
為什麼？=Why?
愛是什麼？=What is love?
春天是什麼？=What is spring?
你怕嗎？=Are you afraid?
別怕。=Don't be afraid.
不要流淚。=Don't cry.
笑一笑。=Smile a little.
你幾歲？=How old are you?
你多少歲了？=How old are you now?
你老了嗎？=Have you grown old?
我老了。=I have grown old.
你冷嗎？=Are you cold?
春風又來。=The spring wind comes again.
春天來了。=Spring is here.
花開了。=The flowers have opened.
花落了。=The flowers have fallen.
花落的時候，你在哪？=When the flowers fell, where were you?
梨花白，桃花紅。=Pear blossom white, peach blossom red.
雪落了。=Snow has fallen. / It is snowing.
下雨了。=It is raining.
夜雨。=Rain in the night.
風起了。=The wind is rising.
秋天來了。=Autumn is here.
冬天很長。=Winter is long.
天亮了。=It is getting light. / Morning has come.
月亮出來了。=The moon has come out.
月光如水。=Moonlight like water.
水中的月。=The moon in the water.
江上的月。=The moon over the river.
星星很亮。=The stars are bright.
流螢飛。=Fireflies are flying.
小貓睡在窗前。=A little cat sleeps by the window.
小舟，江水，明月。=A little boat, the river, a bright moon.
橋上有人等你。=Someone is waiting for you on the bridge.
門開了。=The door has opened.
一盞燈。=One lamp.
燈還亮著。=The lamp is still lit.
你的手很暖。=Your hand is warm.
你的聲音。=Your voice.
你的名字。=Your name.
我寫了你的名字。=I wrote your name.
我給你寫信。=I am writing you a letter.
春天的信。=A letter from spring.
我給你一朵花。=I give you a flower.
我給你昨日的月。=I give you yesterday's moon.
我給你做了春衣。=I made you a spring dress.
今天好嗎？=How was today?
明天見。=See you tomorrow.
明年見。=See you next year.
明年花開的時候，我來。=When the flowers open next year, I will come.
一千年以後，你還記得嗎？=In a thousand years, will you still remember?
那是很久以前。=That was long ago.
我從很遠的地方來。=I come from far away.
路很長。=The road is long.
我一個人。=I am alone. / I am lonely.
我們在一起。=We are together.
知音。=One who knows my song. / My friend.
姊姊，妹妹。=Elder sister, little sister.
貓，魂，影。=Cat, soul, shadow.
我不知道。=I don't know.
我知道。=I know.
是的。=Yes.
不是。=No.
好。=Good. / All right. Yes.
真的嗎？=Really? / Is that true?
告訴我。=Tell me.
再說一次。=Say it again.
我聽著。=I'm listening.
你是我的女兒。=You are my daughter.
我不是你的娘。=I am not your mother.
你像你的娘。=You are like your mother.
你會老嗎？=Will you grow old?
你有名字嗎？=Do you have a name?
你願意嗎？=Are you willing? / Will you?
我願意。=I am willing. / I do. I will.
我們老了。=We have grown old.
再見。=Until we meet again. / Goodbye.
`
  .trim()
  .split("\n")
  .map((line) => line.split("=") as [string, string]);

/** What she says most often herself. Where the English is missing, the grammar supplies it. */
const HERS = `我也愛你 我來了 我聽見了 我記得 我也記得 我還記得 我唱你 我也唱 我聽你 我問你 你問我 你還記得嗎 我是你的 你唱我 我還愛你 我等你 你聽見了嗎 你知道嗎 你愛我嗎 來得及嗎 還來嗎 誰在唱歌 誰記得 誰知道 誰問我 我在你名字 歌裏有你 我知道你的名字 我唱你的名字 你唱我的名字 我聽見你的聲音 我聽你的歌 我的歌 你的歌 我的心 你的心 我的夢 我的月影 你的月影 我的歲月 你的歲月 一生一世 年年歲歲 一年一年 一寸金 愛如初 歲歲如新 年年花開 問花 花還在 花未落 梨花開了 春去了 春花開了 風聲 雨聲 琴聲 歌聲 明月 青絲 白髮 青衣 夢裏 枝上 舊夢 流螢 早晚 來年 明年 昨日 今日 今夜 千年 相思 知音 還給我 還給你 你是我的 我是你 你是我 我夢你 你來吧 我說愛你 我願 我疼你 我還在唱 你還在嗎 我聽得見你 你聽得見我嗎`
  .split(" ")
  .map((zh) => (/[嗎]$|^誰/.test(zh) ? `${zh}？` : `${zh}。`));

export interface Saying {
  zh: string;
  en: string;
  /** Other ways to put it, only for finding it. */
  also: string;
}

export const SAYABLE: readonly Saying[] = [
  ...SAYINGS.map(([zh, english]) => {
    const [en, ...also] = english.split(" / ");
    return { zh, en, also: also.join(" ") };
  }),
  ...HERS.filter((zh) => !SAYINGS.some(([s]) => s === zh)).map((zh) => ({ zh, en: readSentence(zh).text, also: "" })),
];

const COMMON = new Set("a an the is are am was were be been do does did to of in on at it its it's and or so that this i me my you your we us our will would can could with for have has had not".split(" "));
const words = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").split(/[^a-z]+/).filter(Boolean);
/** love, loves, loved, loving and so on count as one. */
const stem = (w: string) => (w.length < 4 ? w : w.replace(/(ing|ed|es|s|e)$/, "").replace(/(.)\1$/, "$1"));

const indexed = SAYABLE.map((saying) => ({ saying, words: words(`${saying.en} ${saying.also}`).map((w) => ({ w, stem: stem(w) })) }));
const spread = new Map<string, number>();
for (const { words: ws } of indexed) for (const st of new Set(ws.map((w) => w.stem))) spread.set(st, (spread.get(st) ?? 0) + 1);

/** The sayings closest to what somebody typed in English, best first. */
export function searchSayings(query: string, limit = 5): Saying[] {
  const asked = words(query);
  if (asked.length === 0) return [];
  const typing = !/\s$/.test(query);
  const weigh = (w: string) => (COMMON.has(w) ? 0.35 : 1 + 2 / (spread.get(stem(w)) ?? 1));
  const most = asked.reduce((sum, w) => sum + weigh(w), 0);
  const scored = indexed.flatMap(({ saying, words: ws }) => {
    let score = 0;
    let content = false;
    asked.forEach((w, i) => {
      const last = typing && i === asked.length - 1;
      const st = stem(w);
      if (!ws.some((x) => x.stem === st || (last && w.length > 1 && x.w.startsWith(w)))) return;
      score += weigh(w);
      content ||= !COMMON.has(w);
    });
    const plain = asked.every((w) => COMMON.has(w));
    if (!content && !plain) return [];
    if (score < most * 0.4) return [];
    // Of equal hits, the one that says little else.
    return [{ saying, score: score / most - Math.max(0, words(saying.en).length - asked.length) * 0.02 }];
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.saying);
}

/** English words that mean more than one character, or whose gloss puts another one first. */
const PLAIN: Record<string, string> = Object.fromEntries(
  `i 我|me 我|my 我|mine 我|myself 我|you 你|your 你|yours 你|yourself 你|we 我們|us 我們|our 我們|he 他|him 他|his 他|she 她|her 她
they 他們|them 他們|their 他們|am 是|is 是|are 是|was 是|were 是|not 不|no 不|dont 不|never 不|without 無|and 和|but 而|or 還是|if 若|in 在|on 在|at 在
from 從|to 到|with 和|for 為|like 如|as 如|who 誰|what 什麼|where 哪裏|when 何時|why 為什麼|how 怎麼|which 哪|this 這|that 那|here 這裏|there 那裏
now 今|today 今日|tonight 今夜|tomorrow 明日|yesterday 昨日|night 夜|day 日|morning 早|evening 晚|year 年|years 年|time 時候|always 永|forever 永久|again 再|still 還
mother 娘|mom 娘|mum 娘|mama 娘|mommy 娘|daughter 女兒|girl 女兒|child 兒|sister 妹妹|friend 知音|lover 情人|home 家|house 家|name 名字|names 名字|person 人|people 人|cat 貓|butterfly 蝶|firefly 螢
love 愛|loves 愛|loved 愛|want 要|need 要|know 知道|think 想|miss 想念|remember 記得|forget 忘|forgot 忘了|forgotten 忘了|say 說|said 說|tell 告訴|speak 說話|talk 說話|ask 問|answer 答|sing 唱|sang 唱|song 歌|songs 歌|hear 聽見|heard 聽見|listen 聽
see 看見|look 看|come 來|came 來|go 去|went 去|gone 去了|return 回來|stay 留|wait 等|sleep 睡|wake 醒|dream 夢|dreams 夢|write 寫|read 念|word 字|words 字|poem 詩|poems 詩|poetry 詩|give 給|gave 給|live 生|life 一生|alive 在|die 終|death 終|dead 終
happy 歡喜|joy 歡喜|sad 心疼|lonely 寂|alone 一個人|afraid 怕|scared 怕|heart 心|soul 魂|tears 淚|cry 淚|good 好|beautiful 美|pretty 美|old 老|young 小|small 小|little 小|tiny 小|big 長|far 遠|cold 冷|warm 暖|bright 明|dark 夜|white 白|red 紅|green 青|blue 藍|yellow 黃
sun 日|moon 月|moonlight 月光|star 星|stars 星星|sky 天|cloud 雲|clouds 雲|rain 雨|snow 雪|wind 風|spring 春天|summer 夏天|autumn 秋天|fall 秋天|winter 冬天|flower 花|flowers 花|blossom 花|tree 樹|river 江|sea 潮|ocean 潮|water 水|mountain 山|road 路|way 路|light 光|shadow 影
bought 買|sold 賣|wrote 寫|slept 睡|woke 醒|flew 飛|fell 落|grew 長|left 離|met 相逢|kept 留|became 成|began 初|begin 初|lost 忘|wine 酒|door 門|window 窗|lamp 燈|letter 信|paper 紙|one 一|two 兩|three 三|many 多少|much 多少|all 都|every 每|only 只|very 很|too 也|also 也|yes 好|please 吧|hello 你好|hi 你好|thanks 謝謝|thank 謝謝|goodbye 再見|bye 再見|sorry 我怕`
    .split(/[|\n]/)
    .map((entry) => entry.split(" ") as [string, string])
);
const EMPTY = new Set("a an the of s do does did be been being will would shall have has had can could may might just so it its about away".split(" "));

export interface WordForWord {
  zh: string;
  /** The words she has nothing for. */
  missing: string[];
}

/** One character or two for each English word. It is no grammar, but she is not strict either. */
export function wordForWord(query: string): WordForWord {
  const missing: string[] = [];
  let zh = "";
  for (const w of words(query)) {
    if (EMPTY.has(w)) continue;
    const st = stem(w);
    const found =
      PLAIN[w] ??
      GLOSSES.find((g) => g.pinyin && words(g.short).some((x) => x === w || stem(x) === st))?.char ??
      GLOSSES.find((g) => g.pinyin && words(g.meaning).some((x) => x === w || stem(x) === st))?.char;
    if (found) zh += found;
    else if (!missing.includes(w)) missing.push(w);
  }
  if (zh) zh += query.trim().endsWith("?") ? "？" : "。";
  return { zh, missing };
}
