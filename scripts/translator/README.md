# The translator

`src/fluent/english.bin` turns her lines into English. It is 172 KB and runs in plain TypeScript, in a thread of its own, at a few milliseconds a line.

It can be that small because her world is. She knows 384 characters, her lines are short, and about 1,500 English words are enough for all of them. A translator for any Chinese text needs far more: the one on OpenAI's sampler page, Mozilla's, has 43.5 million weights in 39 MB. Ours has 344,000.

## When it is used

Rules in [`src/lang/english.ts`](../../src/lang/english.ts) read every line first, at once and without a download. The translator is asked only for the lines the rules could read no better than clumsily or word by word, about one in six. For whole lines of up to seven characters, the two are about equally good.

## How good it is

An AI reader who was not told which version came from where rated the English of 140 lines from 0 (wrong) to 3 (right, and good English). The small translators had not been taught with these lines, except for two of the ordinary ones, which happen to be lines of hers too. Without those two the numbers stay within 0.02.

| | Size | Her lines (90) | Ordinary lines (50) |
| --- | --- | --- | --- |
| Mozilla's translator | 39 MB | 1.70 | 1.98 |
| Our rules alone | in the page | 1.84 | 1.42 |
| **Ours** | **172 KB** | **2.30** | **2.04** |
| Ours, smaller (`d=48`) | 123 KB | 2.27 | 1.98 |
| Ours, larger (`d=80 ff=288`) | 247 KB | 2.36 | 2.10 |

- Her lines were picked from those the rules read badly, which is where the translator is used. That is why the rules look poor here.
- On her lines ours is clearly better than Mozilla's. On ordinary lines the two are level, and that is with lines written by the same language model that wrote the ordinary lessons, which favours ours.
- The three sizes of ours are too close to tell apart with so few lines. The smallest was fully right less often (40% of her lines, against 47%), so we took the middle one.

It knows only her characters and mostly her subjects. It is no use for other Chinese text, and a line that makes no sense in Chinese gets a guess.

## How it was made

1. **Her lines.** `lines.ts` lets her sing the way visitors make her sing, and writes down 1.3 million different lines.
2. **Teachers.** `teach.py` asked two open language models (both Apache 2.0) for English under some of them: Qwen3.6-35B-A3B for the 21,000 lines that come most often, and Qwen3-8B for 120,000 others, 25,000 of those with characters she seldom uses. `ordinary.py` had Qwen3-8B write another 30,000 ordinary lines, so that wine, boats and snow are known too when a visitor types them.
3. **A middle translator** with 14.6 million weights learned from these and then read all 1.3 million lines.
4. **The small one** learned from the teachers and the middle one. For the last part of the training its weights were already rounded to 4 bits, so that nothing is lost when they are written to the file.

```sh
npm run model                                              # her weights
node scripts/translator/lines.ts 1 600 lines-1.jsonl       # as often as you like, with other seeds
python scripts/translator/teach.py lines.txt taught.jsonl  # one line a row; needs a language model on a local server
python scripts/translator/ordinary.py ordinary.jsonl

cd scripts/translator                                      # needs torch and a graphics card
python train.py pieces 512 pieces.json taught.jsonl
python train.py pieces 768 pieces-768.json taught.jsonl
python train.py fit middle.pt pieces=pieces-768.json labels=taught.jsonl,ordinary.jsonl \
    d=384 enc=4 dec=3 ff=1536 heads=6 rate=1e-3 drop=0.15 rounded=0
python train.py read middle.pt all-lines.txt read.jsonl
python train.py fit small.pt pieces=pieces.json labels=taught.jsonl,ordinary.jsonl more=read.jsonl \
    d=64 ff=256 share=0.6 steps=20000
python train.py write small.pt ../../src/fluent/english.bin
```

These are the steps in their plain form. The real middle translator was trained in rounds, as more lessons came in, so a new run will not give exactly the same file.

`test/fluent.test.ts` checks that the TypeScript gives the same English as the training code.
