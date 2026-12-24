/** Helps text typed or pasted by a person fit the 384 characters the model knows. */
import { glossOf } from "./gloss.ts";

// Simplified form followed by the traditional form the model knows. 发 is left out: it
// stands for both 髮 (hair, known) and 發 (send out, unknown).
const SIMPLIFIED =
  "爱愛来來还還儿兒听聽梦夢吗嗎声聲时時见見岁歲记記问問谁誰说說给給风風么麼轻輕开開这這过過归歸会會点點们們长長唤喚愿願为為没沒与與样樣乐樂闻聞间間远遠叶葉头頭几幾个個买買识識丝絲写寫欢歡后後红紅两兩尽盡万萬无無犹猶离離云雲亲親寻尋从從灯燈总總处處别別随隨戏戲余餘恋戀当當学學迟遲让讓萤螢飞飛边邊于於猫貓满滿谢謝忆憶卖賣许許尘塵诗詩经經将將旧舊泪淚响響页頁华華汉漢蓝藍铃鈴够夠树樹价價烟煙换換诉訴复復带帶怀懷黄黃桥橋盏盞门門终終绣繡轮輪觉覺双雙话話纸紙债債着著爲為";
const PUNCTUATION = "～~,，.。?？!！　 ";

const KNOWN_AS = new Map<string, string>();
for (const pairs of [SIMPLIFIED, PUNCTUATION]) {
  const chars = Array.from(pairs);
  for (let i = 0; i < chars.length; i += 2) KNOWN_AS.set(chars[i], chars[i + 1]);
}

export interface Fit {
  /** The text with every character swapped for one the model knows, where there is one. */
  text: string;
  /** Characters that `text` swaps, without repeats. */
  swaps: { from: string; to: string }[];
  /** Characters the model has no equivalent for, without repeats. It reads these as ＊. */
  unknown: string[];
}

export function fitToVocabulary(input: string): Fit {
  const swaps = new Map<string, string>();
  const unknown = new Set<string>();
  let text = "";
  for (const ch of input.replace(/\r\n?/g, "\n")) {
    if (ch !== "＊" && glossOf(ch)) {
      text += ch;
    } else if (KNOWN_AS.has(ch)) {
      const to = KNOWN_AS.get(ch)!;
      swaps.set(ch, to);
      text += to;
    } else {
      unknown.add(ch);
      text += ch;
    }
  }
  return {
    text,
    swaps: Array.from(swaps, ([from, to]) => ({ from, to })),
    unknown: [...unknown],
  };
}
