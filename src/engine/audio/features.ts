// Turns the offline analysis into smooth, allocation-free control signals for the ink director.
// Onsets are emitted LEAD seconds early so a drop launched now lands on the beat.
import type { AnalysisResult } from "./analysis";
import { BAND_COUNT } from "./analysis";

const BAND_ATTACK_SEC = 0.035;
const BAND_RELEASE_SEC = 0.42;
const SLOW_SEC = 1.4;
const EVENT_CAPACITY = 64;
const STALE_EVENT_SEC = 0.12;
const IDLE_BREATH_HZ = 0.11;

export class FeatureTracker {
  /** Smoothed band energies 0..1: sub, bass, lowmid, mid, presence. */
  readonly bands = new Float32Array(BAND_COUNT);
  /** Pending events (cleared by the consumer each frame). */
  readonly eventKind = new Uint8Array(EVENT_CAPACITY);
  readonly eventStrength = new Float32Array(EVENT_CAPACITY);
  readonly eventTime = new Float32Array(EVENT_CAPACITY);
  eventCount = 0;
  beatPhase = 0;
  /** 0..1 smooth "breathing" oscillator locked to beat phase (or a free-running clock when idle). */
  breath = 0.5;
  novelty = 0;
  intensity = 0.35;
  bpm = 0;
  hasAnalysis = false;

  private analysis: AnalysisResult | null = null;
  private pointer = 0;
  private lastTime = -1;
  private idleClock = 0;

  reset(analysis: AnalysisResult | null): void {
    this.analysis = analysis;
    this.hasAnalysis = analysis !== null;
    this.bands.fill(0);
    this.eventCount = 0;
    this.pointer = 0;
    this.lastTime = -1;
    this.bpm = analysis?.bpm ?? 0;
  }

  /** Reposition the onset pointer (after a seek). */
  private seekPointer(time: number): void {
    const a = this.analysis;
    if (!a) return;
    let lo = 0;
    let hi = a.onsetTime.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a.onsetTime[mid] < time) lo = mid + 1;
      else hi = mid;
    }
    this.pointer = lo;
  }

  update(time: number, dt: number, playing: boolean, leadSec: number, sensitivity: number): void {
    this.idleClock += dt;
    const a = this.analysis;
    if (!a || !playing) {
      // Idle: bands relax, breath free-runs so the canvas keeps a slow pulse.
      const k = 1 - Math.exp(-dt / BAND_RELEASE_SEC);
      for (let b = 0; b < BAND_COUNT; b++) this.bands[b] += (0.0 - this.bands[b]) * k;
      this.breath = 0.5 - 0.5 * Math.cos(2 * Math.PI * IDLE_BREATH_HZ * this.idleClock);
      if (a && !playing) this.lastTime = -1;
      return;
    }

    if (this.lastTime < 0 || Math.abs(time - this.lastTime) > 0.5) this.seekPointer(time);
    this.lastTime = time;

    const pos = Math.min(a.frames - 1, Math.max(0, time / a.hopSec));
    const i0 = Math.floor(pos);
    const i1 = Math.min(a.frames - 1, i0 + 1);
    const frac = pos - i0;
    const kAttack = 1 - Math.exp(-dt / BAND_ATTACK_SEC);
    const kRelease = 1 - Math.exp(-dt / BAND_RELEASE_SEC);
    for (let b = 0; b < BAND_COUNT; b++) {
      const raw = a.bands[i0 * BAND_COUNT + b] * (1 - frac) + a.bands[i1 * BAND_COUNT + b] * frac;
      const target = Math.min(1, raw * sensitivity);
      this.bands[b] += (target - this.bands[b]) * (target > this.bands[b] ? kAttack : kRelease);
    }
    const kSlow = 1 - Math.exp(-dt / SLOW_SEC);
    this.novelty += (a.novelty[i0] - this.novelty) * kSlow * 2.5;
    this.intensity += (a.intensity[i0] - this.intensity) * kSlow;

    const period = 60 / a.bpm;
    const phase = (time - a.beatOffset) / period;
    this.beatPhase = phase - Math.floor(phase);
    this.breath = 0.5 - 0.5 * Math.cos(2 * Math.PI * this.beatPhase);

    const horizon = time + leadSec;
    while (this.pointer < a.onsetTime.length && a.onsetTime[this.pointer] <= horizon) {
      const t = a.onsetTime[this.pointer];
      if (t > time - STALE_EVENT_SEC && this.eventCount < EVENT_CAPACITY) {
        this.eventKind[this.eventCount] = a.onsetKind[this.pointer];
        this.eventStrength[this.eventCount] = a.onsetStrength[this.pointer];
        this.eventTime[this.eventCount] = t;
        this.eventCount++;
      }
      this.pointer++;
    }
  }
}
