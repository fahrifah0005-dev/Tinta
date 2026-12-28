// OKLab / OKLCH conversions (Björn Ottosson, public domain matrices) and WCAG helpers.
// Kept dependency-free: the shader mirrors exactly these matrices.

export type Vec3 = [number, number, number];

const DEG = Math.PI / 180;

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  const v = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function linearToOklab(r: number, g: number, b: number): Vec3 {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToLinear(L: number, a: number, b: number): Vec3 {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function srgb8ToOklab(r: number, g: number, b: number): Vec3 {
  return linearToOklab(srgbToLinear(r / 255), srgbToLinear(g / 255), srgbToLinear(b / 255));
}

export function labToLch(L: number, a: number, b: number): Vec3 {
  const C = Math.hypot(a, b);
  let h = Math.atan2(b, a) / DEG;
  if (h < 0) h += 360;
  return [L, C, h];
}

export function lchToLab(L: number, C: number, h: number): Vec3 {
  return [L, C * Math.cos(h * DEG), C * Math.sin(h * DEG)];
}

const GAMUT_EPS = 1e-4;

export function inGamut(rgb: Vec3): boolean {
  return rgb.every((v) => v >= -GAMUT_EPS && v <= 1 + GAMUT_EPS);
}

/** OKLCH -> linear sRGB, reducing chroma (hue and L kept) until the colour is displayable. */
export function lchToLinearInGamut(L: number, C: number, h: number): Vec3 {
  const l = Math.min(1, Math.max(0, L));
  let lab = lchToLab(l, C, h);
  let rgb = oklabToLinear(lab[0], lab[1], lab[2]);
  if (inGamut(rgb)) return rgb;
  let lo = 0;
  let hi = C;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    lab = lchToLab(l, mid, h);
    rgb = oklabToLinear(lab[0], lab[1], lab[2]);
    if (inGamut(rgb)) lo = mid;
    else hi = mid;
  }
  lab = lchToLab(l, lo, h);
  rgb = oklabToLinear(lab[0], lab[1], lab[2]);
  return [clamp01(rgb[0]), clamp01(rgb[1]), clamp01(rgb[2])];
}

export function lchToCss(L: number, C: number, h: number): string {
  const rgb = lchToLinearInGamut(L, C, h);
  const to8 = (v: number) => Math.round(linearToSrgb(v) * 255);
  return `rgb(${to8(rgb[0])} ${to8(rgb[1])} ${to8(rgb[2])})`;
}

export function lchToHex(L: number, C: number, h: number): string {
  const rgb = lchToLinearInGamut(L, C, h);
  return (
    "#" +
    rgb
      .map((v) => Math.round(linearToSrgb(v) * 255).toString(16).padStart(2, "0"))
      .join("")
  );
}

export function hexToLch(hex: string): Vec3 {
  const n = parseInt(hex.replace("#", ""), 16);
  const lab = srgb8ToOklab((n >> 16) & 255, (n >> 8) & 255, n & 255);
  return labToLch(lab[0], lab[1], lab[2]);
}

/** WCAG relative luminance from linear sRGB. */
export function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(y1: number, y2: number): number {
  const hi = Math.max(y1, y2);
  const lo = Math.min(y1, y2);
  return (hi + 0.05) / (lo + 0.05);
}

/** Luminance of a colour given in OKLCH (gamut-mapped). */
export function lchLuminance(L: number, C: number, h: number): number {
  const rgb = lchToLinearInGamut(L, C, h);
  return relativeLuminance(rgb[0], rgb[1], rgb[2]);
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Shortest-arc hue difference b - a in (-180, 180]. */
export function hueDelta(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}

export function wrapHue(h: number): number {
  return ((h % 360) + 360) % 360;
}
