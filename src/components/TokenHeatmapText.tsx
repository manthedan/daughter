import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, GitBranch } from "lucide-react";
import { glossOf } from "../lang/gloss";
import type { CopyTrace, LensMode, LoomNode, ReadingAid, TokenSpan, TopKOption } from "../types";
import { formatPct, formatTokenVisible, probAccentColor, tokenLensColors } from "../utils/tree";
import { Glyph, PoemText, sourceStyle, ViewEdge } from "./PoemText";

interface TokenHeatmapTextProps {
  node: LoomNode;
  /** Odds for each character. Defaults to the node's own. */
  tokens?: TokenSpan[];
  lens: LensMode;
  aid: ReadingAid;
  /** Position of the node's first character in the whole text. */
  start: number;
  seenFrom?: number;
  trace?: CopyTrace | null;
  onTrace?: (trace: CopyTrace | null) => void;
  /** A card shows the branch on its own, so its opening "~" needs no new line. */
  asCard?: boolean;
  externalHighlightIdx?: number | null;
  externalOpenIdx?: number | null;
  onClearExternalOpen?: () => void;
  onForkAtToken?: (nodeId: string, tokenIndex: number, chosen: TopKOption) => void;
  isGenerating?: boolean;
}

/** Name a character for someone who may not be able to read it. */
export const GlossLine: React.FC<{ char: string }> = ({ char }) => {
  const gloss = glossOf(char);
  if (!gloss) return <span className="gloss-line">not in the model's vocabulary; it reads ＊</span>;
  return (
    <span className="gloss-line">
      {gloss.pinyin && <em>{gloss.pinyin}</em>}
      {gloss.meaning}
    </span>
  );
};

function describeCopy(tok: TokenSpan): string {
  const share = `${Math.round((tok.copyShare ?? 0) * 100)}% of these odds came from copying`;
  const back = (tok.sources ?? []).map((s) => s.back);
  if (back.length === 0) return `${share}.`;
  const nearest = Math.min(...back) === 1 ? "right before it" : `${Math.min(...back)} characters back`;
  return back.length === 1
    ? `${share} the one ${nearest}.`
    : `${share} ${back.length === 4 ? "at least four" : back.length} earlier ones, the nearest ${nearest}.`;
}

export const TokenHeatmapText: React.FC<TokenHeatmapTextProps> = ({
  node,
  tokens = node.tokens,
  lens,
  aid,
  start,
  seenFrom = 0,
  trace = null,
  onTrace,
  asCard = false,
  externalHighlightIdx = null,
  externalOpenIdx = null,
  onClearExternalOpen,
  onForkAtToken,
  isGenerating = false,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [hoverRect, setHoverRect] = useState<DOMRect | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [popoverRect, setPopoverRect] = useState<DOMRect | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const spanRefs = useRef<Record<number, HTMLSpanElement | null>>({});
  // One character per turn is a tab stop; from there, the arrow keys go along the text.
  const [tabIdx, setTabIdx] = useState<number | null>(null);
  const byKeyboardRef = useRef(false);

  useEffect(() => {
    setSelectedIdx(null);
    setHoveredIdx(null);
  }, [node.id, node.text]);

  useEffect(() => {
    if (externalOpenIdx === null) return;
    const el = spanRefs.current[externalOpenIdx];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      setSelectedIdx(externalOpenIdx);
      setPopoverRect(el.getBoundingClientRect());
    }
    onClearExternalOpen?.();
  }, [externalOpenIdx, onClearExternalOpen]);

  useEffect(() => {
    if (selectedIdx === null) return;
    if (byKeyboardRef.current) {
      popoverRef.current?.querySelector<HTMLElement>(".surgery-row.is-chosen, .surgery-row")?.focus();
    }
    const onDocClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) setSelectedIdx(null);
    };
    const onKey = (e: KeyboardEvent) => {
      const inside = popoverRef.current?.contains(document.activeElement);
      if (e.key === "Escape" || (e.key === "Tab" && inside)) {
        e.stopPropagation();
        e.preventDefault();
        setSelectedIdx(null);
        if (byKeyboardRef.current) spanRefs.current[selectedIdx]?.focus();
      } else if (inside && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.stopPropagation();
        e.preventDefault();
        const rows = [...popoverRef.current!.querySelectorAll<HTMLElement>(".surgery-row")];
        const at = rows.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1);
        rows[(at + rows.length) % rows.length]?.focus();
      }
    };
    window.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [selectedIdx]);

  // Light up what a character was copied from, wherever in the text that is.
  const tracedIdx = selectedIdx ?? hoveredIdx;
  const traced = lens === "copy" && tracedIdx !== null ? tokens[tracedIdx] : undefined;
  useEffect(() => {
    if (!traced || !traced.sources?.length || (traced.copyShare ?? 0) < 0.2) return;
    onTrace?.(new Map(traced.sources.map((s) => [start + tracedIdx! - s.back, s.weight])));
    return () => onTrace?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [traced, tracedIdx, start]);

  if (tokens.length === 0) {
    return <PoemText text={node.text} aid={aid} start={start} seenFrom={seenFrom} trace={trace} />;
  }

  /** A click anywhere on a card opens that branch; its characters are clickable once it is open. */
  const isClickable = (tok: TokenSpan) => !asCard && tok.topK.length > 0 && tok.text.trim() !== "";
  const stops = tokens.flatMap((tok, idx) => (isClickable(tok) ? [idx] : []));
  const tabStop = tabIdx !== null && stops.includes(tabIdx) ? tabIdx : stops[0];

  const onCharacterKey = (e: React.KeyboardEvent, idx: number) => {
    // After a mouse click, the arrow keys go on moving between branches.
    if (!byKeyboardRef.current || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const at = stops.indexOf(idx);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: stops.length - 1 }[e.key];
    if (to !== undefined) spanRefs.current[stops[to]]?.focus();
    else if (e.key === "Enter" || e.key === " ") {
      setPopoverRect(e.currentTarget.getBoundingClientRect());
      setSelectedIdx(idx);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const hovered = hoveredIdx !== null ? tokens[hoveredIdx] : undefined;
  const selected = selectedIdx !== null ? tokens[selectedIdx] : undefined;

  return (
    <>
      {tokens.map((tok, idx) => {
        const at = start + idx;
        const opened = selectedIdx === idx || externalHighlightIdx === idx;
        const weight = trace?.get(at);
        const setRef = (el: HTMLSpanElement | null) => {
          spanRefs.current[idx] = el;
        };

        // Spaces and line breaks are not clickable, so a stray click never picks one.
        if (tok.text.trim() === "") {
          if (asCard && idx === 0) return null;
          return (
            <span key={idx} ref={setRef} className={`tok-ws ${opened ? "tok-spark-hit" : ""}`}>
              {tok.text}
            </span>
          );
        }

        const colors = tokenLensColors(tok.prob, tok.copyShare, lens);
        const lit = opened || (lens !== "clean" && colors.border !== "transparent");
        const style: React.CSSProperties | undefined = lit
          ? {
              backgroundColor: opened ? "var(--accent-soft)" : colors.bg,
              borderBottomColor: opened ? "var(--accent)" : colors.border,
            }
          : undefined;
        const scored = tok.topK.length > 0;
        const clickable = isClickable(tok);
        const mark = tok.text === "~";

        const span = (
          <span
            ref={setRef}
            className={[
              "tok-span",
              lit ? "heatmap-on" : "",
              lens === "surprise" ? "lens-surprise" : lens === "copy" ? "lens-copy" : "",
              colors.strong ? "tok-strong" : "",
              clickable ? "tok-interactive" : "",
              selectedIdx === idx ? "tok-selected" : "",
              externalHighlightIdx === idx ? "tok-spark-hit" : "",
              node.meta?.streaming && idx >= tokens.length - 3 ? "tok-bloom" : "",
              at < seenFrom ? "out-of-view" : "",
              weight !== undefined ? "copy-source" : "",
              mark ? "poem-mark" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={weight !== undefined && !opened ? sourceStyle(weight) : style}
            onMouseEnter={(e) => {
              if (!scored || (lens === "clean" && aid === "none")) return;
              setHoveredIdx(idx);
              setHoverRect(e.currentTarget.getBoundingClientRect());
            }}
            onMouseLeave={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
            {...(clickable && {
              role: "button",
              tabIndex: idx === tabStop ? 0 : -1,
              "aria-haspopup": "dialog",
              "aria-expanded": selectedIdx === idx,
              onMouseDown: () => (byKeyboardRef.current = false),
              onFocus: (e: React.FocusEvent) => {
                byKeyboardRef.current = e.currentTarget.matches(":focus-visible");
                setTabIdx(idx);
              },
              onKeyDown: (e: React.KeyboardEvent) => onCharacterKey(e, idx),
            })}
            onClick={(e) => {
              if (!clickable) return;
              e.stopPropagation();
              setSelectedIdx(selectedIdx === idx ? null : idx);
              setPopoverRect(e.currentTarget.getBoundingClientRect());
            }}
          >
            <Glyph char={tok.text} aid={aid} />
          </span>
        );
        // The line break sits outside the clickable span, or its box would cover two lines.
        const breakBefore = mark && at > 0 && !(asCard && idx === 0);
        return (
          <React.Fragment key={idx}>
            {breakBefore && <br />}
            {at === seenFrom && at > 0 && <ViewEdge />}
            {span}
          </React.Fragment>
        );
      })}

      {hovered &&
        hoverRect &&
        selectedIdx === null &&
        createPortal(
          <div
            className="token-hover-hud"
            style={{
              left: Math.min(window.innerWidth - 280, Math.max(12, hoverRect.left)),
              top: Math.max(12, hoverRect.top - 100),
            }}
          >
            <div className="token-hud-top">
              <code className="token-hud-glyph">{formatTokenVisible(hovered.text)}</code>
              <GlossLine char={hovered.text} />
              <span className="token-hud-prob" style={{ color: probAccentColor(hovered.prob) }}>
                {formatPct(hovered.prob)}
              </span>
            </div>
            <div className="token-hud-meta">
              <span>Uncertainty {hovered.entropy.toFixed(1)}b</span>
              {hovered.copyShare !== undefined && (
                <>
                  <span>·</span>
                  <span style={{ color: "var(--sig-copy)" }}>
                    {Math.round(hovered.copyShare * 100)}% copied
                  </span>
                </>
              )}
            </div>
          </div>,
          document.body,
        )}

      {selected &&
        popoverRect &&
        selectedIdx !== null &&
        createPortal(
          <div
            ref={popoverRef}
            className="token-surgery-popover"
            style={{
              left: Math.min(window.innerWidth - 352, Math.max(12, popoverRect.left)),
              top: Math.min(window.innerHeight - 500, Math.max(12, popoverRect.bottom + 8)),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="surgery-header">
              <div className="surgery-title">
                <GitBranch size={13} />
                <code className="surgery-selected-tok">{formatTokenVisible(selected.text)}</code>
                <GlossLine char={selected.text} />
              </div>
              <div className="surgery-entropy">
                <span style={{ color: probAccentColor(selected.prob) }}>{formatPct(selected.prob)}</span>
              </div>
            </div>

            {(selected.copyShare ?? 0) >= 0.01 && (
              <div className="surgery-copy-flip">{describeCopy(selected)}</div>
            )}

            {!selected.topK.some((opt) => opt.id === selected.tokenId) && (
              <div className="surgery-chosen-note">
                The character used here ranked outside the top {selected.topK.length}.
              </div>
            )}

            <div className="surgery-subtitle">
              Pick another character. The model then writes a new ending after it, and this version is kept.
            </div>

            <div className="surgery-list">
              {selected.topK.map((opt) => {
                const isChosen = opt.id === selected.tokenId;
                return (
                  <button
                    key={opt.id}
                    className={`surgery-row ${isChosen ? "is-chosen" : ""}`}
                    disabled={isGenerating}
                    onClick={() => {
                      onForkAtToken?.(node.id, selectedIdx, opt);
                      setSelectedIdx(null);
                    }}
                  >
                    <div
                      className="surgery-bar"
                      style={{
                        width: `${Math.min(100, Math.max(0.5, opt.prob * 100))}%`,
                        backgroundColor: isChosen ? "var(--accent-soft)" : "var(--focus-soft)",
                      }}
                    />
                    <div className="surgery-row-content">
                      <code className="surgery-token">{formatTokenVisible(opt.text)}</code>
                      <GlossLine char={opt.text} />
                      <span className="surgery-metrics">
                        {isChosen && <span className="chosen-dot">used here</span>}
                        <span className="surgery-pct">{formatPct(opt.prob)}</span>
                        <ArrowRight size={11} className="surgery-fork-ico" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
