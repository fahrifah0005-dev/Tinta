// Environment-agnostic render host: runs inside a Web Worker (OffscreenCanvas) so React, lyrics layout
// and audio decoding can never stall the liquid. Falls back to the main thread when unsupported.
import type { AnalysisResult } from "./audio/analysis";
import { FeatureTracker } from "./audio/features";
import type { InkPalette } from "./color/palette";
import { InkScene } from "./fluid/scene";
import type { SceneSettings } from "./fluid/scene";

export interface Clock {
  /** Song position in seconds at wall time `at`. */
  time: number;
  playing: boolean;
  /** performance.timeOrigin + performance.now() on the sender. */
  at: number;
}

export type ToHost =
  | { type: "init"; canvas: HTMLCanvasElement | OffscreenCanvas; palette: InkPalette; settings: SceneSettings; cssW: number; cssH: number; dpr: number; level: number }
  | { type: "resize"; cssW: number; cssH: number; dpr: number }
  | { type: "settings"; settings: SceneSettings }
  | { type: "palette"; palette: InkPalette; burst: boolean }
  | { type: "analysis"; analysis: AnalysisResult | null }
  | { type: "clock"; clock: Clock }
  | { type: "region"; x0: number; y0: number; x1: number; y1: number; probe: boolean }
  | { type: "visible"; visible: boolean }
  | { type: "dispose" };

export type FromHost =
  | { type: "progress"; value: number }
  | { type: "ready" }
  | { type: "failed"; message: string }
  | { type: "probe"; p10: number; p90: number }
  | { type: "stats"; fps: number; level: number; dye: string; refreshHz: number; missed: number };

const WARMUP_STEPS = 220;
const BURST: [number, number, number][] = [
  [0.22, 0.7, 1],
  [0.7, 0.78, 2],
  [0.5, 0.42, 4],
  [0.82, 0.3, 3],
];

export function createHost(post: (m: FromHost) => void): (m: ToHost) => void {
  let scene: InkScene | null = null;
  let settings: SceneSettings;
  let cssW = 1280;
  let cssH = 720;
  let dpr = 1;
  let clock: Clock = { time: 0, playing: false, at: 0 };
  let analysis: AnalysisResult | null = null;
  let pendingPalette: InkPalette | null = null;
  let region = { x0: 0.45, y0: 0.15, x1: 0.98, y1: 0.85 };
  let probe = false;
  let visible = true;
  let disposed = false;
  let last = 0;
  let lastRender = 0;
  let reported = 0;
  let statAt = 0;
  let statFrames = 0;
  const features = new FeatureTracker();
  const warmup = { n: WARMUP_STEPS };

  const raf: (cb: (t: number) => void) => void =
    typeof requestAnimationFrame === "function" ? (cb) => void requestAnimationFrame(cb) : (cb) => void setTimeout(() => cb(performance.now()), 16);

  const tick = (now: number): void => {
    if (disposed) return;
    raf(tick);
    if (!scene || !visible) {
      last = 0;
      return;
    }
    if (warmup.n > 0) {
      const done = scene.warmup(warmup, features, settings);
      const value = 1 - warmup.n / WARMUP_STEPS;
      if (value - reported > 0.04 || done) {
        reported = value;
        post({ type: "progress", value });
      }
      if (done) post({ type: "ready" });
      return;
    }
    const cap = settings.frameCap;
    if (cap > 0 && now - lastRender < 1000 / cap - 3) return;
    lastRender = now;
    const frameMs = last > 0 ? now - last : 16.7;
    last = now;
    const wall = performance.timeOrigin + performance.now();
    const songTime = clock.playing ? clock.time + Math.min(2, (wall - clock.at) / 1000) : clock.time;
    scene.probeEnabled = probe;
    scene.frame(frameMs, features, songTime, clock.playing, settings, cssW, cssH, dpr);
    if (scene.probeFresh) {
      scene.sampleBackground(region.x0, region.y0, region.x1, region.y1);
      post({ type: "probe", p10: scene.bgP10, p90: scene.bgP90 });
    }
    statFrames++;
    if (now - statAt > 1000) {
      post({
        type: "stats",
        fps: Math.round((statFrames * 1000) / (now - statAt)),
        level: scene.engine.level,
        dye: `${scene.engine.dyeW}×${scene.engine.dyeH}`,
        refreshHz: Math.round(1000 / scene.governor.refreshMs),
        missed: Math.round(scene.governor.missRatio * 100),
      });
      statAt = now;
      statFrames = 0;
    }
  };

  return (m: ToHost): void => {
    switch (m.type) {
      case "init":
        settings = m.settings;
        ({ cssW, cssH, dpr } = m);
        InkScene.create(m.canvas, m.palette, 20260101, m.level)
          .then((s) => {
            if (disposed) return;
            s.resize(cssW, cssH, dpr);
            s.seedInk(7);
            if (pendingPalette) s.setPalette(pendingPalette, true);
            scene = s;
            raf(tick);
          })
          .catch((e: unknown) => post({ type: "failed", message: String(e) }));
        break;
      case "resize":
        ({ cssW, cssH, dpr } = m);
        scene?.resize(cssW, cssH, dpr);
        break;
      case "settings":
        settings = m.settings;
        break;
      case "palette":
        pendingPalette = m.palette;
        if (!scene) break;
        scene.setPalette(m.palette, false);
        if (m.burst) BURST.forEach(([x, y, c], i) => scene!.director.drop(x, y, 0.1 + i * 0.012, 0.42, -Math.PI / 2 + (i - 1.5) * 0.35, c));
        break;
      case "analysis":
        analysis = m.analysis;
        features.reset(analysis);
        break;
      case "clock":
        clock = m.clock;
        break;
      case "region":
        region = m;
        probe = m.probe;
        break;
      case "visible":
        visible = m.visible;
        break;
      case "dispose":
        disposed = true;
        break;
    }
  };
}
