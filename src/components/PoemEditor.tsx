import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Languages, X } from "lucide-react";
import { fitToVocabulary } from "../lang/fit";
import { isHan, searchGlosses } from "../lang/gloss";
import type { ReadingAid } from "../types";
import { isComposing } from "../utils/platform";
import { Glyph } from "./PoemText";

/** Openings for somebody who cannot type Chinese. Every character is one the model knows. */
export const STARTERS = [
  { text: "今夜的月", meaning: "tonight's moon" },
  { text: "貓睡在窗前", meaning: "a cat asleep by the window" },
  { text: "春風又來", meaning: "the spring wind is back" },
  { text: "秋夜的燈", meaning: "a lamp on an autumn night" },
  { text: "你還記得嗎？", meaning: "do you still remember?" },
];

interface PoemEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  hint: string;
  aid: ReadingAid;
  className: string;
  /** Offer ready-made openings while the box is empty. */
  starters?: boolean;
  onStarter?: (text: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  /** Buttons for finishing the edit. */
  children: React.ReactNode;
}

export const PoemEditor: React.FC<PoemEditorProps> = ({
  value,
  onChange,
  placeholder,
  hint,
  aid,
  className,
  starters = false,
  onStarter,
  onSubmit,
  onCancel,
  children,
}) => {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const fit = useMemo(() => fitToVocabulary(value), [value]);
  const found = useMemo(
    () => (picking ? searchGlosses(query).filter((g) => query || isHan(g.char)) : []),
    [picking, query],
  );

  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(64, el.scrollHeight)}px`;
    if (caretRef.current !== null) {
      el.setSelectionRange(caretRef.current, caretRef.current);
      caretRef.current = null;
    }
  }, [value]);

  const insert = (char: string) => {
    const el = areaRef.current;
    const from = el?.selectionStart ?? value.length;
    const to = el?.selectionEnd ?? value.length;
    caretRef.current = from + char.length;
    onChange(value.slice(0, from) + char + value.slice(to));
  };

  return (
    <div className="inline-editor-box" lang="en" onClick={(e) => e.stopPropagation()}>
      <textarea
        ref={areaRef}
        lang="zh-Hant"
        className={`inline-textarea ${className}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoFocus
        onKeyDown={(e) => {
          if (isComposing(e.nativeEvent)) return;
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            onSubmit();
          } else if (e.key === "Escape") {
            onCancel();
          }
        }}
      />

      {aid !== "none" && Array.from(value).some(isHan) && (
        <div className={`editor-reading ${className}`} aria-hidden="true">
          {Array.from(value).map((ch, i) => (
            <Glyph key={i} char={ch} aid={aid} />
          ))}
        </div>
      )}

      {(fit.swaps.length > 0 || fit.unknown.length > 0) && (
        <div className="editor-fit">
          {fit.swaps.length > 0 && (
            <div className="editor-fit-row">
              <span>
                The model knows another form of{" "}
                {fit.swaps
                  .slice(0, 8)
                  .map((s) => `${s.from === " " ? "space" : s.from} → ${s.to === " " ? "space" : s.to}`)
                  .join(", ")}
                {fit.swaps.length > 8 ? ` and ${fit.swaps.length - 8} more` : ""}.
              </span>
              <button className="btn-secondary btn-xs" onClick={() => onChange(fit.text)}>
                Use {fit.swaps.length === 1 ? "it" : "them"}
              </button>
            </div>
          )}
          {fit.unknown.length > 0 && (
            <div className="editor-fit-row">
              <span>
                Not among the model's 384 characters, so it reads ＊ instead:{" "}
                <b>{fit.unknown.slice(0, 16).join(" ")}</b>
                {fit.unknown.length > 16 ? " …" : ""}
              </span>
            </div>
          )}
        </div>
      )}

      {starters && value === "" && (
        <div className="editor-starters">
          <span className="editor-starters-label">Begin with one of these, or write your own:</span>
          {STARTERS.map((s) => (
            <button key={s.text} className="starter-chip" onClick={() => onStarter?.(s.text)}>
              <span lang="zh-Hant">{s.text}</span>
              <small>{s.meaning}</small>
            </button>
          ))}
        </div>
      )}

      {picking && (
        <div className="char-picker">
          <div className="char-picker-head">
            <input
              className="drawer-new-input"
              value={query}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search in English or pinyin: moon, yue…"
              aria-label="Search characters in English or pinyin"
              onKeyDown={(e) => {
                if (isComposing(e.nativeEvent)) return;
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setPicking(false);
                  areaRef.current?.focus();
                } else if (e.key === "Enter" && found[0]) {
                  e.preventDefault();
                  if (e.metaKey || e.ctrlKey) onSubmit();
                  else {
                    insert(found[0].char);
                    setQuery("");
                  }
                }
              }}
            />
            <button
              className="btn-ghost btn-xs"
              onClick={() => setPicking(false)}
              title="Close the character list"
            >
              <X size={13} />
            </button>
          </div>
          <div className="char-picker-grid">
            {found.map((g) => (
              <button
                key={g.char}
                className="char-cell"
                // Keep the caret where it is in the text.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(g.char)}
                title={`${g.pinyin} ${g.meaning}`.trim()}
              >
                <span className="char-cell-glyph" lang="zh-Hant">
                  {g.char === "\n" ? "↵" : g.char === " " ? "␣" : g.char}
                </span>
                <span className="char-cell-pinyin">{g.pinyin}</span>
                <span className="char-cell-meaning">{g.meaning}</span>
              </button>
            ))}
            {found.length === 0 && (
              <span className="char-picker-empty">The model has no character for “{query}”.</span>
            )}
          </div>
        </div>
      )}

      <div className="inline-editor-actions">
        <button
          className={`btn-ghost btn-sm ${picking ? "is-on" : ""}`}
          onClick={() => setPicking((v) => !v)}
          title="Look up a character by its English meaning or its pinyin"
        >
          <Languages size={13} /> Find a character
        </button>
        <span className="editor-hint">{hint}</span>
        <div className="editor-btn-group">{children}</div>
      </div>
    </div>
  );
};
