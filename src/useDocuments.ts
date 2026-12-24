/**
 * The open document and the list of the others: opening, saving, undoing, and getting along
 * with other tabs. Both pages of the app use this, on the same documents.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  asNewTree,
  blankTree,
  ChangedElsewhere,
  deleteTree,
  getTree,
  listTrees,
  onChangeElsewhere,
  renameTree as renameStored,
  saveTree,
  summarize,
} from "./store";
import type { LoomTree, TreeSummary } from "./types";
import { readPref, writePref } from "./utils/prefs";
import { settled } from "./utils/tree";

/** What this needs from the page around it. */
interface Host {
  /** Take in text that is still open in an editor. */
  settleDraft: () => void;
  /** Stop writing at once, keeping what has been written so far. */
  stop: () => void;
  busy: () => boolean;
  say: (message: string) => void;
  /** Go along when another tab moves to another part of the document. */
  follow?: boolean;
}

export function useDocuments(page: Host) {
  const [trees, setTrees] = useState<TreeSummary[]>([]);
  const [tree, setTree] = useState<LoomTree | null>(null);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);

  const host = useRef(page);
  host.current = page;
  const saveTimerRef = useRef<number | null>(null);
  const savingRef = useRef<Promise<void> | null>(null);
  /** The newest version of each document that has changes to save. */
  const unsavedRef = useRef(new Map<string, LoomTree>());
  /** The version of each document that this tab last read or saved. */
  const baseRef = useRef(new Map<string, LoomTree>());
  const undoStackRef = useRef<{ tree: LoomTree; label: string }[]>([]);
  const redoStackRef = useRef<{ tree: LoomTree; label: string }[]>([]);

  // The current document. Handlers read and write it through here, so that two edits in a
  // row see each other without waiting for a render.
  const treeRef = useRef<LoomTree | null>(null);
  const showTree = useCallback((next: LoomTree) => {
    treeRef.current = next;
    setTree(next);
  }, []);

  // Remember last opened document across reloads / PWA resumes
  useEffect(() => {
    if (tree?.id) writePref("mo_last_tree_id", tree.id);
  }, [tree?.id]);

  const refreshTrees = useCallback(async () => {
    const stored = await listTrees().catch(() => null);
    setTrees((cur) => [
      ...[...unsavedRef.current.values()].map((t) => summarize(t)),
      ...(stored ?? cur).filter((t) => !unsavedRef.current.has(t.id)),
    ]);
  }, []);

  /** Another tab has saved the document as well: go on with this version as one of its own. */
  const keepSeparately = useCallback(
    (treeId: string) => {
      const isOpen = treeRef.current?.id === treeId;
      if (isOpen) host.current.stop();
      const mine = unsavedRef.current.get(treeId);
      if (!mine) return; // deleted meanwhile
      const kept = asNewTree(mine, `${mine.title} (second version)`);
      unsavedRef.current.delete(treeId);
      baseRef.current.delete(treeId);
      unsavedRef.current.set(kept.id, kept);
      if (isOpen) showTree(kept);
      host.current.say(`Another tab changed “${mine.title}” too. What you wrote here is now “${kept.title}”.`);
    },
    [showTree]
  );

  /** Save every document that has changes, one run at a time. What fails is tried again later. */
  const saveNow = useCallback((): Promise<void> => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    const unsaved = unsavedRef.current;
    if (savingRef.current || unsaved.size === 0) return savingRef.current ?? Promise.resolve();
    const run = async () => {
      const tried = new Set<LoomTree>();
      let problem: string | null = null;
      for (;;) {
        const next = [...unsaved.values()].find((t) => !tried.has(t));
        if (!next) break;
        tried.add(next);
        try {
          const rev = await saveTree(baseRef.current.get(next.id), next);
          baseRef.current.set(next.id, { ...next, rev });
          if (unsaved.get(next.id) === next) unsaved.delete(next.id);
        } catch (err) {
          if (err instanceof ChangedElsewhere) keepSeparately(next.id);
          else problem = (err as Error).message.replace(/\.$/, "");
        }
      }
      savingRef.current = null; // from here on, a new change starts a new run
      setSaveProblem(problem);
      await refreshTrees();
    };
    savingRef.current = run();
    return savingRef.current;
  }, [keepSeparately, refreshTrees]);

  const scheduleSave = useCallback(
    (updated: LoomTree) => {
      unsavedRef.current.set(updated.id, updated);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(saveNow, 420);
    },
    [saveNow]
  );

  const openTree = useCallback(async (treeId: string): Promise<LoomTree> => {
    const unsaved = unsavedRef.current.get(treeId);
    if (unsaved) return unsaved;
    const stored = await getTree(treeId);
    baseRef.current.set(treeId, stored);
    return settled(stored);
  }, []);

  /** Take in a document that is not stored yet. */
  const addTree = useCallback((added: LoomTree): LoomTree => {
    unsavedRef.current.set(added.id, added);
    return added;
  }, []);

  // Open the document that was open last time, or a blank one.
  useEffect(() => {
    let alive = true;
    (async () => {
      let opened: LoomTree | null = null;
      try {
        const known = await listTrees();
        const savedId = readPref("mo_last_tree_id");
        const id = known.find((t) => t.id === savedId)?.id ?? known[0]?.id;
        if (id && alive) opened = await openTree(id);
      } catch (err) {
        if (alive) host.current.say(`Could not open your documents: ${(err as Error).message}`);
      }
      if (!alive) return;
      showTree(opened ?? addTree(blankTree("Untitled")));
      await saveNow();
      await refreshTrees();
    })();
    return () => {
      alive = false;
    };
  }, [addTree, openTree, refreshTrees, saveNow, showTree]);

  // Show what another tab wrote, unless there is something of this tab's to save first.
  useEffect(
    () =>
      onChangeElsewhere(async (treeId) => {
        void refreshTrees();
        const before = treeRef.current;
        const idle = () =>
          treeRef.current === before &&
          !unsavedRef.current.has(treeId) &&
          !savingRef.current &&
          !host.current.busy();
        if (before?.id !== treeId || !idle()) return;
        const stored = await getTree(treeId).catch(() => null); // deleted: it stays open here
        if (!stored || !idle()) return;
        baseRef.current.set(treeId, stored);
        undoStackRef.current = []; // going back would undo the other tab's changes, too
        redoStackRef.current = [];
        const activeNodeId = !host.current.follow && stored.nodes[before.activeNodeId] ? before.activeNodeId : stored.activeNodeId;
        showTree({ ...settled(stored), activeNodeId });
      }),
    [refreshTrees, showTree]
  );

  // Save at once if the user switches tabs, locks the phone or leaves.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void saveNow();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", saveNow);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", saveNow);
    };
  }, [saveNow]);

  // What could not be saved is tried again, also if nothing more is written.
  useEffect(() => {
    if (!saveProblem) return;
    const timer = window.setInterval(saveNow, 5000);
    return () => window.clearInterval(timer);
  }, [saveNow, saveProblem]);

  // Text in an open editor cannot be saved that quickly when the tab closes: have the browser ask.
  useEffect(() => {
    const onClose = (e: BeforeUnloadEvent) => {
      host.current.settleDraft();
      void saveNow();
      const written = (t: LoomTree) =>
        t.nodes !== baseRef.current.get(t.id)?.nodes && Object.values(t.nodes).some((n) => n.text);
      if ([...unsavedRef.current.values()].some(written)) e.preventDefault();
    };
    window.addEventListener("beforeunload", onClose);
    return () => window.removeEventListener("beforeunload", onClose);
  }, [saveNow]);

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

  const stepHistory = useCallback(
    (from: typeof undoStackRef, to: typeof undoStackRef, verb: string) => {
      host.current.settleDraft();
      host.current.stop();
      const entry = from.current.pop();
      if (!entry || !treeRef.current) return;
      const { id, title } = treeRef.current; // renaming is not part of the history
      to.current.push({ tree: treeRef.current, label: entry.label });
      const back = { ...settled(entry.tree), id, title };
      showTree(back);
      scheduleSave(back);
      host.current.say(`${verb} ${entry.label}`);
    },
    [scheduleSave, showTree]
  );
  const undo = useCallback(() => stepHistory(undoStackRef, redoStackRef, "Undid"), [stepHistory]);
  const redo = useCallback(() => stepHistory(redoStackRef, undoStackRef, "Redid"), [stepHistory]);

  /** Finish with the open document, then show another one. Tells whether that worked. */
  const switchTree = useCallback(
    async (load: () => LoomTree | Promise<LoomTree>): Promise<boolean> => {
      host.current.settleDraft();
      host.current.stop();
      await saveNow();
      try {
        const next = await load();
        for (const id of baseRef.current.keys()) {
          if (id !== next.id && !unsavedRef.current.has(id)) baseRef.current.delete(id);
        }
        undoStackRef.current = [];
        redoStackRef.current = [];
        showTree(next);
        await saveNow();
        await refreshTrees();
        return true;
      } catch (err) {
        host.current.say((err as Error).message);
        return false;
      }
    },
    [refreshTrees, saveNow, showTree]
  );

  /** Delete a document for good. If it is the open one, another takes its place. */
  const removeTree = useCallback(
    async (treeId: string): Promise<boolean> => {
      const remove = async () => {
        const neverStored = unsavedRef.current.has(treeId) && !baseRef.current.has(treeId);
        try {
          if (!neverStored) await deleteTree(treeId);
        } catch (err) {
          throw new Error(`Could not delete the document: ${(err as Error).message}`);
        }
        unsavedRef.current.delete(treeId);
        baseRef.current.delete(treeId);
        setTrees((cur) => cur.filter((t) => t.id !== treeId));
      };
      if (treeRef.current?.id === treeId) {
        return switchTree(async () => {
          await remove();
          const left = [...unsavedRef.current.keys()][0] ?? (await listTrees().catch(() => []))[0]?.id;
          return left ? openTree(left) : addTree(blankTree("Untitled"));
        });
      }
      try {
        await remove();
      } catch (err) {
        host.current.say((err as Error).message);
        return false;
      }
      await refreshTrees();
      return true;
    },
    [addTree, openTree, refreshTrees, switchTree]
  );

  const renameTree = useCallback(
    async (treeId: string, wanted: string): Promise<void> => {
      const title = wanted.trim();
      if (!title) return;
      const unsaved = unsavedRef.current.get(treeId);
      if (treeRef.current?.id === treeId) {
        mutateTree((prev) => (prev.title === title ? prev : { ...prev, title }));
        await saveNow();
      } else if (unsaved) {
        scheduleSave({ ...unsaved, title });
        await saveNow();
      } else {
        try {
          await renameStored(treeId, title);
        } catch (err) {
          host.current.say(`Could not rename the document: ${(err as Error).message}`);
        }
        await refreshTrees();
      }
    },
    [mutateTree, refreshTrees, saveNow, scheduleSave]
  );

  return {
    tree, treeRef, trees, saveProblem,
    showTree, scheduleSave, saveNow, pushUndo, mutateTree,
    undo, redo, switchTree, openTree, addTree, removeTree, renameTree,
  };
}
