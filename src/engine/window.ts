export const CONTEXT = 128;

export interface PromptOptions {
  prompt: string;
  /** Put "~" in front unless the text already starts with one. */
  startPoem: boolean;
}

/** How many characters the model reads before the writer's first one. */
export function leadLength({ prompt, startPoem }: PromptOptions): number {
  return prompt === "" || (startPoem && !prompt.startsWith("~")) ? 1 : 0;
}

/**
 * Index of the first character still in view after reading `length` characters. When its
 * 128 places are full the model keeps the last 64 and rereads only those, so nothing
 * before this index can affect what it writes next.
 */
export function windowStart(length: number, context = CONTEXT): number {
  const half = context / 2;
  return length <= context ? 0 : half * Math.ceil((length - context) / half);
}
