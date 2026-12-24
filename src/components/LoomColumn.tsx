import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  GitBranch,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { leadLength, windowStart } from "../engine/window";
import {
  copyLabel,
  DEFAULT_SAMPLER,
  READING_AIDS,
  type CopyTrace,
  type HorizonItem,
  type LensMode,
  type LoomNode,
  type LoomTree,
  type ReadingAid,
  type TokenSpan,
  type TopKOption,
} from "../types";
import {
  avgNodeEntropy,
  charCount,
  formatPct,
  formatTokenVisible,
  probAccentColor,
} from "../utils/tree";
import { CLICK, modKey } from "../utils/platform";
import { readPref, writePref } from "../utils/prefs";
import { writeLabel } from "./SamplerBar";
import { PoemEditor } from "./PoemEditor";
import { Glyph, PoemText } from "./PoemText";
import { TokenHeatmapText } from "./TokenHeatmapText";

export interface GenStats {
  parentId: string;
  childIds: string[];
  charsPerSec: number;
}

interface LoomColumnProps {
  tree: LoomTree;
  lineage: LoomNode[];
  lens: LensMode;
  aid: ReadingAid;
  onAidChange: (aid: ReadingAid) => void;
  /** Odds for the active turn's characters when a person wrote them. */
  activeScores: TokenSpan[] | null;
  startPoem: boolean;
  onCycleLens?: () => void;
  serifFont: boolean;
  isGenerating: boolean;
  streamingNodeIds: Set<string>;
  hoveredHorizon: HorizonItem | null;
  /** The branch below that was opened or picked before, if any. */
  visitedChildId: string | null;
  /** How many branches the model writes at once. */
  branchCount: number;
  syncedHoverId: string | null;
  onHoverNode: (nodeId: string | null) => void;
  lastGenStats: GenStats | null;
  onSelectNode: (nodeId: string) => void;
  /** Returns the turn that now holds the text. */
  onUpdateNodeText: (nodeId: string, newText: string, asFork: boolean) => string;
  onAppendHumanText: (parentId: string, text: string) => string;
  onSprout: (nodeId: string) => void;
  /** Filled in here: saves text still open in an editor and says where to go on from. */
  commitDraftRef: React.RefObject<(() => string | null) | null>;
  onForkAtToken: (nodeId: string, tokenIndex: number, chosen: TopKOption) => void;
  onToggleBookmark: (nodeId: string) => void;
  onPruneEmptyChildren: (parentId: string) => void;
  onNodeContextMenu?: (nodeId: string, x: number, y: number) => void;
}

export const LoomColumn: React.FC<LoomColumnProps> = ({
  tree,
  lineage,
  lens,
  aid,
  onAidChange,
  activeScores,
  startPoem,
  onCycleLens,
  serifFont,
  isGenerating,
  streamingNodeIds,
  hoveredHorizon,
  visitedChildId,
  branchCount,
  syncedHoverId,
  onHoverNode,
  lastGenStats,
  onSelectNode,
  onUpdateNodeText,
  onAppendHumanText,
  onSprout,
  onForkAtToken,
  onToggleBookmark,
  commitDraftRef,
  onPruneEmptyChildren,
  onNodeContextMenu,
}) => {
  const activeNode = tree.nodes[tree.activeNodeId];
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  /** What the editor opened with. The turn itself may have grown since. */
  const [editBase, setEditBase] = useState("");
  const [append, setAppend] = useState<{ parentId: string; text: string } | null>(null);
  const [sparkHoverIdx, setSparkHoverIdx] = useState<number | null>(null);
  const [sparkOpenIdx, setSparkOpenIdx] = useState<number | null>(null);
  const [dockHeight, setDockHeight] = useState<number>(() => {
    const saved = Number(readPref("mo_branches_height"));
    return saved >= 145 && saved <= 480 ? saved : 252;
  });
  const [swipeDragX, setSwipeDragX] = useState(0);
  const [swipeSettling, setSwipeSettling] = useState(false);
  const [swipeAnim, setSwipeAnim] = useState<"left" | "right" | null>(null);
  const swipeCommitTimerRef = useRef<number | null>(null);
  const [mobileCardIdx, setMobileCardIdx] = useState(0);
  const [branchesCollapsed, setBranchesCollapsed] = useState(false);
  const [trace, setTrace] = useState<{ nodeId: string; sources: CopyTrace } | null>(null);
  const proseScrollRef = useRef<HTMLDivElement>(null);
  const takeCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const takesRowRef = useRef<HTMLDivElement>(null);
  const cardLongPressRef = useRef<number | null>(null);
  const proseTouchRef = useRef<{
    x: number;
    y: number;
    t: number;
    active: boolean;
    locked: "h" | "v" | null;
  }>({
    x: 0,
    y: 0,
    t: 0,
    active: false,
    locked: null,
  });

  useEffect(() => {
    setMobileCardIdx(0);
    if (takesRowRef.current) takesRowRef.current.scrollLeft = 0;
  }, [activeNode?.id]);

  // Keep the trailing edge of the active turn visible right above docked Branches.
  // Use instant jump on document load or long distances (>1200px) so 50-turn looms never stall mid-scroll.
  const childCount = activeNode?.children.length ?? 0;
  const lastScrolledTreeRef = useRef<string | null>(null);
  useEffect(() => {
    const el = proseScrollRef.current;
    if (!el || editingNodeId) return;
    const isNewTree = lastScrolledTreeRef.current !== tree.id;
    lastScrolledTreeRef.current = tree.id;
    const scrollToBottom = () => {
      const target = isBlank ? 0 : Math.max(0, el.scrollHeight - el.clientHeight);
      const dist = Math.abs(target - el.scrollTop);
      el.scrollTo({
        top: target,
        behavior: isNewTree || dist > 1200 ? "instant" : "smooth",
      });
    };
    requestAnimationFrame(() => {
      scrollToBottom();
      if (isNewTree) requestAnimationFrame(scrollToBottom);
    });
  }, [tree.id, activeNode?.id, childCount, hoveredHorizon?.id, editingNodeId]);

  const stepSibling = (dir: -1 | 1) => {
    if (siblings.length <= 1 || sibIdx < 0) return;
    setSwipeAnim(dir > 0 ? "left" : "right");
    window.setTimeout(() => setSwipeAnim(null), 220);
    onSelectNode(siblings[(sibIdx + dir + siblings.length) % siblings.length]);
  };

  const handleProseTouchStart = (e: React.TouchEvent) => {
    if (siblings.length <= 1 || e.touches.length !== 1 || editingNodeId) return;
    if (swipeCommitTimerRef.current) {
      window.clearTimeout(swipeCommitTimerRef.current);
      swipeCommitTimerRef.current = null;
    }
    setSwipeSettling(false);
    const t = e.touches[0];
    proseTouchRef.current = {
      x: t.clientX,
      y: t.clientY,
      t: performance.now(),
      active: true,
      locked: null,
    };
  };

  const handleProseTouchMove = (e: React.TouchEvent) => {
    const st = proseTouchRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.x;
    const dy = t.clientY - st.y;
    if (!st.locked) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        st.locked = "h";
      } else if (Math.abs(dy) > 10) {
        st.locked = "v";
      }
    }
    if (st.locked === "h") {
      // True 1:1 finger tracking across the full viewport width!
      setSwipeDragX(dx);
    }
  };

  const handleProseTouchEnd = (e: React.TouchEvent) => {
    const st = proseTouchRef.current;
    if (!st.active) return;
    const dx = (e.changedTouches[0]?.clientX ?? st.x) - st.x;
    const dt = Math.max(16, performance.now() - st.t);
    const vx = dx / dt; // px/ms
    const wasH = st.locked === "h";
    proseTouchRef.current = { x: 0, y: 0, t: 0, active: false, locked: null };

    if (!wasH) {
      setSwipeDragX(0);
      return;
    }

    const stageW = proseScrollRef.current?.clientWidth || window.innerWidth || 360;
    const commit = Math.abs(dx) > stageW * 0.24 || Math.abs(vx) > 0.45;

    if (commit && siblings.length > 1 && sibIdx >= 0) {
      const dir: -1 | 1 = dx < 0 ? 1 : -1;
      const targetId = siblings[(sibIdx + dir + siblings.length) % siblings.length];
      setSwipeSettling(true);
      setSwipeDragX(dir > 0 ? -stageW : stageW);
      swipeCommitTimerRef.current = window.setTimeout(() => {
        setSwipeSettling(false);
        setSwipeDragX(0);
        onSelectNode(targetId);
      }, 210);
    } else {
      setSwipeSettling(true);
      setSwipeDragX(0);
      swipeCommitTimerRef.current = window.setTimeout(() => {
        setSwipeSettling(false);
      }, 200);
    }
  };

  const handleTakesRowScroll = () => {
    const el = takesRowRef.current;
    if (!el || childrenNodes.length === 0) return;
    const firstCard = el.querySelector<HTMLElement>(".take-card");
    if (!firstCard) return;
    const step = firstCard.offsetWidth + 8;
    const idx = Math.max(0, Math.min(childrenNodes.length - 1, Math.round(el.scrollLeft / step)));
    setMobileCardIdx(idx);
  };

  useEffect(() => {
    writePref("mo_branches_height", String(Math.round(dockHeight)));
  }, [dockHeight]);

  const startResizeDock = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = dockHeight;
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(145, Math.min(480, startH - (ev.clientY - startY)));
      setDockHeight(next);
    };
    const onUp = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Smoothly scroll the selected ↓ target branch into view when scrubbing ←/→ across >4 branches
  useEffect(() => {
    if (!visitedChildId) return;
    const el = takeCardRefs.current[visitedChildId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }
  }, [visitedChildId]);

  useEffect(() => {
    setSparkHoverIdx(null);
    setSparkOpenIdx(null);
    setTrace(null);
    // A blank page opens ready to write on; a blank turn others grow from does not.
    if (
      activeNode &&
      activeNode.source === "human" &&
      activeNode.text === "" &&
      activeNode.children.length === 0
    ) {
      setEditingNodeId(activeNode.id);
      setEditDraft("");
      setEditBase("");
    }
  }, [activeNode?.id]);

  const startEdit = (node: LoomNode) => {
    setEditingNodeId(node.id);
    setEditDraft(node.text);
    setEditBase(node.text);
  };

  /** Turns with branches keep their text: the branches were written from it. */
  const editForks = (node: LoomNode) => node.children.length > 0 && node.id !== tree.rootId;

  const commitEdit = (asFork: boolean, text = editDraft): string | null => {
    const node = editingNodeId ? tree.nodes[editingNodeId] : undefined;
    if (!node) return null;
    setEditingNodeId(null);
    return text === editBase ? node.id : onUpdateNodeText(node.id, text, asFork);
  };

  // If the turn it was to follow is gone, the text goes where the reader is now.
  const appendTo = append && tree.nodes[append.parentId] ? append.parentId : tree.activeNodeId;
  const showAppend = append !== null && appendTo === tree.activeNodeId;

  const commitAppend = (): string | null => {
    setAppend(null);
    return append?.text ? onAppendHumanText(appendTo, append.text) : null;
  };

  const commitDraft = (): string | null => {
    const editing = lineage.find((n) => n.id === editingNodeId);
    if (editing) return commitEdit(editForks(editing));
    return showAppend ? commitAppend() : null;
  };
  useEffect(() => {
    commitDraftRef.current = commitDraft;
    return () => {
      commitDraftRef.current = null;
    };
  });

  const commitAndSprout = () => {
    const from = commitDraft();
    if (from) onSprout(from);
  };

  const parentNode = activeNode?.parentId ? tree.nodes[activeNode.parentId] : null;
  const siblings = parentNode
    ? parentNode.children.filter((id) => Boolean(tree.nodes[id]))
    : [];
  const sibIdx = activeNode ? siblings.indexOf(activeNode.id) : -1;
  const peekNeighborDir: -1 | 1 | null =
    siblings.length > 1 && sibIdx >= 0 && Math.abs(swipeDragX) > 2
      ? swipeDragX < 0
        ? 1
        : -1
      : null;
  const peekNeighborIdx =
    peekNeighborDir !== null
      ? (sibIdx + peekNeighborDir + siblings.length) % siblings.length
      : -1;
  const peekNeighborNode =
    peekNeighborIdx >= 0 ? tree.nodes[siblings[peekNeighborIdx]] : null;

  const childrenNodes = (activeNode?.children ?? [])
    .map((cid) => tree.nodes[cid])
    .filter((n): n is LoomNode => Boolean(n));

  const emptyChildrenCount = childrenNodes.filter(
    (c) => !streamingNodeIds.has(c.id) && c.tokens.length === 0 && c.text === ""
  ).length;

  /** Nothing written yet, by anyone. */
  const isBlank = Object.keys(tree.nodes).length === 1 && activeNode?.text === "";

  const activeTokens = activeNode?.tokens.length ? activeNode.tokens : (activeScores ?? []);
  const lastTok = activeTokens.length > 0 ? activeTokens[activeTokens.length - 1] : null;
  const caretColor = lastTok ? probAccentColor(lastTok.prob) : "var(--accent)";

  // Progressive disclosure: only show the sparkline ribbon when a highlight lens is ON!
  const showSparkline = lens !== "clean" && activeTokens.length > 1;

  // Where each turn starts, and how much of the whole the model can still see.
  const starts: number[] = [];
  let total = 0;
  for (const node of lineage) {
    starts.push(total);
    total += charCount(node.text);
  }
  const lead = leadLength({ prompt: lineage.map((n) => n.text).join("").slice(0, 1), startPoem });
  const seenFrom = Math.max(0, windowStart(total + lead) - lead);

  return (
    <div className="loom-col">
      {/* Turn location bar: Parent back + Turn # + Current turn's sibling switcher */}
      <div className="loom-whisper-bar">
        <div className="loom-whisper-path">
          {parentNode && (
            <button
              className="whisper-back-btn"
              onClick={() => onSelectNode(parentNode.id)}
              title="Back to where this branch began (↑)"
            >
              <ArrowUp size={12} /> <span>Back</span>
            </button>
          )}
          <span className="whisper-turn-label">
            {lineage.length <= 1 ? "Start" : `Part ${lineage.length - 1}`}
          </span>

          {siblings.length > 1 && activeNode && (
            <div className="sibling-pager" title="The other branches from the same place (Shift+←/→)">
              <button
                className="pager-arrow"
                onClick={() => stepSibling(-1)}
                title="Previous branch"
              >
                <ChevronLeft size={12} />
              </button>
              <div className="pager-dots">
                {(siblings.length <= 12 ? siblings : []).map((sid, i) => (
                  <button
                    key={sid}
                    className={`pager-dot ${sid === activeNode.id ? "active" : ""}`}
                    onClick={() => onSelectNode(sid)}
                    title={`Branch ${i + 1} of ${siblings.length}`}
                  />
                ))}
              </div>
              <button
                className="pager-arrow"
                onClick={() => stepSibling(1)}
                title="Next branch"
              >
                <ChevronRight size={12} />
              </button>
              <span className="pager-label">
                <span className="pager-word">Branch </span>
                {sibIdx + 1} of {siblings.length}
              </span>
            </div>
          )}

          {activeNode?.meta?.copy !== undefined && activeNode.meta.copy !== DEFAULT_SAMPLER.copy && (
            <span className="whisper-tag">Copying {copyLabel(activeNode.meta.copy).toLowerCase()}</span>
          )}
        </div>

        <div className="loom-whisper-right">
          {seenFrom > 0 && (
            <span
              className="whisper-stat"
              title="The model reads at most 128 characters. When they fill up, it keeps the last 64 and goes on from there."
            >
              sees the last {total - seenFrom} of {total}
            </span>
          )}
          {lens !== "clean" &&
            lastGenStats &&
            activeNode &&
            (lastGenStats.parentId === activeNode.id || lastGenStats.childIds.includes(activeNode.id)) && (
              <span className="whisper-stat whisper-speed">
                {lastGenStats.charsPerSec.toLocaleString()} chars/s
              </span>
            )}
          <div className="seg-pills aid-pills" title="What to show above each character">
            {READING_AIDS.map((a) => (
              <button
                key={a.id}
                className={`seg-pill ${aid === a.id ? "active" : ""}`}
                onClick={() => onAidChange(a.id)}
              >
                {a.label}
              </button>
            ))}
          </div>
          <button
            className={`mobile-lens-cycle mobile-aid-cycle ${aid !== "none" ? "active" : ""}`}
            onClick={() =>
              onAidChange(READING_AIDS[(READING_AIDS.findIndex((a) => a.id === aid) + 1) % READING_AIDS.length].id)
            }
            title="Change what is shown above each character"
          >
            {READING_AIDS.find((a) => a.id === (aid === "none" ? "pinyin" : aid))!.label}
            {aid !== "none" && " ●"}
          </button>
          {onCycleLens && (
            <button
              className={`mobile-lens-cycle ${lens !== "clean" ? "active" : ""} ${lens === "copy" ? "is-copy" : ""}`}
              onClick={onCycleLens}
              title="Change highlighting"
            >
              {lens === "clean" ? "Odds" : lens === "surprise" ? "Odds ●" : "Copied ●"}
            </button>
          )}
          {activeNode && (
            <button
              className={`btn-ghost btn-xs ${activeNode.bookmarked ? "is-bookmarked" : ""}`}
              onClick={() => onToggleBookmark(activeNode.id)}
              title={activeNode.bookmarked ? "Remove bookmark (K)" : "Bookmark this part (K)"}
            >
              <Bookmark size={13} />
            </button>
          )}
        </div>
      </div>

      {/* One bar per character, only while a highlight is on */}
      {showSparkline && (
        <div className="pulse-ribbon" onMouseLeave={() => setSparkHoverIdx(null)}>
          <span
            className="pulse-label"
            title={
              lens === "copy"
                ? "How much of each character's odds came from copying"
                : "How surprising each character was (−log₂ of its odds)"
            }
          >
            {lens === "copy" ? "Copied" : "Surprise"}
          </span>
          <div className="pulse-bars">
            {activeTokens.map((tok, i) => {
              const share = tok.copyShare ?? 0;
              const value =
                lens === "copy" ? share : Math.min(1, -Math.log2(Math.max(1e-4, tok.prob)) / 9);
              const color =
                lens === "copy"
                  ? share >= 0.8
                    ? "var(--sig-copy)"
                    : share >= 0.2
                      ? "color-mix(in srgb, var(--sig-copy) 65%, transparent)"
                      : "var(--spark-muted)"
                  : tok.prob < 0.06
                    ? "var(--sig-low)"
                    : tok.prob < 0.25
                      ? "var(--sig-mid)"
                      : "var(--spark-muted)";
              const isHov = sparkHoverIdx === i;
              return (
                <button
                  key={i}
                  className={`pulse-tick-btn ${isHov ? "hovered" : ""}`}
                  aria-label={`Alternatives to ${formatTokenVisible(tok.text)}`}
                  onMouseEnter={() => setSparkHoverIdx(i)}
                  onClick={() => setSparkOpenIdx(i)}
                >
                  <span
                    className="pulse-tick"
                    style={{
                      height: `${Math.max(10, Math.round(value * 100))}%`,
                      backgroundColor: isHov ? "var(--text)" : color,
                    }}
                  />
                </button>
              );
            })}
          </div>
          {sparkHoverIdx !== null && activeTokens[sparkHoverIdx] && (
            <span className="pulse-readout">
              <code>{formatTokenVisible(activeTokens[sparkHoverIdx].text)}</code>{" "}
              {lens === "copy"
                ? `${Math.round((activeTokens[sparkHoverIdx].copyShare ?? 0) * 100)}% copied`
                : `${formatPct(activeTokens[sparkHoverIdx].prob)} odds`}
            </span>
          )}
        </div>
      )}

      {/* Seamless vertical reading & editing column (1:1 finger-tracked L/R sibling swipe) */}
      <div
        ref={proseScrollRef}
        className="loom-scroll"
        onTouchStart={handleProseTouchStart}
        onTouchMove={handleProseTouchMove}
        onTouchEnd={handleProseTouchEnd}
        onTouchCancel={handleProseTouchEnd}
      >
        <div className="loom-swipe-stage">
          <div
            className={`loom-swipe-track ${swipeSettling ? "is-settling" : ""}`}
            style={
              swipeDragX !== 0 || swipeSettling
                ? { transform: `translateX(${swipeDragX}px)` }
                : undefined
            }
          >
            {peekNeighborNode && peekNeighborDir !== null && (
              <div
                className={`swipe-neighbor-peek ${
                  peekNeighborDir > 0 ? "is-right" : "is-left"
                } ${serifFont ? "font-serif" : "font-mono"}`}
              >
                <div className="swipe-peek-badge">
                  Part {lineage.length - 1} · {peekNeighborIdx + 1} of {siblings.length}
                </div>
                <div className="swipe-peek-body" lang="zh-Hant">
                  {peekNeighborNode.text ? (
                    <PoemText text={peekNeighborNode.text} aid={aid} start={starts[starts.length - 1]} seenFrom={0} />
                  ) : (
                    "(empty)"
                  )}
                </div>
              </div>
            )}

            <div
              key={activeNode?.id}
              lang="zh-Hant"
              className={[
                "loom-spine",
                serifFont ? "font-serif" : "font-mono",
                swipeAnim === "left" ? "swipe-in-left" : "",
                swipeAnim === "right" ? "swipe-in-right" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
          {lineage.map((node, idx) => {
            const isActive = node.id === tree.activeNodeId;
            const isEditing = editingNodeId === node.id;
            const isStreaming = streamingNodeIds.has(node.id);
            const isRoot = idx === 0;
            const sibCount = node.parentId
              ? tree.nodes[node.parentId]?.children.length ?? 1
              : 1;

            return (
              <React.Fragment key={node.id}>
                <span
                  className={[
                    "spine-turn",
                    isActive ? "is-active" : "is-ancestor",
                    node.source === "human" ? "is-human" : "is-model",
                    isStreaming ? "is-streaming" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                {!isRoot && (
                  <span
                    className={`hairline-seam ${isActive ? "active" : ""} ${sibCount > 1 ? "is-branching" : ""}`}
                    onClick={() => onSelectNode(sibCount > 1 ? node.parentId! : node.id)}
                    title={sibCount > 1 ? `Show the ${sibCount} branches from here` : `Go to part ${idx}`}
                  >
                    {sibCount > 1 ? (
                      <>
                        <GitBranch size={10} />
                        {sibCount}
                      </>
                    ) : (
                      "|"
                    )}
                  </span>
                )}

                {isEditing ? (
                  <PoemEditor
                    value={editDraft}
                    onChange={setEditDraft}
                    placeholder={
                      isRoot
                        ? "Your first line, in Chinese. Leave it empty and the model begins…"
                        : "Write…"
                    }
                    hint={`${modKey("↵")} save and write branches · Esc cancel`}
                    aid={aid}
                    className={serifFont ? "font-serif" : "font-mono"}
                    starters={isRoot}
                    onStarter={(text) => {
                      const from = commitEdit(false, text);
                      if (from) onSprout(from);
                    }}
                    onSubmit={commitAndSprout}
                    onCancel={() => setEditingNodeId(null)}
                  >
                    {!(isBlank && editDraft === "") && (
                      <button className="btn-ghost btn-sm" onClick={() => setEditingNodeId(null)}>
                        <X size={12} /> Cancel
                      </button>
                    )}
                    {!isRoot && (
                      <button className="btn-secondary btn-sm" onClick={() => commitEdit(true)}>
                        <GitBranch size={12} /> Save as branch
                      </button>
                    )}
                    {!(isBlank && editDraft === "") && (
                      <button
                        className={`${isBlank ? "btn-secondary" : "btn-primary"} btn-sm`}
                        onClick={() => commitEdit(editForks(node))}
                      >
                        <Check size={12} /> Save
                      </button>
                    )}
                  </PoemEditor>
                ) : (
                  <span
                    className="spine-body"
                    onClick={!isActive ? () => onSelectNode(node.id) : undefined}
                    onDoubleClick={() => startEdit(node)}
                    title={
                      isActive ? undefined : `Go to ${isRoot ? "the start" : `part ${idx}`} · double-click to edit`
                    }
                  >
                    {isActive ? (
                      <TokenHeatmapText
                        node={node}
                        tokens={activeTokens}
                        lens={lens}
                        aid={aid}
                        start={starts[idx]}
                        seenFrom={seenFrom}
                        trace={trace?.sources}
                        onTrace={(sources) => setTrace(sources && { nodeId: node.id, sources })}
                        externalHighlightIdx={sparkHoverIdx}
                        externalOpenIdx={sparkOpenIdx}
                        onClearExternalOpen={() => setSparkOpenIdx(null)}
                        onForkAtToken={onForkAtToken}
                        isGenerating={isGenerating}
                      />
                    ) : (
                      <PoemText
                        text={node.text}
                        aid={aid}
                        start={starts[idx]}
                        seenFrom={seenFrom}
                        trace={trace?.sources}
                      />
                    )}
                    {isStreaming && (
                      <span
                        className="live-caret"
                        style={{
                          backgroundColor: caretColor,
                          boxShadow: `0 0 8px ${caretColor}`,
                        }}
                      />
                    )}
                  </span>
                )}
              </span>
              </React.Fragment>
            );
          })}

          {/* Inline Lookahead Ghost Preview when hovering a candidate */}
          {hoveredHorizon && !isGenerating && editingNodeId !== activeNode?.id && (
            <span className="ghost-horizon-inline">
              <span className="ghost-horizon-first">
                <Glyph char={hoveredHorizon.text} aid={aid} />
              </span>
              <span className="ghost-horizon-rest">
                {Array.from(hoveredHorizon.continuation).map((ch, i) => (
                  <Glyph key={i} char={ch} aid={aid} />
                ))}
              </span>
              <span className="ghost-horizon-badge">{formatPct(hoveredHorizon.prob)}</span>
            </span>
          )}

          {isBlank && editingNodeId === activeNode?.id && (
            <ol className="how-it-works" lang="en">
              <li>Begin with a line.</li>
              <li>The model writes {branchCount === 1 ? "a way" : `${branchCount} ways`} to go on: the branches.</li>
              <li>Pick the one you like. It joins your poem, and you go on from there.</li>
              <li>The others are kept, so you can always go back and take another.</li>
            </ol>
          )}

          {/* Sibling switcher + quiet Edit / Add text controls */}
          {activeNode && editingNodeId !== activeNode.id && (
            <div className="spine-tail" lang="en">
              {showAppend ? (
                <PoemEditor
                  value={append.text}
                  onChange={(text) => setAppend({ parentId: appendTo, text })}
                  placeholder="Write the next words yourself…"
                  hint={`${modKey("↵")} add & branch · Esc cancel`}
                  aid={aid}
                  className={serifFont ? "font-serif" : "font-mono"}
                  onSubmit={commitAndSprout}
                  onCancel={() => setAppend(null)}
                >
                  <button className="btn-ghost btn-sm" onClick={() => setAppend(null)}>
                    <X size={12} /> Cancel
                  </button>
                  <button className="btn-primary btn-sm" disabled={!append.text} onClick={commitAppend}>
                    <Check size={12} /> Add
                  </button>
                </PoemEditor>
              ) : (
                <div className="spine-seam-bar">
                  <span className="seam-hint">
                    {activeTokens.length > 0 && `${CLICK} a character to see what else it could have been`}
                    {activeNode?.text.includes("~") && " · ~ begins a new poem"}
                  </span>

                  <div className="seam-quick-btns">
                    <button
                      className="btn-ghost btn-xs"
                      onClick={() => setAppend({ parentId: activeNode.id, text: "" })}
                      title="Write the next words yourself"
                    >
                      <Plus size={13} /> Add text
                    </button>
                    <button
                      className="btn-ghost btn-xs"
                      onClick={() => startEdit(activeNode)}
                      title="Edit this part (or double-click it)"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
            </div>
          </div>
        </div>
      </div>

      {/* Where the branches will be: the way on, and the way back */}
      {childrenNodes.length === 0 && activeNode && editingNodeId !== activeNode.id && !showAppend && (
        <div className="takes-dock is-invite">
          <button className="write-on-btn" disabled={isGenerating} onClick={() => onSprout(activeNode.id)}>
            <span>
              <GitBranch size={14} /> {total === 0 ? "Nothing written yet" : "What comes next?"}
            </span>
            <small>
              {writeLabel(branchCount)} {total === 0 ? "and let the model begin" : "to see how it could go on"}
            </small>
          </button>
          {parentNode && siblings.length > 1 && (
            <button className="write-on-btn is-back" onClick={() => onSelectNode(parentNode.id)}>
              <span>
                <ArrowUp size={14} /> See the {siblings.length === 2 ? "other branch" : `other ${siblings.length - 1} branches`}
              </span>
              <small>all are kept, and you can take another</small>
            </button>
          )}
        </div>
      )}

      {/* Predictable bottom-docked Branches region (never jumps on Lookahead hover) */}
      {childrenNodes.length > 0 && (
        <>
          <div
            className="takes-resizer"
            onMouseDown={startResizeDock}
            onDoubleClick={() => setDockHeight(252)}
            title="Drag to resize Branches area · double-click to reset"
          />
          <div
            className={`takes-dock ${branchesCollapsed ? "is-collapsed" : ""}`}
            style={{ height: branchesCollapsed ? undefined : dockHeight }}
          >
            <div className="takes-header">
              <button
                className="takes-collapse-trigger"
                onClick={() => setBranchesCollapsed((v) => !v)}
                title={branchesCollapsed ? "Show branches" : "Hide branches"}
              >
                <GitBranch size={12} />
                <span>Branches ({childrenNodes.length})</span>
                <span className="takes-collapse-ico">
                  {branchesCollapsed ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </span>
              </button>
              {emptyChildrenCount > 0 && activeNode && (
                <button
                  className="sweep-empty-btn"
                  onClick={() => onPruneEmptyChildren(activeNode.id)}
                  title="Remove empty branches"
                >
                  <Trash2 size={10} /> Remove {emptyChildrenCount} empty
                </button>
              )}
              {!branchesCollapsed && (
                <span className="takes-how">
                  {visitedChildId ? "All are kept. Pick another, or go on with yours." : "Pick one and it joins your poem."}
                </span>
              )}
              {!branchesCollapsed && (
                <span className="takes-mobile-pager">
                  {mobileCardIdx + 1} / {childrenNodes.length}
                </span>
              )}
              <span className="takes-hint">
                ←/→ select · ↓ enter · 1–{Math.min(9, childrenNodes.length)} jump
              </span>
            </div>

            {!branchesCollapsed && (
              <div
                ref={takesRowRef}
                className="takes-row"
                onScroll={handleTakesRowScroll}
              >
              {childrenNodes.map((child, idx) => {
                const isStreaming = streamingNodeIds.has(child.id);
                const isVisited = visitedChildId === child.id;
                const isMapHovered = syncedHoverId === child.id;
                const ent = avgNodeEntropy(child);
                return (
                  <div
                    key={child.id}
                    ref={(el) => {
                      takeCardRefs.current[child.id] = el;
                    }}
                    className={[
                      "take-card",
                      isStreaming ? "is-streaming" : "",
                      isVisited ? "is-down-target" : "",
                      isMapHovered ? "is-map-hovered" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={{ animationDelay: `${Math.min(idx, 5) * 35}ms` }}
                    onMouseEnter={() => onHoverNode(child.id)}
                    onMouseLeave={() => onHoverNode(null)}
                    onClick={() => onSelectNode(child.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onNodeContextMenu?.(child.id, e.clientX, e.clientY);
                    }}
                    onTouchStart={(e) => {
                      if (e.touches.length !== 1) return;
                      const t = e.touches[0];
                      const x = t.clientX;
                      const y = t.clientY;
                      cardLongPressRef.current = window.setTimeout(() => {
                        onNodeContextMenu?.(child.id, x, y);
                      }, 520);
                    }}
                    onTouchMove={() => {
                      if (cardLongPressRef.current) {
                        window.clearTimeout(cardLongPressRef.current);
                        cardLongPressRef.current = null;
                      }
                    }}
                    onTouchEnd={() => {
                      if (cardLongPressRef.current) {
                        window.clearTimeout(cardLongPressRef.current);
                        cardLongPressRef.current = null;
                      }
                    }}
                  >
                    {isStreaming && <div className="take-stream-bar" />}
                    <div className="take-card-head">
                      <span className={`take-num ${isVisited ? "is-target" : ""}`}>
                        {idx + 1}
                      </span>
                      {isVisited && (
                        <span className="down-target-pill" title="Press ↓ to open this branch">
                          ↓
                        </span>
                      )}
                      <span className="take-meta">
                        {child.source === "fork"
                          ? `from “${formatTokenVisible(child.meta?.forcedToken || "")}”`
                          : child.source === "human"
                            ? "written"
                            : child.meta?.finishReason === "fork"
                              ? `${child.tokens.length} chars · at a choice`
                              : `${child.tokens.length} chars`}
                      </span>
                      <div className="take-right">
                        {child.meta?.copy !== undefined && child.meta.copy !== DEFAULT_SAMPLER.copy && (
                          <span className="take-copy-pill" title="Copying dial">
                            {copyLabel(child.meta.copy)}
                          </span>
                        )}
                        {lens !== "clean" && ent !== null && (
                          <span className="take-ent" title="Average uncertainty">
                            {ent.toFixed(1)}b
                          </span>
                        )}
                        {child.children.length > 0 && (
                          <span className="take-sub" title={`${child.children.length} branches follow this one`}>
                            goes on
                          </span>
                        )}
                      </div>
                    </div>

                    <div className={`take-body ${serifFont ? "font-serif" : "font-mono"}`} lang="zh-Hant">
                      <TokenHeatmapText
                        node={child}
                        lens={lens}
                        aid={aid}
                        start={total}
                        asCard
                        trace={trace?.nodeId === child.id ? trace.sources : null}
                        onTrace={(sources) => setTrace(sources && { nodeId: child.id, sources })}
                        onForkAtToken={onForkAtToken}
                        isGenerating={isGenerating}
                      />
                      {isStreaming && <span className="live-caret" />}
                    </div>
                  </div>
                );
              })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
