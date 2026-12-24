/**
 * Puts a copy of the model in public/model/, so the app can run with no network at all.
 * Without it the app downloads the same two files the first time it is opened.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { FILES, REMOTE } from "../src/engine/weights.ts";

const folder = new URL("../public/model/", import.meta.url);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

await mkdir(folder, { recursive: true });
for (const file of Object.values(FILES)) {
  const target = new URL(file.name, folder);
  const existing = await readFile(target).catch(() => null);
  if (existing && sha256(existing) === file.sha256) {
    console.log(`${file.name}: already here`);
    continue;
  }
  const res = await fetch(REMOTE + file.name);
  if (!res.ok) throw new Error(`${file.name}: Hugging Face answered ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (sha256(data) !== file.sha256) throw new Error(`${file.name}: not the expected file`);
  await writeFile(target, data);
  console.log(`${file.name}: ${data.length.toLocaleString("en")} bytes`);
}
console.log(`Model saved in ${fileURLToPath(folder)}`);
