/**
 * Finds the model's weights. A copy in public/model/ wins (npm run model puts one there);
 * otherwise they are downloaded once from Hugging Face and kept in the browser's cache.
 */
const REVISION = "1b49d8f5743cfd0d6be303f63105ca12a6844371";
export const MODEL_ID = "Sauers/daughter-eim1";

export const REMOTE = `https://huggingface.co/${MODEL_ID}/resolve/${REVISION}/`;
const CACHE = `daughter-${REVISION.slice(0, 12)}`;

export const FILES = {
  config: {
    name: "config.json",
    bytes: 3595,
    sha256: "36905e2a909714a867c95c0b68c1d2563d7e7048c81532bddb2acd359bc80092",
  },
  weights: {
    name: "model.safetensors",
    bytes: 2558952,
    sha256: "7a1e5c2a1074104870392f6f1f6995eb4e647aa276b9835d286857a66c36ba90",
  },
} as const;

type FileInfo = (typeof FILES)[keyof typeof FILES];
export type Source = "local" | "cache" | "download";

export interface LoadedModel {
  config: ArrayBuffer;
  weights: ArrayBuffer;
  source: Source;
}

/** The files are pinned, so anything else (a dev server's fallback page, say) is refused. */
async function isGenuine(data: ArrayBuffer, file: FileInfo): Promise<boolean> {
  if (data.byteLength !== file.bytes) return false;
  // Browsers only offer crypto.subtle on https and localhost; elsewhere the size must do.
  if (!globalThis.crypto?.subtle) return true;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("") === file.sha256;
}

async function readWithProgress(
  res: Response,
  onProgress: (bytes: number) => void
): Promise<ArrayBuffer> {
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.byteLength;
    onProgress(size);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out.buffer;
}

async function fromServer(baseUrl: string, file: FileInfo): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(new URL(`model/${file.name}`, baseUrl));
    if (!res.ok || (res.headers.get("content-type") ?? "").includes("text/html")) return null;
    const data = await res.arrayBuffer();
    return (await isGenuine(data, file)) ? data : null;
  } catch {
    return null;
  }
}

async function openCache(): Promise<Cache | null> {
  try {
    return await caches.open(CACHE);
  } catch {
    return null; // not available outside https and localhost
  }
}

async function fromHub(
  file: FileInfo,
  onProgress: (bytes: number) => void
): Promise<{ data: ArrayBuffer; source: Source }> {
  const url = REMOTE + file.name;
  const cache = await openCache();
  try {
    const data = await (await cache?.match(url))?.arrayBuffer();
    if (data && (await isGenuine(data, file))) return { data, source: "cache" };
  } catch {
    // An unreadable cache is no worse than an empty one.
  }
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(
      "Could not reach huggingface.co for the model. Check the connection, or run “npm run model” to keep a local copy."
    );
  }
  if (!res.ok) throw new Error(`huggingface.co answered ${res.status} for ${file.name}`);
  const data = await readWithProgress(res, onProgress);
  if (!(await isGenuine(data, file))) {
    throw new Error(`${file.name} is not the file this app was built for (checksum mismatch)`);
  }
  try {
    await cache?.put(url, new Response(data.slice(0))); // replaces a damaged one
  } catch {
    // Out of storage: it still works, it just downloads again next time.
  }
  return { data, source: "download" };
}

export const TOTAL_BYTES = FILES.config.bytes + FILES.weights.bytes;

export async function loadFiles(
  baseUrl: string,
  onProgress: (bytes: number) => void
): Promise<LoadedModel> {
  const [config, weights] = await Promise.all([
    fromServer(baseUrl, FILES.config),
    fromServer(baseUrl, FILES.weights),
  ]);
  if (config && weights) return { config, weights, source: "local" };
  const c = await fromHub(FILES.config, () => {});
  const w = await fromHub(FILES.weights, onProgress);
  return { config: c.data, weights: w.data, source: w.source };
}
