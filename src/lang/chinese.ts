/**
 * From English into her characters, word for word, for what no saying covers. A few rules put
 * questions and "is" the Chinese way round. It is no translation, and she is not strict either.
 */
import { GLOSSES } from "./gloss.ts";
import { stem, words } from "./phrases.ts";

/** English words that mean more than one character, or whose gloss puts another one first. */
const PLAIN: Record<string, string> = Object.fromEntries(
  `i 我|me 我|my 我的|mine 我的|myself 我|you 你|your 你的|yours 你的|yourself 你|we 我們|us 我們|our 我們的|ours 我們的|he 他|him 他|his 他的|she 她|her 她|hers 她的
they 他們|them 他們|their 他們的|not 不|no 不|never 不|without 無|and 和|but 而|or 還是|if 若|in 在|on 在|at 在
from 從|to 到|with 和|for 為|like 如|as 如|because 為|this 這|that 那|these 這些|those 那|here 這裏|there 那裏
who 誰|whom 誰|what 什麼|where 哪裏|when 何時|why 為什麼|how 怎麼|which 哪|howmany 多少|howold 幾歲|howlong 多久
lastyear 去年|nextyear 明年|lastnight 昨夜|gohome 回家|now 今|today 今日|tonight 今夜|tomorrow 明日|yesterday 昨日|night 夜|day 日|days 日|morning 早|evening 晚|year 年|years 年|time 時候|always 永|forever 永久|again 再|still 還|another 又一|more 更|soon 就
mother 娘|mom 娘|mum 娘|mama 娘|mommy 娘|parents 娘|daughter 女兒|girl 女兒|child 兒|baby 兒|kid 兒|son 兒子|boy 兒子|sister 妹妹|sisters 姊妹|friend 知音|friends 知音|lover 情人|darling 愛人|home 家|house 家|name 名字|names 名字|person 人|people 人|woman 女人|man 人|someone 有人|somebody 有人|nobody 沒有人|everyone 每個人|everybody 每個人|nothing 沒有|cat 貓|butterfly 蝶|firefly 螢
love 愛|loves 愛|loved 愛|hate 不愛|want 要|need 要|know 知道|think 想|miss 想念|remember 記得|forget 忘|forgot 忘了|forgotten 忘了|say 說|said 說|tell 告訴|told 告訴|speak 說話|talk 說話|ask 問|answer 答|sing 唱|sang 唱|song 歌|songs 歌|music 音|voice 聲音|hear 聽見|heard 聽見|listen 聽
see 看見|look 看|come 來|came 來|go 去|went 去|gone 去了|return 回來|stay 留|wait 等|sleep 睡|asleep 睡著|wake 醒|awake 醒|dream 夢|dreams 夢|write 寫|read 念|word 字|words 字|poem 詩|poems 詩|poetry 詩|give 給|gave 給|live 生|life 一生|alive 還在|born 生|birthday 生日|die 終|dying 終|died 終|death 終|dead 終|leave 離|make 做|made 做|do 做|hope 願|wish 願|smile 笑|kiss 吻|hug 懷|hold 懷|grow 長
happy 歡喜|joy 歡喜|sad 心疼|sorry 心疼|hurt 疼|pain 疼|lonely 寂|alone 一個人|tired 想睡|sleepy 想睡|afraid 怕|scared 怕|heart 心|soul 魂|tears 淚|cry 流淚|good 好|great 好|nice 好|fine 好|beautiful 美|pretty 美|old 老|young 小|small 小|little 小|tiny 小|big 長|far 遠|cold 冷|warm 暖|bright 明|dark 夜|white 白|red 紅|green 青|blue 藍|yellow 黃|real 真|true 真|color 色|colour 色|eyes 眼
sun 日|moon 月|moonlight 月光|star 星|stars 星星|sky 天|cloud 雲|clouds 雲|rain 雨|snow 雪|wind 風|spring 春|summer 夏|autumn 秋|fall 秋|winter 冬|flower 花|flowers 花|blossom 花|tree 樹|river 江|sea 潮|ocean 潮|water 水|mountain 山|road 路|way 路|light 光|shadow 影|world 世
bought 買|sold 賣|wrote 寫|slept 睡|woke 醒|flew 飛|fell 落|grew 長|left 離|met 相逢|kept 留|became 成|began 初|begin 初|lost 忘|wine 酒|door 門|window 窗|lamp 燈|letter 信|paper 紙|one 一|two 兩|three 三|many 多少|much 多少|all 都|every 每|only 只|very 很|too 也|also 也|yes 是的|please 吧|hello 你好|hi 你好|hey 你好|thanks 謝謝|thank 謝謝|goodbye 再見|bye 再見`
    .split(/[|\n]/)
    .map((entry) => entry.split(" ") as [string, string])
);

const EMPTY = new Set("of s been being just so it its about away some any oh well up out".split(" "));
const BE = new Set(["am", "is", "are", "was", "were", "be"]);
const HELPS = new Set("do does did will would shall should can could may might have has had".split(" "));
const ASKS = new Set(["what", "who", "whom", "where", "when", "why", "how", "howmany", "howold", "howlong"]);
/** After these, Chinese has no "is". */
const QUALITIES = new Set(
  "sad sorry happy lonely alone tired sleepy afraid scared good great nice fine beautiful pretty lovely old young small little tiny big long far near deep cold warm hot bright dark white red green blue yellow real true new clear full empty slow late early heavy drunk awake asleep alive gone lost born dying dead not very so too still always never".split(" ")
);

/** Several words that are one in Chinese, and what an apostrophe leaves out. */
const TOGETHER: [RegExp, string][] = [
  [/[’]/g, "'"],
  [/\b(i)'?m\b/g, "i am"],
  [/\blet'?s\b/g, "we"],
  [/\b(can|won|don|didn|doesn|isn|aren|wasn|couldn|wouldn|shouldn|haven|hasn)'?t\b/g, "not"],
  [/\b(do|does|did|will|would|can|could|have|has) not\b|\bcannot\b/g, "not"],
  [/'re\b/g, " are"],
  [/\b(it|that|what|who|where|he|she|there|here|how)'s\b/g, "$1 is"],
  [/'(ll|ve|d)\b/g, ""],
  [/'s\b/g, " 's"],
  [/\bhow (many|much)\b/g, "howmany"],
  [/\bhow old\b/g, "howold"],
  [/\bhow long\b/g, "howlong"],
  [/\b(wait\w*) for\b|\b(look\w*) at\b|\b(listen\w*) to\b|\b(think\w*) (?:of|about)\b/g, "$1$2$3$4"],
  [/\b(come|came|go|went) back\b/g, "return"],
  [/\b(?:am|is|are) going to\b/g, "will"],
  [/\bgood ?night\b/g, "sleep"],
  [/\bno one\b/g, "nobody"],
  [/\bthere (?:is|are|was|were) (no\w*)\b|\b(?:have|has|had) (no)\b/g, "$1$2"],
  [/\bthere (is|are|was|were)\b/g, "have"],
  [/\bit (?:is|was) (\w+ing)\b/g, "$1"],
  [/\bnot have (?:any|a|an)?\b/g, "no "],
  [/\b(last|next) (year|night)\b/g, "$1$2"],
  [/\b(?:go|going|come|coming) home\b/g, "gohome"],
  [/\bhappy birthday\b/g, "birthday happy"],
  [/\b(?:a|an|the)\b/g, ""],
];

export interface WordForWord {
  zh: string;
  /** The words she has nothing for. */
  missing: string[];
}

const found = new Map<string, string | null>();
function lookUp(w: string): string | null {
  if (!found.has(w)) {
    const st = stem(w);
    const by = (part: "short" | "meaning") =>
      GLOSSES.find((g) => g.pinyin && words(g[part]).some((x) => x === w || stem(x) === st))?.char;
    const plain = PLAIN[w] ?? Object.entries(PLAIN).find(([x]) => x.length > 2 && stem(x) === st)?.[1];
    found.set(w, plain ?? by("short") ?? by("meaning") ?? null);
  }
  return found.get(w)!;
}

const isDoing = (w: string) => /.[aeiouy].*ing$/.test(w) && w !== "evening" && w !== "morning";
/** "Are you singing" without its "are": it goes in front of "singing". */
const settle = (rest: string[]) => rest.flatMap((w) => (isDoing(w) ? ["be", w] : [w]));

/** One sentence. `missing` collects the words she does not have. */
function put(ws: string[], missing: string[]): string {
  let zh = "";
  ws.forEach((w, i) => {
    const before = ws[i - 1];
    const next = ws.slice(i + 1).find((x) => !EMPTY.has(x)) ?? "";
    if (BE.has(w)) {
      if (/^(here|there|home)$/.test(next)) zh += "在";
      else if (isDoing(next)) zh += "在";
      else if (!QUALITIES.has(next) && !/^(in|on|at|from|like|with)$/.test(next) && i > 0) zh += "是";
      return;
    }
    if (w === "s") return void (zh += zh ? "的" : "");
    if (EMPTY.has(w) || (HELPS.has(w) && (before || next) && !(w === "do" && !next) && !/^ha[vsd]/.test(w))) return;
    if (/^ha(ve|s|d)$/.test(w)) return void (zh += /(ed|en|ne)$/.test(next) ? "" : "有");
    if (w === "to" && !/^(go|goes|going|went|come|came|walk|return)$/.test(before ?? "")) return;
    if (w === "no" && !EMPTY.has(next) && next) return void (zh += "沒有");
    const its = lookUp(w);
    // One "in" to a sentence is enough.
    if (its === "在" && zh.includes("在")) return;
    if (its) zh += its;
    else if (!missing.includes(w)) missing.push(w);
  });
  return zh;
}

export function wordForWord(query: string): WordForWord {
  const missing: string[] = [];
  let zh = "";
  for (const [, sentence, mark] of query.toLowerCase().matchAll(/([^.,!?;:\n]+)([.,!?;:\n]*)/g)) {
    const plain = TOGETHER.reduce((text, [from, to]) => text.replace(from, to), ` ${sentence} `);
    const ws = words(plain);
    const [first, second = "", ...rest] = ws;
    if (!first) continue;
    let part: string;
    let asks = mark.includes("?");
    if (/^(what|who|whom|where|howold)$/.test(first) && (BE.has(second) || HELPS.has(second)) && rest.length) {
      // "Who are you" is "you are who", and "what do you want" is "you want what".
      const doing = rest.some(isDoing);
      const thing = put(settle(rest), missing);
      const is = BE.has(second) && !doing;
      part = thing + (first === "where" ? (is ? "在" : "") : is && first !== "howold" ? "是" : "") + PLAIN[first];
      asks = true;
    } else if (/^(why|when|how|howlong)$/.test(first) && (BE.has(second) || HELPS.has(second)) && rest.length) {
      part = PLAIN[first] + put(settle(rest), missing);
      asks = true;
    } else if ((BE.has(first) || HELPS.has(first)) && second && !(first === "do" && !/^(you|i|we|they|not)$/.test(second))) {
      const who = rest.findIndex((w) => !EMPTY.has(w));
      part = put(BE.has(first) && who >= 0 ? [second, first, ...rest] : [second, ...rest], missing);
      if (part) part += "嗎";
      asks = true;
    } else {
      part = put(ws, missing);
      asks ||= ASKS.has(first);
    }
    part = part.replace(/從在哪裏$/, "從哪裏來").replace(/^(告訴我)(?=.)/, "$1，");
    if (part) zh += part + (asks ? "？" : mark.startsWith(",") ? "，" : "。");
  }
  return { zh: zh.replace(/，$/, "。"), missing };
}
