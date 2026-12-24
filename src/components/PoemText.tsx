import React, { memo } from "react";
import { CONTEXT } from "../engine/window";
import { glossOf, isHan } from "../lang/gloss";
import type { CopyTrace, ReadingAid } from "../types";

/** One character, with its reading above it if wanted. */
export const Glyph: React.FC<{ char: string; aid: ReadingAid }> = ({ char, aid }) => {
  if (aid === "none" || !isHan(char)) return <>{char}</>;
  const gloss = glossOf(char)!;
  return (
    <ruby className={`aid-${aid}`}>
      {char}
      <rt>{aid === "pinyin" ? gloss.pinyin.split("/")[0] : gloss.short}</rt>
    </ruby>
  );
};

export function sourceStyle(weight: number): React.CSSProperties {
  return {
    backgroundColor: `color-mix(in srgb, var(--sig-copy) ${Math.round(22 + weight * 50)}%, transparent)`,
  };
}

/** Stands right before the first character the model can still see. */
export const ViewEdge: React.FC = () => (
  <span
    className="view-edge"
    title={`The model reads at most ${CONTEXT} characters. It sees the text from here on; the paler text before this has no effect on what it writes next.`}
  />
);

interface PoemTextProps {
  text: string;
  aid: ReadingAid;
  /** Position of the first character in the whole text. */
  start: number;
  /** Characters before this position are out of the model's sight. */
  seenFrom: number;
  trace?: CopyTrace | null;
}

/** Text nobody can click on: earlier turns, and turns without odds. */
export const PoemText: React.FC<PoemTextProps> = memo(({ text, aid, start, seenFrom, trace = null }) => (
  <>
    {Array.from(text).map((char, i) => {
      const at = start + i;
      const weight = trace?.get(at);
      return (
        <React.Fragment key={i}>
          {/* "~" starts a poem, so it also starts a line, except at the very top. */}
          {char === "~" && at > 0 && <br />}
          {at === seenFrom && at > 0 && <ViewEdge />}
          <span
            className={[
              at < seenFrom ? "out-of-view" : "",
              weight !== undefined ? "copy-source" : "",
              char === "~" ? "poem-mark" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={weight !== undefined ? sourceStyle(weight) : undefined}
            title={char === "~" ? "The model begins a new poem here" : undefined}
          >
            <Glyph char={char} aid={aid} />
          </span>
        </React.Fragment>
      );
    })}
  </>
));
