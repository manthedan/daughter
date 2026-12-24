import React, { useEffect, useId, useMemo, useState } from "react";
import { readSentence } from "../lang/english";
import { fitToVocabulary } from "../lang/fit";
import { GLOSSES, searchGlosses, isHan } from "../lang/gloss";
import { wordForWord } from "../lang/chinese";
import { saysTheSame, searchSayings } from "../lang/phrases";
import { isComposing } from "../utils/platform";

/** Something that can be sung in answer to what was typed. */
interface Offer {
  zh: string;
  en: string;
  kind: "saying" | "words" | "own" | "char";
}

const list = (words: string[]) => words.map((w) => `“${w}”`).join(", ").replace(/, ([^,]*)$/, " and $1");

/** Everything she could hear in what somebody typed: Chinese, English, or pinyin. */
function offersFor(typed: string): { offers: Offer[]; note: string | null } {
  const text = typed.trim();
  if (!text) return { offers: [], note: null };
  if (/[\p{Script=Han}～。，？！]/u.test(text)) {
    const { text: fitted, swaps, unknown } = fitToVocabulary(text);
    const zh = Array.from(fitted).filter((ch) => !unknown.includes(ch)).join("");
    const written = swaps.filter((s) => isHan(s.to));
    return {
      offers: zh ? [{ zh, en: readSentence(zh).text, kind: "own" }] : [],
      note: unknown.length
        ? `She has no character for ${unknown.join(" ")}${zh ? ", so it is left out" : ""}.`
        : written.length
          ? "She knows only the traditional forms, so simplified ones are changed."
          : null,
    };
  }
  const close = searchSayings(text, 4);
  const sayings: Offer[] = close.map(({ zh, en }) => ({ zh, en, kind: "saying" }));
  const chars: Offer[] = searchGlosses(text)
    .filter((g) => isHan(g.char))
    .slice(0, 6)
    .map((g) => ({ zh: g.char, en: g.short, kind: "char" }));
  const literal = wordForWord(text);
  const whole = chars.length > 0 && !/\s/.test(text);
  const known = sayings.some((s) => s.zh === literal.zh);
  const words: Offer[] =
    literal.zh && !whole && !known ? [{ zh: literal.zh, en: readSentence(literal.zh).text, kind: "words" }] : [];
  const missing = whole ? [] : literal.missing;
  return {
    // What was said comes before what is only like it.
    offers: close[0] && (saysTheSame(text, close[0]) || missing.length) ? [...sayings, ...words, ...chars] : [...words, ...sayings, ...chars],
    note: missing.length ? `She has no word for ${list(missing)}.` : null,
  };
}

interface Props {
  inputRef: React.RefObject<HTMLInputElement | null>;
  /** What the button does while nothing is typed. */
  action: string;
  singingOn: boolean;
  onSing: (zh: string) => void;
  onChar: (id: number) => void;
  onAnswer: () => void;
  onSingOn: () => void;
  onStop: () => void;
  /** Keys that mean something only while nothing is typed. Tells whether it took the key. */
  onIdleKey: (e: React.KeyboardEvent) => boolean;
  onTyping: () => void;
}

export function Say(p: Props) {
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState(0);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const { offers, note } = useMemo(() => offersFor(typed), [typed]);
  const showing = open && typed.trim() !== "";
  useEffect(() => setPicked(0), [typed]);

  const take = (offer: Offer | undefined) => {
    if (!offer) {
      // She has nothing for this: the note under the line says so.
      p.inputRef.current?.focus();
      setOpen(true);
      return;
    }
    setTyped("");
    setOpen(false);
    if (offer.kind === "char") p.onChar(GLOSSES.findIndex((g) => g.char === offer.zh));
    else p.onSing(offer.zh);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (isComposing(e.nativeEvent)) return;
    if (typed.trim() === "") {
      if (e.key === "Enter") {
        e.preventDefault();
        p.onAnswer();
      } else if (typed === "" && p.onIdleKey(e)) e.preventDefault();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      take(offers[picked]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setTyped("");
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && offers.length) {
      e.preventDefault();
      setOpen(true);
      setPicked((i) => (i + (e.key === "ArrowDown" ? 1 : offers.length - 1)) % offers.length);
    }
  };

  const row = (offer: Offer, i: number) => (
    <li
      key={`${offer.kind}${offer.zh}`}
      id={`${listId}-${i}`}
      role="option"
      aria-selected={i === picked}
      className={`offer is-${offer.kind}${i === picked ? " is-picked" : ""}`}
      onPointerDown={(e) => e.preventDefault()}
      onPointerMove={() => setPicked(i)}
      onClick={() => take(offer)}
    >
      <span lang="zh-Hant">{offer.zh}</span> <span className="offer-en">{offer.en}</span>
      {offer.kind === "words" && <small>word for word</small>}
    </li>
  );

  const charsFrom = offers.findIndex((o) => o.kind === "char");
  const lines = charsFrom < 0 ? offers : offers.slice(0, charsFrom);

  return (
    <form
      className="say"
      onSubmit={(e) => {
        e.preventDefault();
        if (typed.trim()) take(offers[picked]);
        else p.onAnswer();
      }}
    >
      <div className="say-box">
        <input
          ref={p.inputRef}
          type="text"
          value={typed}
          placeholder="Say something to her, in English or Chinese"
          aria-label="Say something to her, in English, pinyin or Chinese"
          role="combobox"
          aria-expanded={showing && offers.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showing && offers.length ? `${listId}-${picked}` : undefined}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="send"
          onChange={(e) => {
            setTyped(e.target.value);
            setOpen(true);
            p.onTyping();
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        <div className="offers" hidden={!showing}>
          {offers.length > 0 && <p className="offers-title">What she can hear</p>}
          <ul id={listId} role="listbox" aria-label="What she can hear">
            {lines.map(row)}
            {charsFrom >= 0 && offers.slice(charsFrom).map((o, i) => row(o, charsFrom + i))}
          </ul>
          {note && <p className="offers-note" role="status">{note}</p>}
          {offers.length === 0 && (
            <p className="offers-note">Try something nearer to her: love, spring, the moon, names, waiting, forgetting.</p>
          )}
        </div>
      </div>
      <button type="submit" className="go">
        {typed.trim() ? (offers[picked]?.kind === "char" ? "Add it" : "Sing it") : p.action}
      </button>
      {p.singingOn ? (
        <button type="button" className="quiet is-on" onClick={p.onStop}>Stop</button>
      ) : (
        <button type="button" className="quiet" onClick={p.onSingOn} title="She goes on, line after line, until you stop her">
          Let her sing on
        </button>
      )}
    </form>
  );
}
