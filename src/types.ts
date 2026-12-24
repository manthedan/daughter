export interface TopKOption {
  id: number;
  text: string;
  logprob: number;
  prob: number;
  /** Part of `prob`, 0 to 1, that came from copying a character already in view. */
  copyShare?: number;
  /** What `prob` would be if the model could not copy. */
  noCopyProb?: number;
}

/** One written character and what the model made of it. */
export interface TokenSpan {
  tokenId: number;
  text: string;
  logprob: number;
  prob: number;
  entropy: number;
  topK: TopKOption[];
  copyShare?: number;
  /** How likely the model was, at this point, to copy anything at all. */
  copyMass?: number;
  /** Where it would have been copied from: characters back, and share of `prob`. */
  sources?: { back: number; weight: number }[];
}

export type StopMode = "natural" | "fork" | "exact";

export interface SamplerConfig {
  n: number;
  maxTokens: number;
  /** In "natural": how many characters to write before the end of a line may end it all.
   *  With this set, the end of a poem ends it after two. */
  minTokens?: number;
  stopMode: StopMode;
  temperature: number;
  topP: number;
  minP: number;
  topK: number;
  repetitionPenalty: number;
  topLogprobs: number;
  /** Multiplies the odds of copying against writing afresh. 1 is as trained, 0 is never. */
  copy: number;
  seed: number | null;
  /** Put "~", the start-of-poem mark, in front of the text the model reads. */
  startPoem: boolean;
}

export interface LoomNode {
  id: string;
  parentId: string | null;
  children: string[];
  text: string;
  tokens: TokenSpan[];
  source: "human" | "model" | "fork";
  createdAt: number;
  bookmarked?: boolean;
  collapsed?: boolean;
  sampler?: Partial<SamplerConfig> | null;
  meta?: {
    finishReason?: string | null;
    modelId?: string;
    copy?: number;
    forcedToken?: string;
    streaming?: boolean;
  };
}

export interface LoomTree {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  rootId: string;
  activeNodeId: string;
  nodes: Record<string, LoomNode>;
  /** Goes up with every saved change, so that a tab notices what another one wrote. */
  rev?: number;
}

export interface TreeSummary {
  id: string;
  title: string;
  nodeCount: number;
  preview: string;
  createdAt: number;
  updatedAt: number;
}

export interface ModelStatus {
  status: "loading" | "ready" | "error";
  error: string | null;
  modelId: string;
  /** Where the weights came from, once loaded. */
  source: "local" | "cache" | "download" | null;
  loadedBytes: number;
  totalBytes: number;
}

export interface ProbeResponse {
  /** Odds of each vocabulary character if the model writes afresh. Sums to 1. */
  fresh: number[];
  /** Odds of each vocabulary character if the model copies. Sums to 1. */
  copied: number[];
  copyMass: number;
  view: ContextView;
}

/** The stretch of text the model can still see. */
export interface ContextView {
  /** Position of the first visible character in the writer's text; -1 is an added "~". */
  from: number;
  ids: number[];
  /** Share of the copying each visible character would get. Sums to 1. */
  weights: number[];
}

export interface HorizonItem extends TopKOption {
  continuation: string;
}

export interface HorizonResponse {
  elapsedMs: number;
  copy: number;
  copyMass: number;
  entropy: number;
  items: HorizonItem[];
}

export interface ConeNode {
  tokenId: number;
  text: string;
  prob: number;
  cumProb: number;
  copyShare: number;
  entropy: number | null;
  children: ConeNode[];
}

export interface ConeResponse {
  elapsedMs: number;
  copy: number;
  entropy: number;
  children: ConeNode[];
}

export interface StreamStepItem {
  branchIndex: number;
  /** Null when the branch stopped without writing anything more. */
  span: TokenSpan | null;
  finishReason: string | null;
}

export type ProjectionMode = "loom" | "map" | "scope";
export type LensMode = "clean" | "surprise" | "copy";
export type ThemeId =
  | "braun"
  | "paper"
  | "hypercard"
  | "blueprint"
  | "phosphor"
  | "nerv";

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  subtitle: string;
  kind: "light" | "dark";
  swatchBg: string;
  swatchAccent: string;
}

export const THEMES: ThemeMeta[] = [
  { id: "braun", name: "Braun", subtitle: "Hardware", kind: "light", swatchBg: "#d9d8d2", swatchAccent: "#e84a0c" },
  { id: "paper", name: "Paper", subtitle: "Letterpress", kind: "light", swatchBg: "#f8f4ec", swatchAccent: "#a8281c" },
  { id: "hypercard", name: "HyperCard", subtitle: "1-Bit Mac", kind: "light", swatchBg: "#ffffff", swatchAccent: "#000000" },
  { id: "blueprint", name: "Blueprint", subtitle: "Cyanotype", kind: "dark", swatchBg: "#081d38", swatchAccent: "#38d9ff" },
  { id: "phosphor", name: "Phosphor", subtitle: "Green CRT", kind: "dark", swatchBg: "#030604", swatchAccent: "#4dff94" },
  { id: "nerv", name: "NERV", subtitle: "MAGI HUD", kind: "dark", swatchBg: "#0a0c12", swatchAccent: "#ff3b30" },
];

/**
 * Temperature, minP and copy were chosen by trying some 380 settings on 15 openings, then the
 * best on 15 others, and by blind reading. The model tends to loop ("我也愛你。我也愛你。"):
 * less copying prevents most of that, and a high temperature with a floor under the unlikely
 * characters is livelier than a low one without making less sense.
 */
export const DEFAULT_SAMPLER: SamplerConfig = {
  n: 4,
  maxTokens: 48,
  stopMode: "natural",
  temperature: 1.15,
  topP: 1.0,
  minP: 0.05,
  topK: 0,
  repetitionPenalty: 1.0,
  topLogprobs: 10,
  copy: 0.25,
  seed: null,
  startPoem: true,
};

/** Stops on the copying dial. */
export const COPY_STEPS = [0, 0.25, 0.5, 1, 2, 4, 8] as const;

/** How much copying each lane of the comparison in Inspect allows. */
export const COPY_LANES = [0, 0.25, 1, 4] as const;

export function copyLabel(copy: number): string {
  if (copy === 0) return "Off";
  if (copy === 1) return "As trained";
  return `×${copy}`;
}

/** What to show above each character for people who do not read Chinese. */
export type ReadingAid = "none" | "pinyin" | "english";
export const READING_AIDS: { id: ReadingAid; label: string }[] = [
  { id: "none", label: "None" },
  { id: "pinyin", label: "Pinyin" },
  { id: "english", label: "English" },
];

/**
 * Where the character under the pointer was copied from: position in the whole text, and
 * how much of the character's odds came from there.
 */
export type CopyTrace = ReadonlyMap<number, number>;
