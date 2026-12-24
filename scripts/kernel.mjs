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

const source = fileURLToPath(new URL("../kernel/kernel.rs", import.meta.url));
const target = fileURLToPath(new URL("../src/engine/kernel.wasm.ts", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mo-kernel-"));
try {
  const wasm = join(dir, "kernel.wasm");
  const flags = "opt-level=3 panic=abort lto=fat strip=symbols target-feature=+simd128 relocation-model=static";
  execFileSync(
    "rustc",
    [
      ...["--edition", "2021", "--crate-type", "cdylib", "--target", "wasm32-unknown-unknown"],
      ...flags.split(" ").flatMap((flag) => ["-C", flag]),
      ...["-o", wasm, source],
    ],
    { stdio: "inherit" }
  );
  const bytes = readFileSync(wasm);
  const sha = createHash("sha256").update(readFileSync(source)).digest("hex");
  writeFileSync(
    target,
    `// Made from kernel/kernel.rs by \`npm run kernel\`. Do not edit.
export const SOURCE_SHA256 = "${sha}";
export const KERNEL = "${bytes.toString("base64")}";
`
  );
  console.log(`${bytes.length} bytes of WebAssembly`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
