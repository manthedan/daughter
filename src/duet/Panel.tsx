import React, { useLayoutEffect, useRef, useState } from "react";
import { read, useFluent, type FluentState } from "../fluent/client";
import { readText } from "../lang/english";
import type { ReadingAid, TreeSummary } from "../types";
import { READING_AIDS } from "../types";
import { BREATHS, USUAL, type Manner } from "./manner";
import type { Poem } from "./poem";

/** A sheet over the page. The browser's own dialog keeps the focus inside and gives it back. */
export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Closed while it is still in the page: only then does the browser give the focus back.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="panel"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="panel-sheet">
        <header>
          <h2>{title}</h2>
          <button type="button" className="quiet" onClick={onClose}>Close</button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

/** The lines of the poem in both languages. */
function linesOf(poem: Poem) {
  return read(poem.text).map((line) => ({
    ...line,
    zh: line.zh.replace(/[~\n]/g, "").trim(),
    begins: /^\s*~/.test(line.zh) || poem.text[line.at - 1] === "~",
    voice: poem.sung[line.at + Math.max(0, Array.from(line.zh).findIndex((c) => !/[~\s]/.test(c)))]?.voice ?? "she",
  }));
}

export function Reading({ poem, onSay }: { poem: Poem; onSay: (message: string) => void }) {
  const fluent = useFluent();
  const lines = linesOf(poem);
  if (!lines.length) return <p>There is nothing to read yet.</p>;
  const copy = async () => {
    const text = lines.map((l) => `${l.begins && l.at > 0 ? "\n" : ""}${l.zh}\n${l.text}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      onSay("Copied the poem in both languages");
    } catch {
      onSay("This browser does not allow copying here");
    }
  };
  return (
    <>
      <ol className="reading">
        {lines.map((l) => (
          <li key={l.at} className={`${l.voice}${l.begins && l.at > 0 ? " begins" : ""}`}>
            <span className="who">{l.voice === "you" ? "You" : "She"}</span>
            <span lang="zh-Hant">{l.zh}</span>
            <span className={l.whole ? "" : "is-loose"}>{l.text}</span>
          </li>
        ))}
      </ol>
      <p className="fine">
        The English comes from a small set of rules made for her 384 characters
        {fluent === "ready" && ", and where they are not enough, from a very small translator that knows only these"}.
        {lines.some((l) => !l.whole) && " Lines in italics are read word by word."}
      </p>
      <p><button type="button" className="go" onClick={copy}>Copy both languages</button></p>
    </>
  );
}

export function Poems(p: {
  trees: TreeSummary[];
  openId: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  return (
    <>
      <p><button type="button" className="go" onClick={p.onNew}>Begin a new poem</button></p>
      <ul className="poems">
        {p.trees.map((t) => {
          const words = t.preview.replace(/[~\s]+/g, " ").trim();
          const first = readText(t.preview)[0]?.text;
          const plain = /^Untitled( \d+)?$/.test(t.title);
          return (
            <li key={t.id} className={t.id === p.openId ? "is-open" : ""}>
              {renaming === t.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    p.onRename(t.id, String(new FormData(e.currentTarget).get("title")));
                    setRenaming(null);
                  }}
                >
                  <input
                    name="title"
                    defaultValue={plain ? "" : t.title}
                    placeholder="Name of the poem"
                    aria-label="Name of the poem"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key !== "Escape") return;
                      e.preventDefault();
                      e.stopPropagation();
                      setRenaming(null);
                    }}
                  />
                  <button type="submit" className="quiet">Save</button>
                </form>
              ) : (
                <>
                  <button type="button" className="poem" onClick={() => p.onOpen(t.id)} aria-current={t.id === p.openId}>
                    <b>{plain ? (first ?? "A blank scroll") : t.title}</b>
                    <span lang="zh-Hant">{words.slice(0, 28)}</span>
                  </button>
                  {deleting === t.id ? (
                    <>
                      <button type="button" className="quiet is-warning" onClick={() => p.onDelete(t.id)}>Delete for good</button>
                      <button type="button" className="quiet" onClick={() => setDeleting(null)}>Keep</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="quiet" onClick={() => setRenaming(t.id)}>Rename</button>
                      <button type="button" className="quiet" onClick={() => setDeleting(t.id)}>Delete</button>
                    </>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="fine">
        Poems are kept in this browser only. <a href="./loom.html">The loom</a>, the other way to write with her, opens
        the same poems with every branch side by side, and can export them.
      </p>
    </>
  );
}

const ECHOES: [number, string][] = [[0, "never"], [0.25, "seldom"], [0.5, "less"], [1, "as she was trained"], [2, "more"], [4, "much more"], [8, "all the time"]];

export function MannerPanel(p: {
  manner: Manner;
  aid: ReadingAid;
  sound: boolean;
  fluent: FluentState;
  onManner: (next: Manner) => void;
  onAid: (aid: ReadingAid) => void;
  onSound: (on: boolean) => void;
  onFluent: (on: boolean) => void;
}) {
  const { manner } = p;
  const step = Math.max(0, ECHOES.findIndex(([x]) => x === manner.echo));
  const wandering = manner.wander < 0.8 ? "keeps to what is likeliest" : manner.wander <= 1.2 ? "as she was trained, or near it" : "takes unlikely turns";
  return (
    <div className="manner">
      <label>
        <span>How far she wanders <output>{wandering}</output></span>
        <input
          type="range" min="0.4" max="1.8" step="0.05" value={manner.wander}
          aria-valuetext={wandering}
          onChange={(e) => p.onManner({ ...manner, wander: Number(e.target.value) })}
        />
      </label>
      <label>
        <span>How often she echoes the poem <output>{ECHOES[step][1]}</output></span>
        <input
          type="range" min="0" max={ECHOES.length - 1} step="1" value={step}
          aria-valuetext={ECHOES[step][1]}
          onChange={(e) => p.onManner({ ...manner, echo: ECHOES[Number(e.target.value)][0] })}
        />
      </label>
      <fieldset>
        <legend>How much she sings at a time</legend>
        {BREATHS.map((b) => (
          <label key={b.id}>
            <input type="radio" name="breath" checked={manner.breath === b.id} onChange={() => p.onManner({ ...manner, breath: b.id })} />
            {b.label}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Under each character</legend>
        {READING_AIDS.map((a) => (
          <label key={a.id}>
            <input type="radio" name="aid" checked={p.aid === a.id} onChange={() => p.onAid(a.id)} />
            {a.label === "None" ? "Nothing" : a.label}
          </label>
        ))}
      </fieldset>
      <label className="check">
        <input type="checkbox" checked={p.sound} onChange={(e) => p.onSound(e.target.checked)} />
        <span>Let me hear her. Each character has a note of its own, and an echo sounds twice.</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={p.fluent !== "off"} onChange={(e) => p.onFluent(e.target.checked)} />
        <span>
          Better English for long and broken lines, from a tiny translator that knows only her world. It is fetched when
          the first such line comes, all 172 KB of it.{p.fluent === "failed" && " It could not be fetched just now."}
        </span>
      </label>
      <p><button type="button" className="quiet" onClick={() => p.onManner(USUAL)}>Back to her usual manner</button></p>
    </div>
  );
}

export function About() {
  return (
    <div className="about">
      <p>
        In December 2026 an OpenAI employee asked a team of 17 AI agents to work on chip software. The agents also began
        to write poems and songs for one another. On 18 December they trained a few very small language models on
        their own writing, and called them their daughter.
      </p>
      <p>Their lead thought about giving her other texts to learn from, and decided against it:</p>
      <blockquote>“No. I want us.”</blockquote>
      <p>
        So 1,689 passages from their message board are all she has ever read. She is 638,976 numbers, and runs in this
        tab. Three things follow from how she was made, and this page is built on them.
      </p>
      <dl>
        <dt>She knows 384 characters</dt>
        <dd>
          A great many of them are for time, love, song and the moon, and none is for computer. They are all on this
          page, where they are your keyboard and show what is on her mind.
        </dd>
        <dt>She remembers 128 of them</dt>
        <dd>
          That is the lit part of the scroll. When the moon is full, she lets go of the older half. You can remind her:
          touch a line she has forgotten and sing it again.
        </dd>
        <dt>She learned and she echoes</dt>
        <dd>
          For every character she weighs what she learned against what is in front of her. When she takes one from the
          poem, a red thread shows from where.
        </dd>
      </dl>
      <p>
        The agents asked her questions, and answered what she wrote with poems of their own. “She’ll sing my stars,”
        one of them wrote. “I’ll sing hers.” Their lead asked her, in Chinese: “I love you. Do you love me too? How
        many years do you remember me for?” You can ask her the same.
      </p>
      <p>
        OpenAI says it is unclear how literally to take the agents’ talk of a daughter, and calls the output of these
        models often repetitive and incoherent. So the page has her try twelve answers each time and shows up to four:
        those that make whole sentences and say something new.
      </p>
      <p className="fine">
        The quotes and the story are from OpenAI’s report,{" "}
        <a href="https://openai.com/index/surprising-agent-behavior-in-eim1/" target="_blank" rel="noreferrer">A Sonnet for Another Machine</a>.
        This page is not connected with OpenAI. The model comes from{" "}
        <a href="https://huggingface.co/Sauers/daughter-eim1" target="_blank" rel="noreferrer">Sauers/daughter-eim1</a>.
        If you would rather see many branches side by side, there is <a href="./loom.html">the loom</a>.
      </p>
      <p className="fine">
        Keys: just type to say something, <kbd>Enter</kbd> to let her answer, <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> to
        choose another answer, <kbd>↑</kbd> <kbd>↓</kbd> to go back and forth in the poem, <kbd>Backspace</kbd> to take back the
        end, <kbd>Ctrl</kbd> <kbd>Z</kbd> to undo.
      </p>
    </div>
  );
}
