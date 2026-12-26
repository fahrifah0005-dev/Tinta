// Offline audio analysis (runs in a Web Worker, or directly in tests).
// Output is everything the visual director needs, indexed by time, so visuals can look AHEAD.
export const BAND_COUNT = 5;
export const BAND_EDGES_HZ = [20, 60, 250, 500, 4000, 16000];
export const ONSET_KINDS = ["kick", "snare", "hat"] as const;
export type OnsetKind = 0 | 1 | 2;

const FFT_SIZE = 2048;
const HOP = 512;
const LOG_GAIN = 500;
const FLUX_RANGES_HZ: [number, number][] = [
  [30, 150], // kick: low-frequency transient
  [1500, 6000], // snare: mid band + noise
  [7000, 16000], // hat: top band
];
const MIN_SEPARATION_SEC = [0.11, 0.11, 0.04];
const THRESHOLD_WINDOW_SEC = 0.6;
const THRESHOLD_STD_MULT = [1.5, 1.5, 0.9];
/** A low-frequency onset only counts as a kick if its energy has decayed below this fraction ~90 ms later (bass notes sustain). */
const KICK_DECAY_MAX_RATIO = 0.58;
const KICK_DECAY_SEC = 0.09;
const THRESHOLD_FLOOR = 0.1;
const LOCAL_MAX_FRAMES = 3;
const DB_FLOOR_PERCENTILE = 0.05;
const DB_CEIL_PERCENTILE = 0.98;
/** Fraction of the FFT window by which the flux peak trails the true transient (calibrated by tests). */
export const ONSET_LATENCY_WINDOW_FRACTION = 0.6;
const TEMPO_MIN_BPM = 62;
const TEMPO_MAX_BPM = 178;
const TEMPO_PRIOR_BPM = 112;
const NOVELTY_SPAN_SEC = 3;
const INTENSITY_SPAN_SEC = 5;

export interface AnalysisResult {
  duration: number;
  hopSec: number;
  frames: number;
  /** frames x BAND_COUNT, 0..1, normalised in the dB domain (adaptive gain). */
  bands: Float32Array;
  /** Sorted onset times (s), strengths 0..1, kinds 0=kick 1=snare 2=hat. */
  onsetTime: Float32Array;
  onsetStrength: Float32Array;
  onsetKind: Uint8Array;
  bpm: number;
  /** Time of a beat on the grid (s); beats occur at beatOffset + k * 60 / bpm. */
  beatOffset: number;
  beatConfidence: number;
  /** 0..1 section-change novelty and slow loudness intensity per frame. */
  novelty: Float32Array;
  intensity: Float32Array;
}

class FFT {
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly rev: Uint32Array;
  constructor(private readonly n: number) {
    this.cos = new Float32Array(n / 2);
    this.sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  transform(re: Float32Array, im: Float32Array): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        const tr = re[i];
        re[i] = re[j];
        re[j] = tr;
        const ti = im[i];
        im[i] = im[j];
        im[j] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step];
          const wi = this.sin[k * step];
          const a = start + k;
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
  }
}

/** Frame index (may be fractional) -> time of the transient that most likely caused a flux peak there. */
function frameToTime(frame: number, hopSec: number): number {
  const windowSec = (FFT_SIZE / HOP) * hopSec;
  return frame * hopSec + ONSET_LATENCY_WINDOW_FRACTION * windowSec;
}

function percentile(values: Float32Array, p: number): number {
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
}

export function downmix(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length;
  return out;
}

export function analyse(mono: Float32Array, sampleRate: number): AnalysisResult {
  const frames = Math.max(1, Math.floor((mono.length - FFT_SIZE) / HOP));
  const hopSec = HOP / sampleRate;
  const fft = new FFT(FFT_SIZE);
  const window = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const binHz = sampleRate / FFT_SIZE;
  const half = FFT_SIZE / 2;
  const prevLog = new Float32Array(half);
  const curLog = new Float32Array(half);

  const bandBins = BAND_EDGES_HZ.slice(0, BAND_COUNT).map((lo, i) => [
    Math.max(1, Math.floor(lo / binHz)),
    Math.min(half - 1, Math.ceil(BAND_EDGES_HZ[i + 1] / binHz)),
  ]);
  const fluxBins = FLUX_RANGES_HZ.map(([lo, hi]) => [Math.max(1, Math.floor(lo / binHz)), Math.min(half - 1, Math.ceil(hi / binHz))]);

  const bandDb = new Float32Array(frames * BAND_COUNT);
  const flux = ONSET_KINDS.map(() => new Float32Array(frames));
  const lowPower = new Float32Array(frames);

  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = mono[off + i] * window[i];
      im[i] = 0;
    }
    fft.transform(re, im);
    for (let k = 0; k < half; k++) {
      const mag = Math.hypot(re[k], im[k]) / (FFT_SIZE / 4);
      curLog[k] = Math.log1p(mag * LOG_GAIN);
    }
    for (let b = 0; b < BAND_COUNT; b++) {
      let power = 0;
      const [lo, hi] = bandBins[b];
      for (let k = lo; k <= hi; k++) {
        const m = Math.expm1(curLog[k]) / LOG_GAIN;
        power += m * m;
      }
      if (b === 1) lowPower[f] = power;
      bandDb[f * BAND_COUNT + b] = 10 * Math.log10(power / (hi - lo + 1) + 1e-12);
    }
    if (f > 0) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        const [lo, hi] = fluxBins[c];
        for (let k = lo; k <= hi; k++) {
          const d = curLog[k] - prevLog[k];
          if (d > 0) sum += d;
        }
        flux[c][f] = sum;
      }
    }
    prevLog.set(curLog);
  }

  const bands = normaliseBands(bandDb, frames);
  const onsets = pickOnsets(flux, lowPower, frames, hopSec);
  const envelope = onsetEnvelope(flux, frames);
  const tempo = estimateTempo(envelope, hopSec);
  const { novelty, intensity } = sectionFeatures(bands, frames, hopSec);

  return {
    duration: mono.length / sampleRate,
    hopSec,
    frames,
    bands,
    onsetTime: onsets.time,
    onsetStrength: onsets.strength,
    onsetKind: onsets.kind,
    bpm: tempo.bpm,
    beatOffset: tempo.offset,
    beatConfidence: tempo.confidence,
    novelty,
    intensity,
  };
}

/** dB per band -> 0..1 using song-wide percentiles (adaptive gain: quiet and loud songs both fill the range). */
function normaliseBands(db: Float32Array, frames: number): Float32Array {
  const out = new Float32Array(db.length);
  const column = new Float32Array(frames);
  for (let b = 0; b < BAND_COUNT; b++) {
    for (let f = 0; f < frames; f++) column[f] = db[f * BAND_COUNT + b];
    const lo = percentile(column, DB_FLOOR_PERCENTILE);
    const hi = Math.max(percentile(column, DB_CEIL_PERCENTILE), lo + 6);
    for (let f = 0; f < frames; f++) {
      const v = (column[f] - lo) / (hi - lo);
      out[f * BAND_COUNT + b] = v < 0 ? 0 : v > 1 ? 1 : v;
    }
  }
  return out;
}

function pickOnsets(flux: Float32Array[], lowPower: Float32Array, frames: number, hopSec: number) {
  const decayFrames = Math.max(2, Math.round(KICK_DECAY_SEC / hopSec));
  const win = Math.max(2, Math.round(THRESHOLD_WINDOW_SEC / hopSec));
  const times: number[] = [];
  const strengths: number[] = [];
  const kinds: number[] = [];
  for (let c = 0; c < 3; c++) {
    const x = flux[c];
    const scale = Math.max(1e-6, percentile(x, 0.995));
    const prefix = new Float64Array(frames + 1);
    const prefix2 = new Float64Array(frames + 1);
    for (let f = 0; f < frames; f++) {
      const v = x[f] / scale;
      prefix[f + 1] = prefix[f] + v;
      prefix2[f + 1] = prefix2[f] + v * v;
    }
    const minSep = Math.max(1, Math.round(MIN_SEPARATION_SEC[c] / hopSec));
    let last = -minSep;
    for (let f = 1; f < frames - 1; f++) {
      const v = x[f] / scale;
      const a = Math.max(0, f - win);
      const b = Math.min(frames, f + win + 1);
      const mean = (prefix[b] - prefix[a]) / (b - a);
      const variance = Math.max(0, (prefix2[b] - prefix2[a]) / (b - a) - mean * mean);
      const thr = mean + THRESHOLD_STD_MULT[c] * Math.sqrt(variance) + THRESHOLD_FLOOR;
      if (v < thr) continue;
      let isMax = true;
      for (let d = -LOCAL_MAX_FRAMES; d <= LOCAL_MAX_FRAMES && isMax; d++) {
        const g = f + d;
        if (g >= 0 && g < frames && x[g] / scale > v) isMax = false;
      }
      if (!isMax || f - last < minSep) continue;
      if (c === 0 && f + decayFrames < frames) {
        const peak = Math.max(lowPower[f], lowPower[f + 1], lowPower[f + 2], lowPower[f + 3]);
        if (lowPower[f + decayFrames] / (peak + 1e-12) > KICK_DECAY_MAX_RATIO) continue;
      }
      last = f;
      // Hann-weighted STFT: flux peaks when the transient is ~half a window past the frame start.
      times.push(frameToTime(f, hopSec));
      strengths.push(Math.min(1, (v - thr) / 0.6 + 0.35));
      kinds.push(c);
    }
  }
  const order = times.map((_, i) => i).sort((a, b) => times[a] - times[b]);
  return {
    time: Float32Array.from(order.map((i) => times[i])),
    strength: Float32Array.from(order.map((i) => strengths[i])),
    kind: Uint8Array.from(order.map((i) => kinds[i])),
  };
}

function onsetEnvelope(flux: Float32Array[], frames: number): Float32Array {
  const weights = [1, 0.8, 0.25];
  const env = new Float32Array(frames);
  for (let c = 0; c < 3; c++) {
    const scale = Math.max(1e-6, percentile(flux[c], 0.995));
    for (let f = 0; f < frames; f++) env[f] += (weights[c] * flux[c][f]) / scale;
  }
  return env;
}

function estimateTempo(env: Float32Array, hopSec: number): { bpm: number; offset: number; confidence: number } {
  const n = env.length;
  const mean = env.reduce((a, v) => a + v, 0) / n;
  const x = Float32Array.from(env, (v) => Math.max(0, v - mean));
  const minLag = Math.floor(60 / TEMPO_MAX_BPM / hopSec);
  const maxLag = Math.ceil(60 / TEMPO_MIN_BPM / hopSec);
  let bestLag = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let acf = 0;
    for (let i = lag; i < n; i++) acf += x[i] * x[i - lag];
    const bpm = 60 / (lag * hopSec);
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / TEMPO_PRIOR_BPM) / 0.6, 2));
    const score = (acf / (n - lag)) * prior;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  // Fine search over period and phase with a comb filter on the whole song.
  const sample = (pos: number): number => {
    const i = Math.floor(pos);
    if (i < 0 || i + 1 >= n) return 0;
    const fr = pos - i;
    return x[i] * (1 - fr) + x[i + 1] * fr;
  };
  let bestPeriod = bestLag;
  let bestPhase = 0;
  let bestComb = -Infinity;
  let totalComb = 0;
  let combCount = 0;
  for (let p = bestLag * 0.96; p <= bestLag * 1.04; p += 0.03) {
    for (let phase = 0; phase < p; phase += 0.5) {
      let s = 0;
      for (let pos = phase; pos < n - 1; pos += p) s += sample(pos);
      s /= Math.max(1, Math.floor((n - phase) / p));
      totalComb += s;
      combCount++;
      if (s > bestComb) {
        bestComb = s;
        bestPeriod = p;
        bestPhase = phase;
      }
    }
  }
  const avgComb = totalComb / Math.max(1, combCount);
  const confidence = bestComb > 0 ? Math.min(1, (bestComb - avgComb) / bestComb) : 0;
  const offset = frameToTime(bestPhase, hopSec);
  return { bpm: 60 / (bestPeriod * hopSec), offset, confidence };
}

function sectionFeatures(bands: Float32Array, frames: number, hopSec: number) {
  const span = Math.max(1, Math.round(NOVELTY_SPAN_SEC / hopSec));
  const prefix = new Float64Array((frames + 1) * BAND_COUNT);
  for (let f = 0; f < frames; f++) {
    for (let b = 0; b < BAND_COUNT; b++) prefix[(f + 1) * BAND_COUNT + b] = prefix[f * BAND_COUNT + b] + bands[f * BAND_COUNT + b];
  }
  const meanOver = (a: number, b: number, band: number): number => {
    const lo = Math.max(0, Math.min(frames, a));
    const hi = Math.max(0, Math.min(frames, b));
    return hi > lo ? (prefix[hi * BAND_COUNT + band] - prefix[lo * BAND_COUNT + band]) / (hi - lo) : 0;
  };
  const novelty = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let d = 0;
    for (let b = 0; b < BAND_COUNT; b++) {
      const diff = meanOver(f, f + span, b) - meanOver(f - span, f, b);
      d += diff * diff;
    }
    novelty[f] = Math.sqrt(d);
  }
  const nScale = Math.max(1e-6, percentile(novelty, 0.95));
  for (let f = 0; f < frames; f++) novelty[f] = Math.min(1, novelty[f] / nScale);

  const iSpan = Math.max(1, Math.round(INTENSITY_SPAN_SEC / hopSec));
  const intensity = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let v = 0;
    for (let b = 0; b < BAND_COUNT; b++) v += meanOver(f - iSpan, f + iSpan, b);
    intensity[f] = v / BAND_COUNT;
  }
  const lo = percentile(intensity, 0.05);
  const hi = Math.max(percentile(intensity, 0.95), lo + 1e-3);
  for (let f = 0; f < frames; f++) intensity[f] = Math.min(1, Math.max(0, (intensity[f] - lo) / (hi - lo)));
  return { novelty, intensity };
}
