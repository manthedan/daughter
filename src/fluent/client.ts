/**
 * Better English for the lines the rules in `lang/english.ts` read word by word or clumsily. The
 * translator is fetched the first time there is such a line, and until it has answered, or
 * if it never does, the reading of the rules stands.
 */
import { useSyncExternalStore } from "react";
import { readText, type Line } from "../lang/english.ts";
import { SAYABLE } from "../lang/phrases.ts";
import { readPref, writePref } from "../utils/prefs.ts";
import type { Ask, Reply } from "./worker.ts";

export type FluentState = "off" | "idle" | "loading" | "ready" | "failed";

/** After a failure the next line that needs it may try again, but not before this. */
const PATIENCE = 30_000;

const known = new Map<string, string>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
const saver = (globalThis.navigator as { connection?: { saveData?: boolean } } | undefined)?.connection?.saveData ?? false;
const saved = readPref("mo_fluent");
let state: FluentState = (saved ?? (saver ? "off" : "on")) === "off" ? "off" : "idle";
let worker: Worker | null = null;
let failedAt = -Infinity;
let wanted: string[] = [];
let version = 0;

function changed(next: FluentState = state): void {
  state = next;
  version++;
  for (const listener of listeners) listener();
}

function fail(): void {
  worker?.terminate();
  worker = null;
  failedAt = performance.now();
  asked.clear();
  if (state !== "off") changed("failed");
}

function start(): Worker {
  if (worker) return worker;
  const w = (worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
  w.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (w !== worker) return;
    if ("failed" in data) return fail();
    for (const [zh, en] of data.lines) if (en) known.set(zh, en);
    changed("ready");
  };
  w.onerror = () => w === worker && fail();
  changed("loading");
  return w;
}

function want(zh: string): void {
  if (state === "off" || asked.has(zh) || performance.now() - failedAt < PATIENCE) return;
  asked.add(zh);
  // Not while the page is being drawn, and all lines of one drawing together.
  if (wanted.push(zh) > 1) return;
  setTimeout(() => {
    const lines: Ask = wanted;
    wanted = [];
    if (state !== "off") start().postMessage(lines);
    else asked.clear();
  });
}

const bare = (zh: string) => zh.replace(/[~\s]+/g, "");
const phrases = new Map(SAYABLE.map((s) => [s.zh, s.en]));

/** The lines of a text in English, as well as they can be read at the moment. */
export function read(text: string): Line[] {
  return readText(text).map((line) => {
    const zh = bare(line.zh);
    // What was picked from the phrasebook reads as it was picked.
    const said = phrases.get(zh);
    if (said && said !== line.text) return { ...line, text: said, whole: true, clumsy: false };
    if ((line.whole && !line.clumsy) || state === "off") return line;
    const better = known.get(zh);
    if (better) return { ...line, text: better, whole: true, clumsy: false };
    want(zh);
    return line;
  });
}

export const english = (text: string) => read(text).map((l) => l.text).join(" ");

/** The same for something that is said only once, so it waits a little for the better reading. */
export function englishSoon(text: string, patience = 1200): Promise<string> {
  const settled = () => state === "off" || state === "failed" || read(text).every((l) => l.whole && !l.clumsy);
  if (settled()) return Promise.resolve(english(text));
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      listeners.delete(look);
      resolve(english(text));
    };
    const look = () => settled() && finish();
    const timer = setTimeout(finish, patience);
    listeners.add(look);
  });
}

export function setFluent(on: boolean): void {
  if (on === (state !== "off")) return;
  writePref("mo_fluent", on ? "on" : "off");
  failedAt = -Infinity;
  asked.clear();
  if (!on) {
    worker?.terminate();
    worker = null;
  }
  changed(on ? "idle" : "off");
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Draws again whenever there is better English than before. */
export function useFluent(): FluentState {
  useSyncExternalStore(subscribe, () => version);
  return state;
}
