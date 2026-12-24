/**
 * The model's 384 characters, in vocabulary order, with a reading and a short meaning.
 * Written by hand for this app. One line each: character, pinyin (main reading first), gloss.
 */
export interface Gloss {
  char: string;
  pinyin: string;
  meaning: string;
  /** One word or so, to fit above the character. */
  short: string;
}

/** Where the first word or two of the meaning would be too long or unclear. */
const SHORT = new Map(
  `了 done|嗎 ?|歲 age|記 recall|字 word|相 mutual|昨 yester-|麼 ?|歸 return|呢 and?|們 -s|喚 call|著 -ing
沒 not|姊 sister|姐 sister|妹 sister|久 long|幾 some|吧 let's|個 a|像 like|似 like|識 know|朵 bloom|千 1,000
萬 10,000|兮 ah|啦 done!|句 line|美 lovely|共 shared|越 more|照 shine|才 only|經 through|香 scent|華 glory
鈴 bell|方 square|嘛 surely|換 swap|盞 lamp|昔 once|繡 stitch|遍 all`
    .split(/[|\n]/)
    .map((entry) => entry.split(" ") as [string, string])
);

const TABLE = `
~ - start of a poem
＊ - a character the model does not know
。 - full stop
我 wǒ I, me
你 nǐ you
愛 ài love
⏎ - new line
來 lái come
， - comma
的 de/dì 's, of
也 yě also
年 nián year
一 yī one
了 le/liǎo (done, now)
唱 chàng sing
月 yuè moon, month
還 hái/huán still; return
␣ - space
？ - question mark
花 huā flower
兒 ér child
聽 tīng listen, hear
是 shì is
夢 mèng dream
嗎 ma (yes-or-no question)
得 de/dé get; so that
在 zài at, be there
知 zhī know
妳 nǐ you (to a woman)
春 chūn spring
聲 shēng sound, voice
呀 ya ah!
如 rú like, as if
不 bù not
時 shí time, when
歌 gē song
見 jiàn see, meet
歲 suì years of age
記 jì remember, note
忘 wàng forget
有 yǒu have, there is
問 wèn ask
誰 shuí who
名 míng name
說 shuō say
裏 lǐ in, inside
字 zì written character
生 shēng life, be born
君 jūn you (courtly), lord
明 míng bright; next (day)
今 jīn now, this (day)
青 qīng green, blue, young
又 yòu again
給 gěi give, for
日 rì sun, day
候 hòu time, wait
白 bái white
人 rén person
都 dōu/dū all; capital
風 fēng wind
千 qiān thousand
去 qù go
早 zǎo early
初 chū first, beginning
相 xiāng/xiàng each other; look
想 xiǎng think, miss
昨 zuó yesterday
麼 me (question ending)
天 tiān sky, day
她 tā she
道 dào way; say
衣 yī clothes
輕 qīng light, gentle
開 kāi open, bloom
晚 wǎn late, evening
這 zhè this
要 yào want, will
那 nà that
心 xīn heart
多 duō many, much
好 hǎo good
等 děng wait
影 yǐng shadow
何 hé what, how
過 guò pass; (once did)
歸 guī return home
呢 ne (and? well?)
音 yīn sound, note
答 dá answer
會 huì can, will, meet
！ - exclamation mark
每 měi every
點 diǎn dot, a little
回 huí return
們 men (plural)
夜 yè night
上 shàng up, on
亦 yì also (literary)
枝 zhī branch
到 dào arrive, to
雨 yǔ rain
真 zhēn true, really
可 kě can, but
落 luò fall
長 cháng/zhǎng long; grow
啊 a ah
再 zài again
喚 huàn call out
就 jiù then, just
盈 yíng full, brimming
著 zhe/zhuó (going on)
願 yuàn wish, willing
玉 yù jade
未 wèi not yet
暖 nuǎn warm
之 zhī of; it (literary)
冬 dōng winter
梨 lí pear
為 wèi/wéi for; be, do
沒 méi not have
起 qǐ rise
與 yǔ with, and
樣 yàng kind, way
樂 lè/yuè joy; music
前 qián before, front
中 zhōng middle, in
聞 wén hear, smell
姊 zǐ elder sister
間 jiān between, room
久 jiǔ long time
遠 yuǎn far
已 yǐ already
秋 qiū autumn
曾 céng once
葉 yè leaf
頭 tóu head
同 tóng same, together
幾 jǐ how many, a few
妹 mèi younger sister
吧 ba (let's; I suppose)
十 shí ten
個 gè (one of)
此 cǐ this (literary)
髮 fà hair
買 mǎi buy
像 xiàng resemble
喜 xǐ happy, like
老 lǎo old
女 nǚ woman, daughter
識 shí recognise
故 gù old, former; reason
絲 sī silk, thread
及 jí reach, and
水 shuǐ water
裡 lǐ in, inside
雪 xuě snow
光 guāng light
娘 niáng mother, young woman
思 sī think, longing
寫 xiě write
更 gèng/gēng more; night watch
留 liú stay, keep
下 xià down, under
家 jiā home, family
很 hěn very
以 yǐ with, by
歡 huān joy
疼 téng ache, dote on
只 zhǐ/zhī only
後 hòu after, behind
紅 hóng red
流 liú flow
看 kàn look
新 xīn new
朵 duǒ (one flower, one cloud)
似 sì seem like
念 niàn miss, read aloud
成 chéng become
兩 liǎng two
手 shǒu hand
盡 jìn end, exhaust
萬 wàn ten thousand
無 wú without, none
若 ruò if, like
少 shǎo/shào few; young
猶 yóu still, as if
小 xiǎo small
而 ér and, yet
吹 chuī blow
離 lí leave, part
兮 xī (a sigh in old verse)
望 wàng gaze, hope
世 shì world, lifetime
雲 yún cloud
寸 cùn inch
汝 rǔ you (archaic)
啦 la (done!)
句 jù sentence, line
親 qīn kin, dear, kiss
走 zǒu walk, leave
能 néng can
尋 xún seek
身 shēn body
空 kōng empty, sky
最 zuì most
吾 wú I (archaic)
星 xīng star
第 dì -th (order)
從 cóng from
叫 jiào call, be named
燈 dēng lamp
總 zǒng always
處 chù/chǔ place; be at
別 bié don't; other; part
隨 suí follow
耳 ěr ear
戲 xì play, theatre
金 jīn gold
哪 nǎ which, where
百 bǎi hundred
三 sān three
餘 yú remain, surplus
亮 liàng bright
戀 liàn love, long for
當 dāng/dàng when, serve as
深 shēn deep
信 xìn letter, believe
霜 shuāng frost
學 xué learn
美 měi beautiful
意 yì meaning, intent
穿 chuān wear, pass through
遲 chí late, slow
待 dài wait, treat
讓 ràng let
螢 yíng firefly
夕 xī dusk
舟 zhōu boat
自 zì self, from
里 lǐ mile, village
朝 zhāo/cháo morning; towards
酒 jiǔ wine
冷 lěng cold
山 shān mountain
所 suǒ place; that which
共 gòng together, share
二 èr two
醉 zuì drunk
次 cì time, occasion
飛 fēi fly
原 yuán origin, plain
做 zuò do, make
然 rán so, thus
太 tài too, very
邊 biān side, edge
微 wēi faint, tiny
於 yú in, at (literary)
返 fǎn return
貓 māo cat
清 qīng clear, pure
怎 zěn how
越 yuè more and more; cross
色 sè colour
四 sì four
滿 mǎn full
照 zhào shine on
謝 xiè thank; wither
片 piàn slice, petal, flake
完 wán finish
寒 hán cold, chill
憶 yì recall
賣 mài sell
甚 shèn very, what
出 chū go out
許 xǔ promise, perhaps
夏 xià summer
入 rù enter
欲 yù desire, about to
塵 chén dust
杯 bēi cup
者 zhě one who
曲 qǔ/qū tune; winding
子 zǐ child, (noun ending)
依 yī lean on, as before
笑 xiào laugh, smile
情 qíng feeling, love
詩 shī poem
荷 hé lotus
弦 xián string
桃 táo peach
才 cái only then; talent
經 jīng pass through
將 jiāng will, about to
舊 jiù old, worn
香 xiāng fragrant
侯 hóu marquis
教 jiāo/jiào teach; make
七 qī seven
淚 lèi tear
戴 dài wear (on the head)
響 xiǎng ring, sound
宵 xiāo night
言 yán speech, word
窗 chuāng window
頁 yè page
蝶 dié butterfly
華 huá splendour, flower
至 zhì reach, until
漢 hàn Han; Milky Way
潮 cháo tide
寂 jì lonely, silent
永 yǒng forever
藍 lán blue
寄 jì send, entrust
鈴 líng small bell
夠 gòu enough
期 qī date, expect
醒 xǐng wake
珠 zhū pearl, bead
樹 shù tree
什 shén what
童 tóng child
告 gào tell
價 jià price
路 lù road
煙 yān smoke, mist
草 cǎo grass
他 tā he
直 zhí straight
碎 suì broken, shatter
慢 màn slow
方 fāng direction, square
睡 shuì sleep
重 zhòng/chóng heavy; again
嘛 ma (obviously)
換 huàn exchange
訴 sù tell, confide
地 dì/de earth, place
復 fù again, return
怕 pà fear
行 xíng/háng go; row
分 fēn/fèn divide, minute
帶 dài bring; belt
和 hé and, harmony
懷 huái bosom, cherish
刻 kè carve; moment
黃 huáng yellow
喊 hǎn shout
姐 jiě elder sister
皆 jiē all (literary)
木 mù wood
橋 qiáo bridge
搬 bān move, carry
盞 zhǎn (one lamp), small cup
門 mén door, gate
把 bǎ hold, take
住 zhù live, stay
袖 xiù sleeve
火 huǒ fire
面 miàn face
終 zhōng end, finally
魂 hún soul
昔 xī long ago
繡 xiù embroider
江 jiāng river
輪 lún wheel, turn
遍 biàn all over; times
逢 féng meet, happen on
半 bàn half
覺 jué/jiào feel; sleep
雙 shuāng pair
呼 hū call, breathe out
滴 dī drip, drop
話 huà words, speech
敢 gǎn dare
眼 yǎn eye
幸 xìng luck
季 jì season
先 xiān first
午 wǔ noon
琴 qín zither
紙 zhǐ paper
吻 wěn kiss
債 zhài debt
`;

/** Index in this array is the model's id for the character. */
export const GLOSSES: readonly Gloss[] = TABLE.trim()
  .split("\n")
  .map((line) => {
    const [shown, pinyin, ...meaning] = line.split(" ");
    const char = shown === "⏎" ? "\n" : shown === "␣" ? " " : shown;
    const words = meaning.join(" ");
    return {
      char,
      pinyin: pinyin === "-" ? "" : pinyin,
      meaning: words,
      short: SHORT.get(char) ?? words.split(/[,;(]/)[0].trim(),
    };
  });

const byChar = new Map(GLOSSES.map((g) => [g.char, g]));

export function glossOf(char: string): Gloss | undefined {
  return byChar.get(char);
}

/** Whether the character is Chinese writing, as opposed to punctuation or a mark. */
export function isHan(char: string): boolean {
  return Boolean(byChar.get(char)?.pinyin);
}

const plain = (s: string) =>
  s.normalize("NFD").replace(/\u0308/g, "v").replace(/[\u0300-\u036f]/g, "").replace(/uv/g, "v").toLowerCase();

/** Find characters by English word, pinyin (with or without tone marks), or the character. */
export function searchGlosses(query: string): Gloss[] {
  const q = plain(query.trim());
  const usable = GLOSSES.filter((_, id) => id !== 1);
  if (!q) return usable;
  const scored: { g: Gloss; score: number }[] = [];
  usable.forEach((g) => {
    const readings = plain(g.pinyin).split("/");
    const words = plain(g.meaning).split(/[^a-z'-]+/).filter(Boolean);
    let score = 0;
    if (query.includes(g.char) && g.char.trim()) score = 100;
    else if (readings.includes(q)) score = 80;
    else if (words[0] === q) score = 70;
    else if (words.includes(q)) score = 60;
    else if (plain(g.meaning).includes(q) && q.includes(" ")) score = 55;
    else if (q.length >= 2 && words.some((w) => w.startsWith(q))) score = 40;
    else if (readings.some((r) => r.startsWith(q))) score = 30;
    if (score) scored.push({ g, score });
  });
  return scored.sort((a, b) => b.score - a.score).map((s) => s.g);
}
