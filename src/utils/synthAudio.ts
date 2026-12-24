/**
 * Optional subtle Web Audio tactile synth engine (Teenage Engineering / Braun inspired).
 * Zero external assets; muted by default until user enables the ♪ toggle.
 */

class TactileSynth {
  private ctx: AudioContext | null = null;
  public enabled = false;

  private ensureCtx(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx && typeof window !== "undefined") {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(freq: number, duration: number, gainPeak: number, type: OscillatorType = "sine", delay = 0) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /** Soft pentatonic pluck pitched by sibling index (←/→). */
  playSiblingFlip(index: number) {
    const scale = [392.0, 440.0, 493.88, 587.33, 659.25, 783.99, 880.0, 987.77];
    const freq = scale[Math.abs(index) % scale.length];
    this.tone(freq, 0.09, 0.032, "triangle");
  }

  /** Subtle detented click moving up/down in time (↑/↓). */
  playTimeStep(direction: "up" | "down") {
    this.tone(direction === "down" ? 520 : 410, 0.055, 0.024, "sine");
  }

  /** Crisp hardware relay click switching synth projections (LOOM / MAP / SCOPE). */
  playModeSwitch() {
    this.tone(680, 0.035, 0.022, "triangle");
    this.tone(1020, 0.03, 0.014, "sine", 0.015);
  }

  /** Bright snap when adopting a Horizon corridor or executing Token Surgery. */
  playForkSnap() {
    this.tone(523.25, 0.08, 0.028, "triangle");
    this.tone(783.99, 0.12, 0.026, "sine", 0.035);
  }

  /** Gentle harmonic shimmer when a sprout finishes. */
  playSproutDone() {
    this.tone(440, 0.16, 0.018, "sine", 0);
    this.tone(554.37, 0.18, 0.016, "sine", 0.04);
    this.tone(659.25, 0.22, 0.016, "sine", 0.08);
  }
}

export const synthAudio = new TactileSynth();
