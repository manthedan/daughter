/** The translator in a thread of its own. It starts only when somebody needs it. */
import file from "./english.bin?url";
import { Translator } from "./model.ts";

export type Ask = readonly string[];
export type Reply = { lines: [zh: string, en: string][] } | { failed: string };

async function load(): Promise<Translator> {
  const response = await fetch(file);
  if (!response.ok || !response.body) throw new Error(`The translator could not be fetched (${response.status})`);
  const plain = response.body.pipeThrough(new DecompressionStream("gzip"));
  return new Translator(await new Response(plain).arrayBuffer());
}

const loading = load();
loading.catch(() => {}); // told to whoever asks

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
  try {
    const translator = await loading;
    // One at a time, so that the first is not held up by the others.
    for (const zh of data) self.postMessage({ lines: [[zh, translator.translate(zh)]] } satisfies Reply);
  } catch (err) {
    self.postMessage({ failed: (err as Error).message } satisfies Reply);
  }
};
