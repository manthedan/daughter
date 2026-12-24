"""Ordinary lines with each of her characters, in both languages, written by a language model.

    python ordinary.py <out.jsonl>

She sings of love and the moon far more than of wine or boats, and a visitor may not. Lines with
characters she does not know are dropped, about one in six. Same server as teach.py.
"""
import concurrent.futures
import json
import re
import sys

from teach import clean, complete
from train import CHARACTERS

HAN = [ch for ch in CHARACTERS if "\u4e00" <= ch <= "\u9fff"]
SYSTEM = (
    "You write short lines in Traditional Chinese for a poem or a talk between two people who are close, using ONLY "
    "characters from this list, and give each line in simple, natural English. A line that uses any other character is "
    "useless. No 的 needed where it is not natural. The list:\n" + "".join(HAN)
)
KINDS = [
    "things somebody says or asks",
    "lines of a poem about nature and the seasons",
    "short sentences somebody might write to a mother, a daughter or a lover",
    "questions and answers",
]


def work(job):
    kind, ch = job
    text = complete([
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": (
            f"Write 24 different {kind}, each 3 to 12 characters long and each with the character {ch}. Most of them simple "
            "and everyday, with other characters from the whole list. One on each row, as: Chinese | English"
        )},
    ], 0.8, 900)
    return re.findall(r"(?m)^\s*(?:\d+[.)]\s*)?([^|\n]+?)\s*\|\s*(.+?)\s*$", text)


if __name__ == "__main__":
    seen = set()
    with open(sys.argv[1], "w", encoding="utf8") as file, concurrent.futures.ThreadPoolExecutor(48) as pool:
        for rows in pool.map(work, [(kind, ch) for kind in KINDS for ch in HAN]):
            for zh, en in rows:
                zh = zh.replace(" ", "")
                if zh in seen or not 2 <= len(zh) <= 30 or not all(ch in CHARACTERS for ch in zh):
                    continue
                seen.add(zh)
                if zh[-1] not in "。？！，":
                    zh += "？" if en.endswith("?") else "。"
                if en := clean(zh, en):
                    file.write(json.dumps([zh, en], ensure_ascii=False) + "\n")
