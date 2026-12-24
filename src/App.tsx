import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Command,
  Compass,
  Download,
  FileText,
  FolderOpen,
  Layers,
  Map as MapIcon,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { fetchHorizon, scoreText, streamGenerate } from "./api";
import { onStatus, retryLoad } from "./engine/client";
import { createTree, deleteTree, getTree, listTrees, renameTree, saveChanges, saveTree } from "./store";
import {
  CommandPalette,
  type PaletteCommand,
  type SearchableNode,
} from "./components/CommandPalette";
import { ContextMenu, type ContextMenuItem } from "./components/ContextMenu";
import { HorizonRail } from "./components/HorizonRail";
import { LoomColumn, type GenStats } from "./components/LoomColumn";
import { SamplerBar } from "./components/SamplerBar";
import { ScopeView } from "./components/ScopeView";
import { VerticalMap } from "./components/VerticalMap";
import {
  copyLabel,
  DEFAULT_SAMPLER,
  READING_AIDS,
  THEMES,
  type HorizonItem,
  type HorizonResponse,
  type LensMode,
  type LoomNode,
  type LoomTree,
  type ModelStatus,
  type ProjectionMode,
  type ReadingAid,
  type SamplerConfig,
  type ThemeId,
  type TokenSpan,
  type TopKOption,
  type TreeSummary,
} from "./types";
import { ALT_KEY, IS_APPLE, modKey, shiftModKey } from "./utils/platform";
import { synthAudio } from "./utils/synthAudio";
import {
  buildNodeDepthMap,
  collectSubtreeIds,
  getLineage,
  getLineageText,
  makeNodeId,
} from "./utils/tree";

const LENSES: { id: LensMode; label: string }[] = [
  { id: "clean", label: "Off" },
  { id: "surprise", label: "Odds" },
  { id: "copy", label: "Copied" },
];
const nextLens = (lens: LensMode) =>
  LENSES[(LENSES.findIndex((l) => l.id === lens) + 1) % LENSES.length].id;

const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);

/** A document saved while a branch was being written has nothing writing it any more. */
function settled(tree: LoomTree): LoomTree {
  const nodes = Object.fromEntries(
    Object.entries(tree.nodes).map(([id, n]) => [
      id,
      n.meta?.streaming ? { ...n, meta: { ...n.meta, streaming: false } } : n,
    ])
  );
  return { ...tree, nodes };
}

/** Cut a turn in two before its character number `at`; everything after moves to a child. */
function splitNode(tree: LoomTree, nodeId: string, at: number): LoomTree {
  const target = tree.nodes[nodeId];
  const chars = Array.from(target.text);
  const rest: LoomNode = {
    ...target,
    id: makeNodeId(),
    parentId: nodeId,
    text: chars.slice(at).join(""),
    tokens: target.tokens.slice(at),
  };
  const nodes: Record<string, LoomNode> = {
    ...tree.nodes,
    [rest.id]: rest,
    [nodeId]: {
      ...target,
      text: chars.slice(0, at).join(""),
      tokens: target.tokens.slice(0, at),
      children: [rest.id],
      collapsed: false,
      bookmarked: false,
    },
  };
  for (const cid of target.children) if (nodes[cid]) nodes[cid] = { ...nodes[cid], parentId: rest.id };
  return { ...tree, nodes };
}

function download(content: string, type: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Reject files that are not documents, before anything tries to draw them. */
function checkTree(file: LoomTree): LoomTree {
  const nodes = file?.nodes;
  if (!nodes || typeof nodes !== "object" || !nodes[file.rootId]) throw new Error("this is not a document file");
  for (const [id, n] of Object.entries(nodes)) {
    const ok =
      n?.id === id &&
      typeof n.text === "string" &&
      Array.isArray(n.children) &&
      Array.isArray(n.tokens) &&
      n.children.every((cid) => nodes[cid]?.parentId === id) &&
      n.tokens.every((t) => typeof t.text === "string" && typeof t.prob === "number" && Array.isArray(t.topK));
    if (!ok) throw new Error(`the turn “${id}” is damaged or from another app`);
  }
  return {
    ...file,
    title: String(file.title || "Imported"),
    createdAt: Number(file.createdAt) || Date.now() / 1000,
    activeNodeId: nodes[file.activeNodeId] ? file.activeNodeId : file.rootId,
  };
}

const fileStem = (title: string) =>
  title.replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "").toLowerCase() || "poem";

export default function App() {
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [trees, setTrees] = useState<TreeSummary[]>([]);
  const [tree, setTree] = useState<LoomTree | null>(null);
  const [sampler, setSampler] = useState<SamplerConfig>(DEFAULT_SAMPLER);

  // Calm progressive-disclosure defaults: clean reading + vertical minimap;
  // Lookahead & highlighting open on demand (], Odds/Copied, or hold Alt).
  const [mode, setMode] = useState<ProjectionMode>("loom");
  const [showMinimap, setShowMinimap] = useState(true);
  const [showHorizon, setShowHorizon] = useState(false);
  const [mapWidth, setMapWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("mo_map_width"));
    return saved >= 120 && saved <= 620 ? saved : 176;
  });
  const [horizonWidth, setHorizonWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("mo_horizon_width"));
    return saved >= 230 && saved <= 480 ? saved : 296;
  });
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = localStorage.getItem("mo_theme") as ThemeId | null;
    return saved && THEMES.some((t) => t.id === saved) ? saved : "paper";
  });
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [viewportW, setViewportW] = useState<number>(() => window.innerWidth);
  const [contextMenu, setContextMenu] = useState<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const [lens, setLens] = useState<LensMode>("clean");
  const [altPeek, setAltPeek] = useState(false);
  const [serifFont, setSerifFont] = useState(true);
  const [aid, setAid] = useState<ReadingAid>(() => {
    const saved = localStorage.getItem("mo_reading_aid");
    const known = READING_AIDS.find((a) => a.id === saved);
    if (known) return known.id;
    return navigator.languages.some((l) => l.startsWith("zh")) ? "none" : "english";
  });
  const [audioOn, setAudioOn] = useState(false);
  const [hoistRootId, setHoistRootId] = useState<string | null>(null);
  const [showTreeDrawer, setShowTreeDrawer] = useState(false);
  const [newLoomTitle, setNewLoomTitle] = useState("");
  const [renamingTreeId, setRenamingTreeId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteTreeId, setConfirmDeleteTreeId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Generation & live telemetry state
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingNodeIds, setStreamingNodeIds] = useState<Set<string>>(new Set());
  const [lastGenStats, setLastGenStats] = useState<GenStats | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Right-margin Live Horizon & inline Ghost Preview state
  const [horizon, setHorizon] = useState<HorizonResponse | null>(null);
  const [hoveredHorizon, setHoveredHorizon] = useState<HorizonItem | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [lastChildByParent, setLastChildByParent] = useState<Record<string, string>>({});
  const [horizonLoading, setHorizonLoading] = useState(false);
  const [scores, setScores] = useState<{ key: string; tokens: TokenSpan[] } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const waitingRef = useRef<{
    treeId: string;
    nodeId: string;
    options: { n?: number; forcedFirst?: { id: number; text: string } };
  } | null>(null);
  const horizonAbortRef = useRef<AbortController | null>(null);
  const finishGenerationRef = useRef<(() => void) | null>(null);
  const commitDraftRef = useRef<(() => string | null) | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveInFlightRef = useRef(false);
  const pendingSaveTreeRef = useRef<LoomTree | null>(null);
  const lastSavedTreeRef = useRef<LoomTree | null>(null);
  const undoStackRef = useRef<{ tree: LoomTree; label: string }[]>([]);
  const redoStackRef = useRef<{ tree: LoomTree; label: string }[]>([]);
  const saveFailedRef = useRef(false);

  // The current document. Handlers read and write it through here, so that two edits in a
  // row see each other without waiting for a render.
  const treeRef = useRef<LoomTree | null>(null);
  const showTree = useCallback((next: LoomTree) => {
    treeRef.current = next;
    setTree(next);
  }, []);

  useEffect(() => {
    const onResize = () => setViewportW(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const isMobile = viewportW < 720;
  const isCompactLayout = viewportW < 960;

  // Apply semantic theme to document root, sync browser status-bar theme-color, & persist
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("mo_theme", theme);
    const metaTheme = THEMES.find((t) => t.id === theme);
    const metaEl = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (metaTheme && metaEl) {
      metaEl.content = metaTheme.swatchBg;
    }
  }, [theme]);

  useEffect(() => {
    document.title = tree?.title ? `${tree.title} — Daughter 女兒` : "Daughter 女兒";
  }, [tree?.title]);

  useEffect(() => {
    localStorage.setItem("mo_reading_aid", aid);
  }, [aid]);

  useEffect(() => {
    localStorage.setItem("mo_map_width", String(Math.round(mapWidth)));
  }, [mapWidth]);

  useEffect(() => {
    localStorage.setItem("mo_horizon_width", String(Math.round(horizonWidth)));
  }, [horizonWidth]);

  // Close theme menu on outside click
  useEffect(() => {
    if (!themeMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".theme-switcher")) {
        setThemeMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [themeMenuOpen]);

  const effectiveLens: LensMode = altPeek ? nextLens(lens) : lens;

  const toggleAudio = () => {
    setAudioOn((prev) => {
      const next = !prev;
      synthAudio.enabled = next;
      if (next) synthAudio.playModeSwitch();
      return next;
    });
  };

  const switchMode = useCallback((next: ProjectionMode) => {
    setMode((cur) => {
      if (cur !== next) synthAudio.playModeSwitch();
      return next;
    });
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  useEffect(() => onStatus(setStatus), []);

  // Remember last opened document across reloads / PWA resumes
  useEffect(() => {
    if (tree?.id) {
      localStorage.setItem("mo_last_tree_id", tree.id);
    }
  }, [tree?.id]);

  // Open the document that was open last time, or a blank one.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const known = await listTrees();
        const savedId = localStorage.getItem("mo_last_tree_id");
        const id = known.find((t) => t.id === savedId)?.id ?? known[0]?.id;
        if (!alive) return;
        const opened = id ? settled(await getTree(id)) : await createTree("Untitled", "");
        if (!alive) return;
        lastSavedTreeRef.current = opened;
        showTree(opened);
        setTrees(id ? known : await listTrees());
      } catch (err) {
        if (alive) showToast(`Could not open your documents: ${(err as Error).message}`);
      }
    })();
    return () => {
      alive = false;
    };
  }, [showToast, showTree]);

  // One save at a time, always of the newest version; only changed turns are written.
  const drainSaveQueue = useCallback(async () => {
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    try {
      while (pendingSaveTreeRef.current) {
        const snapshot = pendingSaveTreeRef.current;
        pendingSaveTreeRef.current = null;
        const prev = lastSavedTreeRef.current;
        try {
          if (prev?.id === snapshot.id) await saveChanges(prev, snapshot);
          else await saveTree(snapshot);
        } catch (err) {
          pendingSaveTreeRef.current ??= snapshot; // the next change tries again
          throw err;
        }
        lastSavedTreeRef.current = snapshot;
        saveFailedRef.current = false;
        setTrees(await listTrees());
      }
    } catch (err) {
      if (!saveFailedRef.current) {
        showToast(`Could not save: ${(err as Error).message}. Export the document to keep it.`);
      }
      saveFailedRef.current = true;
    } finally {
      saveInFlightRef.current = false;
    }
  }, [showToast]);

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await drainSaveQueue();
  }, [drainSaveQueue]);

  const scheduleSave = useCallback(
    (updated: LoomTree) => {
      pendingSaveTreeRef.current = updated;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void drainSaveQueue();
      }, 420);
    },
    [drainSaveQueue]
  );

  // Flush any pending debounced save if user switches tabs or locks phone screen
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && pendingSaveTreeRef.current) {
        void flushPendingSave();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [flushPendingSave]);

  const pushUndo = useCallback((before: LoomTree, label: string) => {
    undoStackRef.current.push({ tree: before, label });
    if (undoStackRef.current.length > 40) undoStackRef.current.shift();
    redoStackRef.current = [];
  }, []);

  const mutateTree = useCallback(
    (updater: (prev: LoomTree) => LoomTree, undoLabel?: string) => {
      const prev = treeRef.current;
      if (!prev) return;
      const next = updater(prev);
      if (next === prev) return;
      if (undoLabel) pushUndo(prev, undoLabel);
      showTree(next);
      scheduleSave(next);
    },
    [pushUndo, scheduleSave, showTree]
  );

  /** Stop writing at once, keeping what has been written so far. */
  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    finishGenerationRef.current?.();
  }, []);

  const stepHistory = useCallback(
    (from: typeof undoStackRef, to: typeof undoStackRef, verb: string) => {
      handleStop();
      const entry = from.current.pop();
      if (!entry || !treeRef.current) return;
      to.current.push({ tree: treeRef.current, label: entry.label });
      // Renaming is not part of the history.
      const back = { ...entry.tree, title: treeRef.current.title };
      showTree(back);
      scheduleSave(back);
      showToast(`${verb} ${entry.label}`);
    },
    [handleStop, scheduleSave, showToast, showTree]
  );
  const handleUndo = useCallback(() => stepHistory(undoStackRef, redoStackRef, "Undid"), [stepHistory]);
  const handleRedo = useCallback(() => stepHistory(redoStackRef, undoStackRef, "Redid"), [stepHistory]);

  // Smooth macOS-style draggable splitters (double-click resets)
  const startResizeMap = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = mapWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (me: MouseEvent) => {
      const raw = startW + (me.clientX - startX);
      if (raw < 82) {
        setShowMinimap(false);
        return;
      }
      setShowMinimap(true);
      setMapWidth(Math.max(124, Math.min(620, raw)));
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

  const startResizeHorizon = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = horizonWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (me: MouseEvent) => {
      const raw = startW - (me.clientX - startX);
      if (raw < 150) {
        setShowHorizon(false);
        return;
      }
      setShowHorizon(true);
      setHorizonWidth(Math.max(230, Math.min(480, raw)));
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

  const lineage = useMemo(
    () => (tree ? getLineage(tree, tree.activeNodeId) : []),
    [tree]
  );

  const activePathIds = useMemo(
    () => new Set(lineage.map((n) => n.id)),
    [lineage]
  );

  const activePromptText = useMemo(
    () => (tree ? getLineageText(tree, tree.activeNodeId) : ""),
    [tree]
  );

  // Immediately clear stale Horizon & Ghost preview whenever cursor moves
  useEffect(() => {
    setHorizon(null);
    setHoveredHorizon(null);
  }, [activePromptText, sampler.copy, sampler.startPoem]);

  const refreshHorizon = useCallback(async () => {
    const cur = treeRef.current;
    if (!cur || status?.status !== "ready" || isGenerating) return;
    horizonAbortRef.current?.abort();
    const ctrl = new AbortController();
    horizonAbortRef.current = ctrl;
    setHorizonLoading(true);
    try {
      const prompt = getLineageText(cur, cur.activeNodeId);
      const res = await fetchHorizon({
        prompt,
        k: 6,
        rolloutTokens: 9,
        copy: sampler.copy,
        startPoem: sampler.startPoem,
        signal: ctrl.signal,
      });
      if (horizonAbortRef.current === ctrl) {
        setHorizon(res);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") showToast(`Lookahead failed: ${(err as Error).message}`);
    } finally {
      if (horizonAbortRef.current === ctrl) {
        setHorizonLoading(false);
      }
    }
  }, [isGenerating, sampler.copy, sampler.startPoem, showToast, status?.status]);

  useEffect(() => {
    if (mode !== "loom" || !showHorizon || status?.status !== "ready" || isGenerating || !tree) {
      horizonAbortRef.current?.abort();
      setHorizonLoading(false);
      return;
    }
    const timer = window.setTimeout(() => {
      refreshHorizon();
    }, 60);
    return () => {
      window.clearTimeout(timer);
      horizonAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree?.activeNodeId, activePromptText, mode, showHorizon, sampler.copy, sampler.startPoem, status?.status, isGenerating]);

  // Text a person wrote gets odds as well, so it can be highlighted and branched from. They
  // are worked out when needed and never saved.
  const activeNode = tree?.nodes[tree.activeNodeId];
  const scoreKey =
    activeNode && activeNode.text !== "" && activeNode.tokens.length === 0
      ? JSON.stringify([sampler.startPoem, sampler.copy, activeNode.text.length, activePromptText])
      : null;
  useEffect(() => {
    if (!scoreKey || mode !== "loom" || status?.status !== "ready" || isGenerating) return;
    const cur = treeRef.current;
    const node = cur?.nodes[cur.activeNodeId];
    if (!cur || !node) return;
    const ctrl = new AbortController();
    scoreText({
      prompt: node.parentId ? getLineageText(cur, node.parentId) : "",
      text: node.text,
      startPoem: sampler.startPoem,
      topK: sampler.topLogprobs,
      copy: sampler.copy,
      signal: ctrl.signal,
    }).then(
      (tokens) => setScores({ key: scoreKey, tokens }),
      (err: Error) => {
        if (err.name !== "AbortError") showToast(`Could not read the text: ${err.message}`);
      }
    );
    return () => ctrl.abort();
  }, [scoreKey, mode, status?.status, isGenerating, sampler, showToast]);
  const activeScores = scoreKey !== null && scores?.key === scoreKey ? scores.tokens : null;

  const runGeneration = useCallback(
    async (
      baseTree: LoomTree,
      parentNodeId: string,
      options: { n?: number; forcedFirst?: { id: number; text: string } } = {}
    ) => {
      if (abortRef.current) return;
      if (status?.status !== "ready") {
        const failed = status?.status === "error";
        showToast(failed ? "The model did not load" : "Writing as soon as the model has loaded");
        waitingRef.current = { treeId: baseTree.id, nodeId: parentNodeId, options };
        return;
      }

      horizonAbortRef.current?.abort();
      setHorizon(null);
      setHoveredHorizon(null);
      const { forcedFirst } = options;
      const n = options.n ?? sampler.n;
      const now = Date.now() / 1000;
      const newIds = Array.from({ length: n }, makeNodeId);
      const newNodes = Object.fromEntries(
        newIds.map((id): [string, LoomNode] => [
          id,
          {
            id,
            parentId: parentNodeId,
            children: [],
            text: "",
            tokens: [],
            source: forcedFirst ? "fork" : "model",
            createdAt: now,
            sampler: { ...sampler, n },
            meta: {
              modelId: status.modelId,
              copy: sampler.copy,
              forcedToken: forcedFirst?.text,
              streaming: true,
            },
          },
        ])
      );

      const before = treeRef.current;
      if (before) pushUndo(before, forcedFirst ? "branch" : "branches");
      const parent = baseTree.nodes[parentNodeId];
      showTree({
        ...baseTree,
        // Choosing a character means going down that path; plain branching stays to compare.
        activeNodeId: forcedFirst ? newIds[0] : parentNodeId,
        nodes: {
          ...baseTree.nodes,
          ...newNodes,
          [parentNodeId]: { ...parent, collapsed: false, children: [...parent.children, ...newIds] },
        },
      });
      setIsGenerating(true);
      setStreamingNodeIds(new Set(newIds));

      const controller = new AbortController();
      abortRef.current = controller;

      const finish = () => {
        if (abortRef.current !== controller) return; // already done
        abortRef.current = null;
        finishGenerationRef.current = null;
        setIsGenerating(false);
        setStreamingNodeIds(new Set());
        const cur = treeRef.current;
        if (!cur || cur.id !== baseTree.id) return;
        const nodes = { ...cur.nodes };
        const empty = new Set<string>();
        for (const id of newIds) {
          const node = nodes[id];
          if (!node) continue;
          if (node.text === "") {
            empty.add(id);
            delete nodes[id];
          } else {
            nodes[id] = { ...node, meta: { ...node.meta, streaming: false } };
          }
        }
        if (empty.size > 0 && nodes[parentNodeId]) {
          nodes[parentNodeId] = {
            ...nodes[parentNodeId],
            children: nodes[parentNodeId].children.filter((id) => !empty.has(id)),
          };
        }
        const done = {
          ...cur,
          activeNodeId: empty.has(cur.activeNodeId) ? parentNodeId : cur.activeNodeId,
          nodes,
        };
        showTree(done);
        scheduleSave(done);
      };
      finishGenerationRef.current = finish;

      try {
        const { totalTokens, elapsedSec } = await streamGenerate(
          getLineageText(baseTree, parentNodeId),
          sampler,
          (steps) => {
            const cur = treeRef.current;
            if (controller.signal.aborted || !cur || cur.id !== baseTree.id) return;
            const nodes = { ...cur.nodes };
            for (const { branchIndex, span, finishReason } of steps.flat()) {
              const node = nodes[newIds[branchIndex]];
              if (!node) continue; // deleted meanwhile
              nodes[node.id] = {
                ...node,
                text: span ? node.text + span.text : node.text,
                tokens: span ? [...node.tokens, span] : node.tokens,
                meta: { ...node.meta, finishReason, streaming: finishReason === null },
              };
            }
            showTree({ ...cur, nodes });
          },
          { n, forcedFirstId: forcedFirst?.id, signal: controller.signal }
        );
        setLastGenStats({
          parentId: parentNodeId,
          childIds: newIds,
          charsPerSec: Math.round(totalTokens / Math.max(1e-3, elapsedSec)),
        });
        synthAudio.playSproutDone();
      } catch (err) {
        if ((err as Error).name !== "AbortError") showToast(`Writing stopped: ${(err as Error).message}`);
      } finally {
        finish();
      }
    },
    [pushUndo, sampler, scheduleSave, showToast, showTree, status?.modelId, status?.status]
  );

  // Branches asked for during the download are written after it, if the reader is still there.
  useEffect(() => {
    const waiting = waitingRef.current;
    if (status?.status !== "ready" || !waiting) return;
    waitingRef.current = null;
    const cur = treeRef.current;
    if (cur?.id === waiting.treeId && cur.activeNodeId === waiting.nodeId) {
      runGeneration(cur, waiting.nodeId, waiting.options);
    }
  }, [runGeneration, status?.status]);

  const handleSprout = useCallback(
    (nodeId?: string) => {
      // Text still open in an editor counts as written.
      const from = nodeId ?? commitDraftRef.current?.() ?? treeRef.current?.activeNodeId;
      if (treeRef.current && from) runGeneration(treeRef.current, from);
    },
    [runGeneration]
  );

  const handleForkAtToken = useCallback(
    (nodeId: string, tokenIndex: number, chosen: TopKOption) => {
      const cur = treeRef.current;
      const target = cur?.nodes[nodeId];
      if (!cur || !target || abortRef.current || status?.status !== "ready") return;
      synthAudio.playForkSnap();
      const options = { n: 1, forcedFirst: chosen };
      if (tokenIndex === 0 && target.parentId) runGeneration(cur, target.parentId, options);
      else runGeneration(splitNode(cur, nodeId, tokenIndex), nodeId, options);
    },
    [runGeneration, status?.status]
  );

  const handleBranchFromCharacter = useCallback(
    (id: number, text: string) => {
      const cur = treeRef.current;
      if (!cur || abortRef.current) return;
      synthAudio.playForkSnap();
      setMode("loom");
      runGeneration(cur, cur.activeNodeId, { n: 1, forcedFirst: { id, text } });
    },
    [runGeneration]
  );

  const handleAdoptScopeBranch = useCallback(
    (text: string, tokens: TokenSpan[], copy: number) => {
      synthAudio.playForkSnap();
      setLastGenStats(null);
      mutateTree((prev) => {
        const parent = prev.nodes[prev.activeNodeId];
        const node: LoomNode = {
          id: makeNodeId(),
          parentId: parent.id,
          children: [],
          text,
          tokens,
          source: "model",
          createdAt: Date.now() / 1000,
          meta: { copy, modelId: status?.modelId },
        };
        return {
          ...prev,
          activeNodeId: node.id,
          nodes: {
            ...prev.nodes,
            [node.id]: node,
            [parent.id]: { ...parent, children: [...parent.children, node.id] },
          },
        };
      }, "branch");
      setMode("loom");
      showToast(`Added the branch written with copying ${copyLabel(copy).toLowerCase()}`);
    },
    [mutateTree, showToast, status?.modelId]
  );

  const addHumanTurn = useCallback(
    (parentId: string, text: string, undoLabel: string): string => {
      const id = makeNodeId();
      mutateTree((prev) => {
        const parent = prev.nodes[parentId];
        if (!parent) return prev;
        return {
          ...prev,
          activeNodeId: id,
          nodes: {
            ...prev.nodes,
            [id]: {
              id,
              parentId,
              children: [],
              text,
              tokens: [],
              source: "human",
              createdAt: Date.now() / 1000,
            },
            [parentId]: { ...parent, collapsed: false, children: [...parent.children, id] },
          },
        };
      }, undoLabel);
      return id;
    },
    [mutateTree]
  );

  const handleUpdateNodeText = useCallback(
    (nodeId: string, newText: string, asFork: boolean): string => {
      const parentId = treeRef.current?.nodes[nodeId]?.parentId;
      if (asFork && parentId) return addHumanTurn(parentId, newText, "branch edit");
      mutateTree((prev) => {
        const target = prev.nodes[nodeId];
        if (!target) return prev;
        return {
          ...prev,
          nodes: {
            ...prev.nodes,
            [nodeId]: { ...target, text: newText, tokens: [], source: "human", meta: undefined },
          },
        };
      }, "edit");
      return nodeId;
    },
    [addHumanTurn, mutateTree]
  );

  const handleAppendHumanText = useCallback(
    (parentId: string, text: string) => addHumanTurn(parentId, text, "add text"),
    [addHumanTurn]
  );

  const handleToggleBookmark = useCallback(
    (nodeId: string) => {
      mutateTree((prev) => {
        const node = prev.nodes[nodeId];
        if (!node) return prev;
        return {
          ...prev,
          nodes: {
            ...prev.nodes,
            [nodeId]: { ...node, bookmarked: !node.bookmarked },
          },
        };
      }, "bookmark");
    },
    [mutateTree]
  );

  const handleToggleHoist = useCallback((nodeId: string) => {
    setHoistRootId((cur) => (cur === nodeId ? null : nodeId));
  }, []);

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      mutateTree((prev) => {
        if (nodeId === prev.rootId) return prev;
        const target = prev.nodes[nodeId];
        if (!target || !target.parentId) return prev;
        const toRemove = new Set(collectSubtreeIds(prev, nodeId));
        const nodesCopy: Record<string, LoomNode> = {};
        for (const [id, n] of Object.entries(prev.nodes)) {
          if (!toRemove.has(id)) nodesCopy[id] = n;
        }
        const parent = nodesCopy[target.parentId];
        if (parent) {
          nodesCopy[parent.id] = {
            ...parent,
            children: parent.children.filter((cid) => cid !== nodeId),
          };
        }
        const nextActive = toRemove.has(prev.activeNodeId)
          ? target.parentId
          : prev.activeNodeId;
        if (hoistRootId && toRemove.has(hoistRootId)) setHoistRootId(null);
        return { ...prev, activeNodeId: nextActive, nodes: nodesCopy };
      }, "delete branch");
    },
    [hoistRootId, mutateTree]
  );

  // Prune all empty leaf nodes in the tree (or under a specific parent)
  const handlePruneEmpty = useCallback(
    (parentFilterId?: string) => {
      let removedCount = 0;
      mutateTree((prev) => {
        const emptyIds = new Set<string>();
        for (const [id, n] of Object.entries(prev.nodes)) {
          if (id === prev.rootId) continue;
          if (parentFilterId && n.parentId !== parentFilterId) continue;
          if (n.tokens.length === 0 && n.text === "" && n.children.length === 0) {
            emptyIds.add(id);
          }
        }
        removedCount = emptyIds.size;
        if (emptyIds.size === 0) return prev;
        const nodesCopy: Record<string, LoomNode> = {};
        for (const [id, n] of Object.entries(prev.nodes)) {
          if (emptyIds.has(id)) continue;
          nodesCopy[id] = {
            ...n,
            children: n.children.filter((cid) => !emptyIds.has(cid)),
          };
        }
        const nextActive = emptyIds.has(prev.activeNodeId)
          ? prev.rootId
          : prev.activeNodeId;
        return { ...prev, activeNodeId: nextActive, nodes: nodesCopy };
      }, "remove empty branches");
      if (removedCount > 0) {
        showToast(`Removed ${removedCount} empty branch${removedCount === 1 ? "" : "es"} (${modKey("Z")} to undo)`);
      }
    },
    [mutateTree, showToast]
  );

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      const cur = treeRef.current;
      const target = cur?.nodes[nodeId];
      if (!cur || !target || cur.activeNodeId === nodeId) return;
      if (target.parentId) setLastChildByParent((m) => ({ ...m, [target.parentId!]: nodeId }));
      mutateTree((prev) => ({ ...prev, activeNodeId: nodeId }));
    },
    [mutateTree]
  );

  // Resolve the exact child `↓` will step into (last-visited child under active node, else first child)
  const nextDownTargetId = useMemo(() => {
    if (!tree) return null;
    const active = tree.nodes[tree.activeNodeId];
    if (!active || active.children.length === 0) return null;
    const remembered = lastChildByParent[active.id];
    if (remembered && active.children.includes(remembered) && tree.nodes[remembered]) {
      return remembered;
    }
    return active.children.find((cid) => Boolean(tree.nodes[cid])) ?? null;
  }, [lastChildByParent, tree]);

  /** Finish with the open document, then show another one. */
  const switchTree = async (load: () => Promise<LoomTree>) => {
    window.getSelection()?.removeAllRanges();
    commitDraftRef.current?.();
    handleStop();
    horizonAbortRef.current?.abort();
    await flushPendingSave();
    try {
      const next = await load();
      undoStackRef.current = [];
      redoStackRef.current = [];
      lastSavedTreeRef.current = next;
      showTree(next);
      setHoistRootId(null);
      setLastGenStats(null);
      setTrees(await listTrees());
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handleCreateNamedTree = async () => {
    const title = newLoomTitle.trim() || `Untitled ${trees.length + 1}`;
    await switchTree(() => createTree(title, ""));
    setNewLoomTitle("");
    setMode("loom");
    setShowTreeDrawer(false);
  };

  const handleOpenTree = async (treeId: string) => {
    if (treeId !== tree?.id) await switchTree(async () => settled(await getTree(treeId)));
    setShowTreeDrawer(false);
  };

  const handleDeleteTree = async (treeId: string) => {
    if (tree?.id !== treeId) {
      await deleteTree(treeId);
      setTrees(await listTrees());
    } else {
      await switchTree(async () => {
        await deleteTree(treeId);
        const next = (await listTrees())[0];
        return next ? settled(await getTree(next.id)) : createTree("Untitled", "");
      });
    }
    showToast("Deleted the document");
  };

  const handleRenameTree = async (treeId: string, nextTitleRaw: string) => {
    const nextTitle = nextTitleRaw.trim();
    setRenamingTreeId(null);
    if (!nextTitle) return;
    if (tree?.id === treeId) {
      mutateTree((prev) => (prev.title === nextTitle ? prev : { ...prev, title: nextTitle }));
      await flushPendingSave();
    } else {
      await renameTree(treeId, nextTitle);
      setTrees(await listTrees());
    }
  };

  const handleExportMarkdown = () => {
    if (!tree) return;
    // "~" starts a poem, so it becomes a break between poems.
    const poems = getLineageText(tree, tree.activeNodeId)
      .split("~")
      .map((poem) => poem.trim())
      .filter(Boolean)
      // Two spaces before a line end keep it a line end in Markdown.
      .map((poem) => poem.replace(/\n/g, "  \n"));
    download(
      `# ${tree.title}\n\n${poems.join("\n\n---\n\n")}\n`,
      "text/markdown;charset=utf-8",
      `${fileStem(tree.title)}.md`
    );
    showToast("Exported Markdown");
  };

  const handleExportJson = () => {
    if (!tree) return;
    download(JSON.stringify(tree, null, 2), "application/json", `${fileStem(tree.title)}.loom.json`);
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void switchTree(async () => {
      try {
        const parsed = JSON.parse(await file.text()) as LoomTree;
        const id = `tree_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
        const imported = await saveTree(settled({ ...checkTree(parsed), id }));
        showToast(`Imported “${imported.title}”`);
        return imported;
      } catch (err) {
        throw new Error(`Import failed: ${(err as Error).message}`);
      }
    });
    e.target.value = "";
  };

  // Consistent vertical-time keyboard physics + drawer/palette modal trapping
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return; // an input method is using the keys
      if (e.key === "Alt") {
        setAltPeek(true);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowTreeDrawer(false);
        setContextMenu(null);
        setThemeMenuOpen(false);
        setPaletteOpen((v) => !v);
        return;
      }

      const target = e.target as HTMLElement;
      const inRangeInput =
        target.tagName === "INPUT" && (target as HTMLInputElement).type === "range";
      const inInput =
        target.tagName === "TEXTAREA" ||
        (target.tagName === "INPUT" && !inRangeInput) ||
        target.isContentEditable;

      // macOS Undo / Redo (⌘Z / ⇧⌘Z) outside text inputs
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !inInput) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (e.key === "Escape") {
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        if (themeMenuOpen) {
          setThemeMenuOpen(false);
          return;
        }
        if (paletteOpen) {
          setPaletteOpen(false);
          return;
        }
        if (showTreeDrawer) {
          setShowTreeDrawer(false);
          return;
        }
        if (isGenerating) {
          e.preventDefault();
          handleStop();
          return;
        }
        if (mode !== "loom") {
          e.preventDefault();
          switchMode("loom");
          return;
        }
      }

      // Trap global shortcuts while modal drawer, menu, or palette is open
      if (paletteOpen || showTreeDrawer || contextMenu) return;

      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !inInput) {
        e.preventDefault();
        handleSprout();
        return;
      }

      if (inInput) return;

      if (e.key === "m" || e.key === "M") {
        switchMode(mode === "map" ? "loom" : "map");
        return;
      }
      if (e.key === "i" || e.key === "I" || e.key === "s" || e.key === "S") {
        switchMode(mode === "scope" ? "loom" : "scope");
        return;
      }
      if (e.key === "[") {
        setShowMinimap((v) => !v);
        return;
      }
      if (e.key === "]") {
        setShowHorizon((v) => !v);
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        setShowTreeDrawer(false);
        setContextMenu(null);
        setThemeMenuOpen(false);
        // Defer mount by one tick so the triggering '/' keystroke never lands in the autofocused input
        window.setTimeout(() => setPaletteOpen(true), 0);
        return;
      }
      if (e.key === "k" || e.key === "K") {
        if (treeRef.current) handleToggleBookmark(treeRef.current.activeNodeId);
        return;
      }
      if (e.key === "h" || e.key === "H") {
        if (treeRef.current) handleToggleHoist(treeRef.current.activeNodeId);
        return;
      }
      if (e.key === "Enter" && mode === "map") {
        e.preventDefault();
        switchMode("loom");
        return;
      }

      // Direct 1-9 jump into visible child branch from active turn
      if (
        (mode === "loom" || mode === "map") &&
        treeRef.current &&
        e.key >= "1" &&
        e.key <= "9" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const cur = treeRef.current;
        const active = cur.nodes[cur.activeNodeId];
        const idx = Number(e.key) - 1;
        const childId = active?.children[idx];
        if (childId && cur.nodes[childId]) {
          e.preventDefault();
          synthAudio.playTimeStep("down");
          handleSelectNode(childId);
          return;
        }
      }

      // Vertical time (↑/↓) & horizontal branch selection/stepping (←/→)
      // (preserve native arrow scrubbing when a range slider is focused)
      if (
        !inRangeInput &&
        (mode === "loom" || mode === "map") &&
        treeRef.current &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
      ) {
        const cur = treeRef.current;
        const active = cur.nodes[cur.activeNodeId];
        if (!active) return;

        if (e.key === "ArrowUp" && active.parentId) {
          e.preventDefault();
          // Remember this exact branch so it stays highlighted below the parent!
          setLastChildByParent((m) => ({ ...m, [active.parentId!]: active.id }));
          synthAudio.playTimeStep("up");
          handleSelectNode(active.parentId);
        } else if (e.key === "ArrowDown" && active.children.length > 0) {
          e.preventDefault();
          const remembered = lastChildByParent[active.id];
          const targetId =
            remembered && active.children.includes(remembered) && cur.nodes[remembered]
              ? remembered
              : active.children[0];
          synthAudio.playTimeStep("down");
          handleSelectNode(targetId);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          const delta = e.key === "ArrowLeft" ? -1 : 1;

          // In Write view, when the current turn has visible children below (and Shift isn't held),
          // ←/→ scrubs the golden ↓ selector across those children so you can compare all of them before descending!
          if (mode === "loom" && !e.shiftKey && active.children.length > 1) {
            e.preventDefault();
            const children = active.children.filter((cid) => Boolean(cur.nodes[cid]));
            const curTarget = lastChildByParent[active.id];
            const curIdx = Math.max(0, children.indexOf(curTarget));
            const nextIdx = (curIdx + delta + children.length) % children.length;
            const nextChildId = children[nextIdx];
            setLastChildByParent((m) => ({ ...m, [active.id]: nextChildId }));
            synthAudio.playSiblingFlip(nextIdx);
          } else if (active.parentId) {
            // In Map view, on a leaf turn, or with Shift+←/→: step directly between siblings
            const sibs = cur.nodes[active.parentId]?.children ?? [];
            const pos = sibs.indexOf(active.id);
            if (pos !== -1 && sibs.length > 1) {
              e.preventDefault();
              const nextIdx = (pos + delta + sibs.length) % sibs.length;
              synthAudio.playSiblingFlip(nextIdx);
              handleSelectNode(sibs[nextIdx]);
            }
          }
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltPeek(false);
    };
    const onBlur = () => setAltPeek(false);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    contextMenu,
    handleRedo,
    handleSelectNode,
    handleSprout,
    handleStop,
    handleToggleBookmark,
    handleToggleHoist,
    handleUndo,
    isGenerating,
    lastChildByParent,
    mode,
    paletteOpen,
    showTreeDrawer,
    switchMode,
    themeMenuOpen,
  ]);

  const contextMenuItems: ContextMenuItem[] = useMemo(() => {
    if (!contextMenu || !tree) return [];
    const node = tree.nodes[contextMenu.nodeId];
    if (!node) return [];
    const isRoot = node.id === tree.rootId;
    return [
      {
        id: "open",
        label: "Open in Write",
        action: () => {
          handleSelectNode(node.id);
          switchMode("loom");
        },
      },
      {
        id: "branch",
        label: "Branch from here",
        shortcut: modKey("↵"),
        action: () => {
          handleSelectNode(node.id);
          handleSprout(node.id);
        },
      },
      {
        id: "inspect",
        label: "Inspect at this point",
        shortcut: "I",
        action: () => {
          handleSelectNode(node.id);
          switchMode("scope");
        },
      },
      {
        id: "bookmark",
        label: node.bookmarked ? "Remove bookmark" : "Bookmark",
        shortcut: "K",
        dividerBefore: true,
        action: () => handleToggleBookmark(node.id),
      },
      {
        id: "hoist",
        label: hoistRootId === node.id ? "Show full tree" : "Focus subtree",
        shortcut: "H",
        action: () => handleToggleHoist(node.id),
      },
      {
        id: "copy",
        label: "Copy full text from Start",
        action: () => {
          const full = getLineageText(tree, node.id);
          navigator.clipboard?.writeText(full).then(
            () => showToast("Copied full path to clipboard"),
            () => showToast("Clipboard copy failed")
          );
        },
      },
      ...(!isRoot
        ? [
            {
              id: "delete",
              label: "Delete branch",
              danger: true,
              dividerBefore: true,
              action: () => handleDeleteNode(node.id),
            },
          ]
        : []),
    ];
  }, [
    contextMenu,
    handleDeleteNode,
    handleSelectNode,
    handleSprout,
    handleToggleBookmark,
    handleToggleHoist,
    hoistRootId,
    showToast,
    switchMode,
    tree,
  ]);

  const searchableNodes: SearchableNode[] = useMemo(() => {
    if (!tree) return [];
    const depths = buildNodeDepthMap(tree);
    return Object.values(tree.nodes)
      .filter((n) => depths.has(n.id))
      .map((n) => ({
        id: n.id,
        depth: depths.get(n.id) ?? 0,
        text: n.text || "",
        bookmarked: Boolean(n.bookmarked),
        source: n.source,
      }))
      .sort((a, b) => a.depth - b.depth);
  }, [tree]);

  const paletteCommands: PaletteCommand[] = useMemo(
    () => [
      { id: "sprout", label: "Generate Branches", hint: "Create parallel continuations at cursor", shortcut: modKey("↵"), action: () => handleSprout() },
      { id: "mode-loom", label: "Write View", hint: "Focused reading and branching", action: () => switchMode("loom") },
      { id: "mode-map", label: "Map View", hint: "Full-screen vertical tree map", shortcut: "M", action: () => switchMode("map") },
      {
        id: "mode-scope",
        label: "Inspect View",
        hint: "Next-character odds, likely paths, what the model can see",
        shortcut: "I",
        action: () => switchMode("scope"),
      },
      { id: "toggle-minimap", label: showMinimap ? "Hide Map Sidebar" : "Show Map Sidebar", shortcut: "[", action: () => setShowMinimap((v) => !v) },
      { id: "toggle-horizon", label: showHorizon ? "Hide Lookahead Panel" : "Show Lookahead Panel", hint: "Live previews of what could come next", shortcut: "]", action: () => setShowHorizon((v) => !v) },
      { id: "focus-mode", label: "Focus Mode (Hide Sidebars)", hint: "Clean reading column only", action: () => { setShowMinimap(false); setShowHorizon(false); switchMode("loom"); } },
      { id: "lens-clean", label: "Highlight: Off", hint: "Plain text without color overlays", action: () => setLens("clean") },
      { id: "lens-surprise", label: "Highlight: Odds", hint: "Mark unlikely characters and show a bar for each", action: () => setLens("surprise") },
      { id: "lens-copy", label: "Highlight: Copied", hint: "Mark characters the model copied from earlier text", action: () => setLens("copy") },
      ...READING_AIDS.map((a) => ({
        id: `aid-${a.id}`,
        label: `Above Characters: ${a.label}`,
        hint: a.id === "none" ? "Characters only" : a.id === "pinyin" ? "How each character sounds" : "What each character means",
        action: () => setAid(a.id),
      })),
      ...THEMES.map((t) => ({
        id: `theme-${t.id}`,
        label: `Theme: ${t.name}`,
        hint: `${t.kind === "light" ? "Light" : "Dark"} palette`,
        action: () => setTheme(t.id),
      })),
      { id: "undo", label: "Undo", shortcut: modKey("Z"), action: handleUndo },
      { id: "redo", label: "Redo", shortcut: shiftModKey("Z"), action: handleRedo },
      { id: "reset-layout", label: "Reset Panel Widths", action: () => { setMapWidth(176); setHorizonWidth(296); } },
      { id: "font", label: serifFont ? "Use Monospace Prose" : "Use Theme Default Prose", action: () => setSerifFont((v) => !v) },
      { id: "audio", label: audioOn ? "Mute Interface Sounds" : "Enable Subtle Interface Sounds", action: toggleAudio },
      { id: "hoist", label: hoistRootId ? "Show Full Tree" : "Focus Current Subtree", shortcut: "H", action: () => tree && handleToggleHoist(tree.activeNodeId) },
      { id: "bookmark", label: "Toggle Bookmark", shortcut: "K", action: () => tree && handleToggleBookmark(tree.activeNodeId) },
      { id: "prune-empty", label: "Remove Empty Branches", action: () => handlePruneEmpty() },
      { id: "open-drawer", label: "Documents / New Document…", action: () => setShowTreeDrawer(true) },
      {
        id: "rename-doc",
        label: "Rename Current Document…",
        action: () => {
          if (!tree) return;
          setShowTreeDrawer(true);
          setRenamingTreeId(tree.id);
          setRenameDraft(tree.title);
        },
      },
      { id: "export-md", label: "Export Text as Markdown (.md)", hint: "From the start to the current turn", action: handleExportMarkdown },
      { id: "export", label: "Export Document JSON", action: handleExportJson },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showMinimap, showHorizon, hoistRootId, tree, audioOn, serifFont, handleSprout]
  );

  const activeThemeMeta = THEMES.find((t) => t.id === theme) ?? THEMES[0];

  const statusColor =
    status?.status === "ready"
      ? "var(--focus)"
      : status?.status === "loading"
        ? "var(--accent)"
        : status?.status === "error"
          ? "var(--sig-low)"
          : "var(--text-dim)";

  const statusTooltip =
    status?.status === "ready"
      ? `${status.modelId}, running in this browser`
      : status?.error || "Loading the model…";

  return (
    <div className="loom-shell">
      {/* Calm, Self-Explanatory Top Bar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand" title={statusTooltip}>
            <span
              className={`status-indicator ${status?.status === "loading" ? "pulsing" : ""}`}
              style={{ backgroundColor: statusColor }}
            />
            <span className="brand-name">
              Daughter <span lang="zh-Hant">女兒</span>
            </span>
          </div>

          <button
            className="tree-picker-btn"
            onClick={() => setShowTreeDrawer((v) => !v)}
            title="Switch or create documents"
          >
            <FolderOpen size={13} />
            <span className="tree-picker-title">{tree?.title ?? "Loading…"}</span>
          </button>

          {status?.status === "error" && (
            <button
              className="btn-ghost btn-xs"
              onClick={retryLoad}
              title="Retry loading model"
            >
              <RefreshCw size={12} /> Retry
            </button>
          )}
        </div>

        {/* Center: 3 Plain, Unmistakable Views (Write · Map · Inspect) */}
        <div className="topbar-center">
          <div className="synth-modes">
            <button
              className={`synth-mode-btn ${mode === "loom" ? "active" : ""}`}
              onClick={() => switchMode("loom")}
            >
              <Layers size={12} />
              <span>Write</span>
            </button>
            <button
              className={`synth-mode-btn ${mode === "map" ? "active" : ""}`}
              onClick={() => switchMode("map")}
              title="Full-screen vertical tree map (M)"
            >
              <MapIcon size={12} />
              <span>Map</span>
              <kbd>M</kbd>
            </button>
            <button
              className={`synth-mode-btn ${mode === "scope" ? "active" : ""}`}
              onClick={() => switchMode("scope")}
              title="Next-character odds, likely paths, what the model can see (I)"
            >
              <Compass size={12} />
              <span>Inspect</span>
              <kbd>I</kbd>
            </button>
          </div>
        </div>

        {/* Right: Highlight selector + Sidebars + Command Palette */}
        <div className="topbar-right">
          <div
            className="lens-group"
            title={`Mark unlikely characters, or characters copied from earlier text (hold ${ALT_KEY} to peek)`}
          >
            {LENSES.map((l) => (
              <button
                key={l.id}
                className={`lens-pill ${effectiveLens === l.id ? "active" : ""} ${l.id === "copy" ? "is-copy" : ""}`}
                onClick={() => setLens(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>

          {mode === "loom" && (
            <div className="rail-toggles">
              <button
                className={`rail-btn ${showMinimap ? "active" : ""}`}
                onClick={() => setShowMinimap((v) => !v)}
                title="Toggle Map sidebar ([)"
              >
                <PanelLeft size={13} />
              </button>
              <button
                className={`rail-btn ${showHorizon ? "active" : ""}`}
                onClick={() => setShowHorizon((v) => !v)}
                title="Toggle Lookahead panel (])"
              >
                <PanelRight size={13} />
              </button>
            </div>
          )}

          <div className="theme-switcher">
            <button
              className="theme-trigger"
              onClick={() => setThemeMenuOpen((v) => !v)}
              title={`Theme: ${activeThemeMeta.name}`}
            >
              <span
                className="theme-swatch-dot"
                style={{
                  background: activeThemeMeta.swatchBg,
                  borderColor: activeThemeMeta.swatchAccent,
                }}
              />
              <span>{activeThemeMeta.name}</span>
            </button>
            {themeMenuOpen && (
              <div className="theme-menu">
                {(["light", "dark"] as const).map((group) => (
                  <React.Fragment key={group}>
                    <div className="theme-group-label">
                      {group === "light" ? "Light" : "Dark"}
                    </div>
                    {THEMES.filter((t) => t.kind === group).map((t) => (
                      <button
                        key={t.id}
                        className={`theme-option ${t.id === theme ? "active" : ""}`}
                        onClick={() => {
                          setTheme(t.id);
                          setThemeMenuOpen(false);
                        }}
                      >
                        <span
                          className="theme-swatch-dot"
                          style={{
                            background: t.swatchBg,
                            borderColor: t.swatchAccent,
                          }}
                        />
                        <span className="theme-opt-name">{t.name}</span>
                        <span className="theme-opt-kind">{t.subtitle}</span>
                      </button>
                    ))}
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>

          <button
            className="cmdk-btn"
            onClick={() => setPaletteOpen(true)}
            title={isMobile ? "Search the text, bookmarks or commands" : `Commands & Search (${modKey("K")} or /)`}
          >
            {isMobile ? (
              <Search size={14} />
            ) : IS_APPLE ? (
              <>
                <Command size={12} />
                <span>K</span>
              </>
            ) : (
              <span>Ctrl+K</span>
            )}
          </button>
        </div>
      </header>

      {/* Calm first-run / connection status banner (hidden once ready) */}
      {status && status.status !== "ready" && (
        <div className={`system-banner ${status.status === "error" ? "is-warn" : ""}`}>
          <Activity size={13} className={status.status === "loading" ? "spin" : ""} />
          <span>
            {status.status === "error"
              ? `The model did not load: ${status.error ?? "unknown error"}`
              : status.totalBytes > 0
                ? `Loading the model… ${megabytes(status.loadedBytes)} of ${megabytes(status.totalBytes)} MB`
                : "Loading the model…"}
          </span>
          {status?.status === "error" && (
            <button
              className="btn-secondary btn-xs"
              onClick={retryLoad}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Main Viewport */}
      <main className="workspace">
        {!tree ? (
          <div className="empty-loading">
            <Activity size={18} className="spin" />
            <span>Opening your documents…</span>
          </div>
        ) : mode === "loom" ? (
          <div className="loom-stage">
            {showMinimap && !isMobile && (
              <>
                <VerticalMap
                  tree={tree}
                  activePathIds={activePathIds}
                  streamingNodeIds={streamingNodeIds}
                  lens={effectiveLens}
                  hoistRootId={hoistRootId}
                  nextDownTargetId={nextDownTargetId}
                  syncedHoverId={hoveredNodeId}
                  onHoverNode={setHoveredNodeId}
                  compact={true}
                  panelWidth={Math.min(mapWidth, Math.max(150, Math.round(viewportW * 0.42)))}
                  onSelectNode={(nid) => {
                    synthAudio.playTimeStep("down");
                    handleSelectNode(nid);
                  }}
                  onNodeContextMenu={(nid, x, y) =>
                    setContextMenu({ nodeId: nid, x, y })
                  }
                  onExpandFullMap={() => switchMode("map")}
                />
                <div
                  className="panel-resizer"
                  onMouseDown={startResizeMap}
                  onDoubleClick={() => setMapWidth(176)}
                  title="Drag to resize Map · double-click to reset"
                />
              </>
            )}

            <LoomColumn
              key={tree.id}
              tree={tree}
              lineage={lineage}
              lens={effectiveLens}
              aid={aid}
              onAidChange={setAid}
              activeScores={activeScores}
              startPoem={sampler.startPoem}
              onCycleLens={() => setLens(nextLens)}
              serifFont={serifFont}
              isGenerating={isGenerating}
              streamingNodeIds={streamingNodeIds}
              hoveredHorizon={hoveredHorizon}
              nextDownTargetId={nextDownTargetId}
              syncedHoverId={hoveredNodeId}
              onHoverNode={setHoveredNodeId}
              lastGenStats={lastGenStats}
              onSelectNode={(nid) => {
                synthAudio.playSiblingFlip(0);
                handleSelectNode(nid);
              }}
              onUpdateNodeText={handleUpdateNodeText}
              onAppendHumanText={handleAppendHumanText}
              onSprout={handleSprout}
              onForkAtToken={handleForkAtToken}
              onToggleBookmark={handleToggleBookmark}
              commitDraftRef={commitDraftRef}
              onPruneEmptyChildren={(pid) => handlePruneEmpty(pid)}
              onNodeContextMenu={(nid, x, y) =>
                setContextMenu({ nodeId: nid, x, y })
              }
            />

            {showHorizon && !isCompactLayout && (
              <>
                <div
                  className="panel-resizer"
                  onMouseDown={startResizeHorizon}
                  onDoubleClick={() => setHorizonWidth(296)}
                  title="Drag to resize Lookahead · double-click to reset"
                />
                <HorizonRail
                  horizon={horizon}
                  loading={horizonLoading}
                  isGenerating={isGenerating}
                  aid={aid}
                  copy={sampler.copy}
                  panelWidth={horizonWidth}
                  onRefresh={refreshHorizon}
                  onHoverHorizon={setHoveredHorizon}
                  onAdoptHorizon={(item) => handleBranchFromCharacter(item.id, item.text)}
                  onClose={() => {
                    setHoveredHorizon(null);
                    setShowHorizon(false);
                  }}
                />
              </>
            )}

            {showHorizon && isCompactLayout && (
              <div
                className="horizon-overlay-backdrop"
                onClick={() => {
                  setHoveredHorizon(null);
                  setShowHorizon(false);
                }}
              >
                <div
                  className="horizon-overlay-sheet"
                  onClick={(e) => e.stopPropagation()}
                >
                  <HorizonRail
                    horizon={horizon}
                    loading={horizonLoading}
                    isGenerating={isGenerating}
                    aid={aid}
                    copy={sampler.copy}
                    onRefresh={refreshHorizon}
                    onHoverHorizon={setHoveredHorizon}
                    onAdoptHorizon={(item) => {
                      handleBranchFromCharacter(item.id, item.text);
                      setShowHorizon(false);
                    }}
                    onClose={() => {
                      setHoveredHorizon(null);
                      setShowHorizon(false);
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        ) : mode === "map" ? (
          <VerticalMap
            tree={tree}
            activePathIds={activePathIds}
            streamingNodeIds={streamingNodeIds}
            lens={effectiveLens}
            hoistRootId={hoistRootId}
            nextDownTargetId={nextDownTargetId}
            compact={false}
            onSelectNode={(nid) => {
              synthAudio.playTimeStep("down");
              handleSelectNode(nid);
            }}
            onEnterLoom={(nid) => {
              handleSelectNode(nid);
              switchMode("loom");
            }}
            onNodeContextMenu={(nid, x, y) =>
              setContextMenu({ nodeId: nid, x, y })
            }
            onToggleBookmark={handleToggleBookmark}
            onToggleHoist={handleToggleHoist}
            onDeleteNode={handleDeleteNode}
          />
        ) : (
          <ScopeView
            promptText={activePromptText}
            sampler={sampler}
            modelReady={status?.status === "ready"}
            aid={aid}
            onSamplerChange={setSampler}
            onAdoptTextBranch={handleAdoptScopeBranch}
            onForkFromTokenId={handleBranchFromCharacter}
          />
        )}
      </main>

      {/* Bottom Transport Bar */}
      {mode !== "scope" ? (
        <SamplerBar
          sampler={sampler}
          isGenerating={isGenerating}
          modelReady={status?.status === "ready"}
          modelFailed={status?.status === "error"}
          onChange={setSampler}
          onSprout={() => handleSprout()}
          onStop={handleStop}
        />
      ) : (
        <div className="scope-footer-whisper">
          <span>Click any character to branch from it and go back to Write</span>
          <span className="font-mono">Esc → Write · {modKey("K")} → Commands</span>
        </div>
      )}

      {/* Thumb-zone Mobile Navigation Dock (< 720px) */}
      {isMobile && (
        <nav className="mobile-nav-bar" aria-label="Views">
          <button
            className={`mobile-nav-btn ${mode === "loom" && !showHorizon ? "active" : ""}`}
            onClick={() => {
              setShowHorizon(false);
              switchMode("loom");
            }}
          >
            <Layers size={15} />
            <span>Write</span>
          </button>
          <button
            className={`mobile-nav-btn ${mode === "map" ? "active" : ""}`}
            onClick={() => {
              setShowHorizon(false);
              switchMode("map");
            }}
          >
            <MapIcon size={15} />
            <span>Map</span>
          </button>
          <button
            className={`mobile-nav-btn ${mode === "loom" && showHorizon ? "active" : ""}`}
            onClick={() => {
              if (mode !== "loom") switchMode("loom");
              setShowHorizon((v) => !v);
            }}
          >
            <PanelRight size={15} />
            <span>Lookahead</span>
          </button>
          <button
            className={`mobile-nav-btn ${mode === "scope" ? "active" : ""}`}
            onClick={() => {
              setShowHorizon(false);
              switchMode("scope");
            }}
          >
            <Compass size={15} />
            <span>Inspect</span>
          </button>
        </nav>
      )}

      {/* Documents Drawer */}
      {showTreeDrawer && (
        <div className="drawer-backdrop" onClick={() => setShowTreeDrawer(false)}>
          <div className="tree-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head">
              <div className="drawer-title">
                <Layers size={14} />
                <span>Documents</span>
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                <button className="btn-ghost btn-xs" onClick={handleExportMarkdown} title="Export the current text as Markdown (.md)">
                  <FileText size={13} />
                </button>
                <button className="btn-ghost btn-xs" onClick={handleExportJson} title="Export full tree as JSON">
                  <Download size={13} />
                </button>
                <label className="btn-ghost btn-xs import-label" title="Import JSON">
                  <Upload size={13} />
                  <input type="file" accept=".json" onChange={handleImportJson} hidden />
                </label>
                <button
                  className="btn-ghost btn-xs"
                  onClick={() => setShowTreeDrawer(false)}
                  title="Close (Esc)"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            <form
              className="drawer-new-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleCreateNamedTree();
              }}
            >
              <input
                className="drawer-new-input"
                value={newLoomTitle}
                onChange={(e) => setNewLoomTitle(e.target.value)}
                placeholder="New document title…"
              />
              <button type="submit" className="btn-primary btn-sm">
                <Plus size={12} /> New
              </button>
            </form>

            <div className="drawer-list">
              {trees.map((t) => {
                const isRenaming = renamingTreeId === t.id;
                return (
                  <div
                    key={t.id}
                    className={`drawer-item ${tree?.id === t.id ? "active" : ""}`}
                    onClick={() => {
                      if (!isRenaming) handleOpenTree(t.id);
                    }}
                  >
                    <div className="drawer-item-top">
                      {isRenaming ? (
                        <input
                          className="drawer-rename-input"
                          value={renameDraft}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => handleRenameTree(t.id, renameDraft)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleRenameTree(t.id, renameDraft);
                            } else if (e.key === "Escape") {
                              setRenamingTreeId(null);
                            }
                          }}
                        />
                      ) : (
                        <span className="drawer-item-title">{t.title}</span>
                      )}
                      <span className="drawer-item-count">
                        {t.nodeCount} {t.nodeCount === 1 ? "turn" : "turns"}
                      </span>
                    </div>
                    <div className="drawer-item-preview">{t.preview || "(blank opening)"}</div>
                    <div className="drawer-item-actions">
                      {confirmDeleteTreeId === t.id ? (
                        <span
                          className="drawer-confirm-delete"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            className="drawer-confirm-btn"
                            onClick={() => {
                              setConfirmDeleteTreeId(null);
                              handleDeleteTree(t.id);
                            }}
                          >
                            Delete
                          </button>
                          <button
                            className="drawer-cancel-btn"
                            onClick={() => setConfirmDeleteTreeId(null)}
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <>
                          <button
                            className="drawer-action-btn"
                            title="Rename document"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteTreeId(null);
                              setRenamingTreeId(t.id);
                              setRenameDraft(t.title);
                            }}
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            className="drawer-action-btn danger"
                            title="Delete document"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteTreeId(t.id);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <CommandPalette
        open={paletteOpen}
        commands={paletteCommands}
        nodes={searchableNodes}
        onSelectNode={(nid) => {
          synthAudio.playTimeStep("down");
          handleSelectNode(nid);
        }}
        onClose={() => setPaletteOpen(false)}
      />

      {contextMenu && contextMenuItems.length > 0 && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
