/**
 * Every character always has the same note, so a character that comes back is heard to come
 * back. The five-note scale is that of the guqin's open strings; how the note bends follows
 * the character's tone in Mandarin.
 */
import { GLOSSES } from "../lang/gloss.ts";

const SCALE = [0, 2, 4, 7, 9];
const MARKS: [RegExp, number][] = [[/\u0304/, 1], [/\u0301/, 2], [/\u030c/, 3], [/\u0300/, 4]];
const toneOf = (pinyin: string) => MARKS.find(([mark]) => mark.test(pinyin.split("/")[0].normalize("NFD")))?.[1] ?? 0;
/** Where the pitch begins and ends, in semitones from the note. */
const BEND: [number, number][] = [[0, 0], [0, 0], [-2, 0], [-1, -2], [2, -1]];

const notes = GLOSSES.map(({ pinyin }, id) => ({
  freq: 196 * 2 ** ((SCALE[(id * 7) % 5] + 12 * (Math.floor((id * 7) / 5) % 2)) / 12),
  tone: toneOf(pinyin),
}));

let ctx: AudioContext | null = null;

/** Browsers allow sound only after a touch, so call this from one. */
export function wakeSound(): void {
  ctx ??= new AudioContext();
  void ctx.resume().catch(() => {});
}

function pluck(freq: number, [from, to]: [number, number], gain: number, at: number): void {
  if (!ctx) return;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, at);
  out.gain.exponentialRampToValueAtTime(gain, at + 0.006);
  out.gain.exponentialRampToValueAtTime(0.0001, at + 1.1);
  out.connect(ctx.destination);
  for (const [harmonic, share] of [[1, 0.8], [2, 0.2], [3, 0.06]]) {
    const osc = ctx.createOscillator();
    const level = ctx.createGain();
    level.gain.value = share;
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq * harmonic * 2 ** (from / 12), at);
    osc.frequency.exponentialRampToValueAtTime(freq * harmonic * 2 ** (to / 12), at + 0.16);
    osc.connect(level).connect(out);
    osc.start(at);
    osc.stop(at + 1.15);
  }
}

/** One character, and softly once more an octave up if she took it from what was sung. */
export function playCharacter(id: number, echo: boolean): void {
  const note = notes[id];
  if (!ctx || ctx.state !== "running" || !note || !GLOSSES[id].pinyin) return;
  pluck(note.freq, BEND[note.tone], 0.11, ctx.currentTime);
  if (echo) pluck(note.freq * 2, BEND[note.tone], 0.03, ctx.currentTime + 0.11);
}
