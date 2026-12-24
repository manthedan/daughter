/** How she sings: the three dials, what they mean to the engine, and the odds they lead to. */
import { DEFAULT_SAMPLER, type ProbeResponse, type SamplerConfig, type StreamStepItem, type TokenSpan } from "../types.ts";
import { readText } from "../lang/english.ts";
import { UNKNOWN } from "../engine/backend.ts";
import { CONTEXT } from "../engine/window.ts";

export type Breath = "short" | "middling" | "long";

export interface Manner {
  /** Temperature: how far she strays from what is likeliest. */
  wander: number;
  /** How readily she repeats what has been sung; 1 is as she was trained. */
  echo: number;
  breath: Breath;
}

/** As she was trained, near enough. People talk to her line by line, so she answers in kind. */
export const USUAL: Manner = { wander: 1.15, echo: 1, breath: "short" };

export const BREATHS: { id: Breath; label: string; min: number; max: number }[] = [
  { id: "short", label: "A line", min: 5, max: 40 },
  { id: "middling", label: "A few lines", min: 18, max: 60 },
  { id: "long", label: "A whole poem", min: 48, max: 128 },
];

const FLOOR = 0.05;

export function samplerFor({ wander, echo, breath }: Manner): SamplerConfig {
  const { min, max } = BREATHS.find((b) => b.id === breath)!;
  return {
    ...DEFAULT_SAMPLER,
    temperature: wander,
    copy: echo,
    minP: FLOOR,
    minTokens: min,
    maxTokens: max,
    topLogprobs: 4,
  };
}

export interface Odds {
  /** For each character, the chance that she sings it next. Sums to 1. */
  p: Float64Array;
  /** Of that chance, the part that is an echo, 0 to 1. */
  echo: Float64Array;
  /** Ids, likeliest first, without those she would not sing at all. */
  order: number[];
}

/** The same sums the engine does when it draws a character. */
export function oddsOf(probe: ProbeResponse, { wander, echo: dial }: Manner): Odds {
  const n = probe.fresh.length;
  const p = new Float64Array(n);
  const echo = new Float64Array(n);
  const c = probe.copyMass;
  const all = 1 - c + dial * c;
  let max = 0;
  for (let i = 0; i < n; i++) {
    if (i === UNKNOWN) continue;
    const copied = (dial * c * probe.copied[i]) / all;
    const total = ((1 - c) * probe.fresh[i]) / all + copied;
    p[i] = total;
    echo[i] = total > 0 ? copied / total : 0;
    max = Math.max(max, total);
  }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.pow(p[i] / max, 1 / wander);
    p[i] = w < FLOOR ? 0 : w;
    sum += p[i];
  }
  const order: number[] = [];
  for (let i = 0; i < n; i++) {
    p[i] /= sum;
    if (p[i] > 0) order.push(i);
  }
  order.sort((a, b) => p[b] - p[a]);
  return { p, echo, order };
}

/** She tries more answers than are shown, because many make no sense or say the same again. */
export const TRIES = 12;
export const SHOWN = 4;

export interface Answer {
  text: string;
  tokens: TokenSpan[];
}

export function collect(answers: Answer[], steps: StreamStepItem[][]): void {
  for (const { branchIndex, span } of steps.flat()) {
    if (!span) continue;
    answers[branchIndex].text += span.text;
    answers[branchIndex].tokens.push(span);
  }
}

const heartOf = (text: string) => text.replace(/[\s~。，？！]/g, "");

/** How much of an answer has been heard already, three characters at a time. 0 to 1. */
function staleness(heart: string, seen: string): number {
  const chars = Array.from(heart);
  if (chars.length < 3) return seen.includes(heart) ? 0.5 : 0;
  let known = 0;
  for (let i = 0; i + 3 <= chars.length; i++) if (seen.includes(chars.slice(i, i + 3).join(""))) known++;
  return known / (chars.length - 2);
}

/**
 * The answers worth showing, best first: those that read as whole sentences and that do not say
 * again what the poem has just said. Left to herself she soon goes in circles. In sixteen answers
 * in a row this raised the share of character pairs that come only once from 48% to 85%.
 */
export function pickAnswers(answers: Answer[], asked: string): Answer[] {
  const open = /[^。，？！\s~]$/.test(asked);
  const seen = heartOf(Array.from(asked).slice(-CONTEXT).join(""));
  const hearts = new Set<string>();
  const rated = answers.flatMap((answer) => {
    const heart = heartOf(answer.text);
    if (!heart || hearts.has(heart)) return [];
    hearts.add(heart);
    const lines = readText(answer.text);
    const clear = lines.filter((l) => l.whole).length / Math.max(1, lines.length);
    const chars = [...new Set(heart)];
    const fresh = chars.filter((ch) => !seen.includes(ch)).length / Math.max(3, chars.length);
    // A mark first is right only where a sentence is still open.
    const stray = /^[。，？！]/.test(answer.text) && !open ? 2 : /^[~\s]/.test(answer.text) ? 0.5 : 0;
    const worth = clear + 0.5 * fresh - 0.8 * staleness(heart, seen) - stray - (heart.length < 2 ? 0.5 : 0);
    return [{ answer, worth }];
  });
  rated.sort((a, b) => b.worth - a.worth);
  const good = rated.filter((r) => r.worth > -1);
  const kept = (good.length ? good : rated).slice(0, SHOWN).map((r) => r.answer);
  return kept.length ? kept : answers.filter((a) => a.text).slice(0, 1);
}
