/**
 * npm run kernel: compile kernel/kernel.rs into src/engine/kernel.wasm.ts.
 * Needs Rust with `rustup target add wasm32-unknown-unknown`. The result is in the
 * repository, so nobody else needs either.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = join(root, "kernel/kernel.rs");
const target = join(root, "src/engine/kernel.wasm.ts");
const pages = 1300; // of 64 KB

const flags = [
  ...["opt-level=3", "panic=abort", "lto=fat", "strip=symbols"],
  // rustc warns that `atomics` may change. The feature only covers Rust's own threads there.
  "target-feature=+simd128,+atomics",
  // JavaScript makes the memory, so that several instances can share it.
  ...["--import-memory", `--max-memory=${pages << 16}`, "--export=__stack_pointer"].map((arg) => `link-arg=${arg}`),
];

/**
 * Leave out the start section. All it does is fill the memory with zeros, in case it has
 * been used before. New memory is zero, and a second instance must not wipe the first's.
 */
function withoutStart(wasm) {
  const kept = [wasm.subarray(0, 8)];
  for (let at = 8; at < wasm.length; ) {
    let end = at + 1;
    let size = 0;
    for (let shift = 0, more = true; more; shift += 7) {
      more = wasm[end] >= 128;
      size += (wasm[end++] & 127) << shift;
    }
    end += size;
    if (wasm[at] !== 8) kept.push(wasm.subarray(at, end));
    at = end;
  }
  return Buffer.concat(kept);
}

const dir = mkdtempSync(join(tmpdir(), "daughter-kernel-"));
try {
  const wasm = join(dir, "kernel.wasm");
  execFileSync(
    "rustc",
    [
      ...["--edition", "2021", "--crate-type", "cdylib", "--target", "wasm32-unknown-unknown"],
      ...flags.flatMap((flag) => ["-C", flag]),
      ...["--remap-path-prefix", `${root}=`, "-o", wasm, source],
    ],
    { stdio: "inherit" }
  );
  const bytes = withoutStart(readFileSync(wasm));
  // What the module says of its memory: module name, field name, kind 2, then the limits flag.
  const memory = bytes.indexOf("\x03env\x06memory\x02\x01", 0, "latin1");
  if (memory < 0) throw new Error("The kernel does not import its memory");
  const sha = createHash("sha256").update(readFileSync(source)).digest("hex");
  writeFileSync(
    target,
    `// Made from kernel/kernel.rs by \`npm run kernel\`. Do not edit.
export const SOURCE_SHA256 = "${sha}";
export const PAGES = ${pages};
/** Setting this byte to 3 makes it a kernel for shared memory. The code is the same. */
export const LIMITS_FLAG = ${memory + 12};
export const KERNEL = "${bytes.toString("base64")}";
`
  );
  console.log(`${bytes.length} bytes of WebAssembly`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
