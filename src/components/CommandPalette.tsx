import React, { useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Search } from "lucide-react";
import { isComposing } from "../utils/platform";

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  shortcut?: string;
  group?: "Bookmarks" | "Passages" | "Commands";
  bookmarked?: boolean;
  action: () => void;
}

export interface SearchableNode {
  id: string;
  depth: number;
  text: string;
  bookmarked?: boolean;
  source: "human" | "model" | "fork";
}

interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  nodes?: SearchableNode[];
  onSelectNode?: (nodeId: string) => void;
  onClose: () => void;
}

function makeSnippet(text: string, query: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "(empty turn)";
  if (!query) return clean.length > 96 ? `${clean.slice(0, 96)}…` : clean;
  const idx = clean.toLowerCase().indexOf(query.toLowerCase());
  if (idx < 0) return clean.length > 96 ? `${clean.slice(0, 96)}…` : clean;
  const start = Math.max(0, idx - 32);
  const end = Math.min(clean.length, idx + query.length + 58);
  return `${start > 0 ? "…" : ""}${clean.slice(start, end)}${end < clean.length ? "…" : ""}`;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  commands,
  nodes = [],
  onSelectNode,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const itemRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  const filtered = useMemo<PaletteCommand[]>(() => {
    const q = query.trim().toLowerCase();

    const bookmarkItems: PaletteCommand[] = onSelectNode
      ? nodes
          .filter((n) => n.bookmarked)
          .filter(
            (n) =>
              !q ||
              n.text.toLowerCase().includes(q) ||
              "bookmark".includes(q) ||
              `part ${n.depth}`.includes(q)
          )
          .slice(0, 8)
          .map((n) => ({
            id: `bm-${n.id}`,
            label: makeSnippet(n.text, q),
            hint: n.depth === 0 ? "Start · Bookmarked" : `Part ${n.depth} · Bookmarked`,
            shortcut: n.depth === 0 ? "Start" : `T${n.depth}`,
            group: "Bookmarks",
            bookmarked: true,
            action: () => onSelectNode(n.id),
          }))
      : [];

    const passageItems: PaletteCommand[] =
      q && onSelectNode
        ? nodes
            .filter((n) => !n.bookmarked && n.text.toLowerCase().includes(q))
            .slice(0, 10)
            .map((n) => ({
              id: `node-${n.id}`,
              label: makeSnippet(n.text, q),
              hint:
                n.depth === 0
                  ? "Start"
                  : `Part ${n.depth} · ${n.source === "human" ? "edited" : n.source === "fork" ? "another character" : "branch"}`,
              shortcut: n.depth === 0 ? "Start" : `T${n.depth}`,
              group: "Passages",
              action: () => onSelectNode(n.id),
            }))
        : [];

    const matchedCommands: PaletteCommand[] = (
      q
        ? commands.filter(
            (c) =>
              c.label.toLowerCase().includes(q) ||
              (c.hint || "").toLowerCase().includes(q)
          )
        : commands
    ).map((c) => ({ ...c, group: c.group ?? "Commands" }));

    return [...bookmarkItems, ...passageItems, ...matchedCommands];
  }, [commands, nodes, onSelectNode, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSel(0);
    }
  }, [open]);

  useEffect(() => {
    setSel((s) => Math.max(0, Math.min(s, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    itemRefs.current[sel]?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  if (!open) return null;

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div className="palette-box" onClick={(e) => e.stopPropagation()}>
        <div className="palette-input-row">
          <Search size={14} className="palette-ico" />
          <input
            className="palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search passages, bookmarks, or commands…"
            autoFocus
            onKeyDown={(e) => {
              if (isComposing(e.nativeEvent)) return;
              if (e.key === "Escape") {
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => (s + 1) % Math.max(1, filtered.length));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel(
                  (s) =>
                    (s - 1 + Math.max(1, filtered.length)) %
                    Math.max(1, filtered.length)
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                const cmd = filtered[sel];
                if (cmd) {
                  cmd.action();
                  onClose();
                }
              }
            }}
          />
          <kbd className="palette-esc">ESC</kbd>
        </div>

        <div className="palette-list">
          {filtered.map((cmd, idx) => {
            const prevGroup = idx > 0 ? filtered[idx - 1].group : undefined;
            const showGroup = cmd.group && cmd.group !== prevGroup;
            return (
              <React.Fragment key={cmd.id}>
                {showGroup && (
                  <div className="palette-group-label">{cmd.group}</div>
                )}
                <button
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  className={`palette-item ${idx === sel ? "active" : ""}`}
                  onMouseEnter={() => setSel(idx)}
                  onClick={() => {
                    cmd.action();
                    onClose();
                  }}
                >
                  <div className="palette-item-left">
                    <span className="palette-label">
                      {cmd.bookmarked && (
                        <Bookmark size={11} className="palette-bm-ico" />
                      )}
                      {cmd.label}
                    </span>
                    {cmd.hint && <span className="palette-hint">{cmd.hint}</span>}
                  </div>
                  {cmd.shortcut && <kbd className="palette-key">{cmd.shortcut}</kbd>}
                </button>
              </React.Fragment>
            );
          })}
          {filtered.length === 0 && (
            <div className="palette-empty">No matching passage or command.</div>
          )}
        </div>
      </div>
    </div>
  );
};
