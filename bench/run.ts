/**
 * npm run bench -- [rounds] [baseline ref]
 *
 * Replays a recorded writing session (session.json: every request the app sent its worker)
 * on the original engine and on the one in this folder, in fresh processes, taking turns.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rounds = Number(process.argv[2] ?? 10);
const ref = process.argv[3] ?? "main";
const here = fileURLToPath(new URL("..", import.meta.url));
const old = mkdtempSync(join(tmpdir(), "mo-baseline-"));
execFileSync("sh", ["-c", `git -C "$1" archive "$2" src package.json | tar -xf - -C "$3"`, "sh", here, ref, old]);

type Pass = { total: number; byOp: Record<string, number>; requests: number[]; control: number };
function replay(root: string, repeats: number, mode = "session") {
  const out = execFileSync(process.execPath, [join(here, "bench/replay.ts"), root, String(repeats), mode], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  const [head, body] = out.trim().split("\n").map((line) => JSON.parse(line));
  return { digest: head.digest as string, ...(body as { start: number; passes: Pass[]; ops: string[] }) };
}

const at = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
const f = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)).padStart(8);

const rows = new Map<string, [number[], number[]]>();
const add = (name: string, side: 0 | 1, ms: number) => {
  if (!rows.has(name)) rows.set(name, [[], []]);
  rows.get(name)![side].push(ms);
};
const digests = new Set<string>();
try {
  for (let round = 0; round < rounds; round++) {
    for (const side of round % 2 ? ([1, 0] as const) : ([0, 1] as const)) {
      const root = side ? here : old;
      const { digest, start, passes, ops } = replay(root, side ? 12 : 3);
      digests.add(digest);
      add("start the engine", side, start);
      add("session, cold process", side, passes[0].total);
      for (const pass of passes) add("control (untouched code)", side, pass.control);
      for (const pass of passes.slice(1)) add("session, repeated", side, pass.total);
      const alone = replay(root, side ? 4 : 2, "forgetful").passes.at(-1)!;
      add("session, nothing remembered", side, alone.total);
      alone.requests.forEach((ms, i) => add(`  one ${ops[i]}, nothing remembered`, side, ms));
    }
  }
} finally {
  rmSync(old, { recursive: true, force: true });
}

console.log(`${rounds} rounds, ${ref} against working tree. Milliseconds.\n`);
console.log("".padEnd(36), "before p50     p95   after p50     p95   faster (p50)");
for (const [name, [a, b]] of rows) {
  const ratio = at(a, 0.5) / at(b, 0.5);
  console.log(name.padEnd(36), f(at(a, 0.5)), f(at(a, 0.95)), "  ", f(at(b, 0.5)), f(at(b, 0.95)), `  ${ratio.toFixed(ratio < 10 ? 2 : 0)}x`);
}
console.log(
  digests.size === 1
    ? `\nSame answers, to the last bit: sha256 ${[...digests][0]}`
    : `\nDIFFERENT ANSWERS: ${[...digests].join(" ")}`
);
if (digests.size !== 1) process.exitCode = 1;
