// Procedural demo track with KNOWN onset times (ground truth for accuracy tests).
// Pure DSP on Float32Array so it runs identically in the browser worker and in Node tests.
import { Rng } from "../../src/engine/core/rng";

export interface DemoTruth {
  kick: number[];
  snare: number[];
  hat: number[];
  bpm: number;
  beats: number[];
}

export interface DemoTrack {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
  truth: DemoTruth;
}

export const DEMO_BPM = 100;
export const DEMO_BARS = 40;
const STEPS_PER_BAR = 16;
const PEAK = 0.9;

// Section map, in bars: intro(0-3) verse(4-11) pre-chorus(12-15) chorus(16-23) verse(24-31) chorus(32-39)
type Section = "intro" | "verse" | "pre" | "chorus";
function sectionOf(bar: number): Section {
  if (bar < 4) return "intro";
  if (bar < 12) return "verse";
  if (bar < 16) return "pre";
  if (bar < 24) return "chorus";
  if (bar < 32) return "verse";
  return "chorus";
}

const CHORD_ROOTS = [55, 43.65, 65.41, 49];
const CHORDS = [
  [220, 261.63, 329.63],
  [174.61, 220, 261.63],
  [261.63, 329.63, 392],
  [196, 246.94, 293.66],
];

export function renderDemoTrack(sampleRate: number, seed = 7): DemoTrack {
  const beat = 60 / DEMO_BPM;
  const stepSec = beat / 4;
  const duration = DEMO_BARS * 4 * beat;
  const n = Math.floor(duration * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const rng = new Rng(seed);
  const truth: DemoTruth = { kick: [], snare: [], hat: [], bpm: DEMO_BPM, beats: [] };

  const add = (start: number, len: number, pan: number, gen: (t: number) => number): void => {
    const i0 = Math.floor(start * sampleRate);
    const count = Math.min(Math.floor(len * sampleRate), n - i0);
    const gl = Math.cos((pan + 1) * 0.25 * Math.PI);
    const gr = Math.sin((pan + 1) * 0.25 * Math.PI);
    for (let i = 0; i < count; i++) {
      const v = gen(i / sampleRate);
      left[i0 + i] += v * gl;
      right[i0 + i] += v * gr;
    }
  };

  const kick = (time: number, gain: number): void => {
    truth.kick.push(time);
    add(time, 0.4, 0, (t) => {
      const phase = 2 * Math.PI * (46 * t + (78 / 28) * (1 - Math.exp(-28 * t)));
      return Math.sin(phase) * Math.exp(-t * 8.5) * gain;
    });
  };

  const snare = (time: number, gain: number): void => {
    truth.snare.push(time);
    let lp = 0;
    add(time, 0.3, 0.05, (t) => {
      const noise = rng.next() * 2 - 1;
      lp += (noise - lp) * 0.55; // gentle low-pass keeps the noise body below the hat band
      const body = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t * 28) * 0.55;
      return (lp * Math.exp(-t * 17) * 0.9 + body) * gain;
    });
  };

  const hat = (time: number, gain: number, open: boolean): void => {
    truth.hat.push(time);
    let prev = 0;
    add(time, open ? 0.25 : 0.07, 0.25, (t) => {
      const noise = rng.next() * 2 - 1;
      const hp = noise - prev; // first difference = high-pass
      prev = noise;
      return hp * Math.exp(-t * (open ? 16 : 75)) * gain * 0.5;
    });
  };

  const bassNote = (time: number, freq: number, len: number, gain: number): void => {
    let phase = 0;
    add(time, len, 0, (t) => {
      phase += (2 * Math.PI * freq) / sampleRate;
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 2.2);
      return (Math.sin(phase) + 0.25 * Math.sin(phase * 2)) * env * gain;
    });
  };

  const pad = (time: number, freqs: number[], len: number, gain: number): void => {
    const phases = new Float64Array(freqs.length * 2);
    let lp = 0;
    add(time, len, 0, (t) => {
      let s = 0;
      for (let v = 0; v < freqs.length; v++) {
        for (let d = 0; d < 2; d++) {
          const idx = v * 2 + d;
          phases[idx] += (freqs[v] * (d === 0 ? 0.997 : 1.003)) / sampleRate;
          phases[idx] -= Math.floor(phases[idx]);
          s += phases[idx] * 2 - 1;
        }
      }
      lp += (s - lp) * 0.09;
      const env = Math.min(1, t / 0.5) * Math.min(1, (len - t) / 0.4);
      return lp * env * gain;
    });
  };

  const pluck = (time: number, freq: number, gain: number): void => {
    add(time, 0.45, -0.15, (t) => {
      const env = Math.exp(-t * 7) * Math.min(1, t / 0.004);
      return (Math.sin(2 * Math.PI * freq * t) + 0.3 * Math.sin(4 * Math.PI * freq * t)) * env * gain;
    });
  };

  for (let bar = 0; bar < DEMO_BARS; bar++) {
    const section = sectionOf(bar);
    const barStart = bar * 4 * beat;
    const chordIdx = bar % 4;
    const root = CHORD_ROOTS[chordIdx];
    const chord = CHORDS[chordIdx];
    for (let b = 0; b < 4; b++) truth.beats.push(barStart + b * beat);

    pad(barStart, chord, 4 * beat + 0.2, section === "chorus" ? 0.05 : 0.035);

    for (let step = 0; step < STEPS_PER_BAR; step++) {
      const time = barStart + step * stepSec;
      if (section !== "intro") {
        if (step === 0 || step === 8) kick(time, 0.95);
        if (section === "chorus" && (step === 10 || (step === 14 && bar % 2 === 1))) kick(time, 0.75);
        if (step === 4 || step === 12) snare(time, section === "chorus" ? 0.8 : 0.6);
        if (section === "pre" && bar % 4 >= 2 && step >= 8 && step % 2 === 0 && step !== 12) snare(time, 0.28 + step * 0.03);
        if (step % 4 === 2 || step === 0 || step === 8) bassNote(time, root, stepSec * 3.2, 0.5);
      }
      const hatDivision = section === "chorus" ? 1 : 2;
      if (step % hatDivision === 0) {
        const accent = step % 4 === 0 ? 1 : 0.62;
        hat(time, 0.35 * accent, section === "chorus" && step % 8 === 6);
      }
      if (section === "chorus" && step % 2 === 0) {
        const note = chord[(step / 2 + bar) % 3] * 2;
        pluck(time, note, 0.1);
      }
    }
  }

  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const norm = peak > 0 ? PEAK / peak : 1;
  for (let i = 0; i < n; i++) {
    left[i] *= norm;
    right[i] *= norm;
  }
  return { left, right, sampleRate, duration, truth };
}
