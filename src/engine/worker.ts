import type { ModelStatus, StreamStepItem } from "../types.ts";
import { createEngine } from "./create.ts";
import type { Engine, Tick } from "./ops.ts";
import type { FromWorker, ToWorker } from "./protocol.ts";
import type { Post } from "./simd.ts";
import { loadFiles, MODEL_ID, TOTAL_BYTES } from "./weights.ts";

const scope = self as unknown as {
  postMessage(message: FromWorker): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
};

let engine: Engine | null = null;
let status: ModelStatus = {
  status: "loading",
  error: null,
  modelId: MODEL_ID,
  source: null,
  loadedBytes: 0,
  totalBytes: TOTAL_BYTES,
};
let loading = false;

function report(patch: Partial<ModelStatus>): void {
  status = { ...status, ...patch };
  scope.postMessage({ type: "status", status });
}

/**
 * Threads to help the model along. They need shared memory, which browsers give only to pages
 * sent with the headers in vite.config.ts. More than four in all are no faster: on most
 * computers the next cores are slow ones, and the fast ones would wait for them.
 */
function helpers(): number {
  if (!globalThis.crossOriginIsolated || typeof Worker !== "function") return 0;
  const cores = navigator.hardwareConcurrency ?? 1;
  return cores >= 8 ? 3 : cores >= 4 ? 1 : 0;
}

function spawn(post: Post): void {
  new Worker(new URL("./helper.ts", import.meta.url), { type: "module" }).postMessage(post);
}

async function load(baseUrl: string): Promise<void> {
  if (loading || engine) return;
  loading = true;
  report({ status: "loading", error: null, loadedBytes: 0 });
  try {
    const files = await loadFiles(baseUrl, (loadedBytes) => report({ loadedBytes }));
    engine = await createEngine(files.config, files.weights, helpers(), spawn);
    report({ status: "ready", source: files.source, loadedBytes: TOTAL_BYTES });
  } catch (err) {
    report({ status: "error", error: (err as Error).message });
  } finally {
    loading = false;
  }
}

// setTimeout(0) waits 4 ms once nested; a message to ourselves does not.
const channel = new MessageChannel();
const waiting: (() => void)[] = [];
channel.port1.onmessage = () => waiting.shift()?.();
const breathe = () =>
  new Promise<void>((resolve) => {
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });

const running = new Set<number>();
class Cancelled extends Error {}

/** Every 12 ms: send what has piled up, then let messages in, among them cancellations. */
function ticker(id: number, flush: () => void): Tick {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < 12) return;
    flush();
    await breathe();
    if (!running.has(id)) throw new Cancelled();
    last = performance.now();
  };
}

async function call(msg: Extract<ToWorker, { type: "call" }>): Promise<void> {
  const { id } = msg;
  if (!engine) {
    scope.postMessage({ type: "failure", id, message: "The model has not loaded yet." });
    return;
  }
  running.add(id);
  let steps: StreamStepItem[][] = [];
  const flush = () => {
    if (steps.length === 0) return;
    scope.postMessage({ type: "steps", id, steps });
    steps = [];
  };
  const tick = ticker(id, flush);
  try {
    let result: unknown;
    if (msg.op === "probe") result = engine.probe(msg.args);
    else if (msg.op === "horizon") result = await engine.horizon(msg.args, tick);
    else if (msg.op === "cone") result = await engine.cone(msg.args, tick);
    else if (msg.op === "score") result = await engine.score(msg.args, tick);
    else result = await engine.generate(msg.args, (items) => steps.push(items), tick);
    flush();
    scope.postMessage({ type: "result", id, result });
  } catch (err) {
    if (!(err instanceof Cancelled)) {
      scope.postMessage({ type: "failure", id, message: (err as Error).message });
    }
  } finally {
    running.delete(id);
  }
}

scope.onmessage = ({ data }) => {
  if (data.type === "load") void load(data.baseUrl);
  else if (data.type === "cancel") running.delete(data.id);
  else void call(data);
};
