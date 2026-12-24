import React, { useState } from "react";
import { ChevronDown, ChevronUp, GitBranch, Sliders, Square } from "lucide-react";
import { COPY_STEPS, copyLabel, DEFAULT_SAMPLER, type SamplerConfig, type StopMode } from "../types";
import { modKey } from "../utils/platform";

const STOP_MODES: { id: StopMode; label: string; title: string }[] = [
  {
    id: "natural",
    label: "Natural",
    title: "Finish at the end of a poem, line or sentence near this length",
  },
  { id: "fork", label: "Choice", title: "Pause right before an uncertain choice, so you can make it" },
  { id: "exact", label: "Exact", title: "Write exactly this many characters" },
];

interface SamplerBarProps {
  sampler: SamplerConfig;
  isGenerating: boolean;
  modelReady: boolean;
  modelFailed: boolean;
  onChange: (next: SamplerConfig) => void;
  onSprout: () => void;
  /** The part shown already has branches, so these will join them. */
  hasBranches: boolean;
  onStop: () => void;
}

const { temperature, minP, copy } = DEFAULT_SAMPLER;
const PRESETS: { name: string; title: string; patch: Partial<SamplerConfig> }[] = [
  {
    name: "Default",
    title: `Varied, with few loops (temperature ${temperature}, Min-P ${minP}, copying ${copyLabel(copy)})`,
    patch: { temperature, minP, copy, repetitionPenalty: 1 },
  },
  {
    name: "Steady",
    title: "Keeps to likelier characters: more sense, fewer surprises (temperature 1, Min-P 0.07, copying ×0.25)",
    patch: { temperature: 1, minP: 0.07, copy: 0.25, repetitionPenalty: 1 },
  },
  {
    name: "Adventurous",
    title: "Reaches for rarer characters (temperature 1.3, Min-P 0.05, copying ×0.5)",
    patch: { temperature: 1.3, minP: 0.05, copy: 0.5, repetitionPenalty: 1 },
  },
  {
    name: "Refrain",
    title: "Copies more, so phrases come back (temperature 1.15, Min-P 0.05, copying ×2)",
    patch: { temperature: 1.15, minP: 0.05, copy: 2, repetitionPenalty: 1 },
  },
  {
    name: "OpenAI",
    title: "The settings of OpenAI's sampler page (temperature 0.85, no cutoff, copying as trained)",
    patch: { temperature: 0.85, minP: 0, copy: 1, repetitionPenalty: 1 },
  },
  {
    name: "Pure",
    title: "The model's own odds, untouched (temperature 1, no cutoff, copying as trained)",
    patch: { temperature: 1, minP: 0, copy: 1, repetitionPenalty: 1 },
  },
];

export const writeLabel = (n: number, more = false) =>
  more ? `Write ${n} more` : `Write ${n} ${n === 1 ? "branch" : "branches"}`;

const Range: React.FC<{
  label: string;
  title?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  shown?: string;
  className?: string;
  dial?: string;
  onChange: (value: number) => void;
}> = ({ label, title, min, max, step, value, shown, className = "", dial, onChange }) => (
  <div className={`sampler-field ${className}`}>
    <label title={title}>{label}</label>
    <input
      type="range"
      aria-label={label}
      data-dial={dial}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    />
    <span className="sampler-val">{shown ?? value}</span>
  </div>
);

export const SamplerBar: React.FC<SamplerBarProps> = ({
  sampler,
  isGenerating,
  modelReady,
  modelFailed,
  onChange,
  onSprout,
  hasBranches,
  onStop,
}) => {
  const [expanded, setExpanded] = useState(false);
  const set = (patch: Partial<SamplerConfig>) => onChange({ ...sampler, ...patch });
  const copyStep = Math.max(
    0,
    COPY_STEPS.findIndex((c) => c === sampler.copy),
  );

  const fields = (className: string) => (
    <>
      <Range
        label="Branches"
        min={1}
        max={8}
        step={1}
        value={sampler.n}
        className={className}
        onChange={(n) => set({ n })}
      />
      <Range
        label="Length"
        title="Characters per branch, at most"
        min={8}
        max={256}
        step={8}
        value={sampler.maxTokens}
        shown={`${sampler.maxTokens} chars`}
        className={className}
        onChange={(maxTokens) => set({ maxTokens })}
      />
      <div className={`sampler-field ${className}`}>
        <label title="How each branch decides where to pause">Stop</label>
        <div className="seg-pills">
          {STOP_MODES.map((m) => (
            <button
              key={m.id}
              className={`seg-pill ${sampler.stopMode === m.id ? "active" : ""}`}
              onClick={() => set({ stopMode: m.id })}
              title={m.title}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <Range
        label="Temperature"
        title="Low: the likeliest characters. High: more surprising ones"
        min={0}
        max={1.8}
        step={0.05}
        value={sampler.temperature}
        shown={sampler.temperature.toFixed(2)}
        className={className}
        onChange={(temperature) => set({ temperature })}
      />
      <Range
        label="Copying"
        title="How readily the model repeats characters already in the text, against its training"
        min={0}
        max={COPY_STEPS.length - 1}
        step={1}
        value={copyStep}
        shown={copyLabel(sampler.copy)}
        className={`is-copy ${className}`}
        onChange={(i) => set({ copy: COPY_STEPS[i] })}
      />
    </>
  );

  return (
    <div className="sampler-bar">
      <div className="sampler-compact">
        {isGenerating ? (
          <button className="btn-danger btn-sm" onClick={onStop}>
            <Square size={12} /> Stop <kbd>Esc</kbd>
          </button>
        ) : (
          <button
            className="btn-primary btn-sm"
            disabled={!modelReady}
            onClick={onSprout}
            title={modelReady ? `Several ways the poem could go on from here (${modKey("↵")})` : modelFailed ? "The model did not load" : "The model is still loading"}
          >
            <GitBranch size={13} /> {modelReady ? writeLabel(sampler.n, hasBranches) : modelFailed ? "No model" : "Loading…"}{" "}
            {modelReady && <kbd>{modKey("↵")}</kbd>}
          </button>
        )}

        <div className="transport-sep sampler-desktop-only" />

        <div className="sampler-mobile-summary">
          <span>≤ {sampler.maxTokens} chars</span>
          {sampler.temperature !== DEFAULT_SAMPLER.temperature && (
            <>
              <span>·</span>
              <span>T {sampler.temperature.toFixed(2)}</span>
            </>
          )}
          {sampler.copy !== DEFAULT_SAMPLER.copy && (
            <>
              <span>·</span>
              <span>Copying {copyLabel(sampler.copy)}</span>
            </>
          )}
        </div>

        {fields("sampler-desktop-only")}

        <button className="btn-ghost btn-xs sampler-more-btn" onClick={() => setExpanded((v) => !v)}>
          <Sliders size={13} />
          <span>Settings</span>
          {expanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
      </div>

      {expanded && (
        <div className="sampler-advanced">
          <div className="sampler-mobile-sliders">{fields("")}</div>

          <div className="sampler-presets">
            <span className="presets-label">Presets:</span>
            {PRESETS.map((p) => (
              <button key={p.name} className="preset-chip" title={p.title} onClick={() => set(p.patch)}>
                {p.name}
              </button>
            ))}
          </div>

          <div className="sampler-adv-grid">
            <div className="sampler-field">
              <label title="Drop characters less likely than this fraction of the likeliest one. 0 keeps them all.">
                Min-P
              </label>
              <input
                type="number"
                min={0}
                max={0.5}
                step={0.01}
                value={sampler.minP}
                onChange={(e) => set({ minP: Math.min(0.5, Math.max(0, Number(e.target.value))) })}
              />
            </div>
            <div className="sampler-field">
              <label title="The same seed, text and settings write the same branches. With the OpenAI preset, they are those of OpenAI's sampler page.">
                Seed
              </label>
              <input
                type="number"
                min={0}
                max={4294967295}
                placeholder="random"
                value={sampler.seed ?? ""}
                onChange={(e) =>
                  set({
                    seed:
                      e.target.value === ""
                        ? null
                        : Math.min(4294967295, Math.max(0, Math.floor(Number(e.target.value)))),
                  })
                }
              />
            </div>
            <label className="sampler-check" title="The model saw “~” before every poem it learned from">
              <input
                type="checkbox"
                checked={sampler.startPoem}
                onChange={(e) => set({ startPoem: e.target.checked })}
              />
              Read the text as the start of a poem (~)
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
