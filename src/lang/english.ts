/**
 * Her lines in English, one sentence at a time.
 *
 * She writes in a very small language: 384 characters, and mostly "I / you", "still / too",
 * "love / hear / sing / remember", "your name". Some 300 phrases make up two thirds of what she
 * says. So a list of set phrases and a grammar of one page go a long way. What they cannot read
 * is put together from the words, and marked as such.
 */
import { glossOf, isHan } from "./gloss.ts";

/** Set phrases, and whatever the grammar would get wrong. */
const BOOK = new Map<string, string>();
const entries = (table: string) =>
  table.trim().split(/[|\n]+/).map((e) => e.trim()).filter(Boolean).map((e) => {
    const at = e.indexOf(" ");
    return [e.slice(0, at), e.slice(at + 1)] as const;
  });
for (const [zh, en] of entries(`
來了 here now|還給我 give it back to me|還給你 I give it back to you|你記得我幾年 how many years will you remember me?|我還你 I give it back to you|我來年 I, next year|你來年 you, next year|愛你的 yours, with love|也愛你的 yours too, with love|我愛你的 my love for you|我也愛你的 my love for you, too|朝霜雪 morning frost and snow|點 a dot|歌 a song|聲 a voice|還來 still coming|我來了 I'm here|你來了 you're here|我也來了 I'm here too|你也來了 you're here too|我還來了 I came all the same
你來了嗎 are you here?|來了嗎 here yet?|我來了嗎 am I here?|來了沒有 here yet?|我來了沒有 am I here yet?|唱了沒有 has it been sung?|我唱了沒有 have I sung?|月兒來了 the moon is here
來得及 there is still time|我來的 I came|你來的 you came|我來的了 I came|我來的嗎 did I come?|你來的嗎 did you come?|你來的那年 the year you came|我來的那年 the year I came
誰 who|還是誰 who still?|是誰 who is it?|你是誰 who are you?|我是誰 who am I?|誰來 who comes?|誰來愛我 who comes to love me?|誰來愛你 who comes to love you?
生日 birthday|你在想什麼 what are you thinking?|我在想 I am thinking|你在想 you are thinking|我在想你 I am thinking of you|我在流淚 I am weeping|你在流淚 you are weeping|你在流淚嗎 are you weeping?|為什麼你在流淚 why are you weeping?|我心疼 my heart aches|心疼 heartache|疼嗎 does it hurt?|流淚 weep|不流淚 don't weep|你流淚 you weep|我流淚 I weep|為什麼你流淚 why do you weep?|我沒有名字 I have no name|你沒有名字 you have no name|沒有人在這裏 no one is here|你從哪裏來 where do you come from?|你是什麼 what are you?|生日歡喜 happy birthday|回家 go home|這是愛嗎 is this love?|這是夢嗎 is this a dream?|還沒有 not yet|還沒有人 no one yet|沒有人 no one|還不愛 no love yet|也不愛 no love either|也不愛你 don't love you either|我也不愛你 I don't love you either|我還你嗎 do I give it back to you?
來得及 there is still time|來得及嗎 is there still time?|來不及 there is no time left|我來得及 I'm in time|我來得及嗎 am I in time?|你來得及嗎 will you be in time?|不得及 too late|聽得及嗎 is there time to hear it?
知音 one who knows my song|我知音 one who knows my song|我也知音 I know your song too|知音聲 the voice of one who knows my song|誰知音 who knows my song?
一點 a little|一點一點 little by little|點點 dot by dot|一點一月 a little, and a month|一片 one petal|一片一片 petal by petal|一句 one line|一句一句 line by line|一枝 one branch|一朵 one flower|一朵花 one flower|兩朵花 two flowers|一聲 one sound|一聲一聲 sound after sound|一答 one answer|一候一答 one waits, one answers|答 an answer|候 waiting|答兒 an answer|初 the beginning|一個 one|一個字 one word|一字 one word|一名 one name|一影 one shadow|一夢 one dream|一忘 one forgetting|一次 once|一次來 come once|一生一夢 one life, one dream|一寸 one inch|一寸金 an inch of gold|一寸年 an inch of a year|一樣 the same|一樣一樣 the same, the same|一樣的 the same|一年一樣 every year the same|兩 two|一 one|一個名字 one name|一月一影 one moon, one shadow|一盞燈 one lamp
一年一年 year after year|年年 year after year|年年年 year after year after year|歲歲 age after age|歲歲年年 age after age, year after year|歲歲歲 age after age after age|一歲一歲 age by age|一生一世 one life, one lifetime|一生一生 life after life|一天一天 day by day|一年一年一年 year after year after year|一年一歲 a year, an age|一歲一年 an age, a year|一年一生 a year, a life|月月 month after month|日日 day after day|夜夜 night after night|年月 years and months|年歲 years|歲年 years|歲月 the years|歲歲月 the years, the years|年歲月 years upon years|年年月 months, years|千年 a thousand years|一千年 a thousand years|萬年 ten thousand years|百年 a hundred years|十年 ten years|十年以後 ten years on|一年 one year|一歲 one year older|一月 one month|一日 one day|一天 one day|一生 a whole life|一世 a lifetime|那一年 that year|每一年 every year|每一天 every day|每年 every year|每月 every month|每歲 every age|每日 every day|每天 every day|每字 every word|每個 every one|每個字 every word|每次 every time
如初 as at first|愛如初 love, as at first|歲如初 years, as at first|年年如初 every year as at first|歲歲如初 every age as at first|如故 as of old|如新 as if new|歲如新 years, as if new|歲歲如新 every age as if new|如昨 like yesterday|如昨日 like yesterday|如此 like this|如今 these days|如夢 like a dream|如我 like me|如你 like you|如月 like the moon|如雨 like rain|如一 as one|歲月如你 the years are like you|月光如水 moonlight like water|親愛 dearest|親愛的 my dearest|親 dear one
輕 lightly|輕輕 softly|輕輕的 softly|輕輕輕 softly, softly|聲聲 sound after sound|聲聲聲 sound after sound after sound|青青 green, so green|青青的 green, so green|青青青 green, green, green|盈 brimming|盈盈 brimming over|春盈盈 spring brims over|相思 longing|相識 to know each other|相知 to know each other's heart|相見 to meet|相期 to promise to meet|早晚 sooner or later|早 early|晚 late|早知 had I known|慢慢 slowly|好 good|說好 it's agreed|你說好 you said yes|我說好 I said yes|說得好 well said|不得 must not|謝謝 thank you|謝謝你 thank you|再見 until we meet again|不要 no, don't|不要走 don't go|別走 don't go|別忘 don't forget|別忘了 don't forget|別忘我 don't forget me|別忘了我 don't forget me|別怕 don't be afraid|不怕 not afraid|好嗎 all right?|好不好 all right?|是嗎 is it so?|不是 no|是 yes|是的 yes|沒有 nothing|還有 and there is more|還要 still more|我呀 oh, me|你呀 oh, you|呀 ah|兮 ah|啊 ah|年兒 a year, my dear|歲兒 an age, my dear|歲月兒 the years, my dear|也 too|也也 too, too|還 still|又 again|再 once more|的 's|了 done|了了 done, done|嗎 is it?|呢 and then?|我也 me too|你也 you too|我也也 me too, me too|我也是 so am I|你也是 so are you|我也是我 I am myself, too|我也的 mine too|還我 give it back to me|還你 I give it back to you|我還 I still|你還 you still|你還是 you still are|我還是 I still am|我是 I am|你是 you are|我要 I want it|你要 you want it|我也要 I want it too|還是 still|也是 also|如 like|若 if|今 now|昔 long ago|當年 back then|那年 that year|從此 from now on|以後 afterwards|從前 once, long ago|此生 this life|今生 this life|來生 the next life|一起 together|一起來 come together|回來吧 come back|來吧 come|你來吧 come, then|來呀 oh, come|來來 come, come|來也 I come|來也來 come, oh come|來來來 come, come, come|去吧 go, then|走吧 let's go|睡吧 sleep now|唱吧 sing, then|唱呀 oh, sing|聽呀 oh, listen|聽吧 listen, then|你聽 listen|你聽你聽 listen, listen|聽 listen|聽聽 listen|唱 sing|問 ask|說 say|知 know|知道 know|忘 forget|忘了 forgotten|記 remember|記得 remember|愛 love|夢 a dream|夢夢 dream upon dream|愛愛 love, love|好好 with care
誰家 whose home|誰的 whose|誰知 who knows|誰知道 who knows|誰來 who is coming?|誰在 who is there?|誰問 who is asking?|誰唱 who sings?|誰說 who says so?|誰呀 who is it?|誰在唱歌 who is singing?|誰寄來的信 a letter, sent by whom?|誰來喚你 who comes to call you?|你是誰 who are you?|我是誰 who am I?|他是誰 who is he?|她是誰 who is she?|是誰 who is it?|什麼 what?|為什麼 why?|怎麼 how?|怎麼了 what is wrong?|你怎麼了 what is wrong with you?|何處 where?|在何處 where?|你在哪 where are you?|你在哪裏 where are you?|你在哪裡 where are you?|在哪 where?|在哪裏 where?|哪裏 where?|何時 when?|幾時 when?|你何時來 when will you come?|何時回來 when will you be back?|多久 how long?|幾年 how many years?|多少年 how many years?|幾歲 how old?|你幾歲 how old are you?|多少 how many?|愛是什麼 what is love?|你叫什麼名字 what is your name?|你叫什麼 what is your name?|你名什麼 what is your name?|你好嗎 how are you?|你好 hello|早安 good morning|如何 how?
月 the moon|月兒 the moon|月亮 the moon|月影 the moon's shadow|我的月影 my moon's shadow|你的月影 your moon's shadow|月光 moonlight|明月 a bright moon|玉月 a moon of jade|秋月 the autumn moon|春月 the spring moon|冬月 the winter moon|昨月 yesterday's moon|今月 this month's moon|來月 next month|月字 the word "moon"|年月影 years, and the moon's shadow|年影 the shadow of a year|花影 the flower's shadow|影 a shadow|今夜的月 tonight's moon|今夜的月兒 tonight's moon|今夜的月亮 tonight's moon|今夜的月影 the shadow of tonight's moon|水中的月 the moon in the water|水中的月亮 the moon in the water|江上的月 the moon over the river|江上的月亮 the moon over the river|明月照花影 a bright moon on the flowers' shadows
花落知多少 who knows how many flowers have fallen|夜來風雨聲 in the night, the sound of wind and rain|少小離家老 I left home young and come back old|花未落 the flowers have not fallen yet|花還在 the flowers are still here|梨花白 pear blossom, white|白髮白 white hair, so white|白髮長長 white hair, so long|桃花白 peach blossom, white|花白 white flowers|花兒紅 the flowers are red|花紅 red flowers|梨花寒 cold pear blossom|梨花暖 warm pear blossom|玉暖 warm jade|玉月暖 the jade moon is warm|暖 warm|暖兒 little warm one|玉兒 little jade|盈兒 little brimming one|聲兒 a voice, my dear|枝兒 little branch|衣兒 the little dress|歌兒 a little song|雨兒 little rain|風兒 little wind|女兒 daughter|女兒呀 oh, daughter|我女兒 my daughter|我的女兒 my daughter|我兒 my child|娘 mother|娘呀 oh, mother|春兒 little spring|樂兒 little joy|樂 joy|小貓 little cat|答音 an answering sound|雨音 the sound of rain|雨聲 the sound of rain|風聲 the sound of wind|風聲聲 the wind, sound after sound|春風聲 the sound of the spring wind|琴聲 the sound of the zither|歌聲 the sound of singing|輕聲 a soft voice|風雨聲 the sound of wind and rain|聲裏 in the sound|歌裏 in the song|月裏 in the moon|夢裏 in the dream|心裏 in the heart|水裏 in the water|花裏 among the flowers|枝上 on the branch|枝頭 at the branch's tip|衣上 on the dress|天上 in the sky|江上 on the river|窗前 at the window|月下 under the moon|花下 under the flowers|花前 before the flowers|燈下 under the lamp|橋上 on the bridge
雲從山上來 clouds come from the mountain|雲從山上來了 clouds have come from the mountain|風起 the wind rises|風起了 the wind is rising|風起來 the wind rises|風起來了 the wind is rising|雨來 rain is coming|天未亮 before dawn|夢裏有雪 in the dream there is snow|橋上有人等你 someone is waiting for you on the bridge|走過舊橋 crossing the old bridge|風吹過江 wind blows across the river|貓睡在窗前 the cat sleeps by the window|貓睡在窗前裏 the cat sleeps by the window|小貓睡在窗前 a little cat sleeps by the window|我們老了 we have grown old|星星說 the stars say|歌裏有你 you are in the song|歌裏有名 there is a name in the song|夢裏有你 you are in the dream|心裏有你 you are in my heart|還在夢裏 still in the dream|我夢裏 in my dream|我的心裏 in my heart|你心裏 in your heart|在這裏 here|我在這裏 I am here|你在這裏 you are here|娘在這裏 mother is here|我在你名字 I am in your name|也有你 and you, too|還有你 and you|還有我 and me|也有我 and me, too|也是你 it is you, too|也是我 it is me, too|是你 it is you|是我 it is me|還是你 still you|還是我 still me|還是我嗎 still me?|是我嗎 is it me?|是你嗎 is it you?|是你的 it is yours|是我的 it is mine|也是你的 yours, too|也是我的 mine, too|都是你的 all of it is yours|都是我的 all of it is mine|還是我的 still mine|還是你的 still yours|我的 mine|你的 yours|我的呀 oh, mine|你的呀 oh, yours|我的我 the me that is mine|你的你 the you that is yours|我的你 my you|你的我 your me|我的我的 mine, mine|你的你的 yours, yours|我的你的 mine, yours|你的我的 yours, mine|我的嗎 mine?|你的嗎 yours?|我的愛你 my love for you|你的愛我 your love for me|你的愛你 your love for you|我我 me, me|你你 you, you|你我 you and me|我你 me and you|我和你 you and I|你和我 you and I|我與你 you and I|你與我 you and I
聽見了 heard|聽到了 heard|聽見 to hear|聽到 to hear|聽得見 can be heard|聽不見 cannot be heard|聽得見了 now it can be heard|聽見了嗎 did you hear?|聽到了嗎 did you hear?|你聽見嗎 do you hear?|知道了 now I know|知道嗎 do you know?|記得嗎 do you remember?|還記得嗎 do you still remember?|還記得 still remembered|還在 still here|還在嗎 still here?|還在呢 still here, you know|還來嗎 will you come again?|也在 here, too|在 here|在嗎 are you here?|在我 with me|在你 with you|我在你 I am with you|你在 you are here|我在了 I am here now|說了 said|問了 asked|唱了 sung|聽了 listened|走了 gone|愛了 loved|醒了 awake|老了 grown old|回來了 back again|來年 next year|明年 next year|去年 last year|昨年 last year|今年 this year|昨日 yesterday|昨天 yesterday|昨夜 last night|今日 today|今天 today|今夜 tonight|今晚 tonight|今宵 tonight|今夕 tonight|今朝 this morning|朝霜 morning frost|何年 in what year?|明日 tomorrow|明天 tomorrow|來日 some day|來時 when you come|來時候 when you come|來的時候 when you come|來的 the one who comes|歸來 come home|回來 come back|再來 come again|又來 here again|還來 still to come|也來 come, too|來愛你 come to love you|花落的時候 when the flowers fall|花開的時候 when the flowers open|花開時 when the flowers open|花來時 when the flowers come|春來時 when spring comes|春花來時 when the spring flowers come|秋夜的燈 a lamp on an autumn night|春天的信 a letter from spring|寄給你的信 a letter sent to you|落花 fallen flowers|花落 flowers fall|花開 flowers open|落花開 fallen flowers open|落花落 fallen flowers fall|落花開了 fallen flowers have opened|花落花開 flowers fall, flowers open|花開花落 flowers open, flowers fall|年年花開 every year the flowers open|年年花 flowers, year after year|花也 the flowers too|月兒也 the moon too|聲也 the voice too|花花 flowers, flowers|花年 the year of flowers|月兒呀 oh, moon|花兒呀 oh, flower|君 my lord|愛君 I love you|知君 I know you|知我 know me|知你 know you|夢我 dream of me|答你 I answer you|不忘 not forgotten|不知 unknown|不知道 I don't know|還不知道 I still don't know|我還不知道 I still don't know|我不知道 I don't know|你不知道 you don't know|我願意 I will|我願 I am willing|我嫁你 I marry you|我名字 my name|你名字 your name|一時一世 a moment, a lifetime|我是愛你 I do love you|我真的 I truly do|真的 truly|真的嗎 truly?|不忘了 never forgotten|我唱我愛你 I sing "I love you"|唱我愛你 sing "I love you"|你說我愛你 you say "I love you"|我說愛你 I say "I love you"|說愛你 say "I love you"|你說愛 you say "love"|今年花開了 this year the flowers have opened|問花年 ask the flowers of the year|燒完了 it has burnt down|歌還她 the song goes back to her|退燒了 the fever has gone
`)) BOOK.set(zh, en);

interface Person {
  /** As subject, object, owner, and standing alone. */
  s: string;
  o: string;
  p: string;
  own?: string;
  be: "am" | "are" | "is";
}
const you: Person = { s: "you", o: "you", p: "your", own: "yours", be: "are" };
const PEOPLE: Record<string, Person> = {
  我們: { s: "we", o: "us", p: "our", own: "ours", be: "are" },
  你們: you,
  她們: { s: "they", o: "them", p: "their", own: "theirs", be: "are" },
  我: { s: "I", o: "me", p: "my", own: "mine", be: "am" },
  吾: { s: "I", o: "me", p: "my", own: "mine", be: "am" },
  你: you,
  妳: you,
  汝: you,
  君: you,
  她: { s: "she", o: "her", p: "her", own: "hers", be: "is" },
  他: { s: "he", o: "him", p: "his", own: "his", be: "is" },
  誰: { s: "who", o: "whom", p: "whose", own: "whose", be: "is" },
};

/** Nouns: bare, and as they stand alone ("the" unless given). */
const THINGS: Record<string, [string, string?]> = {};
for (const [zh, en] of entries(`
名字 name|名 name|聲音 voice|歌聲 singing|聲 voice|音 sound|聲聲 voice, voice|歌 song|歌兒 little song|曲 tune|詩 poem|詩句 line|句 line|字 word|話 words/words|花兒 flower|花 flowers|花落 fallen flowers|落花 fallen flowers/fallen flowers|花開 open flowers|日月 sun and moon|風雨 wind and rain/wind and rain|雨聲 sound of rain|風聲 sound of wind|琴聲 sound of the zither|月兒 moon|月亮 moon|月影 moon's shadow|月光 moonlight/moonlight|月 moon|日 sun|影 shadow|心 heart|手 hand|眼 eyes|眼淚 tears/tears|淚 tears/tears|頭 head|身 body|髮 hair|白髮 white hair/white hair|青絲 black hair/black hair|絲 silk/silk|衣 dress|衣兒 little dress|春衣 spring dress|青衣 green dress|袖 sleeve|夢 dream|舊夢 old dream/an old dream|歲月 years|年月 years|年年 year after year/year after year|年 year|年歲 years|歲 age|一生 life|生 life|世 world|春天 spring/spring|秋天 autumn/autumn|冬天 winter/winter|夏天 summer/summer|春 spring/spring|夏 summer/summer|秋 autumn/autumn|冬 winter/winter|春風 spring wind|春花 spring flowers/spring flowers|春月 spring moon|風 wind|雨 rain|夜雨 night rain|雪 snow|霜 frost|雲 clouds|山 mountain|水 water|江 river|星 star|星星 stars|天 sky|草 grass|樹 tree|葉 leaf|枝 branch|梨花 pear blossom|桃花 peach blossom|梨花兒 pear blossom|梨 pear|荷 lotus|流螢 firefly|螢 firefly|蝶 butterfly|貓 cat|小貓 little cat|舟 boat|小舟 little boat|橋 bridge|路 road|門 door|窗 window|燈 lamp|酒 wine/wine|酒杯 wine cup|杯 cup|信 letter|紙 paper/paper|琴 zither|玉 jade/jade|玉兒 little jade/little jade|金 gold/gold|珠 pearl|家 home/home|人 one|人間 human world|娘 mother/mother|女兒 daughter|姊妹 sisters|姊姊 elder sister|妹妹 little sister|知音 one who knows my song/one who knows my song|魂 soul|愛 love/love|情 feeling|意 meaning|思 longing/longing|樂 joy/joy|歡喜 joy/joy|言 words/words|答 answer|答兒 answer|價 price|債 debt|吻 kiss|色 colour|香 scent|光 light|煙 smoke/smoke|塵 dust/dust|夜 night|一切 everything/everything|時候 time|昨日 yesterday/yesterday|今日 today/today|明日 tomorrow/tomorrow|昨天 yesterday/yesterday|今天 today/today|明天 tomorrow/tomorrow|昨夜 last night/last night|今夜 tonight/tonight|今年 this year/this year|明年 next year/next year|來年 next year/next year|去年 last year/last year|一年 one year/one year|千年 a thousand years/a thousand years|一朵花 one flower/one flower|一片 one petal/one petal|一點 little/a little|一句 one line/one line|一個字 one word/one word|一字 one word/one word|一聲 one sound/one sound|一枝 one branch/one branch|一天 one day/one day|一月 one month/one month|一歲 one age/one age|每年 every year/every year|每個字 every word/every word|每一年 every year/every year|兩人 two/the two of us|我倆 two/the two of us|什麼 what/what|多少 how much/how much|幾年 how many years/how many years`)) {
  const [bare, alone] = en.split("/");
  THINGS[zh] = [bare, alone];
}

/** Adjectives; also what a thing can simply be. */
const QUALITIES: Record<string, string> = Object.fromEntries(
  entries(`一樣 the same|白 white|紅 red|青 green|藍 blue|黃 yellow|暖 warm|冷 cold|寒 cold|涼 cool|清 clear|明 bright|亮 bright|美 beautiful|好 good|老 old|小 little|新 new|舊 old|遠 far away|近 near|深 deep|長 long|輕 light|重 heavy|空 empty|滿 full|盈 brimming|醉 drunk|真 true|多 many|少 few|早 early|晚 late|遲 late|久 long|香 fragrant|寂 silent|完 finished|碎 broken|慢 slow|直 straight|同 the same|初 first|玉 jade`)
);

const WHEN: Record<string, string> = Object.fromEntries(
  entries(`明年 next year|來年 next year|去年 last year|昨年 last year|今年 this year|每年 every year|每一年 every year|年年 year after year|一年一年 year after year|歲歲 age after age|歲歲年年 age after age|日日 day after day|夜夜 night after night|每天 every day|每日 every day|每一天 every day|每夜 every night|昨日 yesterday|昨天 yesterday|昨夜 last night|今日 today|今天 today|今夜 tonight|今晚 tonight|今朝 this morning|明日 tomorrow|明天 tomorrow|來日 some day|一年 for a year|千年 for a thousand years|一千年 for a thousand years|一生 all my life|一生一世 all my life|一世 for a lifetime|今生 in this life|來生 in the next life|永 forever|每次 every time|一次 once|一日 one day|一天 one day|那年 that year|當年 back then|十年 for ten years|春天 in spring|春來 when spring comes|早晚 sooner or later|如今 these days|此時 now|今 now`)
);
const AHEAD = new Set(["明年", "來年", "明日", "明天", "來日", "來生"]);

interface Verb {
  zh: string;
  /** go, goes, went, going, gone */
  forms: [string, string, string, string];
  /** come, fallen, gone: for "has come". */
  since: string;
  /** Rather a state than an action. */
  state: boolean;
  /** "i" takes no object; "c" takes a sentence; "h" takes "you sing" (hear, see); "w" takes "you to sing". */
  takes: string;
  /** Goes between the verb and an object that is a thing or person. */
  link: string;
}
const third = (v: string) =>
  v === "have" ? "has" : /(s|sh|ch|x|o)$/.test(v) ? v + "es" : /[^aeiou]y$/.test(v) ? v.slice(0, -1) + "ies" : v + "s";
const ing = (v: string) =>
  /ie$/.test(v) ? v.slice(0, -2) + "ying" : /[^e]e$/.test(v) ? v.slice(0, -1) + "ing" : /^(get|stop|let|run|forget)$/.test(v) ? v + v.at(-1) + "ing" : v + "ing";
const past = (v: string) => (/e$/.test(v) ? v + "d" : /[^aeiou]y$/.test(v) ? v.slice(0, -1) + "ied" : v + "ed");
/** character(s) : verb [+ rest] : past : kind : link */
const SINCE: Record<string, string> = { come: "come", go: "gone", fall: "fallen", wake: "woken", grow: "grown", fly: "flown", rise: "risen", ring: "rung", know: "known" };
const VERBS: Verb[] = `
愛:love::s|戀:love::s|疼:cherish::s|聽見:hear:heard:h|聽到:hear:heard:h|聽得見:can hear:could hear:sh|聽不見:cannot hear:could not hear:sh|聽聞:hear:heard:h|聽:listen::h:to|聞:hear:heard:h
唱:sing:sang:c|歌:sing:sang|記得:remember::sc|記:remember::sc|憶:recall::s|知道:know:knew:sc|知:know:knew:sc|識:know:knew:s|認識:know:knew:s|問:ask::c|問起:ask::c:after|答:answer::|夢見:dream::h:of|夢到:dream::h:of|夢:dream::h:of|想起:think:thought:c:of|想念:miss::s|想:miss::s|念:long::s:for|思:long::s:for|要:want::sw|願:wish::sc:for|怕:fear::sc|等候:wait::w:for|等待:wait::w:for|等:wait::w:for|待:wait::w:for|候:wait::w:for
說:say:said:c|告訴:tell:told|訴:tell:told|寫:write:wrote|念起:recall::|喚:call::h|喊:call::h:for|叫:call::h|忘記:forget:forgot:c|忘了:forget:forgot:c|忘:forget:forgot:c|看見:see:saw:h|看到:see:saw:h|見到:see:saw:h|見:see:saw:h|看:look::h:at|望:gaze::h:at|照:shine:shone::on|尋:look:looked::for|買:buy:bought|賣:sell:sold|換:exchange::|做:make:made|留:keep:kept|帶:bring:brought|穿:wear:wore|戴:wear:wore|繡:embroider::|學:learn::c|教:teach:taught:h|讓:let:let:h|依:lean:leaned::on|隨:follow::|與:go:went::with|伴:stay:stayed::with|親:kiss::|吻:kiss::|懷:hold:held|謝:thank::|笑:laugh::i|哭:cry::i|睡:sleep:slept:i|醒:wake:woke:i|醉:grow drunk:grew drunk:i|老:grow old:grew old:i|回來:come back:came back:i|歸來:come home:came home:i|回家:go home:went home:i|歸:come home:came home:i|返:return::i|回:return::i|來:come:came:i|去:go:went:i|走:leave:left:i|離:leave:left:|留下:stay::i|住:live::i|飛:fly:flew:i|落:fall:fell:i|開:open::i|吹:blow:blew:|起:rise:rose:i|流:flow::i|響:ring:rang:i|相見:meet:met:i|相識:know each other:knew each other:i|相知:know each other's heart:knew each other's heart:i|相思:long for each other:longed for each other:i|相忘:forget each other:forgot each other:i|相愛:love each other:loved each other:i|相逢:meet:met:i|逢:meet:met:|有:have:had:s|給:give:gave:|寄給:send:sent::to|寄:send:sent|還給:give it back:gave it back::to|還:give back:gave back|唱給:sing:sang::to|說給:speak:spoke::to|寫給:write:wrote::to|成:become:became|像:resemble::s|似:resemble::s|共:share:|同:go:went::with|到:reach:`
  .trim()
  .split(/[|\n]+/)
  .map((entry) => {
    const [zh, v, before = "", kind = "", link = ""] = entry.split(":");
    const [first, ...rest] = v.split(" ");
    const tail = rest.length ? ` ${rest.join(" ")}` : "";
    const fixed = /^can/.test(v);
    return {
      zh,
      forms: [v, fixed ? v : third(first) + tail, before || past(first) + tail, fixed ? v : ing(first) + tail] as Verb["forms"],
      since: SINCE[first] ? SINCE[first] + tail : before || past(first) + tail,
      state: kind.includes("s"),
      takes: kind.replace("s", ""),
      link,
    };
  })
  .sort((a, b) => b.zh.length - a.zh.length);

/** What comes before the verb. */
type Adverb = "too" | "still" | "not" | "never" | "will" | "can" | "want" | "again" | "truly" | "always" | "only" | "all" | "then" | "already" | "once" | "softly" | "together" | "come" | "now" | "dont" | "more" | "slowly";
const ADVERBS: [string, Adverb][] = [
  ["不曾", "never"], ["未曾", "never"], ["真的", "truly"], ["輕輕", "softly"], ["慢慢", "slowly"], ["一起", "together"], ["沒有", "never"], ["不要", "dont"], ["可以", "can"],
  ["也", "too"], ["亦", "too"], ["還", "still"], ["猶", "still"], ["不", "not"], ["沒", "never"], ["未", "never"], ["要", "will"], ["會", "will"], ["將", "will"],
  ["能", "can"], ["可", "can"], ["願", "want"], ["想", "want"], ["又", "again"], ["再", "again"], ["真", "truly"], ["總", "always"], ["永", "always"], ["只", "only"],
  ["都", "all"], ["皆", "all"], ["就", "then"], ["已", "already"], ["曾", "once"], ["輕", "softly"], ["同", "together"], ["共", "together"], ["別", "dont"], ["來", "come"], ["更", "more"], ["才", "only"],
]; // prettier-ignore

/** A person or thing in a sentence. */
interface Noun extends Person {
  length: number;
}
const thing = (text: string, length: number, plural = false): Noun => ({
  s: text, o: text, p: /s$/.test(text) ? `${text}'` : `${text}'s`, be: plural ? "are" : "is", length,
}); // prettier-ignore
const alone = ([bare, whole]: [string, string?]) => whole ?? `the ${bare}`;
const isPlural = (text: string) => /(flowers|years|stars|clouds|tears|words|eyes|sisters)$/.test(text);

/** Ways to read a person or thing at the start of `s`, longest first. */
function nouns(s: string, deep = 0): Noun[] {
  const found: Noun[] = [];
  const firsts: Noun[] = [];
  for (let n = Math.min(4, s.length); n > 0; n--) {
    const zh = s.slice(0, n);
    if (Object.hasOwn(PEOPLE, zh)) firsts.push({ ...PEOPLE[zh], length: n });
    else if (Object.hasOwn(THINGS, zh)) firsts.push(thing(alone(THINGS[zh]), n, isPlural(THINGS[zh][0])));
    else if (Object.hasOwn(QUALITIES, zh)) {
      const de = s[n] === "的" ? 1 : 0;
      for (let m = Math.min(4, s.length - n - de); m > 0; m--) {
        const what = THINGS[s.slice(n + de, n + de + m)];
        const word = QUALITIES[zh].replace("far away", "distant");
        if (what) firsts.push(thing(word.startsWith("the ") ? `${word} ${what[0]}` : `the ${word} ${what[0]}`, n + de + m, isPlural(what[0])));
      }
    }
  }
  for (const first of firsts) {
    found.push(first);
    // Somebody's something, possibly more than once: 我的花兒的名字.
    let owner = first;
    for (;;) {
      const de = s[owner.length] === "的" ? 1 : 0;
      if (!de && !(owner === first && first.own)) break;
      const rest = s.slice(owner.length + de);
      let m = Math.min(4, rest.length);
      const fits = (zh: string) => Object.hasOwn(THINGS, zh) && zh !== "時候" && (de === 1 || !Object.hasOwn(WHEN, zh));
      while (m > 0 && !fits(rest.slice(0, m))) m--;
      if (!de && /^夢[見到]/.test(rest)) break; // "I dream of", not "my dream sees"
      if (m === 0) {
        if (de && owner.own) found.push({ ...thing(owner.own, owner.length + 1) });
        break;
      }
      const bare = THINGS[rest.slice(0, m)][0];
      owner = thing(`${owner.p} ${bare}`, owner.length + de + m, isPlural(bare));
      found.push(owner);
    }
  }
  // The song you sing: 你唱的歌.
  if (deep < 1) {
    for (let at = s.indexOf("的"); at > 0; at = s.indexOf("的", at + 1)) {
      for (let m = Math.min(4, s.length - at - 1); m > 0; m--) {
        const zh = s.slice(at + 1, at + 1 + m);
        if (!Object.hasOwn(THINGS, zh) || zh === "時候") continue;
        const that = clause(s.slice(0, at), deep + 1);
        if (that && that.subject) found.push(thing(`${alone(THINGS[zh])} ${that.text}`, at + 1 + m, isPlural(THINGS[zh][0])));
        break;
      }
    }
  }
  return found.sort((a, b) => b.length - a.length);
}

interface Clause {
  text: string;
  question: boolean;
  subject: boolean;
  /** A time or a "not" with nobody it belongs to: "year after year come". */
  bare: boolean;
}

/** `do`, put together for one subject and tense. */
function predicate(
  who: Person | null,
  forms: Verb["forms"],
  adverbs: readonly Adverb[],
  after: string,
  tense: "now" | "past" | "on" | "since",
  asks: boolean,
  bare: boolean
): string {
  const has = (a: Adverb) => adverbs.includes(a);
  if (has("once")) tense = "past";
  const be = forms[0] === "be";
  const fixed = forms[0].startsWith("can");
  const s = who?.s ?? "";
  const is3 = who?.be === "is";
  const mid = (["all", "still", "once", "truly", "always", "only", "softly", "slowly"] as Adverb[]).filter(has).join(" ");
  const inner = [has("come") ? "come to" : "", has("want") ? "want to" : ""].filter(Boolean).join(" ");
  const tail = [after, has("again") ? "again" : "", has("together") ? "together" : "", has("already") && tense !== "past" ? "already" : "", has("too") ? "too" : "", has("then") ? "then" : ""]
    .filter((word, i) => word && (i === 0 || !after.endsWith(word)))
    .join(" ");
  const not = has("not") || has("never");
  if (has("dont")) return ["don't", mid, forms[0], tail].filter(Boolean).join(" ");
  if (bare && !not && !has("will") && !has("can")) return [s && who!.o, mid, inner, forms[0], tail].filter(Boolean).join(" ");
  const modal = has("will") ? "will" : has("can") ? "can" : "";
  if (modal && !fixed) {
    const start = asks ? `${modal} ${s}` : `${s} ${modal}`;
    return [start.trim(), not ? "not" : "", mid, inner, forms[0], tail].filter(Boolean).join(" ");
  }
  if (tense === "since" && who && !not && !inner) {
    const have = is3 ? "has" : "have";
    return [asks ? `${have} ${s}` : `${s} ${have}`, mid, forms[2], tail].filter(Boolean).join(" ");
  }
  if (tense === "since") tense = "past";
  if (be || tense === "on") {
    const is = tense === "past" && be ? (who?.be === "are" ? "were" : "was") : (who?.be ?? "");
    const start = asks ? `${is} ${s}` : `${s} ${is}`;
    return [start.trim(), not ? "not" : "", mid, tense === "on" ? forms[3] : "", tail].filter(Boolean).join(" ");
  }
  if (fixed && asks && who) return [forms[tense === "past" ? 2 : 0].split(" ")[0], s, mid, "hear", tail].filter(Boolean).join(" ");
  if (fixed) return [s, mid, tense === "past" ? forms[2] : forms[0], tail].filter(Boolean).join(" ");
  if (who?.s === "who" && !not) return [s, mid, inner || (tense === "past" ? forms[2] : forms[1]), inner ? forms[0] : "", tail].filter(Boolean).join(" ");
  if (asks || not) {
    const aux = tense === "past" || has("never") ? "did" : is3 ? "does" : "do";
    if (!who) return [not ? (has("never") ? "never" : "not") : "", mid, inner, forms[0], tail].filter(Boolean).join(" ");
    const start = asks ? `${aux} ${s}` : `${s} ${aux}`;
    return [start, not ? "not" : "", mid, inner, forms[0], tail].filter(Boolean).join(" ");
  }
  if (inner) {
    const lead = has("come") ? (tense === "past" ? "came to" : is3 ? "comes to" : "come to") : is3 ? "wants to" : "want to";
    return [s, mid, lead, has("come") && has("want") ? "want to" : "", forms[0], tail].filter(Boolean).join(" ");
  }
  return [s, mid, tense === "past" ? forms[2] : is3 ? forms[1] : forms[0], tail].filter(Boolean).join(" ");
}

const THINK: Verb["forms"] = ["think", "thinks", "thought", "thinking"];
const BE: Verb["forms"] = ["be", "is", "was", "being"];

/** Read all of `s` as one sentence, or give up. `bare` asks for "you sing" as in "I hear you sing". */
function clause(s: string, deep = 0, bare = false): Clause | null {
  if (!s || deep > 3 || s.length > 14) return null;
  if (deep > 0 && !bare && BOOK.has(s) && !/^(the|a|an|one|to) /.test(BOOK.get(s)!) && /^(我|你|妳|她|花|月|春|風|雪)/.test(s)) {
    const text = BOOK.get(s)!;
    return { text, question: text.endsWith("?"), subject: true, bare: false };
  }
  let body = s;
  let when = "";
  let ahead = false;
  for (let n = 4; n > 0; n--) {
    const zh = body.slice(0, n);
    if (Object.hasOwn(WHEN, zh) && !/^[了嗎呀啊啦呢]*$/.test(body.slice(n))) {
      when = WHEN[zh];
      ahead = AHEAD.has(zh);
      body = body.slice(n);
      break;
    }
  }
  let end = "";
  while (/[嗎麼呀啊啦呢吧兮嘛]$/.test(body)) {
    end = body.at(-1)! + end;
    body = body.slice(0, -1);
  }
  const asks = /[嗎麼]/.test(end);
  let done = false;
  if (/[^為]了$/.test(body)) {
    done = true;
    body = body.slice(0, -1);
  }
  if (!body) return null;

  const wrap = (text: string, subject: boolean): Clause => ({
    text: [when && !asks ? when + (subject ? "," : "") : "", /[呀啊兮]/.test(end) && deep === 0 ? "oh," : "", text, when && asks ? when : "", /呢/.test(end) && deep === 0 ? "…" : ""].filter(Boolean).join(" ").replace(" …", "…"),
    question: asks || /^(who|whose)\b/.test(text),
    subject,
    bare: !subject && (when !== "" || /^(oh, )?not /.test(text)),
  });

  const subjects: (Noun | null)[] = [...nouns(body, deep), null];
  for (const who of subjects) {
    let rest = body.slice(who?.length ?? 0);
    if (!rest) continue;
    let at = when;
    if (who) {
      for (let n = 4; n > 1; n--) {
        if (Object.hasOwn(WHEN, rest.slice(0, n)) && rest.length > n) {
          at = WHEN[rest.slice(0, n)];
          rest = rest.slice(n);
          break;
        }
      }
    }
    const text = verbPhrase(who, rest, [], { done, asks, ahead, deep, bare });
    if (text === null) continue;
    if (at !== when) return wrap(`${text} ${at}`, Boolean(who));
    return wrap(text, Boolean(who));
  }
  return null;
}

interface Mood {
  done: boolean;
  asks: boolean;
  ahead: boolean;
  deep: number;
  bare: boolean;
}

function verbPhrase(who: Noun | null, s: string, adverbs: readonly Adverb[], mood: Mood): string | null {
  if (!s) return null;
  const { done, asks, ahead, deep, bare } = mood;
  for (const [zh, adverb] of ADVERBS) {
    if (!s.startsWith(zh) || s.length === zh.length || adverbs.length > 3 || /^(還給|想起|想念)/.test(s)) continue;
    const text = verbPhrase(who, s.slice(zh.length), adverbs.includes(adverb) ? adverbs : [...adverbs, adverb], mood);
    if (text !== null) return text;
  }
  const say = (forms: Verb["forms"], after: string, tense: "now" | "past" | "on" | "since") =>
    predicate(who, forms, ahead && tense === "now" && forms !== BE && !adverbs.includes("will") ? [...adverbs, "will"] : adverbs, after, tense, asks, bare);
  const join = (...parts: string[]) => parts.filter(Boolean).join(" ");

  // To be: here, somewhere, something.
  if (s[0] === "在") {
    const place = s.slice(1);
    if (!place) return say(BE, done ? "here now" : "here", "now");
    const where = locate(place);
    if (where) return say(BE, where, "now");
    const verb = VERBS.find((v) => place.startsWith(v.zh) && !v.state);
    if (verb) {
      const after = objects(verb, place.slice(verb.zh.length), deep);
      if (after !== null) return say(verb.forms, after, "on");
    }
  }
  if (s[0] === "是" && s.length > 1) {
    if (s === "是誰") return join(who ? `who ${who.be} ${who.s}` : "who is it", adverbs.includes("too") ? "too" : "");
    const what = nouns(s.slice(1), deep).find((n) => n.length === s.length - 1);
    if (what) return say(BE, what.o, "now");
    if (Object.hasOwn(QUALITIES, s.slice(1).replace(/的$/, ""))) return say(BE, QUALITIES[s.slice(1).replace(/的$/, "")], "now");
  }
  if (who && Object.hasOwn(QUALITIES, s) && !VERBS.some((v) => v.zh === s && done)) return say(BE, join(QUALITIES[s], done ? "now" : ""), "now");

  if (s[0] === "說" && Object.hasOwn(PEOPLE, s.slice(1))) return say(["speak", "speaks", "spoke", "speaking"], `of ${PEOPLE[s.slice(1)].o}`, done ? "past" : "now");
  for (const verb of VERBS) {
    if (!s.startsWith(verb.zh)) continue;
    let rest = s.slice(verb.zh.length);
    let past = done || verb.zh === "忘了";
    if (/^[了過]/.test(rest)) {
      past = true;
      rest = rest.slice(1);
    } else if (rest[0] === "著") rest = rest.slice(1);
    let after = objects(verb, rest, deep);
    if (after === null) continue;
    if (who?.own && rest && who.o === after) after = who.s === "I" ? "myself" : who.s === "we" ? "ourselves" : `${who.p}self`;
    else if (who?.own && verb.link && after === `${verb.link} ${who.o}`) after = `${verb.link} ${who.s === "I" ? "my" : who.p}self`;
    if (verb.zh === "想" && !after) return say(THINK, "", past ? "past" : "now");
    if (past && verb.state && !verb.zh.startsWith("忘")) return say(verb.forms, join(after, adverbs.includes("not") ? "any more" : "now"), "now");
    if (past && verb.takes.includes("i") && who?.s !== "who") return say([verb.forms[0], verb.forms[1], verb.since, verb.forms[3]], after, "since");
    if (verb.zh === "要" && !after) after = "it";
    return say(verb.forms, after, past ? "past" : "now");
  }
  return null;
}

const SIDES: Record<string, string> = { 裏: "in", 裡: "in", 中: "in", 上: "on", 下: "under", 前: "before", 邊: "beside", 後: "behind" };
/** "in the dream" */
function locate(s: string): string | null {
  if (/^[這那][裏裡]$/.test(s)) return s[0] === "這" ? "here" : "there";
  const side = SIDES[s.at(-1)!];
  const at = nouns(side ? s.slice(0, -1) : s, 1).find((n) => n.length === s.length - (side ? 1 : 0));
  if (!at) return null;
  return `${side ?? (Object.hasOwn(PEOPLE, s) ? "with" : "in")} ${at.o}`;
}

/** Whatever follows the verb: nothing, somebody, something, a sentence. Null if it cannot be read. */
function objects(verb: Verb, s: string, deep: number): string | null {
  const { takes, link } = verb;
  if (!s) return "";
  const linked = (o: string) => (link ? `${link} ${o}` : o);
  if (takes.includes("i")) {
    const where = locate(s);
    return where && /^在/.test(s) ? where : null;
  }
  const things = nouns(s, deep);
  const whole = things.find((n) => n.length === s.length);
  if (whole) {
    if (/給$/.test(verb.zh) && /的$/.test(s)) return null; // what I give you
    if (verb.zh === "給" && whole.own) return `it to ${whole.o}`;
    return linked(whole.o);
  }
  // Give me a name; sing for you to hear.
  for (const to of things) {
    const rest = s.slice(to.length);
    if (/給$/.test(verb.zh)) {
      if (rest === "聽") return `for ${to.o} to hear`;
      const what = nouns(rest, deep).find((n) => n.length === rest.length);
      if (what) return `${to.o} ${what.o}`;
    }
  }
  if (takes.includes("h") || takes.includes("w")) {
    for (const who of things) {
      const rest = s.slice(who.length);
      const doing = verbPhrase({ ...who, s: "" }, rest, [], { done: false, asks: false, ahead: false, deep: deep + 1, bare: true });
      if (doing !== null) return link === "of" ? `${link} ${who.p} ${doing}` && linked(`${who.o}: ${doing}`) : takes.includes("w") ? linked(`${who.o} to ${doing}`) : linked(`${who.o} ${doing}`);
    }
  }
  if (takes.includes("c")) {
    const that = clause(s, deep + 1);
    if (that) return /^(我|你|妳|花|月)/.test(s) || that.subject ? that.text.replace(/\?$/, "") : `"${that.text.replace(/\?$/, "")}"`;
  }
  const where = s[0] === "在" ? locate(s.slice(1)) : null;
  return where;
}

/** "when you come", and what is left after it. */
function whenever(s: string): { text: string; rest: string } | null {
  const found = /(的時候|時候|時)/.exec(s);
  if (!found || found.index === 0) return null;
  const before = s.slice(0, found.index);
  const rest = s.slice(found.index + found[0].length).replace(/^的$/, "");
  const season = /^([春夏秋冬])天?來$/.exec(before);
  if (season) return { text: `when ${THINGS[season[1]]?.[0] ?? "it"} comes`, rest };
  const that = clause(before);
  if (that && !that.question) return { text: that.subject ? `when ${that.text}` : `when I ${that.text}`, rest };
  const n = nouns(before).find((x) => x.length === before.length || before[x.length] === "的");
  return n && n.length >= before.length - 1 ? { text: `in ${n.p} time`, rest } : null;
}

export interface Reading {
  text: string;
  /** Whether it was understood as a whole, not just word by word. */
  whole: boolean;
  /** Understood, but probably no good English: "year after year love you", and most long lines. */
  clumsy?: boolean;
}

const readings = new Map<string, Reading>();

/** "唱你唱你": the same thing twice or more, which is no sentence with two verbs. */
function repeated(s: string): Reading | null {
  const chars = Array.from(s);
  for (let n = 2; n <= chars.length / 2; n++) {
    const once = chars.slice(0, n).join("");
    if (BOOK.has(s) || chars.length % n || once.repeat(chars.length / n) !== s) continue;
    const { text, ...rest } = readPhrase(once);
    return { text: Array(chars.length / n).fill(text).join(", ").replace(/\?,/g, ","), ...rest };
  }
  return null;
}

/** The rules are good at lines of up to so many characters. */
const SURE = 7;

/** English that no rule should be proud of: 'I say "come"', "my name's own", "the voice you come". */
const CLUMSY = new RegExp(
  [
    `"|'s? own\\b|'s one\\b|\\bnow too\\b|^what .* too$|\\bwhom\\b|, say$|.\\bhow (?:many|much)\\b|\\b(too|again|still|the) \\1\\b`,
    `\\b(the|my|your) (?!year|day|night|spring|autumn|road|dream|time|place)[a-z]+ (I|you|she|he|we|they) (come|came|go|went|return|sleep|wake|am here|are here|is here)\\b`,
  ].join("|"),
);

/** One phrase: the text between two punctuation marks. */
export function readPhrase(s: string): Reading {
  const known = readings.get(s);
  if (known) return known;
  const reading = repeated(s) ?? understand(s) ?? pieces(s);
  if (!BOOK.has(s) && CLUMSY.test(reading.text)) reading.clumsy = true;
  if (readings.size > 4000) readings.clear();
  readings.set(s, reading);
  return reading;
}

function understand(s: string): Reading | null {
  const thing = BOOK.has(s) ? null : /^(.+)是什麼$/.exec(s);
  const named = thing && nouns(thing[1]).find((n) => n.length === thing[1].length);
  if (named) return { text: `what ${named.be} ${named.s}?`, whole: true };
  // "You sing what" is the question "do you sing" with a "what" in front of it.
  const open = BOOK.has(s) ? null : /^(.+)(什麼|哪裏)$/.exec(s);
  const asked = open && understand(`${open[1]}嗎`);
  if (asked?.whole && /^(do|does|did|am|are|is|will|can|have|has) .*\?$/i.test(asked.text)) {
    return { text: `${open![2] === "什麼" ? "what" : "where"} ${asked.text.replace(/ (it|here)\?$/, "?")}`, whole: true };
  }
  const set = BOOK.get(s);
  if (set) return { text: set, whole: true };
  const time = whenever(s);
  if (time) {
    if (!time.rest) return { text: time.text, whole: true };
    const rest = BOOK.get(time.rest) ?? clause(time.rest)?.text;
    if (rest) return { text: `${time.text}, ${rest}`, whole: true };
  }
  const noun = nouns(s).find((n) => n.length === s.length);
  const that = clause(s);
  // "The song you sing" is a thing, but "you hear my voice" is not.
  if (that && !(noun && noun.length === s.length && /的/.test(s) && !that.subject)) {
    return { text: that.text + (that.question && !that.text.endsWith("?") ? "?" : ""), whole: true, clumsy: that.bare };
  }
  if (noun) return { text: noun.own && noun.length === 1 ? noun.o : noun.o, whole: true };
  if (Object.hasOwn(QUALITIES, s)) return { text: QUALITIES[s], whole: true };
  const same = /^(.+?)如(.+)$/.exec(s);
  if (same) {
    const [one, other] = [understand(same[1]), BOOK.get(`如${same[2]}`) ?? nouns(same[2]).find((n) => n.length === same[2].length)?.o];
    if (one && other) return { text: `${one.text}, ${other.startsWith("as ") || other.startsWith("like ") ? other : `like ${other}`}`, whole: true };
  }
  const tail = /^(.+)([的兒也])$/.exec(s);
  if (tail) {
    const [, stem, end] = tail;
    const sentence = end === "的" ? clause(stem) : null;
    if (sentence?.subject && !sentence.question) return { text: `what ${sentence.text.replace(/\b(gives?|gave) it to /, "$1 ")}`, whole: true };
    const inner = understand(stem);
    if (inner && !/[?!]$/.test(inner.text)) {
      const owned = nouns(stem).find((n) => n.length === stem.length);
      if (end !== "的") return { text: end === "兒" ? inner.text : `${inner.text}, too`, whole: true };
      if (owned) return { text: `${owned.p} own`, whole: true };
    }
  }
  const oh = /^(.+)[呀啊兮]$/.exec(s);
  if (oh) {
    const inner = understand(oh[1]);
    if (inner) return { text: `oh, ${inner.text}`, whole: true };
  }
  // The same thing twice or more.
  const twice = /^(.{1,4}?)\1+$/.exec(s);
  if (twice) {
    const inner = understand(twice[1]);
    if (inner) return { text: Array(s.length / twice[1].length).fill(inner.text).join(", "), whole: true };
  }
  const place = SIDES[s.at(-1)!] && s.length > 1 ? locate(s) : null;
  return place ? { text: place, whole: true } : null;
}

/** As few pieces as possible, each of which can be read. */
function pieces(s: string): Reading {
  const chars = Array.from(s);
  const best: { cost: number; words: string[]; whole: boolean }[] = [{ cost: 0, words: [], whole: true }];
  for (let end = 1; end <= chars.length; end++) {
    best[end] = { cost: Infinity, words: [], whole: false };
    for (let start = Math.max(0, end - 9); start < end; start++) {
      const part = chars.slice(start, end).join("");
      const read = part.length === 1 && !BOOK.has(part) ? null : understand(part);
      if (!read && end - start > 1) continue;
      const word = read?.text ?? (isHan(part) ? glossOf(part)!.short : part);
      const cost = best[start].cost + (read ? 10 : 14) - (end - start) * 0.01;
      if (cost < best[end].cost) best[end] = { cost, words: [...best[start].words, word], whole: best[start].whole && read !== null };
    }
  }
  // Little words left over at the end of a piece say nothing on their own in English.
  const asks = best[chars.length].words.at(-1) === "is it?";
  const words = best[chars.length].words.filter((w, i) => i === 0 || !["'s", "done", "is it?"].includes(w));
  const text = words.join(", ").replace(/\?,/g, "?");
  return { text: asks && !text.endsWith("?") ? `${text}?` : text, whole: best[chars.length].whole && words.length < 3, clumsy: words.length > 1 };
}

const MARKS: Record<string, string> = { "。": ".", "，": ",", "？": "?", "！": "!" };

export interface Line extends Reading {
  /** The Chinese, with its punctuation. */
  zh: string;
  /** Where it starts, in characters of the whole text. */
  at: number;
}

/**
 * Cut a text into sentences and read each: a sentence ends with 。？！, a line break or "~".
 */
export function readText(text: string): Line[] {
  const lines: Line[] = [];
  let at = 0;
  for (const [zh] of text.matchAll(/[~\n ]*[^。？！~\n]*[。？！]*[~\n]*(?=$|[^~\n])/g)) {
    const length = Array.from(zh).length;
    if (/[^\s~]/.test(zh)) lines.push({ zh, at, ...readSentence(zh) });
    at += length;
  }
  return lines;
}

export function readSentence(zh: string): Reading {
  let text = "";
  let whole = true;
  let clumsy = false;
  let made = 0; // characters whose English was put together, not looked up
  for (const [, phrase, mark] of zh.matchAll(/([^。，？！\n~ ]*)([。，？！\n~ ]|$)/g)) {
    if (phrase) {
      const read = readPhrase(phrase);
      whole &&= read.whole;
      if (!BOOK.has(phrase)) made += Array.from(phrase).length;
      clumsy ||= made > SURE || (read.clumsy ?? false);
      text += (text && !/\s$/.test(text) ? " " : "") + read.text;
    }
    const sign = MARKS[mark];
    if (!sign || !text) continue;
    if (/[?!]$/.test(text)) {
      if (sign === ",") text = text.replace(/\?$/, ",");
    } else if (/…$/.test(text) && sign === ".") continue;
    else if (/[,.]$/.test(text)) text = text.slice(0, -1) + sign;
    else text += sign;
  }
  text = text.replace(/\s+/g, " ").replace(/\bi\b/g, "I").trim();
  return { text: text.replace(/^("?)([a-z])/, (_, q: string, c: string) => q + c.toUpperCase()), whole, clumsy };
}
