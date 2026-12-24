/** The page's side of the worker: promises, cancellation and status updates. */
import type { ModelStatus, StreamStepItem } from "../types.ts";
import type { Calls, FromWorker, ToWorker } from "./protocol.ts";

interface Pending {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
  onSteps?: (steps: StreamStepItem[][]) => void;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const listeners = new Set<(status: ModelStatus) => void>();
let lastStatus: ModelStatus = {
  status: "loading",
  error: null,
  modelId: "",
  source: null,
  loadedBytes: 0,
  totalBytes: 0,
};

function publish(status: ModelStatus): void {
  lastStatus = status;
  for (const listener of listeners) listener(status);
}

function send(message: ToWorker): void {
  start().postMessage(message);
}

function start(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if (data.type === "status") return publish(data.status);
    const call = pending.get(data.id);
    if (!call) return;
    if (data.type === "steps") return call.onSteps?.(data.steps);
    pending.delete(data.id);
    if (data.type === "result") call.resolve(data.result);
    else call.reject(new Error(data.message));
  };
  worker.onerror = (e) => {
    const err = new Error(e.message || "The model's worker crashed");
    for (const call of pending.values()) call.reject(err);
    pending.clear();
    worker?.terminate();
    worker = null;
    publish({ ...lastStatus, status: "error", error: err.message });
  };
  worker.postMessage({
    type: "load",
    baseUrl: new URL(import.meta.env.BASE_URL, location.href).href,
  } satisfies ToWorker);
  return worker;
}

export function onStatus(listener: (status: ModelStatus) => void): () => void {
  listeners.add(listener);
  start();
  listener(lastStatus);
  return () => listeners.delete(listener);
}

export function retryLoad(): void {
  const running = worker !== null;
  start();
  if (running) {
    send({ type: "load", baseUrl: new URL(import.meta.env.BASE_URL, location.href).href });
  }
}

export function call<K extends keyof Calls>(
  op: K,
  args: Calls[K]["args"],
  options: { signal?: AbortSignal; onSteps?: Pending["onSteps"] } = {}
): Promise<Calls[K]["result"]> {
  return new Promise((resolve, reject) => {
    const { signal, onSteps } = options;
    const aborted = () => new DOMException("Cancelled", "AbortError");
    if (signal?.aborted) return reject(aborted());
    const id = nextId++;
    const onAbort = () => {
      pending.delete(id);
      send({ type: "cancel", id });
      reject(aborted());
    };
    const settle = () => signal?.removeEventListener("abort", onAbort);
    signal?.addEventListener("abort", onAbort, { once: true });
    pending.set(id, {
      resolve: (result) => {
        settle();
        resolve(result as Calls[K]["result"]);
      },
      reject: (err) => {
        settle();
        reject(err);
      },
      onSteps,
    });
    send({ type: "call", id, op, args } as ToWorker);
  });
}
