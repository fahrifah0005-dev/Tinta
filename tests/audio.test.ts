import { describe, expect, it } from "vitest";
import { analyse, downmix } from "../src/engine/audio/analysis";
import { renderDemoTrack } from "./helpers/synth";

const TOLERANCE = 0.03;

function match(detected: number[], truth: number[]) {
  const used = new Set<number>();
  let tp = 0;
  const errors: number[] = [];
  for (const t of truth) {
    let best = -1;
    let bestD = TOLERANCE;
    detected.forEach((d, i) => {
      const e = Math.abs(d - t);
      if (!used.has(i) && e <= bestD) { bestD = e; best = i; }
    });
    if (best >= 0) { used.add(best); tp++; errors.push(detected[best] - t); }
  }
  const precision = detected.length ? tp / detected.length : 0;
  const recall = truth.length ? tp / truth.length : 0;
  const f = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const meanErr = errors.reduce((a, v) => a + v, 0) / Math.max(1, errors.length);
  return { precision, recall, f, meanErrMs: meanErr * 1000 };
}

describe("onset detection on synthetic ground truth", () => {
  const sr = 44100;
  const track = renderDemoTrack(sr);
  const result = analyse(downmix([track.left, track.right]), sr);
  const kinds = ["kick", "snare", "hat"] as const;
  const report: Record<string, unknown> = {};
  kinds.forEach((kind, ki) => {
    const detected: number[] = [];
    for (let i = 0; i < result.onsetTime.length; i++) if (result.onsetKind[i] === ki) detected.push(result.onsetTime[i]);
    const m = match(detected, track.truth[kind]);
    report[kind] = { ...m, detected: detected.length, truth: track.truth[kind].length };
    it(`${kind} F-measure >= 0.85 within +-30 ms`, () => {
      expect(m.f).toBeGreaterThanOrEqual(0.85);
    });
  });
  it("prints report + tempo", () => {
    console.log("ONSET_REPORT " + JSON.stringify(report));
    console.log("TEMPO " + JSON.stringify({ bpm: result.bpm, offset: result.beatOffset, conf: result.beatConfidence }));
    expect(Math.abs(result.bpm - 100)).toBeLessThan(1.5);
  });
  it("beat grid phase within 30 ms of truth", () => {
    const period = 60 / result.bpm;
    const d = ((result.beatOffset - track.truth.beats[0]) % period + period) % period;
    const err = Math.min(d, period - d);
    console.log("BEAT_PHASE_ERR_MS " + (err * 1000).toFixed(1));
    expect(err).toBeLessThan(TOLERANCE);
  });
}, 120000);
