/** A helping thread under Node; in the browser it is src/engine/helper.ts. */
import { parentPort, Worker } from "node:worker_threads";
import type { Post, Spawn } from "../src/engine/simd.ts";

export const spawn: Spawn = (post) => {
  const worker = new Worker(new URL(import.meta.url));
  worker.unref();
  worker.postMessage(post);
};

parentPort?.once("message", async (post: Post) => {
  const { assist } = await import("../src/engine/simd.ts");
  assist(post);
});
