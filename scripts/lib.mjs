// Image/colour analysis helpers for the measurement scripts (operate on linear-RGB float samples).
export function toOklabL(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export function labImage(arr, w, h) {
  const out = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) out.set(toOklabL(arr[i * 4], arr[i * 4 + 1], arr[i * 4 + 2]), i * 3);
  return out;
}
/** Fraction of pixels whose OKLab distance from `base` exceeds thr. */
export function coverage(lab, n, base, thr = 0.06) {
  let c = 0;
  for (let i = 0; i < n; i++) if (Math.hypot(lab[i * 3] - base[0], lab[i * 3 + 1] - base[1], lab[i * 3 + 2] - base[2]) > thr) c++;
  return c / n;
}
export function edgeDensity(lab, w, h) {
  let sum = 0;
  const L = (x, y) => lab[(y * w + x) * 3];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const gx = -L(x - 1, y - 1) - 2 * L(x - 1, y) - L(x - 1, y + 1) + L(x + 1, y - 1) + 2 * L(x + 1, y) + L(x + 1, y + 1);
    const gy = -L(x - 1, y - 1) - 2 * L(x, y - 1) - L(x + 1, y - 1) + L(x - 1, y + 1) + 2 * L(x, y + 1) + L(x + 1, y + 1);
    sum += Math.hypot(gx, gy);
  }
  return sum / ((w - 2) * (h - 2));
}
export function hueEntropy(lab, n, bins = 12) {
  const hist = new Float64Array(bins);
  let tot = 0;
  for (let i = 0; i < n; i++) {
    const a = lab[i * 3 + 1], b = lab[i * 3 + 2], c = Math.hypot(a, b);
    if (c < 0.03) continue;
    let h = Math.atan2(b, a); if (h < 0) h += 2 * Math.PI;
    hist[Math.min(bins - 1, Math.floor((h / (2 * Math.PI)) * bins))] += c; tot += c;
  }
  if (tot === 0) return 0;
  let e = 0; for (const v of hist) if (v > 0) e -= (v / tot) * Math.log2(v / tot);
  return e;
}
export function meanAbsDiff(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }
/** 8x8 average hash of lightness (64 bits as array). */
export function phash(lab, w, h) {
  const cells = new Float64Array(64), cnt = new Float64Array(64);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = Math.floor((y / h) * 8) * 8 + Math.floor((x / w) * 8); cells[c] += lab[(y * w + x) * 3]; cnt[c]++; }
  for (let i = 0; i < 64; i++) cells[i] /= cnt[i];
  const m = cells.reduce((a, v) => a + v, 0) / 64;
  return Array.from(cells, (v) => (v > m ? 1 : 0));
}
export const hamming = (a, b) => a.reduce((s, v, i) => s + (v !== b[i] ? 1 : 0), 0);
