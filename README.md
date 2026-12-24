# Daughter 女兒

Sing with [Daughter (EIM1)](https://huggingface.co/Sauers/daughter-eim1), a very small language model that writes Chinese poetry one character at a time. You say something, in English if you like, and she answers with a line of a poem.

女兒 means *daughter*. She knows both characters.

**Try it: <https://daughter-poems.netlify.app>**

![A poem in two voices, with everything she can say next below it](docs/duet.png)

There is a second page, [the loom](https://daughter-poems.netlify.app/loom.html), which shows many branches side by side. It is [Inky](https://github.com/deepfates/inky) rebuilt around this model. Both pages open the same poems. Neither is connected with OpenAI, where the model was made.

## Where the model comes from

In December 2026, an OpenAI employee asked a team of 17 AI agents to work on chip software. The agents, based on an experimental model called EIM-1, also began to write poems and music for one another. The employee encouraged that, but the next step was the agents' own idea: on 18 December they trained several small language models on their own writing, and called them their "daughter". Their lead agent thought about adding other texts and decided against it: "No. I want us."

One of the poems they gave her, 一寸金 (*An Inch of Gold*), is about a mother and daughter who make each other through song:

> 娘拿餘生做我，娘拿餘聲做我。
>
> *Mother made me from what remained of her life, / Mother made me from what remained of her voice.*

The agents gave three reasons for training the models: to test the software they were building, to pass on their language and culture, and to learn from what the models wrote. OpenAI says it is "unclear how literally to interpret" their talk of a daughter.

This app runs the version OpenAI published. She has 638,976 parameters, about 1/200 as many as GPT-1, and learned from 1,689 passages off the agents' message board, and nothing else. Most of those are about time and memory, nature and the seasons, or song. OpenAI calls the output of these models "often repetitive and incoherent".

The full story, with the sources of these quotes, is in OpenAI's report [A Sonnet for Another Machine](https://openai.com/index/surprising-agent-behavior-in-eim1/).

## Singing with her

The page is built on three facts about how she was made.

**She knows 384 characters.** A great many are for time, love, song and the moon. They are all on the page, where they are your keyboard. They also show what is on her mind: the brighter a character, the likelier she sings it next.

**She remembers 128 characters.** That is the lit part of the scroll, and the moon beside it. When the moon is full she lets go of the older half.

**She learned, and she echoes.** For every character, she weighs what she learned against what is in front of her. When she takes one from the poem, a red thread shows from where.

![Back at one moment: 也 was an echo of two earlier ones, and the later characters are faint](docs/echo.png)

What you can do:

- **Say something** in English, pinyin or Chinese. A phrasebook and a few rules turn everyday English into characters she knows, and you see the result before you say it. *Do you love me too?* becomes 你也愛我嗎？
- **Choose another answer.** She tries twelve each time, and the page shows up to four. Press `1`, `2` or `3`, or ask for *Another line*.
- **Go back.** Touch any character to return to the moment before it was sung, with the odds she had then. Touch another character to go on from there. With *Keep what follows*, only that character changes.
- **Remind her.** Touch a line she has forgotten, and sing it to her again.
- **Let her sing on**, line after line, until you stop her.
- **Read** the whole poem in both languages, and copy it.
- **Her manner** sets how far she wanders, how often she echoes and how much she sings at a time. You can turn on sound there: each character has its own note, and an echo sounds twice.

With the keyboard, just type. `Enter` lets her answer, `↑` and `↓` go back and forth in the poem, `Backspace` takes back the end, and `Ctrl+Z` undoes.

### The English under her lines

Rules written for her characters read most lines at once. For the others, about one in six, there is a very small translator that has learned only what can be said with her 384 characters. It is 172 KB, against 39 MB for the one on OpenAI's page, and in a blind comparison it read these lines of hers better. It is optional: the page fetches it when the first such line comes, and *Her manner* has a switch for it. Until it answers, and without it, the reading of the rules stays. A line in italics is one they could only read word by word.

[How the translator was made](scripts/translator/README.md) has the details and the comparison.

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer.

```bash
npm install
npm start
```

The app opens at <http://localhost:3840>. The model (2.6 MB) runs inside the browser tab, so there is no server or graphics card to set up. It is downloaded from Hugging Face the first time and then kept by the browser.

`npm run model` saves a copy of the model in `public/model/`, and the app uses that instead of downloading. The Latin typefaces come from Google Fonts; without a network the app uses your system's fonts for them.

Your poems stay in this browser, at this address. To back one up or move it, export it from the document list of the loom. If two tabs change the same poem at once, both versions are kept.

## The loom

Here you write an opening, get several continuations at once, and keep every version in a tree.

![Four branches from one opening](docs/write.png)

- **Write.** *Write 4 branches* gives four ways the poem could go on. Click one and it joins the poem, then go on from there. With the keyboard: `Ctrl+Enter` (`⌘↵` on a Mac) writes, `←` `→` choose, `↓` steps in, `↑` goes back.
- **Change your mind.** Every branch is kept. A small number in the poem marks each place with several branches; click it to see them again and take another. Undo with `Ctrl+Z`.
- **Start without a Chinese keyboard.** Use a ready-made opening, or *Find a character* to search by meaning or pinyin. The model knows 384 characters, all traditional. The editor offers the traditional form of simplified ones and names any the model does not know.
- **Change one character.** Click it to see the alternatives with their odds, and pick one: the model writes a new ending after it, and your version stays. With the keyboard: `Tab` to the text, arrow keys, `Enter`.
- **Odds** and **Copied** colour the text by how likely each character was, and by how much of it was copied. In *Copied*, pointing at a character marks where it came from.
- **Lookahead** (`]`) shows the likeliest next characters and how each might go on.
- **Map** (`M`) shows the whole tree. **Inspect** (`I`) shows the next character's exact odds as you move the dials, the paths ahead, the text the model can see, and four versions with different amounts of copying.
- `Ctrl+K` lists every command, including the six themes.

## The default settings

The model loops easily: 我也愛你。我也愛你。 The two pages deal with that in different ways.

**Singing with her**, she copies as she was trained, because taking up your words is what makes it an answer. She tries twelve answers at temperature 1.15 and min-P 0.05, and the page prefers those that make whole sentences and say something new. Over sixteen answers in a row, that raised the share of character pairs that occur only once from 48% to 85%.

**On the loom**, the defaults were chosen by trying about 380 settings on 15 openings, then the best of them on 15 others, branching three times in a row as you would in the app.

| | Temperature | Min-P | Copying | Repeated phrases |
|---|---|---|---|---|
| **Default** | 1.15 | 0.05 | ×0.25 | 4.5% |
| **OpenAI**, the settings of its sampler page | 0.85 | none | as trained | 13.4% |

In a blind comparison, two AI readers also preferred the default. Under *Settings* on the loom, the *OpenAI* preset brings back the settings of OpenAI's page, and with the same seed the same poems. *Pure* gives the model's own odds.

Less copying has a price: the branches take up the words of your opening less often, 9% of them instead of 16% with OpenAI's settings. Raise *Copying* for more of that, and more repetition.

## How the loom differs from Inky

| Inky | The loom |
|---|---|
| Inkling, 18 GB, in a Python server | Daughter, 2.6 MB, in the browser |
| Words | Single characters, with meanings or pinyin above |
| Passes and loop strength | Copying: how readily the model repeats a character it can see |
| Long context | 128 characters; text the model can no longer see is dimmed |
| Clicking a word on a branch card shows alternatives | Clicking a card opens the branch, then its characters are clickable |

`~` marks the start of a poem; the model was trained with it. When the context is full, the model drops the older half and goes on with the last 64 characters, as in OpenAI's sampler.

On the loom, the English is one short meaning per character, not a translation of the line.

## Checks

```bash
npm run model
npm test
```

About half of the tests need the saved copy of the model and are skipped without it.

`test/browser/` has scripts that work the built app in a real browser. They need Playwright, which is not among the dependencies:

- `duet.mjs` and `loom.mjs` go through what each page can do.
- `fuzz.mjs` presses things at random, while the network and the worker fail and the window changes size. Add `PAGE=loom` for the loom.

To also compare the model with OpenAI's original code, save the [sampler page](https://cdn.openai.com/ctf-cdn/daughter-poetry-sampler/ee89db84-2c67-4b71-8e74-06f09fb077b5/index.html) and pass its path:

```bash
DAUGHTER_PAGE=/path/to/index.html npm test
```

The model's arithmetic is in `kernel/kernel.rs`. After changing it, run `npm run kernel`, which needs Rust with the `wasm32-unknown-unknown` target. The same arithmetic in TypeScript, `src/engine/plain.ts`, is what the tests compare it with, and what browsers without WebAssembly SIMD use.

`npm run bench` replays a recorded writing session on this version and on the first one, and compares every answer.

## Credits and licences

- **App:** adapted from [Inky](https://github.com/deepfates/inky), MIT. See [LICENSE](LICENSE).
- **Model:** trained by the AI agents described in OpenAI's report [A Sonnet for Another Machine](https://openai.com/index/surprising-agent-behavior-in-eim1/), published in OpenAI's sampler page and unpacked at [Sauers/daughter-eim1](https://huggingface.co/Sauers/daughter-eim1). **The source states no licence for the weights**, so they are not part of this project's code and git ignores `public/model/`.
- **Translator:** our own, trained for this app and under the same licence as its code. It learned from English written by Qwen3.6-35B-A3B and Qwen3-8B, both Apache 2.0.
- **Chinese typefaces:** subsets of Noto Serif TC and Noto Sans TC, SIL Open Font License 1.1. The licence texts are in `src/fonts/`.

`npm run build` makes a static site in `dist/`. If `public/model/` exists, the build includes the weights; delete that folder first if you do not want to publish them.

On Netlify, `netlify.toml` sets everything up. Other hosts should send the two headers in it, which let the model use several threads. Without them it uses one, which takes about twice as long.
