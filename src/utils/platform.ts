/** Cross-platform keyboard shortcut display helpers (macOS vs Windows/Linux). */

export const IS_APPLE =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

/** While an input method is composing Chinese, Enter, Escape and the arrows belong to it. */
export const isComposing = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229; // 229: Safari

/** "Click" with a mouse, "Tap" with a finger. */
export const CLICK = typeof matchMedia !== "undefined" && matchMedia("(hover: none)").matches ? "Tap" : "Click";

export const ALT_KEY = IS_APPLE ? "⌥" : "Alt";

export function modKey(key: string): string {
  return IS_APPLE ? `⌘${key}` : `Ctrl+${key}`;
}

export function shiftModKey(key: string): string {
  return IS_APPLE ? `⇧⌘${key}` : `Ctrl+Shift+${key}`;
}
