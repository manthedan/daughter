# Daughter 女兒

A branching writing app for the model of the same name, [Daughter (EIM1)](https://huggingface.co/Sauers/daughter-eim1), a very small one that writes Chinese poetry one character at a time. It is [Inky](https://github.com/deepfates/inky) rebuilt around that model, and not connected with the people who made the model.

女兒 means *daughter*. The model knows both characters.

You write an opening, get several continuations at once, click any character to see what the model nearly wrote, and keep every version in a tree. You do not need to read Chinese: each character can carry its English meaning or its pinyin.

**Try it: <https://daughter-poems.netlify.app>**

![Four branches from one opening](docs/write.png)

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer.

```bash
npm install
npm start
```

The app opens at <http://localhost:3840>. The model (2.6 MB) runs inside the browser tab, so there is no server or graphics card to set up. It is downloaded from Hugging Face the first time and then kept by the browser.

`npm run model` saves a copy of the model in `public/model/`, and the app uses that instead of downloading. The Latin typefaces come from Google Fonts; without a network the app uses your system's fonts for them.

Your writing stays in this browser, at this address. Open the document list and export a tree to back it up or move it. If two tabs change the same document at once, both versions are kept.

## What you can do

- **Write.** `Ctrl+Enter` (`⌘↵` on a Mac) writes four branches. `←` `→` choose one, `↓` steps in, `↑` goes back. Undo with `Ctrl+Z`.
- **Start without a Chinese keyboard.** Use a ready-made opening, or *Find a character* to search by meaning or pinyin. The model knows 384 characters, all traditional. The editor offers the traditional form of simplified ones and names any the model does not know.
- **Change one character.** Click it to see the alternatives with their odds, and pick one to branch from there. With the keyboard: `Tab` to the text, arrow keys, `Enter`.
- **Odds** and **Copied** colour the text by how likely each character was, and by how much of it was copied. In *Copied*, pointing at a character marks where it came from.
- **Lookahead** (`]`) shows the likeliest next characters and how each might go on.
- **Map** (`M`) shows the whole tree. **Inspect** (`I`) shows the next character's exact odds as you move the dials, the paths ahead, the text the model can see, and four versions with different amounts of copying.
- `Ctrl+K` lists every command, including the six themes.

## The default settings

The model loops easily: 我也愛你。我也愛你。 So the defaults were chosen by trying about 380 settings on 15 openings, then the best of them on 15 others, branching three times in a row as you would in the app.

| | Temperature | Min-P | Copying | Repeated phrases |
|---|---|---|---|---|
| **Default** | 1.15 | 0.05 | ×¼ | 4.5% |
| **OpenAI**, the settings of its sampler page | 0.85 | none | as trained | 13.4% |

In a blind comparison, two AI readers also preferred the default. Under *Settings*, the *OpenAI* preset brings back the settings of OpenAI's page, and with the same seed the same poems. *Pure* gives the model's own odds.

Less copying has a price: the branches take up the words of your opening less often, 9% of them instead of 16% with OpenAI's settings. Raise *Copying* for more of that, and more repetition.

## How it differs from Inky

| Inky | This app |
|---|---|
| Inkling, 18 GB, in a Python server | Daughter, 2.6 MB, in the browser |
| Words | Single characters, with meanings or pinyin above |
| Passes and loop strength | Copying: how readily the model repeats a character it can see |
| Long context | 128 characters; text the model can no longer see is dimmed |
| Clicking a word on a branch card shows alternatives | Clicking a card opens the branch, then its characters are clickable |

`~` marks the start of a poem; the model was trained with it. When the context is full, the model drops the older half and goes on with the last 64 characters, as in OpenAI's sampler.

The English readings are one short meaning per character. They are not a translation of the line.

## Checks

```bash
npm test
```

To also compare the model with OpenAI's original code, save the [sampler page](https://cdn.openai.com/ctf-cdn/daughter-poetry-sampler/ee89db84-2c67-4b71-8e74-06f09fb077b5/index.html) and pass its path:

```bash
DAUGHTER_PAGE=/path/to/index.html npm test
```

The model's arithmetic is in `kernel/kernel.rs`. After changing it, run `npm run kernel`, which needs Rust with the `wasm32-unknown-unknown` target. The same arithmetic in TypeScript, `src/engine/plain.ts`, is what the tests compare it with, and what browsers without WebAssembly SIMD use.

`npm run bench` replays a recorded writing session on this version and on the first one, and compares every answer.

## Credits and licences

- **App:** adapted from [Inky](https://github.com/deepfates/inky), MIT. See [LICENSE](LICENSE).
- **Model:** trained by the AI agents described in OpenAI's report [Surprising agent behavior in EIM1](https://openai.com/index/surprising-agent-behavior-in-eim1/), published in OpenAI's sampler page and unpacked at [Sauers/daughter-eim1](https://huggingface.co/Sauers/daughter-eim1). **The source states no licence for the weights**, so they are not part of this project's code and git ignores `public/model/`.
- **Chinese typefaces:** subsets of Noto Serif TC and Noto Sans TC, SIL Open Font License 1.1. The licence texts are in `src/fonts/`.

`npm run build` makes a static site in `dist/`. If `public/model/` exists, the build includes the weights; delete that folder first if you do not want to publish them.

On Netlify, `netlify.toml` sets everything up. Other hosts should send the two headers in it, which let the model use several threads. Without them it uses one, which takes about twice as long.
