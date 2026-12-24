/**
 * The poem as the duet sees it: one line of characters through the document's tree, sung by
 * two voices. `at` always means "in front of character number `at`", so 0 is the beginning
 * and the length of the text is the end.
 */
import type { LoomNode, LoomTree, TokenSpan } from "../types.ts";
import { getLineage, makeNodeId, splitNode } from "../utils/tree.ts";
import { CONTEXT, leadLength, windowStart } from "../engine/window.ts";

export type Voice = "you" | "she";
export const voiceOf = (node: LoomNode): Voice => (node.source === "human" ? "you" : "she");

export interface Sung {
  ch: string;
  voice: Voice;
  /** What she made of it when she sang it. */
  token?: TokenSpan;
}

export interface Poem {
  sung: Sung[];
  text: string;
  /** The turns that make it up, with where each begins. Empty ones are left out. */
  turns: { node: LoomNode; voice: Voice; from: number; to: number }[];
  /** 1 if her "~" stands in front of the text without being in it. */
  lead: number;
  /** Places where the poem was taken another way. What she offered and nobody chose does not count. */
  forks: Set<number>;
}

export function poemOf(tree: LoomTree): Poem {
  const sung: Sung[] = [];
  const turns: Poem["turns"] = [];
  const forks = new Set<number>();
  const lineage = getLineage(tree, tree.activeNodeId);
  lineage.forEach((node, i) => {
    const voice = voiceOf(node);
    const chars = Array.from(node.text);
    if (chars.length) turns.push({ node, voice, from: sung.length, to: sung.length + chars.length });
    const tokens = node.tokens.length === chars.length ? node.tokens : [];
    chars.forEach((ch, n) => sung.push({ ch, voice, token: tokens[n] }));
    const next = lineage[i + 1];
    const chosen = node.children.some((id, n) => {
      const child = tree.nodes[id];
      return child && (id === next?.id ? n > 0 : child.children.length > 0 || child.source === "human");
    });
    if (chosen) forks.add(sung.length);
  });
  const text = sung.map((s) => s.ch).join("");
  return { sung, text, turns, lead: leadLength({ prompt: text, startPoem: true }), forks };
}

/** What she has in mind when `length` characters have been sung: from where, and how many. */
export function memoryAt(length: number, lead: number): { from: number; count: number } {
  const from = windowStart(length + lead);
  return { from, count: length + lead - from };
}
export { CONTEXT };

/** The turn that ends at `at`, cutting one in two if need be. */
export function cutAt(tree: LoomTree, at: number): { tree: LoomTree; nodeId: string } {
  let end = 0;
  let last: string | null = null;
  for (const node of getLineage(tree, tree.activeNodeId)) {
    const start = end;
    end += Array.from(node.text).length;
    if (end === at) last = node.id;
    if (end <= at) continue;
    return last ? { tree, nodeId: last } : { tree: splitNode(tree, node.id, at - start), nodeId: node.id };
  }
  return { tree, nodeId: last ?? tree.activeNodeId };
}

export interface Part {
  text: string;
  voice: Voice;
  tokens?: TokenSpan[];
  meta?: LoomNode["meta"];
}

/** Hang turns on `parentId`. Each entry of `ways` is one way to go on, and may be several turns. */
export function grow(tree: LoomTree, parentId: string, ways: Part[][]): { tree: LoomTree; ends: string[] } {
  const nodes = { ...tree.nodes };
  const createdAt = Date.now() / 1000;
  const ends = ways.map((parts) => {
    let above = parentId;
    for (const { text, voice, tokens = [], meta } of parts) {
      const id = makeNodeId();
      nodes[above] = { ...nodes[above], collapsed: false, children: [...nodes[above].children, id] };
      nodes[id] = {
        id,
        parentId: above,
        children: [],
        text,
        tokens,
        source: voice === "you" ? "human" : "model",
        createdAt,
        ...(meta && { meta }),
      };
      above = id;
    }
    return above;
  });
  return { tree: { ...tree, nodes, activeNodeId: ends[0] ?? parentId }, ends };
}

/** The writer's characters join their turn if it is still open, and begin a new one if not. */
export function addYours(tree: LoomTree, at: number | null, text: string): LoomTree {
  const cut = at === null ? { tree, nodeId: tree.activeNodeId } : cutAt(tree, at);
  const node = cut.tree.nodes[cut.nodeId];
  if (node.source !== "human" || node.children.length || node.id === tree.rootId) {
    return grow(cut.tree, cut.nodeId, [[{ text, voice: "you" }]]).tree;
  }
  const longer = { ...node, text: node.text + text, tokens: [] };
  return { ...cut.tree, activeNodeId: node.id, nodes: { ...cut.tree.nodes, [node.id]: longer } };
}

/** Put another character in the place of one, and leave the rest of the poem as it is. */
export function swapOne(tree: LoomTree, at: number, ch: string): LoomTree {
  const { sung } = poemOf(tree);
  const parts: Part[] = [{ text: ch, voice: "you" }];
  for (const { ch: next, voice } of sung.slice(at + 1)) {
    const part = parts[parts.length - 1];
    if (part.voice === voice) part.text += next;
    else parts.push({ text: next, voice });
  }
  const cut = cutAt(tree, at);
  return grow(cut.tree, cut.nodeId, [parts]).tree;
}

/** Down from a turn, along what was sung last, to where that way ends. */
export function endOf(tree: LoomTree, nodeId: string): string {
  let node = tree.nodes[nodeId];
  for (const seen = new Set([nodeId]); ; seen.add(node.id)) {
    let next: LoomNode | null = null;
    for (const id of node.children) {
      const child = tree.nodes[id];
      if (child && !seen.has(id) && (!next || child.createdAt > next.createdAt)) next = child;
    }
    if (!next) return node.id;
    node = next;
  }
}

/** The ways the poem has gone from the place `at`, the present one included. */
export function waysFrom(tree: LoomTree, at: number): LoomNode[] {
  let end = 0;
  let last: LoomNode | null = null;
  for (const node of getLineage(tree, tree.activeNodeId)) {
    end += Array.from(node.text).length;
    if (end > at) break;
    if (end === at) last = node;
  }
  return last ? last.children.map((id) => tree.nodes[id]).filter((n) => n && n.text !== "") : [];
}

/** Undo the end of the poem: the writer's last character, or the whole of her last turn. */
export function takeBack(tree: LoomTree): LoomTree {
  let node = tree.nodes[tree.activeNodeId];
  while (node.text === "" && node.parentId) node = tree.nodes[node.parentId];
  const chars = Array.from(node.text);
  if (chars.length === 0) return tree;
  if (node.source !== "human" && node.parentId) return { ...tree, activeNodeId: node.parentId };
  const shorter = chars.slice(0, -1).join("");
  if (node.children.length) {
    // Something was sung after it. That stays as it is, and the poem goes back to before it.
    const { sung } = poemOf({ ...tree, activeNodeId: node.id });
    const cut = cutAt({ ...tree, activeNodeId: node.id }, sung.length - 1);
    return { ...cut.tree, activeNodeId: cut.nodeId };
  }
  if (shorter || !node.parentId) {
    return { ...tree, activeNodeId: node.id, nodes: { ...tree.nodes, [node.id]: { ...node, text: shorter, tokens: [] } } };
  }
  const { [node.id]: _gone, ...nodes } = tree.nodes;
  const parent = nodes[node.parentId];
  nodes[parent.id] = { ...parent, children: parent.children.filter((id) => id !== node.id) };
  return { ...tree, activeNodeId: parent.id, nodes };
}
