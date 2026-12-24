/**
 * Documents, kept in this browser's IndexedDB. Each node is its own record, so saving after
 * an edit writes only what changed.
 */
import type { LoomNode, LoomTree, TreeSummary } from "./types";

type TreeRecord = TreeSummary & { rootId: string; activeNodeId: string };
type NodeRecord = { treeId: string; id: string; node: LoomNode };

const newId = (kind: string) =>
  `${kind}_${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
const nowSeconds = () => Date.now() / 1000;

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

function describe(tree: LoomTree, updatedAt: number): TreeRecord {
  return {
    id: tree.id,
    title: tree.title,
    rootId: tree.rootId,
    activeNodeId: tree.activeNodeId,
    preview: (tree.nodes[tree.rootId]?.text ?? "").slice(0, 120),
    nodeCount: Object.keys(tree.nodes).length,
    createdAt: tree.createdAt,
    updatedAt,
  };
}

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
    };
  });
}

export async function saveTree(tree: LoomTree): Promise<LoomTree> {
  const saved = { ...tree, updatedAt: nowSeconds() };
  await transact("readwrite", async (trees, nodes) => {
    const old = await result(nodes.index("treeId").getAllKeys(nodesOf(tree.id)));
    for (const key of old) if (!((key as [string, string])[1] in tree.nodes)) nodes.delete(key);
    for (const node of Object.values(tree.nodes)) nodes.put({ treeId: tree.id, id: node.id, node });
    trees.put(describe(tree, saved.updatedAt));
  });
  return saved;
}

/** Save only what differs between two versions of the same document. */
export async function saveChanges(prev: LoomTree, next: LoomTree): Promise<void> {
  await transact("readwrite", async (trees, nodes) => {
    for (const node of Object.values(next.nodes)) {
      if (prev.nodes[node.id] !== node) nodes.put({ treeId: next.id, id: node.id, node });
    }
    for (const id of Object.keys(prev.nodes)) if (!(id in next.nodes)) nodes.delete([next.id, id]);
    trees.put(describe(next, nowSeconds()));
  });
}

export async function renameTree(id: string, title: string): Promise<void> {
  await transact("readwrite", async (trees) => {
    const tree = await result(trees.get(id) as IDBRequest<TreeRecord | undefined>);
    if (tree) trees.put({ ...tree, title, updatedAt: nowSeconds() });
  });
}

export async function deleteTree(id: string): Promise<void> {
  await transact("readwrite", async (trees, nodes) => {
    trees.delete(id);
    for (const key of await result(nodes.index("treeId").getAllKeys(nodesOf(id)))) nodes.delete(key);
  });
}

export async function createTree(title: string, rootText: string): Promise<LoomTree> {
  const now = nowSeconds();
  const rootId = newId("node");
  return saveTree({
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
        text: rootText,
        tokens: [],
        source: "human",
        createdAt: now,
      },
    },
  });
}
