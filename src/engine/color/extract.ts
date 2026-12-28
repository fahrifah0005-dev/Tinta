// Dominant-colour extraction in OKLab (k-means++ on a ~64x64 downsample).
// Score = area^AREA_EXPONENT x (chroma + floor) x hue uniqueness, so a tiny but vivid
// accent (red text on a black cover) still survives against big dull areas.
import { labToLch, srgb8ToOklab } from "./oklab";
import { Rng } from "../core/rng";

export interface ExtractedColor {
  L: number;
  C: number;
  h: number;
  /** Fraction of opaque pixels in this cluster. */
  area: number;
  score: number;
}

const CLUSTERS = 8;
const KMEANS_ITERATIONS = 12;
const AREA_EXPONENT = 0.4;
const CHROMA_FLOOR = 0.02;
const HUE_UNIQUENESS_SIGMA = 28;
const MIN_PICK_DISTANCE = 0.035;
const MAX_COLORS = 5;
const SEED = 1337;

export function extractColors(pixels: Uint8ClampedArray | Uint8Array): ExtractedColor[] {
  const count = Math.floor(pixels.length / 4);
  const lab = new Float32Array(count * 3);
  let n = 0;
  for (let i = 0; i < count; i++) {
    if (pixels[i * 4 + 3] < 128) continue;
    const c = srgb8ToOklab(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]);
    lab[n * 3] = c[0];
    lab[n * 3 + 1] = c[1];
    lab[n * 3 + 2] = c[2];
    n++;
  }
  if (n === 0) return [];

  const rng = new Rng(SEED);
  const k = Math.min(CLUSTERS, n);
  const centers = new Float32Array(k * 3);
  const dist = new Float32Array(n).fill(Infinity);

  // k-means++ seeding: next centre is drawn proportionally to squared distance.
  const first = Math.floor(rng.next() * n);
  centers.set(lab.subarray(first * 3, first * 3 + 3), 0);
  for (let c = 1; c < k; c++) {
    let total = 0;
    for (let i = 0; i < n; i++) {
      const d = sqDist(lab, i, centers, c - 1);
      if (d < dist[i]) dist[i] = d;
      total += dist[i];
    }
    let r = rng.next() * total;
    let chosen = n - 1;
    for (let i = 0; i < n; i++) {
      r -= dist[i];
      if (r <= 0) {
        chosen = i;
        break;
      }
    }
    centers.set(lab.subarray(chosen * 3, chosen * 3 + 3), c * 3);
  }

  const assign = new Uint8Array(n);
  const sums = new Float64Array(k * 3);
  const counts = new Uint32Array(k);
  for (let iter = 0; iter < KMEANS_ITERATIONS; iter++) {
    sums.fill(0);
    counts.fill(0);
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = sqDist(lab, i, centers, c);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      assign[i] = best;
      counts[best]++;
      sums[best * 3] += lab[i * 3];
      sums[best * 3 + 1] += lab[i * 3 + 1];
      sums[best * 3 + 2] += lab[i * 3 + 2];
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) continue;
      centers[c * 3] = sums[c * 3] / counts[c];
      centers[c * 3 + 1] = sums[c * 3 + 1] / counts[c];
      centers[c * 3 + 2] = sums[c * 3 + 2] / counts[c];
    }
  }

  const clusters: ExtractedColor[] = [];
  for (let c = 0; c < k; c++) {
    if (counts[c] === 0) continue;
    const lch = labToLch(centers[c * 3], centers[c * 3 + 1], centers[c * 3 + 2]);
    clusters.push({ L: lch[0], C: lch[1], h: lch[2], area: counts[c] / n, score: 0 });
  }
  return pickPalette(clusters);
}

function sqDist(lab: Float32Array, i: number, centers: Float32Array, c: number): number {
  const dl = lab[i * 3] - centers[c * 3];
  const da = lab[i * 3 + 1] - centers[c * 3 + 1];
  const db = lab[i * 3 + 2] - centers[c * 3 + 2];
  return dl * dl + da * da + db * db;
}

function labDistance(a: ExtractedColor, b: ExtractedColor): number {
  const ra = (a.h * Math.PI) / 180;
  const rb = (b.h * Math.PI) / 180;
  const da = a.C * Math.cos(ra) - b.C * Math.cos(rb);
  const db = a.C * Math.sin(ra) - b.C * Math.sin(rb);
  return Math.hypot(a.L - b.L, da, db);
}

/** Greedy selection: best score first, later picks are penalised for similar hue. */
function pickPalette(clusters: ExtractedColor[]): ExtractedColor[] {
  const picked: ExtractedColor[] = [];
  const pool = clusters.slice();
  while (picked.length < MAX_COLORS && pool.length > 0) {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      let uniqueness = 1;
      for (const p of picked) {
        if (labDistance(c, p) < MIN_PICK_DISTANCE) {
          uniqueness = 0;
          break;
        }
        if (c.C > 0.03 && p.C > 0.03) {
          const dh = Math.abs(((c.h - p.h + 540) % 360) - 180);
          // dh = angular hue distance (0..180); identical hues give uniqueness 0.
          uniqueness *= 1 - Math.exp(-(dh * dh) / (2 * HUE_UNIQUENESS_SIGMA * HUE_UNIQUENESS_SIGMA));
        }
      }
      const score = Math.pow(c.area, AREA_EXPONENT) * (c.C + CHROMA_FLOOR) * uniqueness;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0 || bestScore <= 0) break;
    const chosen = pool.splice(bestIdx, 1)[0];
    chosen.score = bestScore;
    picked.push(chosen);
  }
  return picked;
}
