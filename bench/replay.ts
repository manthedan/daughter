/**
 * Replays the recorded session on one version of the engine, in a process of its own.
 * Prints timings and a digest of everything the engine answered. Used by run.ts.
 *
 * Modes: "session", which repeats it and lets the engine remember; "fresh", where every
 * repetition meets an engine that is warmed up but has read nothing yet; "forgetful", where
 * every request does; and "exact", which is for the digest only: see test/fdlibm.ts.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { searchGlosses } from "../src/lang/gloss.ts";

const [root, repeats, mode] = [process.argv[2], Number(process.argv[3]), process.argv[4] ?? "session"];
if (mode === "exact") await import("../test/fdlibm.ts");
const helpers = existsSync(`${root}/bench/helper.ts`) ? Number(process.env.HELPERS ?? 3) : 0;
const file = (path: string) => {
  const data = readFileSync(new URL(path, import.meta.url));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
};
const config = file("../public/model/config.json");
const weights = file("../public/model/model.safetensors");
const session: { op: string; args: any }[] = JSON.parse(
  readFileSync(new URL("session.json", import.meta.url), "utf8")
);

async function create(): Promise<any> {
  if (existsSync(`${root}/src/engine/create.ts`)) {
    const { createEngine } = await import(`${root}/src/engine/create.ts`);
    if (helpers === 0) return createEngine(config, weights);
    return createEngine(config, weights, helpers, (await import(`${root}/bench/helper.ts`)).spawn);
  }
  const { Daughter } = await import(`${root}/src/engine/daughter.ts`);
  const { Engine } = await import(`${root}/src/engine/ops.ts`);
  const { parseSafetensors } = await import(`${root}/src/engine/safetensors.ts`);
  const { config: shape, vocab } = JSON.parse(new TextDecoder().decode(config));
  return new Engine(new Daughter(parseSafetensors(weights), shape, vocab));
}

/** An engine that has read nothing yet. The threads of the one there was carry on. */
async function forget(engine: any): Promise<any> {
  const { backend } = engine.model;
  if (!backend) return create();
  const { Daughter } = await import(`${root}/src/engine/daughter.ts`);
  const { parseSafetensors } = await import(`${root}/src/engine/safetensors.ts`);
  const { config: shape, vocab } = JSON.parse(new TextDecoder().decode(config));
  engine.model = new Daughter(parseSafetensors(weights), shape, vocab, () => backend);
  return engine;
}

const tick = async () => {};
async function run(engine: any, { op, args }: { op: string; args: any }): Promise<unknown> {
  if (op !== "generate") return engine[op](args, tick);
  const steps: unknown[] = [];
  const result = await engine.generate(args, (items: unknown) => steps.push(items), tick);
  return { steps, ...result };
}

/** Code neither version touches, to notice when the machine itself speeds up or slows down. */
function control(): number {
  const t = performance.now();
  for (let i = 0; i < 40; i++) for (const q of ["moon", "yue", "night", "to", "sh", "a"]) searchGlosses(q);
  return performance.now() - t;
}

const digest = createHash("sha256");
/** JSON writes doubles so that they read back as the same bits. Timings are left out. */
const record = (answer: unknown) =>
  digest.update(JSON.stringify(answer, (k, v) => (/^elapsed/.test(k) ? undefined : v)));

control();
let t = performance.now();
let engine = await create();
const start = performance.now() - t;

const passes: { total: number; byOp: Record<string, number>; requests: number[]; control: number }[] = [];
for (let pass = 0; pass < repeats; pass++) {
  const byOp: Record<string, number> = {};
  const requests: number[] = [];
  const answers: unknown[] = [];
  const before = control();
  if (mode === "fresh") engine = await forget(engine);
  for (const call of session) {
    if (mode === "forgetful") engine = await forget(engine);
    t = performance.now();
    answers.push(await run(engine, call));
    const ms = performance.now() - t;
    requests.push(ms);
    byOp[call.op] = (byOp[call.op] ?? 0) + ms;
  }
  passes.push({
    total: requests.reduce((a, b) => a + b),
    byOp,
    requests,
    control: (before + control()) / 2,
  });
  answers.forEach(record);
  if (pass === 0) console.log(JSON.stringify({ digest: digest.copy().digest("hex") }));
}
const tasks: number[] = engine.model.backend?.tasks ?? [];
console.log(JSON.stringify({ start, passes, ops: session.map((c) => c.op), tasks }));
