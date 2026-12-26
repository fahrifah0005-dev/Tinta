// Palette engine: extracted cover colours -> 6-entry ink palette with harmony ("opposite")
// colours, anti-mud correction and an unwrapped hue axis so mixing travels along a hue ARC
// through a bridge hue instead of a straight OKLab line through grey.
import type { ExtractedColor } from "./extract";
import { clamp, hueDelta, lerp, wrapHue } from "./oklab";

export const PALETTE_SIZE = 6;

export type Harmony = "complementary" | "split" | "analogous" | "cover";
export type Style = "soft" | "vivid" | "deep";
export type ThemeMode = "auto" | "dark" | "light";
export type Theme = "dark" | "light";
export type CoverKind = "chromatic" | "dark" | "light" | "grayscale";
export type Role = "base" | "flow" | "accent" | "opposite" | "bridge";

export interface Swatch {
  L: number;
  C: number;
  /** Hue in degrees. In InkPalette.entries this is the UNWRAPPED hue (may exceed 0..360). */
  h: number;
}

export interface PaletteOptions {
  harmony: Harmony;
  style: Style;
  theme: ThemeMode;
}

export interface InkPalette {
  theme: Theme;
  kind: CoverKind;
  entries: Swatch[];
  roles: Role[];
  /** Long-term target proportion per entry (sums to 1). */
  targets: number[];
  /** Relative weight used by buoyancy (zero-mean under targets). */
  heaviness: number[];
  smoke: Swatch[];
  background: Swatch;
}

export const DEFAULT_OPTIONS: PaletteOptions = { harmony: "complementary", style: "soft", theme: "auto" };

const CHROMATIC_MIN_C = 0.045;
const DARK_COVER_L = 0.32;
const LIGHT_COVER_L = 0.8;
const AUTO_DARK_THEME_BELOW_L = 0.66;
const OPPOSITE_L_PULL = 0.25;
const OPPOSITE_C_SCALE = 0.85;
const MUD_MIN_CHROMA = 0.06;
const MUD_HUE_MIN = 55;
const MUD_HUE_MAX = 150;
const NEUTRAL_COOL_HUE = 255;
const OPPOSITE_SHARE_TARGETS = [0.22, 0.24, 0.16, 0.08, 0.18, 0.12];
const DARK_COVER_TARGETS = [0.38, 0.2, 0.08, 0.06, 0.18, 0.1];

const STYLE_RULES: Record<Style, { cScale: number; cMax: number; lMin: number; lMax: number; lShift: number }> = {
  soft: { cScale: 0.82, cMax: 0.13, lMin: 0.38, lMax: 0.74, lShift: 0 },
  vivid: { cScale: 1.2, cMax: 0.24, lMin: 0.42, lMax: 0.8, lShift: 0 },
  deep: { cScale: 1.0, cMax: 0.18, lMin: 0.24, lMax: 0.58, lShift: -0.1 },
};

function sw(L: number, C: number, h: number): Swatch {
  return { L, C, h: wrapHue(h) };
}

/** Shift hue / raise L when a colour falls into the muddy yellow-olive-brown zone. */
export function antiMud(s: Swatch): Swatch {
  if (s.C < MUD_MIN_CHROMA) return s; // near-neutrals have no meaningful hue to rescue
  const h = wrapHue(s.h);
  if (h >= MUD_HUE_MIN && h <= MUD_HUE_MAX) {
    const yellowish = h < 105;
    return {
      L: Math.max(s.L, yellowish ? 0.74 : 0.66),
      C: Math.max(s.C, 0.085),
      h: s.h,
    };
  }
  if (h >= 30 && h < MUD_HUE_MIN && s.L < 0.55) {
    return { L: 0.62, C: Math.max(s.C, 0.11), h: s.h };
  }
  return s;
}

function shape(s: Swatch, style: Style, theme: Theme): Swatch {
  const r = STYLE_RULES[style];
  let L = s.L + r.lShift;
  if (theme === "light") L = clamp(L + 0.08, 0.5, 0.92);
  else L = clamp(L, r.lMin, r.lMax);
  return antiMud({ L, C: Math.min(s.C * r.cScale, r.cMax), h: s.h });
}

function deriveOpposite(p: Swatch, harmony: Harmony, flip: 1 | -1, dim: number): Swatch {
  const toward = 0.62;
  const L = lerp(p.L, toward, OPPOSITE_L_PULL) + 0.03;
  const C = Math.max(p.C * OPPOSITE_C_SCALE, 0.07) * dim;
  switch (harmony) {
    case "complementary":
      return sw(L, C, p.h + 180);
    case "split":
      return sw(L, C, p.h + 180 + flip * 30);
    case "analogous":
      return sw(L, C, p.h + flip * 38);
    default:
      return sw(lerp(p.L, 0.7, 0.3), p.C * 0.8, p.h + flip * 16);
  }
}

function classify(extracted: ExtractedColor[]): { kind: CoverKind; meanL: number; biasHue: number; meanC: number } {
  let meanL = 0;
  let meanC = 0;
  let a = 0;
  let b = 0;
  let total = 0;
  for (const e of extracted) {
    meanL += e.L * e.area;
    meanC += e.C * e.area;
    a += e.C * Math.cos((e.h * Math.PI) / 180) * e.area;
    b += e.C * Math.sin((e.h * Math.PI) / 180) * e.area;
    total += e.area;
  }
  if (total === 0) return { kind: "grayscale", meanL: 0.5, biasHue: NEUTRAL_COOL_HUE, meanC: 0 };
  meanL /= total;
  meanC /= total;
  const biasHue = Math.hypot(a, b) / total > 0.004 ? wrapHue((Math.atan2(b, a) * 180) / Math.PI) : NEUTRAL_COOL_HUE;
  const hasChroma = extracted.some((e) => e.C >= CHROMATIC_MIN_C && e.area > 0.002);
  let kind: CoverKind = "chromatic";
  if (!hasChroma) kind = "grayscale";
  else if (meanL < DARK_COVER_L) kind = "dark";
  else if (meanL > LIGHT_COVER_L) kind = "light";
  return { kind, meanL, biasHue, meanC };
}

/** Choose which side of the hue circle the bridge goes through (+1 or -1). */
function chooseBridgeSign(h0: number, otherHues: number[]): 1 | -1 {
  const score = (sign: 1 | -1): number => {
    const mid = wrapHue(h0 + sign * 90);
    let s = 0;
    if (mid >= MUD_HUE_MIN && mid <= MUD_HUE_MAX) s -= 1;
    for (const h of otherHues) {
      const d = Math.abs(hueDelta(mid, h));
      if (d < 50) s += 1.5 * (1 - d / 50);
    }
    return s;
  };
  return score(1) >= score(-1) ? 1 : -1;
}

export function buildPalette(extracted: ExtractedColor[], options: PaletteOptions = DEFAULT_OPTIONS): InkPalette {
  const { kind, meanL, biasHue } = classify(extracted);
  const theme: Theme =
    options.theme === "auto" ? (meanL < AUTO_DARK_THEME_BELOW_L || kind === "dark" ? "dark" : "light") : options.theme;

  const chromatic = extracted
    .filter((e) => e.C >= CHROMATIC_MIN_C)
    .sort((x, y) => y.score - x.score)
    .slice(0, 3);

  let primaries: Swatch[];
  if (chromatic.length === 0) {
    // Grayscale cover: neutral with a cool/warm tint taken from the cover's bias.
    const L = clamp(meanL, 0.5, 0.76);
    primaries = [sw(L, 0.05, biasHue), sw(L + 0.1, 0.035, biasHue + 22), sw(L - 0.08, 0.04, biasHue - 18)];
  } else {
    primaries = chromatic.map((c) => sw(c.L, c.C, c.h));
    if (primaries.length < 2) primaries.push(sw(primaries[0].L + 0.08, primaries[0].C * 0.85, primaries[0].h + 26));
    if (primaries.length < 3) primaries.push(sw(primaries[0].L - 0.06, primaries[0].C * 0.9, primaries[0].h - 24));
  }
  const dim = kind === "grayscale" ? 0.55 : kind === "dark" ? 0.7 : 1;
  const [p1, p2, p3] = primaries.map((p) => shape(p, options.style, theme));

  const flip = (n: number): 1 | -1 => (n % 2 === 0 ? 1 : -1);
  const o1 = shape(deriveOpposite(primaries[0], options.harmony, flip(0), dim), options.style, theme);
  const o2 = shape(deriveOpposite(primaries[1], options.harmony, flip(1), dim), options.style, theme);

  const base: Swatch =
    theme === "dark"
      ? sw(kind === "dark" ? 0.17 : 0.24, kind === "grayscale" ? 0.02 : 0.05, kind === "grayscale" ? biasHue : p1.h)
      : sw(0.94, kind === "grayscale" ? 0.01 : 0.025, kind === "grayscale" ? biasHue : p1.h);

  const entries: Swatch[] = [base, p1, p2, p3, o1, o2];
  const roles: Role[] = ["base", "flow", "flow", "accent", "opposite", "opposite"];
  const targets = (kind === "dark" ? DARK_COVER_TARGETS : OPPOSITE_SHARE_TARGETS).slice();

  // Unwrap hues relative to p1: chroma-bearing entries sit on one continuous axis. Opposite-ish
  // colours go around the bridge side so the middle of a blend keeps its chroma.
  const h0 = p1.h;
  const bridgeSign = chooseBridgeSign(
    h0,
    primaries.slice(1).map((p) => p.h),
  );
  for (const e of entries) {
    const d = hueDelta(h0, e.h);
    e.h = Math.abs(d) > 135 ? h0 + bridgeSign * Math.abs(d) : h0 + d;
  }

  const rawHeavy = entries.map((e) => (0.55 - e.L) * 2);
  const meanHeavy = rawHeavy.reduce((acc, v, i) => acc + v * targets[i], 0);
  const heaviness = rawHeavy.map((v) => v - meanHeavy);

  const lift = theme === "dark" ? 0.17 : -0.12;
  const smoke = [p1, p3, o1].map((s) => ({ L: clamp(s.L + lift, 0.3, 0.97), C: s.C * 0.8, h: s.h }));

  return { theme, kind, entries, roles, targets, heaviness, smoke, background: { ...base } };
}

/** Flatten palette to [L, C, hUnwrapped] triples for shader uniforms. */
export function paletteToArray(p: InkPalette, out: Float32Array): void {
  for (let i = 0; i < PALETTE_SIZE; i++) {
    out[i * 3] = p.entries[i].L;
    out[i * 3 + 1] = p.entries[i].C;
    out[i * 3 + 2] = p.entries[i].h;
  }
}

/** Preview of the colour in the middle of two entries, using the shader's mixing rule. */
export function mixSwatches(a: Swatch, b: Swatch, t: number): Swatch {
  const wa = (1 - t) * a.C;
  const wb = t * b.C;
  const hue = wa + wb > 1e-6 ? (a.h * wa + b.h * wb) / (wa + wb) : lerp(a.h, b.h, t);
  return { L: lerp(a.L, b.L, t), C: lerp(a.C, b.C, t), h: hue };
}
