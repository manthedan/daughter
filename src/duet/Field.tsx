import React, { useMemo, useRef, useState } from "react";
import { GLOSSES, isHan } from "../lang/gloss";
import { THEMES_OF_HERS } from "../lang/themes";
import type { ReadingAid } from "../types";
import type { Odds } from "./manner";

const SHOWN_AS: Record<string, string> = { "\n": "↵", " ": "␣", "~": "~" };
export const showChar = (ch: string) => SHOWN_AS[ch] ?? ch;

export function chance(p: number): string {
  if (p === 0) return "she would not sing it here";
  if (p >= 0.995) return "she is certain";
  return p >= 0.01 ? `${Math.round(p * 100)} in 100` : "less than 1 in 100";
}

/** Light for a chance: small ones have to be seen, too, so it grows with the square root. */
const light = (odds: Odds | null, id: number): React.CSSProperties | undefined =>
  odds && odds.p[id] > 0
    ? ({
        "--glow": `${Math.round(8 + Math.min(1, Math.sqrt(odds.p[id] * 1.5)) * 40)}%`,
        "--echo": `${Math.round(odds.echo[id] * 100)}%`,
      } as React.CSSProperties)
    : undefined;

const under = (id: number, aid: ReadingAid) =>
  aid === "pinyin" ? GLOSSES[id].pinyin.split("/")[0] : GLOSSES[id].short;

interface CharProps {
  id: number;
  aid: ReadingAid;
  odds: Odds | null;
  now?: boolean;
  tabIndex?: number;
  onPick: (id: number) => void;
}

const Char = React.memo(
  function Char({ id, aid, odds, now, tabIndex, onPick }: CharProps) {
    const { char, short, meaning } = GLOSSES[id];
    return (
      <button
        type="button"
        className={`char${odds && odds.p[id] > 0 ? " is-near" : ""}${now ? " is-now" : ""}`}
        style={light(odds, id)}
        data-id={id}
        tabIndex={tabIndex}
        aria-label={`${isHan(char) ? `${char}, ${short}` : meaning}${odds ? `, ${chance(odds.p[id])}` : ""}`}
        onClick={() => onPick(id)}
      >
        <span className={isHan(char) ? "ch" : "ch is-mark"} lang="zh-Hant">{showChar(char)}</span>
        {aid !== "none" && isHan(char) && <span className="under">{under(id, aid)}</span>}
      </button>
    );
  },
  (a, b) =>
    a.id === b.id && a.aid === b.aid && a.now === b.now && a.tabIndex === b.tabIndex && a.onPick === b.onPick &&
    (a.odds?.p[a.id] ?? -1) === (b.odds?.p[b.id] ?? -1) && (a.odds?.echo[a.id] ?? 0) === (b.odds?.echo[b.id] ?? 0)
);

interface Props {
  odds: Odds | null;
  aid: ReadingAid;
  /** The character that was sung at the moment on show. */
  now: number | null;
  onPick: (id: number) => void;
}

/** What she is likeliest to sing next, in a row that does not move around. */
export function Leanings({ odds, aid, now, onPick, count }: Props & { count: number }) {
  return (
    <div className="leanings" role="group" aria-label="What she is likeliest to sing next">
      {odds?.order.slice(0, count).map((id) => (
        <button
          key={id}
          type="button"
          className={`lean${now === id ? " is-now" : ""}`}
          style={light(odds, id)}
          onClick={() => onPick(id)}
          aria-label={`${GLOSSES[id].char.trim() ? GLOSSES[id].char : ""} ${GLOSSES[id].short}, ${chance(odds.p[id])}`}
        >
          <span className="ch" lang="zh-Hant">{showChar(GLOSSES[id].char)}</span>
          <span className="lean-word">
            {GLOSSES[id].char === "~" ? "new poem" : aid === "pinyin" && isHan(GLOSSES[id].char) ? under(id, aid) : GLOSSES[id].short}
          </span>
          <span className="lean-odds">{odds.p[id] >= 0.01 ? `${Math.round(odds.p[id] * 100)}%` : "<1%"}</span>
        </button>
      ))}
    </div>
  );
}

/** Everything she can say, all at once. It is also the keyboard. */
export function Field({ odds, aid, now, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [home, setHome] = useState(3);
  const [pointed, setPointed] = useState<number | null>(null);

  const idUnder = (target: EventTarget) => {
    const el = (target as HTMLElement).closest<HTMLElement>("[data-id]");
    return el ? Number(el.dataset.id) : null;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-id]");
    if (!step || !from) return;
    e.preventDefault();
    const all = [...box.current!.querySelectorAll<HTMLElement>("[data-id]")];
    const at = from.getBoundingClientRect();
    let to: HTMLElement | undefined;
    if (step[0]) to = all[all.indexOf(from) + step[0]];
    else {
      let best = Infinity;
      for (const el of all) {
        const r = el.getBoundingClientRect();
        const down = (r.top - at.top) * step[1];
        if (down < 4) continue;
        const far = down * 10 + Math.abs(r.left - at.left);
        if (far < best) [best, to] = [far, el];
      }
    }
    to?.focus();
  };

  const themes = useMemo(
    () =>
      THEMES_OF_HERS.map(({ name, ids }) => (
        <React.Fragment key={name}>
          <h3>{name}</h3>
          {ids.map((id) => (
            <Char key={id} id={id} aid={aid} odds={odds} now={now === id} tabIndex={id === home ? 0 : -1} onPick={onPick} />
          ))}
        </React.Fragment>
      )),
    [aid, home, now, odds, onPick]
  );

  const g = pointed === null ? null : GLOSSES[pointed];
  return (
    <section className="field" aria-label="Every character she knows">
      <p className="field-note">
        {g && pointed !== null ? (
          <>
            <b lang="zh-Hant">{showChar(g.char)}</b> {g.pinyin && <i>{g.pinyin}</i>} {g.meaning}.{" "}
            {odds && <>Next: {chance(odds.p[pointed])}{odds.p[pointed] > 0 && (odds.echo[pointed] > 0.5 ? ", as an echo." : ".")}</>}
          </>
        ) : (
          <>
            Everything she can say<span className="wide">: 383 characters and marks. The brighter, the likelier she sings
            it next</span>: <span className="key-known">what she learned</span> <span className="key-echo">an echo<span className="wide"> of the poem</span></span>
          </>
        )}
      </p>
      <div
        ref={box}
        className={`chars aid-${aid}`}
        onKeyDown={onKeyDown}
        onPointerOver={(e) => e.pointerType === "mouse" && setPointed(idUnder(e.target))}
        onPointerLeave={() => setPointed(null)}
        onFocus={(e) => {
          const id = idUnder(e.target);
          if (id === null) return;
          setHome(id);
          if (e.target.matches(":focus-visible")) setPointed(id);
        }}
        onBlur={() => setPointed(null)}
      >
        {themes}
      </div>
    </section>
  );
}
