import React, { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Eye, GitBranch, Layers, Play, Sliders, Square } from "lucide-react";
import { fetchCone, probeNext, streamGenerate } from "../api";
import { UNKNOWN } from "../engine/daughter";
import { GLOSSES } from "../lang/gloss";
import {
  COPY_LANES,
  COPY_STEPS,
  copyLabel,
  type ConeNode,
  type ConeResponse,
  type ProbeResponse,
  type ReadingAid,
  type SamplerConfig,
  type TokenSpan,
} from "../types";
import { charCount, formatPct, formatTokenVisible, probAccentColor } from "../utils/tree";
import { Glyph, PoemText, sourceStyle } from "./PoemText";
import { GlossLine } from "./TokenHeatmapText";

interface ScopeViewProps {
  promptText: string;
  sampler: SamplerConfig;
  modelReady: boolean;
  aid: ReadingAid;
  onSamplerChange: (next: SamplerConfig) => void;
  onAdoptTextBranch: (text: string, tokens: TokenSpan[], copy: number) => void;
  onForkFromTokenId: (tokenId: number, tokenText: string) => void;
}

interface CollapsedForkNode {
  tokenId: number;
  text: string;
  prob: number;
  cumProb: number;
  children: CollapsedForkNode[];
}

interface SpectrumRow {
  id: number;
  text: string;
  prob: number;
  /** Part of `prob`, 0 to 1, that comes from copying. */
  copyShare: number;
  pruned: boolean;
}

/** Effective number of equally likely choices, 2^H. */
function effectiveChoices(entropy: number): { label: string; tone: "high" | "mid" | "low" } {
  const eff = Math.pow(2, Math.max(0, entropy));
  const label =
    eff < 1.05 ? "1 choice" : eff < 10 ? `~${eff.toFixed(1)} choices` : `~${Math.round(eff)} choices`;
  return { label, tone: eff < 2.2 ? "high" : eff < 10 ? "mid" : "low" };
}

/** Join up steps the model is nearly sure of, so every visible branch is a real choice. */
function collapseForkNode(node: ConeNode): CollapsedForkNode {
  let cur = node;
  let { text, prob, cumProb } = cur;
  while (cur.children.length === 1 && cur.children[0].prob >= 0.82) {
    cur = cur.children[0];
    text += cur.text;
    prob *= cur.prob;
    cumProb = cur.cumProb;
  }
  return { tokenId: node.tokenId, text, prob, cumProb, children: cur.children.map(collapseForkNode) };
}

/**
 * The odds a branch would be drawn from, worked out here so the dials respond at once.
 * It is exact: the vocabulary has only 384 characters, and the model reports all of them.
 */
function computeSpectrum(probe: ProbeResponse, { temperature, minP, copy }: SamplerConfig) {
  const c = probe.copyMass;
  const denom = 1 - c + copy * c;
  const p = probe.fresh.map((f, i) => ((1 - c) * f + copy * c * probe.copied[i]) / denom);
  p[UNKNOWN] = 0; // never written
  const top = Math.max(...p);
  // At temperature 0 the likeliest character always wins.
  const weights = p.map((x) => (temperature <= 0 ? Number(x === top) : Math.pow(x / top, 1 / temperature)));
  const kept = weights.map((w) => w > 0 && w >= minP);
  const total = weights.reduce((sum, w, i) => (kept[i] ? sum + w : sum), 0);

  let entropy = 0;
  let keptCount = 0;
  const rows: SpectrumRow[] = weights.map((w, id) => {
    const prob = w / total;
    if (kept[id]) {
      keptCount++;
      if (prob > 0) entropy -= prob * Math.log2(prob);
    }
    return {
      id,
      text: GLOSSES[id].char,
      prob,
      copyShare: p[id] > 0 ? (copy * c * probe.copied[id]) / denom / p[id] : 0,
      pruned: !kept[id],
    };
  });
  rows.sort((a, b) => b.prob - a.prob || p[b.id] - p[a.id]);
  const shown = rows.filter((r) => r.id !== UNKNOWN).slice(0, 8);
  const shownMass = shown.reduce((sum, r) => (r.pruned ? sum : sum + r.prob), 0);
  return {
    rows: shown,
    entropy,
    keptCount,
    other: Math.max(0, 1 - shownMass),
    copyMass: (copy * c) / denom,
  };
}

interface RaceLane {
  text: string;
  tokens: TokenSpan[];
}
const emptyLanes = (): RaceLane[] => COPY_LANES.map(() => ({ text: "", tokens: [] }));

type Card = "next" | "paths" | "view" | "compare";
const CARDS: { id: Card; label: string }[] = [
  { id: "next", label: "Next" },
  { id: "paths", label: "Paths" },
  { id: "view", label: "In view" },
  { id: "compare", label: "Compare" },
];

export const ScopeView: React.FC<ScopeViewProps> = ({
  promptText,
  sampler,
  modelReady,
  aid,
  onSamplerChange,
  onAdoptTextBranch,
  onForkFromTokenId,
}) => {
  const [probe, setProbe] = useState<ProbeResponse | null>(null);
  const [cone, setCone] = useState<ConeResponse | null>(null);
  const [coneDepth, setConeDepth] = useState(3);
  const [error, setError] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<Card>("next");
  const [lanes, setLanes] = useState<RaceLane[]>(emptyLanes);
  const [racing, setRacing] = useState(false);
  const raceAbortRef = useRef<AbortController | null>(null);

  const { startPoem, copy } = sampler;

  useEffect(() => {
    if (!modelReady) return;
    const ctrl = new AbortController();
    probeNext({ prompt: promptText, startPoem, signal: ctrl.signal }).then(
      (res) => {
        setProbe(res);
        setError(null);
      },
      (err: Error) => {
        if (err.name !== "AbortError") setError(err.message);
      },
    );
    return () => ctrl.abort();
  }, [promptText, startPoem, modelReady]);

  useEffect(() => {
    if (!modelReady) return;
    const ctrl = new AbortController();
    fetchCone({
      prompt: promptText,
      startPoem,
      depth: coneDepth,
      maxChildren: 3,
      topP: 0.85,
      copy,
      signal: ctrl.signal,
    }).then(setCone, (err: Error) => {
      if (err.name !== "AbortError") setError(err.message);
    });
    return () => ctrl.abort();
  }, [promptText, startPoem, modelReady, coneDepth, copy]);

  // Finished lanes continue one particular text; they are no use once it changes.
  useEffect(() => {
    setLanes(emptyLanes());
    return () => raceAbortRef.current?.abort();
  }, [promptText]);

  const spectrum = useMemo(() => (probe ? computeSpectrum(probe, sampler) : null), [probe, sampler]);
  const forks = useMemo(() => cone?.children.map(collapseForkNode) ?? [], [cone]);

  const runRace = async () => {
    if (!modelReady || racing) return;
    const ctrl = new AbortController();
    raceAbortRef.current = ctrl;
    setRacing(true);
    setLanes(emptyLanes());
    try {
      await streamGenerate(
        promptText,
        { ...sampler, maxTokens: Math.min(64, sampler.maxTokens) },
        (steps) => {
          if (ctrl.signal.aborted) return;
          setLanes((prev) => {
            const next = [...prev];
            for (const { branchIndex, span } of steps.flat()) {
              if (!span) continue;
              const lane = next[branchIndex];
              next[branchIndex] = { text: lane.text + span.text, tokens: [...lane.tokens, span] };
            }
            return next;
          });
        },
        { race: true, signal: ctrl.signal },
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError((err as Error).message);
    } finally {
      if (raceAbortRef.current === ctrl) raceAbortRef.current = null;
      setRacing(false);
    }
  };

  const total = charCount(promptText);
  const hidden = (id: Card) => (mobileTab !== id ? "scope-mob-hide" : "");

  const renderFork = (node: CollapsedForkNode, key: string): React.ReactNode => (
    <div key={key} className="cone-branch">
      <button
        className="cone-chip"
        onClick={() => onForkFromTokenId(node.tokenId, Array.from(node.text)[0])}
        title={`Odds ${formatPct(node.prob)}, whole path ${formatPct(node.cumProb)}. Click to branch from ${
          Array.from(node.text)[0]
        }.`}
      >
        <span
          className="cone-chip-bar"
          style={{
            width: `${Math.min(100, Math.max(4, node.prob * 100))}%`,
            backgroundColor: `color-mix(in srgb, ${probAccentColor(node.prob)} 18%, transparent)`,
          }}
        />
        <span className="cone-glyph" lang="zh-Hant">
          {Array.from(node.text).map((ch, i) => (
            <Glyph key={i} char={formatTokenVisible(ch)} aid={aid} />
          ))}
        </span>
        <span className="cone-pct" style={{ color: probAccentColor(node.prob) }}>
          {node.prob >= 0.01 ? `${Math.round(node.prob * 100)}%` : formatPct(node.prob)}
        </span>
      </button>
      {node.children.length > 0 && (
        <div className="cone-children">
          {node.children.map((child) => renderFork(child, `${key}-${child.tokenId}`))}
        </div>
      )}
    </div>
  );

  const waiting = error ?? (modelReady ? "Reading…" : "Waiting for the model…");
  const cue = spectrum && effectiveChoices(spectrum.entropy);
  const maxWeight = probe ? Math.max(...probe.view.weights) : 1;

  return (
    <div className="scope-shell">
      <div className="scope-context-bar">
        <Activity size={13} className="scope-accent" />
        <span className="scope-context-label">At cursor:</span>
        <span className="scope-context-tail" lang="zh-Hant">
          {promptText
            ? (total > 60 ? "…" : "") + Array.from(promptText).slice(-60).join("")
            : "(nothing yet)"}
        </span>
      </div>

      <div className="scope-mobile-tabs">
        {CARDS.map((c) => (
          <button
            key={c.id}
            className={`scope-mob-tab ${mobileTab === c.id ? "active" : ""}`}
            onClick={() => setMobileTab(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="scope-grid">
        <div className="scope-stack">
          <section className={`scope-card ${hidden("next")}`}>
            <div className="scope-card-head">
              <div className="scope-card-title">
                <Sliders size={14} />
                <span>Next Character</span>
                {cue && spectrum && (
                  <span
                    className={`scope-cue is-${cue.tone}`}
                    title={`Entropy ${spectrum.entropy.toFixed(1)} bits`}
                  >
                    {cue.label}
                  </span>
                )}
              </div>
              {spectrum && (
                <span className="scope-meta" title="Characters the dials below leave in the draw, out of 383">
                  {spectrum.keptCount} in the draw
                </span>
              )}
            </div>

            {spectrum ? (
              <div className="eq-list">
                {spectrum.rows.map((row) => (
                  <button
                    key={row.id}
                    className={`eq-row ${row.pruned ? "is-pruned" : ""}`}
                    onClick={() => onForkFromTokenId(row.id, row.text)}
                    title={
                      row.pruned
                        ? "Cut by the dials below. Click to branch from it anyway."
                        : `${Math.round(row.copyShare * 100)}% of these odds come from copying. Click to branch.`
                    }
                  >
                    {!row.pruned && (
                      <>
                        <span
                          className="eq-bar"
                          style={{
                            width: `${row.prob * 100}%`,
                            backgroundColor: `color-mix(in srgb, ${probAccentColor(row.prob)} 22%, transparent)`,
                          }}
                        />
                        <span
                          className="eq-bar eq-bar-copied"
                          style={{ width: `${row.prob * row.copyShare * 100}%` }}
                        />
                      </>
                    )}
                    <span className="wf-glyph" lang="zh-Hant">
                      {formatTokenVisible(row.text)}
                    </span>
                    <GlossLine char={row.text} />
                    <span className="wf-pct">
                      {row.pruned ? <span className="eq-pruned-tag">cut</span> : formatPct(row.prob)}
                    </span>
                  </button>
                ))}
                {spectrum.other > 0.0005 && (
                  <div className="eq-tail-note">
                    <span>All other characters</span>
                    <span>{formatPct(spectrum.other)}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="scope-placeholder">{waiting}</div>
            )}

            <div className="eq-controls">
              <div className="eq-dial">
                <div className="eq-dial-head">
                  <span>Temperature</span>
                  <span className="steer-val">{sampler.temperature.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  aria-label="Temperature"
                  min={0}
                  max={1.8}
                  step={0.05}
                  value={sampler.temperature}
                  onChange={(e) => onSamplerChange({ ...sampler, temperature: Number(e.target.value) })}
                />
              </div>
              <div className="eq-dial">
                <div className="eq-dial-head">
                  <span>Min-P cutoff</span>
                  <span className="steer-val">{sampler.minP.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  aria-label="Min-P cutoff"
                  min={0}
                  max={0.35}
                  step={0.01}
                  value={sampler.minP}
                  onChange={(e) => onSamplerChange({ ...sampler, minP: Number(e.target.value) })}
                />
              </div>
              <div className="eq-dial wide">
                <div className="eq-dial-head">
                  <span>Copying</span>
                  <span className="steer-val">{copyLabel(copy)}</span>
                </div>
                <input
                  type="range"
                  aria-label="Copying"
                  min={0}
                  max={COPY_STEPS.length - 1}
                  step={1}
                  value={Math.max(
                    0,
                    COPY_STEPS.findIndex((c) => c === copy),
                  )}
                  onChange={(e) => onSamplerChange({ ...sampler, copy: COPY_STEPS[Number(e.target.value)] })}
                />
              </div>
            </div>
          </section>

          <section className={`scope-card ${hidden("view")}`}>
            <div className="scope-card-head">
              <div className="scope-card-title">
                <Eye size={14} />
                <span>What It Can See</span>
              </div>
              {probe && spectrum && (
                <span className="scope-meta">
                  {probe.view.from > 0
                    ? `the last ${total - probe.view.from} of ${total} characters`
                    : `all ${total} character${total === 1 ? "" : "s"}`}
                  {" · "}
                  <span style={{ color: "var(--sig-copy)" }}>
                    copies {Math.round(spectrum.copyMass * 100)}% of the time
                  </span>
                </span>
              )}
            </div>
            {probe ? (
              <>
                <div className="view-text" lang="zh-Hant">
                  {probe.view.ids.map((id, i) => {
                    const weight = probe.view.weights[i];
                    const char = GLOSSES[id].char;
                    return (
                      <React.Fragment key={i}>
                        <span
                          className={probe.view.from + i < 0 ? "poem-mark" : ""}
                          style={
                            copy > 0 && weight / maxWeight > 0.04
                              ? sourceStyle((weight / maxWeight) ** 0.7)
                              : undefined
                          }
                          title={`${formatPct(copy > 0 ? weight : 0)} of the copying`}
                        >
                          <Glyph char={formatTokenVisible(char)} aid={aid} />
                        </span>
                        {char === "\n" && <br />}
                      </React.Fragment>
                    );
                  })}
                </div>
                <div className="scope-note">
                  {copy > 0
                    ? "The model often repeats a character it can see instead of choosing one afresh. Darker marks show where a copy would come from."
                    : "Copying is off, so every character is chosen afresh."}
                </div>
              </>
            ) : (
              <div className="scope-placeholder">{waiting}</div>
            )}
          </section>
        </div>

        <section className={`scope-card ${hidden("paths")}`}>
          <div className="scope-card-head">
            <div className="scope-card-title">
              <GitBranch size={14} />
              <span>Paths Ahead</span>
              <span className="scope-meta" title="The model's own odds. Temperature and min-p are not applied here.">
                before temperature
              </span>
            </div>
            <div className="seg-pills">
              {[2, 3, 4].map((d) => (
                <button
                  key={d}
                  className={`seg-pill ${coneDepth === d ? "active" : ""}`}
                  onClick={() => setConeDepth(d)}
                >
                  {d} steps
                </button>
              ))}
            </div>
          </div>
          <div className="cone-canvas">
            {forks.length > 0 ? (
              <div className="cone-root-list">{forks.map((f) => renderFork(f, String(f.tokenId)))}</div>
            ) : (
              <div className="scope-placeholder">{waiting}</div>
            )}
          </div>
        </section>
      </div>

      <section className={`scope-card race-card ${hidden("compare")}`}>
        <div className="scope-card-head">
          <div className="scope-card-title">
            <Layers size={14} />
            <span>Compare Copying</span>
          </div>
          {racing ? (
            <button className="btn-danger btn-sm" onClick={() => raceAbortRef.current?.abort()}>
              <Square size={12} /> Stop
            </button>
          ) : (
            <button className="btn-primary btn-sm" disabled={!modelReady} onClick={runRace}>
              <Play size={12} /> Write four versions
            </button>
          )}
        </div>
        <div className="race-grid">
          {lanes.map((lane, i) => (
            <div key={COPY_LANES[i]} className="race-lane">
              <div className="race-lane-head">
                <span className="race-lane-label">{copyLabel(COPY_LANES[i])}</span>
                {lane.text && !racing && (
                  <button
                    className="btn-secondary btn-xs"
                    onClick={() => onAdoptTextBranch(lane.text, lane.tokens, COPY_LANES[i])}
                  >
                    Use branch
                  </button>
                )}
              </div>
              <div className="race-lane-body" lang="zh-Hant">
                {lane.text ? (
                  <PoemText text={lane.text.replace(/^\n+/, "")} aid={aid} start={0} seenFrom={0} />
                ) : (
                  <span className="race-placeholder" lang="en">
                    {
                      [
                        "No copying at all.",
                        "A quarter of the trained odds of copying.",
                        "The model as it is.",
                        "Four times the odds of copying.",
                      ][i]
                    }
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
