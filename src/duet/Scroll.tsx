import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { glossOf, isHan } from "../lang/gloss";
import type { ReadingAid } from "../types";
import { CONTEXT, memoryAt, type Poem, type Sung } from "./poem";

const ROWS = 8;
const WINDOW_COLUMNS = CONTEXT / ROWS;
/** Room for the moon and what is written under it, in whole columns. */
export const moonColumns = (cell: number) => Math.ceil(232 / cell);
/** From this width on the moon stands beside the silk, and in the header below it. */
export const WIDE = 1160;

export interface Thread {
  from: number;
  to: number;
  weight: number;
}

interface SquareProps {
  sung: Sung;
  index: number;
  square: number;
  aid: ReadingAid;
  lit: boolean;
  after: boolean;
  here: boolean;
  fork: boolean;
  fresh: boolean;
  tabbable: boolean;
  onTouch: (index: number) => void;
}

const NAMES: Record<string, string> = { "\n": "new line", " ": "space", "~": "a new poem" };

const Square = React.memo(function Square(p: SquareProps) {
  const { ch, voice } = p.sung;
  const gloss = glossOf(ch);
  const label = isHan(ch) ? `${ch}, ${gloss!.short}` : (NAMES[ch] ?? gloss?.meaning ?? `${ch}, not one of her characters`);
  const under = p.aid === "none" || !isHan(ch) ? "" : p.aid === "pinyin" ? gloss!.pinyin.split("/")[0] : gloss!.short;
  const classes = ["sq", voice, p.lit && "is-lit", p.after && "is-after", p.here && "is-here", p.fork && "is-fork", p.fresh && "is-fresh"];
  return (
    <button
      type="button"
      className={classes.filter(Boolean).join(" ")}
      style={{ "--col": Math.floor(p.square / ROWS), "--row": p.square % ROWS } as React.CSSProperties}
      data-index={p.index}
      tabIndex={p.tabbable ? 0 : -1}
      aria-label={`${label}. ${voice === "you" ? "You sang this." : "She sang this."}${p.fork ? " The poem has gone other ways from here." : ""}`}
      aria-current={p.here ? "location" : undefined}
      onClick={() => p.onTouch(p.index)}
    >
      <span className={isHan(ch) ? "ch" : "ch is-mark"} lang="zh-Hant">
        {ch === "~" ? <i className="ring" /> : ch === "\n" ? "↵" : ch === " " ? "" : ch}
      </span>
      {under && <span className="under">{under}</span>}
    </button>
  );
});

interface Props {
  poem: Poem;
  /** Characters on show: all of them, except while she sings. */
  shown: number;
  /** Where the next character goes. */
  cursor: number;
  rewound: boolean;
  /** Whether what follows the cursor stays. */
  keep: boolean;
  cell: number;
  aid: ReadingAid;
  threads: Thread[];
  onTouch: (index: number) => void;
}

/**
 * The poem on a handscroll: columns from right to left, eight characters to a column, so that
 * the 128 she can remember are sixteen columns and the 64 she lets go of are eight.
 */
export function Scroll({ poem, shown, cursor, rewound, keep, cell, aid, threads, onTouch }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => window.innerWidth);
  const { sung, lead, forks } = poem;
  const memory = memoryAt(cursor, lead);
  const first = memory.from / ROWS;
  const last = Math.floor((sung.length + lead) / ROWS);
  const moon = width >= WIDE ? moonColumns(cell) : 0;
  const columns = Math.max(Math.ceil(width / cell), Math.max(first + WINDOW_COLUMNS, last + 1) + (moon || 1));

  useEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // Keep the place where singing goes on in view. Right to left, scrollLeft counts down from 0.
  const column = Math.floor((cursor + lead) / ROWS);
  useLayoutEffect(() => {
    const el = box.current!;
    const visible = Math.floor(el.clientWidth / cell);
    const now = -el.scrollLeft / cell;
    let to: number;
    if (rewound) {
      const open = visible - moon;
      if (column >= now + 0.5 && column <= now + open - 1.5) return;
      to = column - open / 2;
    } else {
      // On a wide page the moon keeps its place to the left of the silk.
      to = moon && visible >= WINDOW_COLUMNS + moon ? first + WINDOW_COLUMNS + moon - visible : column - visible + 2;
    }
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: -Math.max(0, to) * cell, behavior: calm ? "auto" : "smooth" });
  }, [cell, column, first, moon, rewound]);

  const squares = useMemo(
    () =>
      sung.slice(0, shown).map((s, i) => (
        <Square
          key={i}
          sung={s}
          index={i}
          square={i + lead}
          aid={aid}
          lit={i + lead >= memory.from && i + lead < memory.from + CONTEXT}
          after={rewound && (keep ? i === cursor : i >= cursor)}
          here={rewound && i === cursor}
          fork={forks.has(i)}
          fresh={shown < sung.length && i === shown - 1}
          tabbable={rewound ? i === cursor : i === shown - 1}
          onTouch={onTouch}
        />
      )),
    [aid, cursor, forks, keep, lead, memory.from, onTouch, rewound, shown, sung]
  );

  const wide = columns * cell;
  const middle = (index: number) => {
    const square = index + lead;
    return [wide - (Math.floor(square / ROWS) + 0.5) * cell, ((square % ROWS) + 0.5) * cell];
  };
  const caret = cursor + lead;

  return (
    <div className="scroll" ref={box} dir="rtl" style={{ "--cell": `${cell}px` } as React.CSSProperties}>
      <div className="cloth" style={{ width: wide, height: ROWS * cell }} role="group" aria-label="The poem">
        <div className="mindful" style={{ "--col": first } as React.CSSProperties} />
        {lead === 1 && (
          <span className={memory.from === 0 ? "sq is-start is-lit" : "sq is-start"} style={{ "--col": 0, "--row": 0 } as React.CSSProperties} title="Every poem begins with this mark">
            <i className="ring" />
          </span>
        )}
        {squares}
        {!rewound && shown === sung.length && (
          <span
            className="caret"
            style={{ "--col": Math.floor(caret / ROWS), "--row": caret % ROWS } as React.CSSProperties}
          />
        )}
        <svg className="threads" width={wide} height={ROWS * cell} aria-hidden="true">
          {threads.map(({ from, to, weight }) => {
            const [x1, y1] = middle(from);
            const [x2, y2] = middle(to);
            const sag = Math.min(cell * 2.2, Math.hypot(x2 - x1, y2 - y1) * 0.35);
            return (
              <g key={`${from}-${to}`} style={{ opacity: 0.35 + 0.65 * weight }}>
                <path
                  pathLength={1}
                  d={`M${x1},${y1} C${x1 - cell * 0.4},${y1 + sag} ${x2 + cell * 0.4},${y2 + sag} ${x2},${y2}`}
                  strokeWidth={1 + 1.8 * weight}
                />
                <circle cx={x1} cy={y1} r={cell * 0.44} />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
