import React from "react";
import { ArrowRight, Compass, RefreshCw, X } from "lucide-react";
import { copyLabel, DEFAULT_SAMPLER, type HorizonItem, type HorizonResponse, type ReadingAid } from "../types";
import { formatPct, formatTokenVisible, probAccentColor } from "../utils/tree";
import { Glyph } from "./PoemText";
import { GlossLine } from "./TokenHeatmapText";

interface HorizonRailProps {
  horizon: HorizonResponse | null;
  loading: boolean;
  isGenerating: boolean;
  aid: ReadingAid;
  copy: number;
  panelWidth?: number;
  onRefresh: () => void;
  onHoverHorizon: (item: HorizonItem | null) => void;
  onAdoptHorizon: (item: HorizonItem) => void;
  onClose: () => void;
}

export const HorizonRail: React.FC<HorizonRailProps> = ({
  horizon,
  loading,
  isGenerating,
  aid,
  copy,
  panelWidth,
  onRefresh,
  onHoverHorizon,
  onAdoptHorizon,
  onClose,
}) => (
  <aside
    className="horizon-rail"
    style={panelWidth ? { width: panelWidth, minWidth: panelWidth } : undefined}
    onMouseLeave={() => onHoverHorizon(null)}
  >
    <div className="horizon-head">
      <div className="horizon-title">
        <Compass size={13} />
        <span>Lookahead</span>
        {copy !== DEFAULT_SAMPLER.copy && <span className="horizon-pass-tag">Copying {copyLabel(copy)}</span>}
      </div>
      <div className="horizon-head-btns">
        <button
          className="btn-ghost btn-xs"
          disabled={loading || isGenerating}
          onClick={onRefresh}
          title="Refresh likely continuations"
        >
          <RefreshCw size={12} className={loading ? "spin" : ""} />
        </button>
        <button className="btn-ghost btn-xs" onClick={onClose} title="Hide Lookahead (])">
          <X size={13} />
        </button>
      </div>
    </div>

    <div className="horizon-telemetry">
      {horizon ? (
        <>
          <span title="Entropy of the odds for the next character">
            Uncertainty {horizon.entropy.toFixed(1)} bits
          </span>
          <span title="How likely the next character is to be copied from the text rather than written afresh">
            · Copying {Math.round(horizon.copyMass * 100)}%
          </span>
        </>
      ) : (
        <span>{loading ? "Looking ahead…" : "Ready at cursor"}</span>
      )}
    </div>

    <div className="horizon-list">
      {!horizon || horizon.items.length === 0 ? (
        <div className="horizon-empty">The likeliest next characters will appear here.</div>
      ) : (
        horizon.items.map((item, idx) => (
          <button
            key={item.id}
            className="horizon-card"
            disabled={isGenerating}
            onMouseEnter={() => onHoverHorizon(item)}
            onMouseLeave={() => onHoverHorizon(null)}
            onClick={() => {
              onHoverHorizon(null);
              onAdoptHorizon(item);
            }}
            title="Hover to preview in the text · click to branch from this character"
          >
            <div
              className="horizon-prob-bar"
              style={{
                width: `${Math.min(100, Math.max(4, item.prob * 100))}%`,
                backgroundColor: `color-mix(in srgb, ${probAccentColor(item.prob)} 15%, transparent)`,
              }}
            />
            <div className="horizon-card-top">
              <span className="horizon-idx">{idx + 1}</span>
              <code className="horizon-hinge">{formatTokenVisible(item.text)}</code>
              <GlossLine char={item.text} />
              <span className="horizon-metrics">
                <span style={{ color: probAccentColor(item.prob) }}>{formatPct(item.prob)}</span>
              </span>
            </div>
            <div className="horizon-preview">
              {Array.from((item.text + item.continuation).replace(/^\n+/, "")).map((ch, i) => (
                <span key={i} className={i === 0 ? "horizon-preview-first" : "horizon-preview-rest"}>
                  <Glyph char={ch} aid={aid} />
                </span>
              ))}
            </div>
            <span className="horizon-adopt-hint">
              Branch <ArrowRight size={10} />
            </span>
          </button>
        ))
      )}
    </div>

    <div className="horizon-foot">
      <span className="hover-only">Hover to preview in text · click to branch</span>
      <span className="touch-only">Tap a continuation to branch from here</span>
    </div>
  </aside>
);
