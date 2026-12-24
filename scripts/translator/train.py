"""Train the translator, let it read lines, and write it to the file the page fetches.

    python train.py pieces <how many> <pieces.json> <labels.jsonl>...
    python train.py fit <out.pt> pieces=pieces.json labels=a.jsonl[,b.jsonl] [key=value]...
    python train.py read <model.pt> <lines.txt> <out.jsonl>
    python train.py write <model.pt> <english.bin>

Labels are rows of [line, English]. Needs torch and a graphics card. README.md says which
settings were used. src/fluent/model.ts is the same network without torch.
"""
import collections
import gzip
import json
import math
import pathlib
import random
import re
import struct
import sys
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

SETTINGS = dict(
    d=128, enc=3, dec=2, ff=384, heads=4,  # the network
    bits=4, group=32, rounded=0.4,  # weights of so many bits, one scale for so many in a row; for the last part of the training
    steps=12000, batch=1024, rate=3e-3, drop=0.0, smooth=0.05, seed=1,
    pieces="pieces.json", labels="", more="", share=0.6,  # share: how much of a batch comes from `more`
    start="",  # go on from this one
)
SOURCE, TARGET = 40, 44  # the longest line and the longest English, with their marks
PAD, BEGIN, END = 0, 1, 2
MODEL = pathlib.Path(__file__).parents[2] / "public/model/config.json"
CHARACTERS = {ch: i for i, ch in enumerate(json.loads(MODEL.read_text("utf8"))["vocab"])}


def rows(names):
    for name in names:
        with open(name, encoding="utf8") as file:
            yield from map(json.loads, file)


# English in pieces: whole words, mostly, for there are few of them in her world.
WORD = re.compile(r" ?[A-Za-z]+(?:'[a-z]+)?| ?[^\sA-Za-z]")


def words(en):
    small = en if re.match(r"I\b", en) else en[:1].lower() + en[1:]
    return WORD.findall(" " + small)


def make_pieces(size, out, names):
    count = collections.Counter(w for _, en in rows(names) for w in words(en))
    split = {w: list(w) for w, n in count.items() if n > 1}
    letters = collections.Counter()
    for w in split:
        for ch in w:
            letters[ch] += count[w]
    pieces, merges = ["<pad>", "<s>", "</s>"] + [ch for ch, n in letters.most_common() if n > 3], []
    while len(pieces) < size:
        pairs = collections.Counter()
        for w, parts in split.items():
            for pair in zip(parts, parts[1:]):
                pairs[pair] += count[w]
        if not pairs:
            break
        (a, b), _ = pairs.most_common(1)[0]
        merges.append([a, b])
        pieces.append(a + b)
        for parts in split.values():
            i = 0
            while i < len(parts) - 1:
                if parts[i] == a and parts[i + 1] == b:
                    parts[i:i + 2] = [a + b]
                i += 1
    json.dump({"pieces": pieces, "merges": merges}, open(out, "w", encoding="utf8"), ensure_ascii=False)


class Pieces:
    def __init__(self, made):
        self.pieces = made["pieces"]
        self.id = {p: i for i, p in enumerate(self.pieces)}
        self.rank = {tuple(pair): i for i, pair in enumerate(made["merges"])}
        self.known = {}

    def word(self, w):
        if w not in self.known:
            parts = list(w)
            while len(parts) > 1:
                rank, i = min((self.rank.get(pair, math.inf), i) for i, pair in enumerate(zip(parts, parts[1:])))
                if rank == math.inf:
                    break
                parts[i:i + 2] = [parts[i] + parts[i + 1]]
            self.known[w] = [self.id[p] for p in parts if p in self.id]
        return self.known[w]

    def encode(self, en):
        return [i for w in words(en) for i in self.word(w)]

    def decode(self, ids):
        text = "".join(self.pieces[i] for i in ids if i > END).strip()
        return text[:1].upper() + text[1:]


def characters(line):
    return [CHARACTERS.get(ch, 1) for ch in line][:SOURCE - 1] + [0]


def rounded(w, bits, group):
    """The weights as they will be written; for the gradient, as if nothing had happened."""
    r, c = w.shape
    n, most = -(-c // group), 2 ** (bits - 1) - 1
    parts = F.pad(w, (0, n * group - c)).view(r, n, group)
    scale = (parts.abs().amax(-1, keepdim=True) / most).clamp_min(1e-6)
    scale = torch.exp2(torch.round(torch.log2(scale) * 8) / 8)
    return w + (((parts / scale).round().clamp(-most, most) * scale).view(r, -1)[:, :c] - w).detach()


class Net(nn.Module):
    def __init__(self, s, vocabulary):
        super().__init__()
        d, ff = s["d"], s["ff"]
        self.s, self.round = s, False
        self.w, self.n = nn.ParameterDict(), nn.ParameterDict()
        # In the order in which they are written to the file.
        for name, r in ("src", len(CHARACTERS)), ("tgt", vocabulary), ("sp", SOURCE), ("tp", TARGET):
            self.w[name] = nn.Parameter(torch.randn(r, d) * d**-0.5)
        self.n["ob"] = nn.Parameter(torch.zeros(vocabulary))
        for kind, layers in ("e", s["enc"]), ("d", s["dec"]):
            for i in range(layers):
                for part in ("a", "f") if kind == "e" else ("a", "x", "f"):
                    name = f"{kind}{i}{part}"
                    if part == "f":
                        self.w[name + "i"] = nn.Parameter(torch.randn(ff, d) * (2 / (ff + d)) ** 0.5)
                        self.w[name + "o"] = nn.Parameter(torch.randn(d, ff) * (2 / (ff + d)) ** 0.5)
                        self.n[name + "b"] = nn.Parameter(torch.zeros(ff))
                    else:
                        for k in "qkvo":
                            self.w[name + k] = nn.Parameter(torch.randn(d, d) * d**-0.5)
                    self.n[name + "n"] = nn.Parameter(torch.ones(d))
        self.n["en"], self.n["dn"] = nn.Parameter(torch.ones(d)), nn.Parameter(torch.ones(d))

    def weights(self, name):
        return rounded(self.w[name], self.s["bits"], self.s["group"]) if self.round else self.w[name]

    def drop(self, x):
        return F.dropout(x, self.s["drop"], self.training)

    def norm(self, name, x):
        return x * torch.rsqrt(x.float().pow(2).mean(-1, keepdim=True) + 1e-6).to(x.dtype) * self.n[name]

    def attend(self, name, x, y, mask=None):
        b, length, d = x.shape
        part = lambda t, k: F.linear(t, self.weights(name + k)).view(b, -1, self.s["heads"], d // self.s["heads"]).transpose(1, 2)
        out = F.scaled_dot_product_attention(part(x, "q"), part(y, "k"), part(y, "v"), mask, self.s["drop"] if self.training else 0, mask is None)
        return self.drop(F.linear(out.transpose(1, 2).reshape(b, length, d), self.weights(name + "o")))

    def feed(self, name, x):
        x = F.linear(self.norm(name + "n", x), self.weights(name + "i"), self.n[name + "b"])
        return self.drop(F.linear(self.drop(F.relu(x)), self.weights(name + "o")))

    def embed(self, ids, table, places):
        return self.drop((self.weights(table)[ids] + self.weights(places)[:ids.shape[1]]) * self.s["d"] ** 0.5)

    def encode(self, ids, lengths):
        mask = (torch.arange(ids.shape[1], device=ids.device)[None] < lengths[:, None])[:, None, None]
        x = self.embed(ids, "src", "sp")
        for i in range(self.s["enc"]):
            y = self.norm(f"e{i}an", x)
            x = x + self.attend(f"e{i}a", y, y, mask)
            x = x + self.feed(f"e{i}f", x)
        return self.norm("en", x), mask

    def decode(self, ids, read, mask):
        x = self.embed(ids, "tgt", "tp")
        for i in range(self.s["dec"]):
            y = self.norm(f"d{i}an", x)
            x = x + self.attend(f"d{i}a", y, y)
            x = x + self.attend(f"d{i}x", self.norm(f"d{i}xn", x), read, mask)
            x = x + self.feed(f"d{i}f", x)
        return F.linear(self.norm("dn", x), self.weights("tgt"), self.n["ob"])


def lessons(names, pieces):
    """Lines of about the same length stand next to each other."""
    src, lengths, tgt = [], [], []
    for zh, en in rows(names):
        x, y = characters(zh), pieces.encode(en)
        if len(y) <= TARGET - 2:
            src.append(x + [0] * (SOURCE - len(x)))
            lengths.append(len(x))
            tgt.append([BEGIN, *y, END] + [PAD] * (TARGET - 2 - len(y)))
    src, lengths, tgt = (torch.tensor(np.array(x, dtype=np.int16), device="cuda") for x in (src, lengths, tgt))
    order = ((tgt != PAD).sum(1) + 0.7 * lengths + 3 * torch.rand(len(src), device="cuda")).argsort()
    return src[order], lengths[order], tgt[order]


def some(lessons, n, at):
    size, window = len(lessons[0]), min(len(lessons[0]), 2 * n)
    i = (int(at * (size + window)) - window + torch.randint(window, (n,), device="cuda")).clamp(0, size - 1)
    return [x[i].long() for x in lessons]


def fit(out, given):
    s = {k: type(v)(float(given[k])) if isinstance(v, (int, float)) and k in given else given.get(k, v) for k, v in SETTINGS.items()}
    random.seed(s["seed"])
    torch.manual_seed(s["seed"])
    torch.backends.cuda.matmul.allow_tf32 = True
    made = json.load(open(s["pieces"], encoding="utf8"))
    pieces = Pieces(made)
    labels = lessons(s["labels"].split(","), pieces)
    more = lessons(s["more"].split(","), pieces) if s["more"] else None
    net = Net(s, len(pieces.pieces)).cuda()
    if s["start"]:
        net.load_state_dict(torch.load(s["start"])["state"])
    print(sum(p.numel() for p in net.parameters()), "weights,", len(labels[0]), "labels,", len(more[0]) if more else 0, "more")
    adam = torch.optim.AdamW([{"params": net.w.parameters(), "weight_decay": 0.02}, {"params": net.n.parameters(), "weight_decay": 0}], lr=s["rate"], betas=(0.9, 0.98), fused=True)
    mean = {k: v.detach().clone() for k, v in net.state_dict().items()}
    began, total = time.time(), 0
    for step in range(s["steps"]):
        done = step / s["steps"]
        for g in adam.param_groups:
            g["lr"] = s["rate"] * min(1, (step + 1) / 500) * (0.49 * (1 + math.cos(math.pi * done)) + 0.02)
        net.round = done > 1 - s["rounded"]
        at, n = random.random(), int(s["batch"] * s["share"]) if more else 0
        src, lengths, tgt = (torch.cat(x) for x in zip(some(labels, s["batch"] - n, at), *([some(more, n, at)] if n else [])))
        src, tgt = src[:, :lengths.max()], tgt[:, :(tgt != PAD).sum(1).max()]
        with torch.autocast("cuda", torch.bfloat16):
            odds = net.decode(tgt[:, :-1], *net.encode(src, lengths))
        loss = F.cross_entropy(odds.float().flatten(0, 1), tgt[:, 1:].flatten(), ignore_index=PAD, label_smoothing=s["smooth"])
        adam.zero_grad(set_to_none=True)
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        adam.step()
        with torch.no_grad():
            torch._foreach_lerp_(list(mean.values()), list(net.state_dict().values()), 1 - min(0.999, (step + 1) / (step + 10)))
        total += loss.detach()
        if (step + 1) % 1000 == 0:
            print(step + 1, f"loss {total.item() / 1000:.4f}, {(step + 1) / (time.time() - began):.0f} steps a second", flush=True)
            total = 0
    torch.save({"settings": s, "pieces": made, "state": mean}, out)


def load(name):
    saved = torch.load(name)
    net = Net(saved["settings"], len(saved["pieces"]["pieces"])).cuda().eval()
    net.load_state_dict(saved["state"])
    net.round = saved["settings"]["rounded"] > 0
    return net, saved


@torch.no_grad()
def read(name, source, out, batch=4096):
    """What the page would read: always the likeliest piece."""
    net, saved = load(name)
    pieces = Pieces(saved["pieces"])
    lines = sorted({line.strip() for line in open(source, encoding="utf8")} - {""}, key=len)
    with open(out, "w", encoding="utf8") as file, torch.autocast("cuda", torch.bfloat16):
        for i in range(0, len(lines), batch):
            ids = [characters(line) for line in lines[i:i + batch]]
            lengths = torch.tensor([len(x) for x in ids], device="cuda")
            src = torch.tensor([x + [0] * (lengths.max() - len(x)) for x in ids], device="cuda")
            seen, mask = net.encode(src, lengths)
            text = torch.full((len(ids), 1), BEGIN, device="cuda")
            over = torch.zeros(len(ids), dtype=torch.bool, device="cuda")
            while text.shape[1] < TARGET and not over.all():
                best = net.decode(text, seen, mask)[:, -1].argmax(-1).where(~over, PAD)
                text = torch.cat([text, best[:, None]], 1)
                over |= best == END
            for line, y in zip(lines[i:i + batch], text.tolist()):
                file.write(json.dumps([line, pieces.decode(y)], ensure_ascii=False) + "\n")


def write(name, out):
    saved = torch.load(name, map_location="cpu")
    s, state = saved["settings"], {k: v.float().numpy() for k, v in saved["state"].items()}
    bits, group = s["bits"], s["group"]
    most = 2 ** (bits - 1) - 1

    def matrix(w):
        r, c = w.shape
        n = -(-c // group)
        parts = np.pad(w, ((0, 0), (0, n * group - c))).reshape(r, n, group)
        scale = np.round(np.log2(np.maximum(np.abs(parts).max(-1) / most, 1e-6)) * 8)
        codes = np.clip(np.round(parts / np.exp2(scale / 8)[..., None]), -most, most).reshape(r, -1)[:, :c] + most
        packed = np.packbits((codes.astype(np.uint8).ravel()[:, None] >> np.arange(bits)) & 1, bitorder="little")
        return (scale + 200).astype(np.uint8).tobytes() + packed.tobytes()

    def vector(v):
        scale = max(float(np.abs(v).max()) / 32767, 1e-9)
        return struct.pack("<f", scale) + np.round(v / np.float32(scale)).clip(-32767, 32767).astype("<i2").tobytes()

    def layer(kind):
        for part in ("a", "f") if kind[0] == "e" else ("a", "x", "f"):
            yield from (matrix(state[f"w.{kind}{part}{k}"]) for k in ("io" if part == "f" else "qkvo"))
            yield from (vector(state[f"n.{kind}{part}{k}"]) for k in ("bn" if part == "f" else "n"))

    shape = {k: s[k] for k in ("d", "enc", "dec", "ff", "heads", "bits", "group")} | {"source": SOURCE, "target": TARGET, "pieces": saved["pieces"]["pieces"]}
    head = json.dumps(shape, ensure_ascii=False, separators=(",", ":")).encode()
    body = [matrix(state["w." + k]) for k in ("src", "tgt", "sp", "tp")] + [vector(state["n.ob"])]
    for kind in [f"e{i}" for i in range(s["enc"])] + [f"d{i}" for i in range(s["dec"])]:
        body += layer(kind)
    body += [vector(state["n.en"]), vector(state["n.dn"])]
    data = gzip.compress(struct.pack("<I", len(head)) + head + b"".join(body), 9, mtime=0)
    pathlib.Path(out).write_bytes(data)
    print(len(data), "bytes")


if __name__ == "__main__":
    what, *given = sys.argv[1:]
    if what == "pieces":
        make_pieces(int(given[0]), given[1], given[2:])
    elif what == "fit":
        fit(given[0], dict(g.split("=", 1) for g in given[1:]))
    elif what == "read":
        read(*given)
    elif what == "write":
        write(*given)
    else:
        sys.exit(__doc__)
