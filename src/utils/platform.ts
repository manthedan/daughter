/** Cross-platform keyboard shortcut display helpers (macOS vs Windows/Linux). */

export const IS_APPLE =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export const ALT_KEY = IS_APPLE ? "⌥" : "Alt";

export function modKey(key: string): string {
  return IS_APPLE ? `⌘${key}` : `Ctrl+${key}`;
}

export function shiftModKey(key: string): string {
  return IS_APPLE ? `⇧⌘${key}` : `Ctrl+Shift+${key}`;
}
