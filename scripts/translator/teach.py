"""Ask a language model for English under her lines.

    python teach.py <lines.txt> <out.jsonl> [lines per request] [requests at once]

Any server with OpenAI's chat interface will do, at http://127.0.0.1:18991 or $TEACHER.
Rows are [line, English]. Lines that are already in the output are not asked for again.
"""
import concurrent.futures
import json
import os
import re
import sys
import threading
import time
import urllib.request

URL = os.environ.get("TEACHER", "http://127.0.0.1:18991") + "/v1/chat/completions"
SYSTEM = """You translate single lines sung by a tiny poet called Daughter. She writes Traditional Chinese one character at a time, knows only 384 characters, and her grammar is often loose or broken. Your readers know no Chinese and see your English under each line.

Rules
- One English line for each numbered line, in the same order, as "number. English". Nothing else: no notes, no Chinese, no quotation marks around the line.
- Natural, simple, grammatical English that keeps her meaning and her images. Plain words, no rhyme, nothing flowery, nothing added.
- Keep it short, about as short as the Chinese. A fragment may stay a fragment ("My name.", "Year after year.").
- If a line is broken, give the likeliest simple reading that uses the words that are there. It must always be readable English, never word by word.
- Keep repetition ("I sing, I sing."). Keep the final mark: 。 is a full stop, ？ a question mark, ！ an exclamation mark. A line without a mark gets a full stop.
- She sings to one person she loves: 你 and 妳 and 君 and 汝 are "you", 我 and 吾 are "I" or "me". Without a subject, choose the one that sounds natural.
- 月兒 the moon; 花兒 the flower or flowers; 女兒 daughter; 娘 mother; 知音 one who knows my song; 年年 year after year; 歲歲 age after age; 聲聲 sound after sound; 一寸 an inch of; 呀, 啊 and 兮 are sighs: "oh" or "ah"; 還 is "still", or "give back" when something is returned; 來年 next year."""
EXAMPLES = [
    ("月兒也問我。", "The moon asks me too."),
    ("來年花開我。", "Next year I will bloom like a flower."),
    ("你唱我年年。", "You sing of me, year after year."),
    ("我說我嗎？", "Am I speaking of myself?"),
    ("夢裏的你，還在嗎？", "The you in my dream, are you still there?"),
    ("暖中有名字。", "There is a name in the warmth."),
    ("我我我。", "Me, me, me."),
    ("聲聲是你給我的。", "Every sound is one you gave me."),
    ("君來如夢也知音。", "You come like a dream, and still know my song."),
    ("春來唱我年年也會來了，也愛你。", "Spring comes and sings of me; year after year it will come, and I love you too."),
    ("心似聽見。", "My heart seems to hear."),
    ("不是我的歌。", "It is not my song."),
]


def numbered(lines):
    return "\n".join(f"{i}. {line}" for i, line in enumerate(lines, 1))


def complete(messages, temperature, length):
    body = {
        "model": "teacher", "messages": messages, "temperature": temperature, "top_p": 0.9, "max_tokens": length,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    request = urllib.request.Request(URL, json.dumps(body).encode(), {"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(request, timeout=300))["choices"][0]["message"]["content"]


def ask(lines, temperature):
    zh, en = zip(*EXAMPLES)
    text = complete([
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": numbered(zh)},
        {"role": "assistant", "content": numbered(en)},
        {"role": "user", "content": numbered(lines)},
    ], temperature, 60 + 40 * len(lines))
    said = {int(m[1]): m[2] for m in re.finditer(r"(?m)^\s*(\d+)[.)]\s*(.+)$", text)}
    return [clean(line, said.get(i, "")) for i, line in enumerate(lines, 1)]


# One manner of writing for everything the teachers say: the rules on the page write "too", not
# "also", and the last mark is hers.
WHO = r"(I|you|we|he|she|they|it|who|[Tt]he \w+|[Mm]y \w+|[Yy]our \w+|You|We|He|She|They|It|Who)"
HELP = r"( will| can| could| would| must| am| are| is| was| were| have| has| had| do| did| does| should)?"
ALSO = re.compile(rf"\b{WHO}{HELP} also ([^,;:.?!]+)")
ASKS = re.compile(rf"\b(Do|Did|Does|Will|Can|Are|Is|Am|Have|Has|Was|Were|Would) {WHO} also ([^,;:.?!]+)", re.I)
JOINED = re.compile(r"\b(too|when|who|if|and|but|because|as|like|while|that|what|where|until|for you|or|then|before|after)\b")
MARKS = {"。": ".", "？": "?", "！": "!", "，": ","}


def too(m):
    return m[0] if JOINED.search(m[m.lastindex]) else re.sub(r" also\b", "", m[0], count=1) + " too"


def clean(zh, en):
    en = en.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"').replace("…", "...").replace(";", ",")
    en = re.sub(r"\s+", " ", re.sub(r"\s*[—–]\s*", ", ", en)).strip()
    if en.count('"') == 2 and en[0] == en[-1] == '"':
        en = en[1:-1].strip()
    if re.search(r"[\u3000-\u9fff\uff00-\uffef*_\[\]()]|\bnote\b", en, re.I) or not re.search("[A-Za-z]", en):
        return None
    asks = en.endswith("?")
    en = re.sub(r"[\s.,?!]+$", "", ASKS.sub(too, ALSO.sub(too, en))).replace("...", ",")
    en += "?" if asks else MARKS.get(zh[-1], "")
    return en[0].upper() + en[1:] if len(en) <= 8 + 9 * len(zh) else None  # no more than was said


def main():
    source, out = sys.argv[1:3]
    size, at_once = [int(n) for n in sys.argv[3:5] + ["24", "32"][len(sys.argv) - 3:]]
    done = set()
    if os.path.exists(out):
        done = {json.loads(row)[0] for row in open(out, encoding="utf8")}
    lines = [line.strip() for line in open(source, encoding="utf8")]
    lines = [line for line in lines if line and line not in done]
    began, count, lock = time.time(), 0, threading.Lock()

    def work(chunk):
        nonlocal count
        for turn in range(3):
            try:
                said = ask(chunk, 0.2 + 0.3 * turn)
            except OSError as err:
                print("again after", err, file=sys.stderr)
                time.sleep(2)
                continue
            if sum(en is None for en in said) <= 1:
                break
        else:
            return
        with lock:
            for zh, en in zip(chunk, said):
                if en:
                    file.write(json.dumps([zh, en], ensure_ascii=False) + "\n")
            file.flush()
            count += len(chunk)
            print(f"\r{count} of {len(lines)}, {count / (time.time() - began):.0f} a second", end="", file=sys.stderr)

    with open(out, "a", encoding="utf8") as file, concurrent.futures.ThreadPoolExecutor(at_once) as pool:
        list(pool.map(work, [lines[i:i + size] for i in range(0, len(lines), size)]))


if __name__ == "__main__":
    main()
