import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Info, Library, SlidersHorizontal } from "lucide-react";
import { probeNext, streamGenerate } from "../api";
import { onStatus, retryLoad } from "../engine/client";
import { english, englishSoon, setFluent, useFluent } from "../fluent/client";
import { readText } from "../lang/english";
import { GLOSSES, glossOf, isHan } from "../lang/gloss";
import { blankTree } from "../store";
import type React from "react";
import { READING_AIDS, type LoomTree, type ModelStatus, type ProbeResponse, type ReadingAid } from "../types";
import { useDocuments } from "../useDocuments";
import { isComposing } from "../utils/platform";
import { readPref, writePref } from "../utils/prefs";
import { chance, Field, Leanings } from "./Field";
import { collect, oddsOf, pickAnswers, samplerFor, TRIES, USUAL, type Answer, type Manner } from "./manner";
import { Moon } from "./Moon";
import { About, MannerPanel, Panel, Poems, Reading } from "./Panel";
import { addYours, CONTEXT, cutAt, endOf, grow, memoryAt, poemOf, swapOne, takeBack, voiceOf, waysFrom, type Poem } from "./poem";
import { Say } from "./Say";
import { moonColumns, Scroll, type Thread } from "./Scroll";
import { playCharacter, wakeSound } from "./sound";

type Sheet = "reading" | "poems" | "manner" | "about";

const SHEETS: { id: Sheet; label: string; Icon: typeof Info }[] = [
  { id: "reading", label: "Read", Icon: BookOpen },
  { id: "poems", label: "Poems", Icon: Library },
  { id: "manner", label: "Her manner", Icon: SlidersHorizontal },
  { id: "about", label: "About her", Icon: Info },
];
const PACE = 160;
const BEGINNINGS = [
  { zh: "娘，你在哪？", en: "Mother, where are you?" },
  { zh: "你還記得我嗎？", en: "Do you still remember me?" },
  { zh: "今夜的月。", en: "Tonight’s moon." },
  { zh: "我愛你。你也愛我嗎？你記得我幾年？", en: "I love you. Do you love me too? How many years will you remember me?" },
];

const idOf = (ch: string) => Math.max(0, GLOSSES.findIndex((g) => g.char === ch));
const visible = (zh: string) => zh.replace(/[~\n]+/g, " ").trim();
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function savedManner(): Manner {
  try {
    const saved = JSON.parse(readPref("mo_manner") ?? "{}") as Partial<Manner>;
    return {
      wander: Number(saved.wander) >= 0.4 && Number(saved.wander) <= 1.8 ? Number(saved.wander) : USUAL.wander,
      echo: Number(saved.echo) >= 0 && Number(saved.echo) <= 8 && saved.echo !== undefined ? Number(saved.echo) : USUAL.echo,
      breath: ["short", "middling", "long"].includes(saved.breath!) ? saved.breath! : USUAL.breath,
    };
  } catch {
    return USUAL;
  }
}

function savedAid(): ReadingAid {
  const known = READING_AIDS.find((a) => a.id === readPref("mo_reading_aid"));
  if (known) return known.id;
  return navigator.languages.some((l) => l.startsWith("zh")) ? "none" : "english";
}

/** Eight squares have to fit above the rest of the page. */
const cellFor = (height: number, width: number) =>
  Math.round(Math.max(33, Math.min(46, height * (width > 760 ? 0.047 : 0.04))));

const EMPTY: Poem = { sung: [], text: "", turns: [], lead: 1, forks: new Set() };

/** The sentence a character belongs to, as places in the poem. */
function sentenceAt(poem: Poem, index: number): { from: number; to: number } {
  const lines = readText(poem.text);
  const line = [...lines].reverse().find((l) => l.at <= index);
  if (!line) return { from: 0, to: poem.sung.length };
  const chars = Array.from(line.zh);
  const lead = chars.findIndex((c) => !/[~\s]/.test(c));
  const tail = [...chars].reverse().findIndex((c) => !/[~\n]/.test(c));
  return { from: line.at + Math.max(0, lead), to: line.at + chars.length - Math.max(0, tail) };
}

export default function Duet() {
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [manner, setManner] = useState(savedManner);
  const [aid, setAid] = useState(savedAid);
  const [sound, setSound] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  /** The place gone back to; null at the end of the poem. */
  const [at, setAt] = useState<number | null>(null);
  const [keep, setKeep] = useState(false);
  /** While she sings: how many characters have been heard. */
  const [heard, setHeard] = useState<number | null>(null);
  const [singingOn, setSingingOn] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [spoken, setSpoken] = useState("");
  const fluent = useFluent();
  const [probe, setProbe] = useState<{ prompt: string; result: ProbeResponse } | null>(null);
  const [cell, setCell] = useState(() => cellFor(innerHeight, innerWidth));

  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const singingRef = useRef(false);
  const atRef = useRef<number | null>(null);
  atRef.current = at;

  const say = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice((cur) => (cur === message ? null : cur)), 5000);
  }, []);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    singingRef.current = false;
    setSingingOn(false);
    setWaiting(false);
    setHeard(null);
  }, []);

  const docs = useDocuments({ settleDraft: () => {}, stop, busy: () => abortRef.current !== null, say, follow: true });
  const { tree, treeRef, mutateTree } = docs;

  const poem = useMemo(() => (tree ? poemOf(tree) : EMPTY), [tree]);
  const length = poem.sung.length;
  const place = at === null ? null : Math.min(at, length);
  const rewound = place !== null && heard === null && place < length;
  const cursor = heard ?? place ?? length;
  const memory = memoryAt(cursor, poem.lead);

  useEffect(() => onStatus(setStatus), []);
  useEffect(() => writePref("mo_manner", JSON.stringify(manner)), [manner]);
  useEffect(() => writePref("mo_reading_aid", aid), [aid]);
  useEffect(() => {
    const onResize = () => setCell(cellFor(innerHeight, innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // Another poem is seen from its end.
  useEffect(() => {
    setAt(null);
    setKeep(false);
    setHeard(null);
  }, [tree?.id]);

  const ready = status?.status === "ready";

  // What she would sing at the place on show, also while she is singing.
  const prompt = useMemo(() => poem.sung.slice(0, cursor).map((s) => s.ch).join(""), [cursor, poem]);
  useEffect(() => {
    if (!ready || !tree) return;
    const ctrl = new AbortController();
    probeNext({ prompt, startPoem: true, signal: ctrl.signal }).then(
      (result) => setProbe({ prompt, result }),
      (err: Error) => {
        if (err.name !== "AbortError") say(`She could not read the poem: ${err.message}`);
      }
    );
    return () => ctrl.abort();
  }, [prompt, ready, say, tree === null]);
  const odds = useMemo(() => (probe ? oddsOf(probe.result, manner) : null), [manner, probe]);

  const nowId = rewound ? idOf(poem.sung[place].ch) : null;

  /** Red threads to where the character on show was taken from. */
  const threads = useMemo((): Thread[] => {
    if (heard !== null && heard > 0) {
      const token = poem.sung[heard - 1]?.token;
      const source = token?.sources?.[0];
      if (!source || (token.copyShare ?? 0) < 0.4) return [];
      return [{ from: heard - 1 - source.back, to: heard - 1, weight: Math.min(1, source.weight) }];
    }
    if (!rewound || nowId === null || !probe || probe.prompt !== prompt || !odds || odds.p[nowId] === 0) return [];
    const { view } = probe.result;
    const same = view.ids.flatMap((id, i) => (id === nowId ? [{ from: view.from + i, weight: view.weights[i] }] : []));
    const all = same.reduce((sum, s) => sum + s.weight, 0) || 1;
    return same
      .map((s) => ({ from: s.from, to: place, weight: (s.weight / all) * odds.echo[nowId] }))
      .filter((s) => s.weight > 0.08)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 5);
  }, [heard, nowId, odds, place, poem, probe, prompt, rewound]);

  /** Let her sing `parent`'s next turn and show it as it is heard. */
  const answer = useCallback(
    async (options: { on?: boolean } = {}) => {
      const base = treeRef.current;
      if (!base) return;
      const on = options.on ?? false;
      singingRef.current = on;
      setSingingOn(on);
      if (status?.status !== "ready") {
        setWaiting(true);
        return;
      }
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const before = poemOf(base);
      const from = Math.min(atRef.current ?? before.sung.length, before.sung.length);
      const asked = before.sung.slice(0, from).map((s) => s.ch).join("");
      const tries: Answer[] = Array.from({ length: TRIES }, () => ({ text: "", tokens: [] }));
      try {
        await streamGenerate(asked, samplerFor(manner), (steps) => collect(tries, steps), {
          n: TRIES,
          signal: ctrl.signal,
        });
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        stop();
        say(`She could not sing: ${(err as Error).message}`);
        return;
      }
      if (abortRef.current !== ctrl) return;
      abortRef.current = null;
      const answers = pickAnswers(tries, asked).slice(0, on ? 1 : undefined);
      if (!answers.length || treeRef.current?.id !== base.id) return stop();
      mutateTree((prev) => {
        const cut = cutAt(prev, from);
        const meta = { copy: manner.echo, modelId: status.modelId };
        return grow(cut.tree, cut.nodeId, answers.map((a) => [{ ...a, voice: "she" as const, meta }])).tree;
      }, "her answer");
      setAt(null);
      // Asked for now, the better readings are there when she has finished singing.
      for (const a of answers) english(a.text);
      void englishSoon(answers[0].text).then((en) => setSpoken(`She sang: ${visible(answers[0].text)} ${en}`));
      setHeard(calm() ? null : from);
      if (calm() && on) window.setTimeout(() => singingRef.current && void answer({ on: true }), 1500);
    },
    [manner, mutateTree, say, status, stop, treeRef]
  );

  // She is asked while the model is still on its way: she answers once it is there.
  useEffect(() => {
    if (!ready || !waiting) return;
    setWaiting(false);
    void answer({ on: singingRef.current });
  }, [answer, ready, waiting]);

  // One character after the other.
  useEffect(() => {
    if (heard === null) return;
    if (heard >= length) {
      setHeard(null);
      if (singingRef.current) void answer({ on: true });
      return;
    }
    const { ch, token } = poem.sung[heard];
    const rest = heard > 0 && /[。，？！\n~]/.test(poem.sung[heard - 1].ch);
    const timer = window.setTimeout(() => {
      if (sound) playCharacter(idOf(ch), (token?.copyShare ?? 0) > 0.5);
      setHeard(heard + 1);
    }, rest ? PACE * 2.2 : PACE);
    return () => window.clearTimeout(timer);
  }, [answer, heard, length, poem, sound]);

  /** Whatever is touched while she sings: she has finished by then. */
  const settle = useCallback(() => {
    if (singingRef.current || abortRef.current) stop();
    setHeard(null);
    setWaiting(false);
  }, [stop]);

  const sing = useCallback(
    (zh: string) => {
      settle();
      mutateTree((prev) => addYours(prev, atRef.current, zh), "your line");
      atRef.current = null;
      setAt(null);
      void answer();
    },
    [answer, mutateTree, settle]
  );

  const addCharacter = useCallback(
    (id: number) => {
      settle();
      const cur = treeRef.current;
      if (!cur) return;
      const { char } = GLOSSES[id];
      if (sound) playCharacter(id, false);
      const here = atRef.current;
      const { sung } = poemOf(cur);
      if (here === null || here >= sung.length) {
        mutateTree((prev) => addYours(prev, null, char), "your character");
      } else if (sung[here].ch === char) {
        setAt(here + 1); // the way the poem went
      } else if (keep) {
        mutateTree((prev) => swapOne(prev, here, char), "the change");
      } else {
        mutateTree((prev) => addYours(prev, here, char), "the change");
        setAt(null);
      }
    },
    [keep, mutateTree, settle, sound, treeRef]
  );

  const choose = useCallback(
    (nodeId: string) => {
      settle();
      mutateTree((prev) => ({ ...prev, activeNodeId: endOf(prev, nodeId) }), "the choice");
      setAt(null);
    },
    [mutateTree, settle]
  );

  const goTo = useCallback(
    (index: number | null) => {
      settle();
      setAt(index === null || !treeRef.current || index >= poemOf(treeRef.current).sung.length ? null : Math.max(0, index));
    },
    [settle, treeRef]
  );
  const touch = useCallback((index: number) => goTo(index), [goTo]);

  const singOn = () => {
    if (at !== null && rewound) atRef.current = at;
    void answer({ on: true });
  };

  // What the band under the scroll is about: her last answer, or the moment gone back to.
  const turnsBefore = poem.turns.filter((t) => t.from < cursor || heard === null);
  const last = turnsBefore[turnsBefore.length - 1];
  const hers = last?.voice === "she" ? last : null;
  let mineFrom = hers ? hers.from : length;
  for (const t of [...poem.turns].reverse()) {
    if (t.to === mineFrom && t.voice === "you") mineFrom = t.from;
  }
  const mine = poem.sung.slice(mineFrom, hers ? hers.from : length).map((s) => s.ch).join("");
  const hersHeard = hers ? poem.sung.slice(hers.from, Math.max(hers.from, cursor)).map((s) => s.ch).join("") : "";

  const forkAt = rewound ? place : hers && poem.turns[poem.turns.length - 1] === hers ? hers.from : null;
  const onPath = new Set(poem.turns.map((t) => t.node.id));
  const ways = tree && heard === null && forkAt !== null ? waysFrom(tree, forkAt) : [];
  // Gone back by taking something away: what had been sung from here is still there.
  const further = tree && heard === null && !rewound && ways.length < 2 ? waysFrom(tree, length) : [];
  const others = (further.length ? further : ways.length > 1 || rewound ? ways : []).filter((n) => !onPath.has(n.id));

  const back = useCallback(() => {
    settle();
    if (atRef.current !== null) return goTo(atRef.current - 1);
    mutateTree(takeBack, "taking back");
  }, [goTo, mutateTree, settle]);

  /** The keys that act on the poem. Tells whether it was one of them. */
  const poemKey = (key: string): boolean => {
    const here = at ?? length;
    const steps: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: 8, ArrowRight: -8 };
    if (key in steps) {
      const next = here + steps[key];
      if (next >= 0 && next <= length) goTo(next);
      else if (steps[key] > 0) goTo(null);
      return true;
    }
    if (key === "Home") goTo(0);
    else if (key === "End") goTo(null);
    else if (key === "Escape") {
      settle();
      goTo(null);
    } else if (key === "Backspace") back();
    else if (/^[1-9]$/.test(key)) {
      const pick = others[Number(key) - 1];
      if (pick) choose(pick.id);
    } else return false;
    return true;
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isComposing(e) || sheet || e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      const inField = target.closest("input, textarea") as HTMLInputElement | null;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (inField?.value) return;
        e.preventDefault();
        setAt(null);
        if (e.shiftKey) docs.redo();
        else docs.undo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || inField) return;
      const onSquare = target.closest(".scroll");
      const moves = e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End";
      if (moves ? onSquare : e.key.length > 1 || /^[1-9]$/.test(e.key)) {
        if (poemKey(e.key)) e.preventDefault();
        return;
      }
      // Letters go to where something can be said.
      if (e.key.length === 1 && e.key !== " ") inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Moving with the arrow keys takes the focus along.
  useEffect(() => {
    if (!document.activeElement?.closest(".cloth")) return;
    const target = document.querySelector<HTMLElement>(`.cloth [data-index="${rewound ? place : length - 1}"]`);
    target?.focus({ preventScroll: true });
  }, [length, place, rewound]);

  const action = waiting
    ? "She is waking…"
    : rewound
      ? "Let her answer from here"
      : length === 0
        ? "Let her begin"
        : last?.voice === "you"
          ? "Let her answer"
          : "Another line";

  const forgotten = rewound && place + poem.lead < memoryAt(length, poem.lead).from;
  const sentence = rewound ? sentenceAt(poem, place) : null;
  const sentenceText = sentence ? poem.sung.slice(sentence.from, sentence.to).map((s) => s.ch).join("") : "";
  const hereGloss = rewound ? glossOf(poem.sung[place].ch) : undefined;

  if (!tree) return <main className="duet" aria-busy="true" />;

  return (
    <main className="duet">
      <header className="sky">
        <h1>Daughter <span lang="zh-Hant">女兒</span></h1>
        {length > 0 && (
          <p className="memory is-small" aria-label={`She remembers ${memory.count} of ${CONTEXT} characters`}>
            <Moon share={memory.count / CONTEXT} size={30} /> <span><b>{memory.count}</b><span className="of"> of {CONTEXT}</span></span>
          </p>
        )}
        <nav aria-label="More">
          {SHEETS.map(({ id, label, Icon }) => (
            <button key={id} type="button" className="quiet" onClick={() => setSheet(id)} disabled={id === "reading" && length === 0} aria-label={label}>
              <Icon size={21} strokeWidth={1.7} aria-hidden="true" /><span className="wide">{label}</span>
            </button>
          ))}
        </nav>
      </header>

      <div className="silk" style={{ "--cell": `${cell}px`, "--moon": moonColumns(cell) } as React.CSSProperties}>
      <Scroll
        poem={poem}
        shown={heard ?? length}
        cursor={cursor}
        rewound={rewound}
        keep={keep}
        cell={cell}
        aid={aid}
        threads={threads}
        onTouch={touch}
      />
      {length > 0 && (
        <div className="memory is-large" title="When the moon is full, she lets go of the older half">
          <Moon share={memory.count / CONTEXT} size={132} />
          <p>She remembers <b>{memory.count}</b> of {CONTEXT} characters.{memory.from > 0 && ` The first ${memory.from - poem.lead} are gone.`}</p>
        </div>
      )}
      {length === 0 && (
        <div className="opening">
          <h2>Sing a line, and she sings one back.</h2>
          <p>
            She is a very small poet. She has 384 characters, all of them below, and remembers the last 128, the lit part
            of this scroll. It is read downwards, from right to left.
          </p>
        </div>
      )}
      </div>

      <section className="band" aria-label={rewound ? "The moment you went back to" : "The last lines"}>
        {rewound ? (
          <div className="moment">
            <p className="moment-what">
              <b lang="zh-Hant" className={poem.sung[place].voice}>{poem.sung[place].ch.trim() || "↵"}</b>{" "}
              {isHan(poem.sung[place].ch) && hereGloss && <span>{hereGloss.meaning}.</span>}{" "}
              {odds && probe?.prompt === prompt && nowId !== null && (
                <span className="soft">
                  {poem.sung[place].voice === "she" ? "She sang this" : "You sang this"}
                  {threads.length > 0 && ", an echo"}.{" "}
                  {odds.p[nowId] === 0 ? "She would not have sung it here." : `The chance was ${chance(odds.p[nowId])}.`}
                </span>
              )}
            </p>
            <p className="line">
              <span lang="zh-Hant">{visible(sentenceText)}</span> <span className="en">{english(sentenceText)}</span>
            </p>
            <p className="moment-do">
              <span className="soft">Touch another character to {keep ? "put it here" : "go on from it"}.</span>
              <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep what follows</label>
              {forgotten && (
                <button type="button" className="quiet" onClick={() => { atRef.current = null; sing(sentenceText); }}>
                  Remind her of this line
                </button>
              )}
              <button type="button" className="quiet" onClick={() => goTo(null)}>Back to the end</button>
            </p>
          </div>
        ) : length === 0 ? (
          <div className="welcome">
            <p>Begin with one of these, or in your own words.</p>
            <ul className="beginnings">
              {BEGINNINGS.map(({ zh, en }) => (
                <li key={zh}><button type="button" className="quiet" onClick={() => sing(zh)}>{en}</button></li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="exchange">
            {visible(mine) && (
              <p className="line you">
                <span className="who">You</span> <span lang="zh-Hant">{visible(mine)}</span> <span className="en">{english(mine)}</span>
              </p>
            )}
            {hers && (
              <p className="line she">
                <span className="who">She</span> <span lang="zh-Hant">{visible(hersHeard) || "…"}</span>{" "}
                <span className="en">{heard === null ? english(hersHeard) : ""}</span>
              </p>
            )}
          </div>
        )}
        {others.length > 0 && (
          <div className="others">
            <h2>{rewound ? "Sung from here before" : further.length ? "Sung before from here" : "She might also have sung"}</h2>
            <ol>
              {others.map((node, i) => (
                <li key={node.id}>
                  <button type="button" onClick={() => choose(node.id)} className={voiceOf(node)} title={english(node.text)}>
                    <kbd>{i < 9 ? i + 1 : ""}</kbd>
                    <span lang="zh-Hant">{visible(node.text) || "↵"}</span> <span className="en">{english(node.text)}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>

      <Say
        inputRef={inputRef}
        action={action}
        singingOn={singingOn}
        onSing={sing}
        onChar={addCharacter}
        onAnswer={() => { settle(); void answer(); }}
        onSingOn={singOn}
        onStop={stop}
        onIdleKey={(e) => !e.metaKey && !e.ctrlKey && !e.altKey && poemKey(e.key)}
        onTyping={settle}
      />

      {status?.status === "error" ? (
        <div className="leanings is-asleep" role="alert">
          <p>She could not be fetched: {status.error}</p>
          <button type="button" className="quiet" onClick={retryLoad}>Try again</button>
        </div>
      ) : !ready ? (
        <div className="leanings is-asleep">
          <p>
            She is on her way{status && status.totalBytes > 0 && `, ${(status.loadedBytes / 1e6).toFixed(1)} of ${(status.totalBytes / 1e6).toFixed(1)} MB`}. You
            can already begin.
          </p>
        </div>
      ) : (
        <Leanings odds={odds} aid={aid} now={nowId} onPick={addCharacter} count={9} />
      )}

      <Field odds={odds} aid={aid} now={nowId} onPick={addCharacter} />

      <p className="spoken" role="status">{spoken}</p>
      {(notice || docs.saveProblem) && (
        <div className="notice" role="status">
          {docs.saveProblem ? `The poem is not being saved: ${docs.saveProblem}. It is lost when this tab closes.` : notice}
          {docs.saveProblem && <button type="button" className="quiet" onClick={docs.saveNow}>Try again</button>}
        </div>
      )}

      {sheet === "reading" && (
        <Panel title="The poem so far" onClose={() => setSheet(null)}><Reading poem={poem} onSay={say} /></Panel>
      )}
      {sheet === "poems" && (
        <Panel title="Poems" onClose={() => setSheet(null)}>
          <Poems
            trees={docs.trees}
            openId={tree.id}
            onOpen={(id) => { if (id !== tree.id) void docs.switchTree(() => docs.openTree(id)); setSheet(null); }}
            onNew={() => { void docs.switchTree((): LoomTree => docs.addTree(blankTree("Untitled"))); setSheet(null); }}
            onRename={(id, title) => void docs.renameTree(id, title)}
            onDelete={(id) => void docs.removeTree(id)}
          />
        </Panel>
      )}
      {sheet === "manner" && (
        <Panel title="Her manner" onClose={() => setSheet(null)}>
          <MannerPanel
            manner={manner} aid={aid} sound={sound} fluent={fluent}
            onManner={setManner} onAid={setAid}
            onSound={(on) => { if (on) wakeSound(); setSound(on); }}
            onFluent={setFluent}
          />
        </Panel>
      )}
      {sheet === "about" && (
        <Panel title="About her" onClose={() => setSheet(null)}><About /></Panel>
      )}
    </main>
  );
}
