// Adaptive lyric colour: candidates in aesthetic order, contrast checked against BOTH the
// 10th and 90th percentile of the background behind the active line, scrim as last resort.
import type { InkPalette, Swatch } from "./palette";
import { clamp, contrastRatio, lchLuminance, wrapHue } from "./oklab";

export const ACTIVE_MIN_CONTRAST = 4.5;
export const INACTIVE_MIN_CONTRAST = 3.0;
const SCRIM_STEPS = [0, 0.18, 0.34, 0.5, 0.66, 0.8, 0.92];
const L_SEARCH_STEPS = 48;
/**
 * Fit with headroom: the probe is a 32x18 blurred read-back and Y is approximated as L^3, so real pixels can be
 * slightly worse. Cross-check on real screenshots showed up to -10% (see EVIDENCE.md), hence 12% headroom.
 */
const FIT_HEADROOM = 1.12;

export type CandidateName = "accent-tint" | "flow-tint" | "neutral-tint" | "black-white";

export interface LyricColor {
  name: CandidateName;
  active: Swatch;
  inactive: Swatch;
  /** 0..1 opacity of the local scrim gradient (black on dark themes, white on light). */
  scrim: number;
  contrastActive: number;
  contrastInactive: number;
}

/** Approximate relative luminance of a neutral background of OKLab lightness L. */
export function luminanceFromL(L: number): number {
  return L * L * L;
}

function backgroundLuminances(p10: number, p90: number, scrim: number, theme: "dark" | "light"): [number, number] {
  const scrimY = theme === "dark" ? 0 : 1;
  const lo = luminanceFromL(p10) * (1 - scrim) + scrimY * scrim;
  const hi = luminanceFromL(p90) * (1 - scrim) + scrimY * scrim;
  return [Math.min(lo, hi), Math.max(lo, hi)];
}

function minContrast(sw: Swatch, bgLo: number, bgHi: number): number {
  const y = lchLuminance(sw.L, sw.C, sw.h);
  return Math.min(contrastRatio(y, bgLo), contrastRatio(y, bgHi));
}

/** Move L on the same hue (towards the readable side) until the contrast target is met. */
function fitLightness(base: Swatch, target: number, bgLo: number, bgHi: number, towardLight: boolean): Swatch | null {
  for (let i = 0; i <= L_SEARCH_STEPS; i++) {
    const t = i / L_SEARCH_STEPS;
    const L = towardLight ? lerp01(base.L, 1, t) : lerp01(base.L, 0, t);
    const C = base.C * (1 - 0.6 * t * t);
    const sw = { L, C, h: base.h };
    if (minContrast(sw, bgLo, bgHi) >= target) return sw;
  }
  return null;
}

function lerp01(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function candidates(p: InkPalette): { name: CandidateName; sw: Swatch }[] {
  const dark = p.theme === "dark";
  const accent = p.entries[3];
  const flow = p.entries[1];
  const neutralHue = p.entries[1].h;
  return [
    { name: "accent-tint", sw: { L: dark ? 0.94 : 0.2, C: Math.min(accent.C, 0.07), h: accent.h } },
    { name: "flow-tint", sw: { L: dark ? 0.96 : 0.16, C: Math.min(flow.C, 0.05), h: flow.h } },
    {
      name: "neutral-tint",
      sw: dark ? { L: 0.95, C: 0.015, h: wrapHue(neutralHue + 60) } : { L: 0.22, C: 0.015, h: wrapHue(neutralHue + 40) },
    },
    { name: "black-white", sw: { L: dark ? 1 : 0, C: 0, h: 0 } },
  ];
}

/**
 * Choose the lyric colour for a background described by OKLab lightness percentiles.
 * Always returns a result that satisfies the contrast targets (scrim grows as needed).
 */
export function chooseLyricColor(p: InkPalette, bgP10: number, bgP90: number, prefer = ""): LyricColor {
  const lo = clamp(Math.min(bgP10, bgP90), 0, 1);
  const hi = clamp(Math.max(bgP10, bgP90), 0, 1);
  const towardLight = p.theme === "dark";
  const ordered = candidates(p);
  // Hysteresis: the previously chosen candidate is tried first, so the choice only changes when it truly fails 4.5:1.
  const preferred = ordered.find((c) => c.name === prefer);
  const cands = preferred ? [preferred, ...ordered.filter((c) => c !== preferred)] : ordered;

  for (const scrim of SCRIM_STEPS) {
    const [bgLo, bgHi] = backgroundLuminances(lo, hi, scrim, p.theme);
    for (const c of cands) {
      const active = fitLightness(c.sw, ACTIVE_MIN_CONTRAST * FIT_HEADROOM, bgLo, bgHi, towardLight);
      if (!active) continue;
      // Inactive line: same hue, dimmer (closer to the background) but still >= 3:1.
      const dimmed: Swatch = { L: lerp01(active.L, towardLight ? 0.55 : 0.5, 0.6), C: active.C, h: active.h };
      const inactive = fitLightness(dimmed, INACTIVE_MIN_CONTRAST * FIT_HEADROOM, bgLo, bgHi, towardLight) ?? active;
      return {
        name: c.name,
        active,
        inactive,
        scrim,
        contrastActive: minContrast(active, bgLo, bgHi),
        contrastInactive: minContrast(inactive, bgLo, bgHi),
      };
    }
  }
  // Unreachable in practice: the last scrim step makes pure black/white pass on any background.
  const [bgLo, bgHi] = backgroundLuminances(lo, hi, 0.92, p.theme);
  const pure: Swatch = { L: towardLight ? 1 : 0, C: 0, h: 0 };
  return {
    name: "black-white",
    active: pure,
    inactive: pure,
    scrim: 0.92,
    contrastActive: minContrast(pure, bgLo, bgHi),
    contrastInactive: minContrast(pure, bgLo, bgHi),
  };
}
