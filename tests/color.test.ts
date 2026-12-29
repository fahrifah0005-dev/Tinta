import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { extractColors } from "../src/engine/color/extract";
import { chooseLyricColor } from "../src/engine/color/lyricColor";
import { contrastRatio, hueDelta, lchLuminance, wrapHue } from "../src/engine/color/oklab";
import { antiMud, buildPalette, mixSwatches } from "../src/engine/color/palette";

function solid(w: number, h: number, rgb: [number, number, number]): Uint8ClampedArray {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) a.set([...rgb, 255], i * 4);
  return a;
}
function lch(L: number, C: number, h: number) {
  return { L, C, h };
}

describe("extraction", () => {
  it("keeps a tiny vivid accent (red text on black, ~1% of pixels)", () => {
    const px = solid(64, 64, [6, 6, 6]);
    for (let y = 30; y < 36; y++) for (let x = 20; x < 32; x++) px.set([212, 32, 42, 255], (y * 64 + x) * 4);
    const colors = extractColors(px);
    const red = colors.find((c) => c.C > 0.15 && (c.h < 40 || c.h > 340));
    expect(red).toBeDefined();
    expect(red!.area).toBeLessThan(0.03);
  });
  it("grayscale cover yields no strong hue in any palette entry", () => {
    const px = new Uint8ClampedArray(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) px.set([i % 256, i % 256, i % 256, 255], i * 4);
    const p = buildPalette(extractColors(px));
    expect(p.kind).toBe("grayscale");
    for (const e of p.entries) expect(e.C).toBeLessThan(0.075);
  });
});

describe("palette", () => {
  it("blend of a colour and its opposite keeps chroma (no grey mud) for any hue", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 359, noNaN: true }), fc.double({ min: 0.09, max: 0.2, noNaN: true }), fc.double({ min: 0.45, max: 0.8, noNaN: true }), (h, C, L) => {
        const p = buildPalette([{ L, C, h, area: 1, score: 1 }]);
        const a = p.entries[1];
        const b = p.entries[4];
        for (const t of [0.25, 0.5, 0.75]) {
          const m = mixSwatches(a, b, t);
          expect(m.C).toBeGreaterThanOrEqual(Math.min(a.C, b.C) - 1e-6);
          expect(m.C).toBeGreaterThan(0.045);
          expect(m.L).toBeGreaterThan(0.3);
        }
      }),
      { numRuns: 200 },
    );
  });
  it("mixing travels along the hue arc: mid hue differs from both ends but stays between them", () => {
    const p = buildPalette([{ L: 0.6, C: 0.15, h: 25, area: 1, score: 1 }]);
    const m = mixSwatches(p.entries[1], p.entries[4], 0.5);
    const lo = Math.min(p.entries[1].h, p.entries[4].h);
    const hi = Math.max(p.entries[1].h, p.entries[4].h);
    expect(m.h).toBeGreaterThan(lo);
    expect(m.h).toBeLessThan(hi);
  });
  it("anti-mud lifts olive/yellow-green zone", () => {
    fc.assert(
      fc.property(fc.double({ min: 55, max: 150, noNaN: true }), fc.double({ min: 0.06, max: 0.2, noNaN: true }), fc.double({ min: 0.2, max: 0.9, noNaN: true }), (h, C, L) => {
        const s = antiMud(lch(L, C, h));
        expect(s.L).toBeGreaterThanOrEqual(Math.min(L, 0.66) - 1e-9);
        expect(s.C).toBeGreaterThanOrEqual(0.085 - 1e-9);
      }),
    );
  });
  it("dark cover with red accent stays dark but tinted, opposite is subtle teal-ish", () => {
    const p = buildPalette([
      { L: 0.1, C: 0.005, h: 30, area: 0.95, score: 0.5 },
      { L: 0.55, C: 0.2, h: 25, area: 0.01, score: 0.4 },
    ]);
    expect(p.theme).toBe("dark");
    expect(p.entries[0].L).toBeLessThan(0.25);
    expect(p.entries[0].C).toBeGreaterThan(0.03);
    expect(Math.abs(hueDelta(wrapHue(p.entries[4].h), wrapHue(25 + 180)))).toBeLessThan(45);
  });
});

describe("adaptive lyric colour", () => {
  it("active >= 4.5:1 and inactive >= 3:1 against BOTH p10 and p90 backgrounds (recomputed independently)", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.constantFrom("dark", "light"), fc.double({ min: 0, max: 359, noNaN: true }), (a, b, theme, hue) => {
        const p = buildPalette([{ L: theme === "dark" ? 0.5 : 0.85, C: 0.12, h: hue, area: 1, score: 1 }], { harmony: "complementary", style: "soft", theme: theme as "dark" | "light" });
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const r = chooseLyricColor(p, lo, hi);
        const scrimY = p.theme === "dark" ? 0 : 1;
        for (const L of [lo, hi]) {
          const bgY = L ** 3 * (1 - r.scrim) + scrimY * r.scrim;
          expect(contrastRatio(lchLuminance(r.active.L, r.active.C, r.active.h), bgY)).toBeGreaterThanOrEqual(4.5 - 1e-6);
          expect(contrastRatio(lchLuminance(r.inactive.L, r.inactive.C, r.inactive.h), bgY)).toBeGreaterThanOrEqual(3 - 1e-6);
        }
      }),
      { numRuns: 300 },
    );
  });
});
