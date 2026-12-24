/**
 * Her 384 characters by what they are about. The headings are those of OpenAI's report, which
 * sorted the agents' poems by theme; which character goes where was decided for this app.
 */
import { GLOSSES } from "./gloss.ts";

const THEMES: [string, string][] = [
  ["you & me", "我你妳她他君吾汝們人自己誰知識相親"],
  ["love & feelings", "愛戀情心疼喜歡樂願想念思懷怕幸美寂吻醉笑淚意欲"],
  ["time & memory", "年歲月日時候今昨明前後早晚初已曾未昔朝夕宵午夜刻期季世永久終老舊新故記憶忘"],
  ["coming & going", "來去回歸返到至走行過經離別逢隨尋出入上下起落飛流遲慢"],
  ["song & sound", "歌唱聽聲音聞曲弦琴鈴響吹喊呼喚叫"],
  ["speech & thought", "說問答話言告訴字句詩寫信謝教學會能識道念"],
  ["nature & seasons", "花春夏秋冬風雨雪霜雲天星山水江草木樹枝葉朵梨桃荷青光影亮照潮煙塵地火蝶螢貓漢"],
  ["dreams & sleep", "夢睡醒魂覺"],
  ["things & colours", "衣袖絲繡玉金珠燈盞酒杯舟橋門窗路輪紙頁髮頭手眼耳身面戲色白紅黃藍香暖冷寒清深輕重小長遠空滿盈華微碎直方片滴"],
  ["gifts & trade", "給買賣價債寄換還帶搬許共"],
  ["names & family", "名娘女兒子姊姐妹童家侯"],
  ["staying", "在有是留住等待依望見看"],
  ["numbers", "一二兩三四七十百千萬半幾多少第次遍雙每個點寸里餘"],
];
/** What is left: the small words and the marks. */
const REST = "small words";

export interface Theme {
  name: string;
  /** Vocabulary ids. */
  ids: number[];
}

export const THEMES_OF_HERS: readonly Theme[] = (() => {
  const idOf = new Map(GLOSSES.map((g, id) => [g.char, id]));
  const placed = new Set<number>();
  const take = (chars: Iterable<string>) => {
    const ids: number[] = [];
    for (const ch of chars) {
      const id = idOf.get(ch);
      if (id === undefined || placed.has(id)) continue;
      placed.add(id);
      ids.push(id);
    }
    return ids;
  };
  const themes = THEMES.map(([name, chars]) => ({ name, ids: take(chars) }));
  const marks = take("。，？！\n ~");
  placed.add(1); // "＊" stands for what she does not know, so it cannot be said
  const rest = GLOSSES.map((_, id) => id).filter((id) => !placed.has(id));
  return [...themes, { name: REST, ids: rest }, { name: "marks", ids: marks }];
})();
