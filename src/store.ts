/**
 * Documents, kept in this browser's IndexedDB. Each node is its own record, so saving after
 * an edit writes only what changed.
 */
import type { LoomNode, LoomTree, TreeSummary } from "./types.ts";
import { getLineageText } from "./utils/tree.ts";

type TreeRecord = TreeSummary & { rootId: string; activeNodeId: string; rev?: number };
type NodeRecord = { treeId: string; id: string; node: LoomNode };

const newId = (kind: string) =>
  `${kind}_${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
const nowSeconds = () => Date.now() / 1000;

/** Another tab has saved the document since this one read it. */
export class ChangedElsewhere extends Error {}

let channel: BroadcastChannel | null = null;
try {
  channel = new BroadcastChannel("mo");
} catch {
  // Tabs then find out about each other when they save.
}

/** Tells when another tab has changed or deleted a document. */
export function onChangeElsewhere(listener: (treeId: string) => void): () => void {
  const onMessage = (e: MessageEvent<string>) => listener(e.data);
  channel?.addEventListener("message", onMessage);
  return () => channel?.removeEventListener("message", onMessage);
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    // The app was called Mo at first. The database and the settings keep that name, so that
    // nobody's poems disappear.
    const req = indexedDB.open("mo", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("trees", { keyPath: "id" });
      req.result
        .createObjectStore("nodes", { keyPath: ["treeId", "id"] })
        .createIndex("treeId", "treeId");
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab wants to upgrade or delete the database: get out of its way.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    opening = null;
    throw err;
  });
  return opening;
}

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** Run `work` in one transaction; resolves only once it is safely on disk. */
async function transact<T>(
  mode: IDBTransactionMode,
  work: (trees: IDBObjectStore, nodes: IDBObjectStore) => Promise<T>
): Promise<T> {
  const tx = (await open()).transaction(["trees", "nodes"], mode);
  const finished = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Saving was interrupted"));
    tx.onerror = () => reject(tx.error);
  });
  finished.catch(() => {}); // reported below; avoids an unhandled rejection if work() throws
  let value: T;
  try {
    value = await work(tx.objectStore("trees"), tx.objectStore("nodes"));
  } catch (err) {
    try {
      tx.abort();
    } catch {
      // already aborted
    }
    throw err;
  }
  await finished;
  return value;
}

/** What the list of documents shows. */
export function summarize(tree: LoomTree, updatedAt = nowSeconds()): TreeSummary {
  return {
    id: tree.id,
    title: tree.title,
    preview: getLineageText(tree, tree.activeNodeId).slice(0, 120),
    nodeCount: Object.keys(tree.nodes).length,
    createdAt: tree.createdAt,
    updatedAt,
  };
}

const describe = (tree: LoomTree, rev: number): TreeRecord => ({
  ...summarize(tree),
  rootId: tree.rootId,
  activeNodeId: tree.activeNodeId,
  rev,
});

const nodesOf = (treeId: string) => IDBKeyRange.only(treeId);

export async function listTrees(): Promise<TreeSummary[]> {
  const all = await transact("readonly", (trees) => result(trees.getAll() as IDBRequest<TreeRecord[]>));
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getTree(id: string): Promise<LoomTree> {
  return transact("readonly", async (trees, nodes) => {
    const tree = await result(trees.get(id) as IDBRequest<TreeRecord | undefined>);
    if (!tree) throw new Error("That document no longer exists");
    const records = await result(nodes.index("treeId").getAll(nodesOf(id)) as IDBRequest<NodeRecord[]>);
    return {
      id,
      title: tree.title,
      createdAt: tree.createdAt,
      updatedAt: tree.updatedAt,
      rootId: tree.rootId,
      activeNodeId: tree.activeNodeId,
      nodes: Object.fromEntries(records.map((r) => [r.id, r.node])),
      rev: tree.rev ?? 0,
    };
  });
}

/**
 * Save `next`. Only what differs from `base` is written: the version this tab last read or
 * saved, if there is one. Returns the document's new `rev`.
 */
export async function saveTree(base: LoomTree | undefined, next: LoomTree): Promise<number> {
  const known = base?.rev ?? 0;
  const differing = (before: Record<string, LoomNode>) => ({
    changed: Object.values(next.nodes).filter((node) => before[node.id] !== node),
    gone: Object.keys(before).filter((id) => !(id in next.nodes)),
  });
  const rev = await transact("readwrite", async (trees, nodes) => {
    const stored = await result(trees.get(next.id) as IDBRequest<TreeRecord | undefined>);
    const same = (stored?.rev ?? 0) === known;
    let { changed, gone } = differing(base?.nodes ?? {});
    if (base && changed.length === 0 && gone.length === 0 && base.title === next.title) {
      // Only the place in the document has moved, which is no reason for a conflict.
      if (stored && same) trees.put(describe(next, known));
      return known;
    }
    if (stored && !same) throw new ChangedElsewhere();
    if (!stored) ({ changed, gone } = differing({})); // new, or deleted in another tab
    for (const node of changed) nodes.put({ treeId: next.id, id: node.id, node });
    for (const id of gone) nodes.delete([next.id, id]);
    trees.put(describe(next, known + 1));
    return known + 1;
  });
  if (rev !== known) channel?.postMessage(next.id);
  return rev;
}

export async function renameTree(id: string, title: string): Promise<void> {
  await transact("readwrite", async (trees) => {
    const tree = await result(trees.get(id) as IDBRequest<TreeRecord | undefined>);
    if (tree) trees.put({ ...tree, title, updatedAt: nowSeconds(), rev: (tree.rev ?? 0) + 1 });
  });
  channel?.postMessage(id);
}

export async function deleteTree(id: string): Promise<void> {
  await transact("readwrite", async (trees, nodes) => {
    trees.delete(id);
    for (const key of await result(nodes.index("treeId").getAllKeys(nodesOf(id)))) nodes.delete(key);
  });
  channel?.postMessage(id);
}

/** A document that is not saved yet. */
export function blankTree(title: string): LoomTree {
  const now = nowSeconds();
  const rootId = newId("node");
  return {
    id: newId("tree"),
    title,
    createdAt: now,
    updatedAt: now,
    rootId,
    activeNodeId: rootId,
    nodes: {
      [rootId]: {
        id: rootId,
        parentId: null,
        children: [],
        text: "",
        tokens: [],
        source: "human",
        createdAt: now,
      },
    },
  };
}

/** The same document under an id of its own. */
export const asNewTree = (tree: LoomTree, title: string): LoomTree => ({
  ...tree,
  id: newId("tree"),
  title,
  rev: undefined,
});
