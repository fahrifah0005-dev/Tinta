// InkScene: owns the engine, director, palette springs, quality governor and the per-frame schedule.
import type { FeatureTracker } from "../audio/features";
import { lchToLinearInGamut, linearToOklab } from "../color/oklab";
import { PALETTE_SIZE, paletteToArray } from "../color/palette";
import type { InkPalette } from "../color/palette";
import { Spring, SpringArray } from "../core/spring";
import { Director } from "./director";
import type { DirectorSettings } from "./director";
import { DEFAULT_SIM, InkEngine, QUALITY_LEVELS } from "./engine";
import type { SimParams } from "./engine";
import { QualityGovernor } from "./governor";
import { SplatQueue } from "./splats";

const PALETTE_OMEGA = 2.1;
const BLUR_OMEGA = 7;
const DT_MAX = 0.1;
const DT_JITTER_CLAMP = 2.2;
const DT_FILTER = 0.2;
const SUBSTEP_MAX_DT = 1 / 40;
const MAX_SUBSTEPS = 3;
const STATS_INTERVAL_SEC = 0.5;
const PROBE_INTERVAL_SEC = 0.16;
const SMOKE_REFRESH_FRAMES = 15;
const CHAIN_LEAD_SEC = 0.12;
const PROBE_HOLD_RELEASE = 0.01;
const PROBE_LOW_PERCENTILE = 0.04;
const PROBE_HIGH_PERCENTILE = 0.96;
const WARMUP_DT = 1 / 30;
const WARMUP_BUDGET_MS = 10;
const WARMUP_MAX_STEPS_PER_TICK = 3;

export interface SceneSettings extends DirectorSettings {
  blur: number;
  gloss: number;
  dither: boolean;
  frameCap: number;
  lockLevel: number;
  powerSave: boolean;
}

export const DEFAULT_SCENE_SETTINGS: SceneSettings = {
  reactive: true,
  sensitivity: 1,
  kick: 1,
  snare: 1,
  hat: 1,
  bass: 1,
  vocal: 1,
  motion: 1,
  blur: 60,
  gloss: 12,
  dither: true,
  frameCap: 0,
  lockLevel: -1,
  powerSave: false,
};

export class InkScene {
  readonly queue = new SplatQueue();
  readonly director: Director;
  readonly params: SimParams = { ...DEFAULT_SIM };
  readonly governor: QualityGovernor;
  readonly palSpring = new SpringArray(PALETTE_SIZE * 3, PALETTE_OMEGA);
  readonly smokeSpring = new SpringArray(9, PALETTE_OMEGA);
  readonly blur = new Spring(0.6, BLUR_OMEGA);
  palette: InkPalette;
  simTime = 0;
  dtFiltered = 1 / 60;
  frameMs = 16;
  /** Lyric-background percentiles (OKLab L) from the latest probe, plus age in frames. */
  bgP10 = 0.2;
  bgP90 = 0.4;
  probeEnabled = false;
  probeFresh = false;
  lastQualityChange = 0;

  private readonly palFlat = new Float32Array(PALETTE_SIZE * 3);
  private readonly tmpPal = new Float32Array(PALETTE_SIZE * 3);
  private readonly statsPacked = new Float32Array(256 * 6);
  private statsReady = false;
  private statsTimer = 0;
  private probeTimer = 0;
  private readonly lumaScratch = new Float32Array(32 * 18);
  private lastNow = 0;
  private frameCount = 0;
  private paused = false;
  private gpuFence: WebGLSync | null = null;

  private constructor(
    readonly engine: InkEngine,
    palette: InkPalette,
    seed: number,
    startLevel: number,
  ) {
    this.palette = palette;
    this.director = new Director(seed);
    this.governor = new QualityGovernor(QUALITY_LEVELS.length - 1, startLevel);
    this.applyPaletteTargets(palette, true);
  }

  static async create(canvas: HTMLCanvasElement, palette: InkPalette, seed: number, startLevel: number): Promise<InkScene> {
    const engine = await InkEngine.create(canvas);
    return new InkScene(engine, palette, seed, startLevel);
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.engine.configure(cssW, cssH, dpr, this.governor.level);
  }

  /** Switch palette. Colours morph through springs; ink layout persists. */
  setPalette(p: InkPalette, snap: boolean): void {
    this.palette = p;
    this.applyPaletteTargets(p, snap);
  }

  private applyPaletteTargets(p: InkPalette, snap: boolean): void {
    paletteToArray(p, this.tmpPal);
    // Common 360-degree shift (entry 1 as reference) keeps the hue travel short without breaking the arc ordering.
    const shift = snap ? 0 : 360 * Math.round((this.palSpring.values[5] - this.tmpPal[5]) / 360);
    for (let i = 0; i < PALETTE_SIZE; i++) {
      this.palSpring.targets[i * 3] = this.tmpPal[i * 3];
      this.palSpring.targets[i * 3 + 1] = this.tmpPal[i * 3 + 1];
      this.palSpring.targets[i * 3 + 2] = this.tmpPal[i * 3 + 2] + shift;
    }
    for (let i = 0; i < 3; i++) {
      const s = p.smoke[i];
      const cur = this.smokeSpring.values[i * 3 + 2];
      this.smokeSpring.targets[i * 3] = s.L;
      this.smokeSpring.targets[i * 3 + 1] = s.C;
      this.smokeSpring.targets[i * 3 + 2] = snap ? s.h : s.h + 360 * Math.round((cur - s.h) / 360);
    }
    if (snap) {
      this.palSpring.snap();
      this.smokeSpring.snap();
    }
    this.engine.setHeaviness(p.heaviness);
    this.refreshSmokeColors();
  }

  /** Reseed the ink (cold start) with a rich partition; the warm-up then adds vortices. */
  seedInk(seed: number): void {
    this.engine.seed(this.palette.targets, seed);
  }

  private refreshSmokeColors(): void {
    for (let i = 0; i < 3; i++) {
      const rgb = lchToLinearInGamut(this.smokeSpring.values[i * 3], this.smokeSpring.values[i * 3 + 1], this.smokeSpring.values[i * 3 + 2]);
      this.director.smokeRgb[i * 3] = rgb[0];
      this.director.smokeRgb[i * 3 + 1] = rgb[1];
      this.director.smokeRgb[i * 3 + 2] = rgb[2];
    }
  }

  /** True while the GPU still works on the previous submission: never queue more than one frame ahead. */
  private gpuBusy(): boolean {
    const gl = this.engine.g.gl;
    if (this.gpuFence) {
      if (gl.clientWaitSync(this.gpuFence, 0, 0) === gl.TIMEOUT_EXPIRED) return true;
      gl.deleteSync(this.gpuFence);
      this.gpuFence = null;
    }
    return false;
  }

  private fenceNow(): void {
    const gl = this.engine.g.gl;
    this.gpuFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }

  /** Run simulation steps hidden behind the intro (paced by GPU fences). Returns true when finished. */
  warmup(stepsRemaining: { n: number }, features: FeatureTracker, s: SceneSettings): boolean {
    if (this.gpuBusy()) return false;
    const start = performance.now();
    let done = 0;
    while (stepsRemaining.n > 0 && done < WARMUP_MAX_STEPS_PER_TICK && performance.now() - start < WARMUP_BUDGET_MS) {
      done++;
      features.update(0, WARMUP_DT, false, 0, 1);
      this.director.update(WARMUP_DT * 3, features, this.palette, s, this.queue, null);
      this.syncDynamicParams(s);
      this.engine.step(WARMUP_DT, this.simTime, this.params, QUALITY_LEVELS[this.governor.level].pressure, this.queue);
      this.simTime += WARMUP_DT;
      stepsRemaining.n--;
    }
    this.fenceNow();
    return stepsRemaining.n <= 0;
  }

  private syncDynamicParams(s: SceneSettings): void {
    const d = this.director.dyn;
    this.params.vorticity = DEFAULT_SIM.vorticity * d.vorticityScale;
    this.params.current = DEFAULT_SIM.current * d.currentScale * s.motion;
    this.params.gyre = d.gyre;
    this.params.gloss = s.gloss / 100;
    this.params.dither = s.dither;
    this.params.smokeOpacity = DEFAULT_SIM.smokeOpacity;
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.lastNow = 0;
  }

  /** One displayed frame. Returns the dt used (0 when paused) or -1 when the frame was skipped because the GPU is still busy. */
  frame(now: number, features: FeatureTracker, songTime: number, playing: boolean, s: SceneSettings, cssW: number, cssH: number, dpr: number): number {
    if (this.paused) return 0;
    if (this.gpuBusy()) return -1;
    const raw = this.lastNow > 0 ? (now - this.lastNow) / 1000 : this.dtFiltered;
    this.frameMs = raw * 1000;
    this.lastNow = now;
    // Filter jitter: a spike may not move the filtered dt by more than DT_JITTER_CLAMP x, and the filter is gentle.
    const clamped = Math.min(raw, DT_MAX, this.dtFiltered * DT_JITTER_CLAMP);
    this.dtFiltered += (clamped - this.dtFiltered) * DT_FILTER;
    const dt = this.dtFiltered;

    this.palSpring.update(dt);
    this.smokeSpring.update(dt);
    this.blur.target = s.blur / 100;
    this.blur.update(dt);
    const hue = this.director.dyn.hueShiftDeg;
    for (let i = 0; i < PALETTE_SIZE; i++) {
      this.palFlat[i * 3] = this.palSpring.values[i * 3];
      this.palFlat[i * 3 + 1] = this.palSpring.values[i * 3 + 1];
      this.palFlat[i * 3 + 2] = this.palSpring.values[i * 3 + 2] + (i === 0 ? 0 : hue);
    }
    if (this.frameCount % SMOKE_REFRESH_FRAMES === 0) this.refreshSmokeColors();

    features.update(songTime, dt, playing, CHAIN_LEAD_SEC, s.sensitivity);
    this.director.update(dt, features, this.palette, s, this.queue, this.statsReady ? this.statsPacked : null);
    this.syncDynamicParams(s);

    const pressure = QUALITY_LEVELS[this.governor.level].pressure;
    const substeps = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(dt / SUBSTEP_MAX_DT)));
    const h = dt / substeps;
    for (let i = 0; i < substeps; i++) {
      this.engine.step(h, this.simTime, this.params, pressure, i === 0 ? this.queue : null);
      this.simTime += h;
    }
    this.engine.render(this.params, this.palFlat, this.blur.value);

    this.fenceNow();
    this.scheduleReadbacks(dt);
    this.frameCount++;

    const refresh = s.frameCap > 0 ? s.frameCap : 60;
    const level = this.governor.update(this.frameMs, this.engine.gpuTimer.lastMs, 1000 / refresh, dt, s.lockLevel >= 0);
    const target = s.lockLevel >= 0 ? s.lockLevel : s.powerSave ? Math.max(level, 2) : level;
    if (target !== this.engine.level || this.needsResize(cssW, cssH)) {
      this.engine.configure(cssW, cssH, dpr, target);
      this.lastQualityChange = now;
    }
    return dt;
  }

  private needsResize(cssW: number, cssH: number): boolean {
    return Math.abs(this.engine.dyeW / this.engine.dyeH - cssW / cssH) > 0.02;
  }

  private scheduleReadbacks(dt: number): void {
    const e = this.engine;
    this.statsTimer += dt;
    this.probeTimer += dt;
    if (this.statsTimer > STATS_INTERVAL_SEC) {
      this.statsTimer = 0;
      e.requestStats();
    }
    if (this.probeEnabled && this.probeTimer > PROBE_INTERVAL_SEC) {
      this.probeTimer = 0;
      e.requestProbe();
    }
    const a = e.statsA.poll();
    const b = e.statsB.poll();
    if (a || b) {
      const da = e.statsA.data;
      const db = e.statsB.data;
      for (let i = 0; i < 256; i++) {
        this.statsPacked[i * 6] = da[i * 4];
        this.statsPacked[i * 6 + 1] = da[i * 4 + 1];
        this.statsPacked[i * 6 + 2] = da[i * 4 + 2];
        this.statsPacked[i * 6 + 3] = da[i * 4 + 3];
        this.statsPacked[i * 6 + 4] = db[i * 4];
        this.statsPacked[i * 6 + 5] = db[i * 4 + 1];
      }
      this.statsReady = true;
    }
    this.probeFresh = e.probe.poll();
  }

  /** OKLab L percentiles (p10, p90) of the probe over a uv rectangle (origin top-left, like the DOM). */
  sampleBackground(x0: number, y0: number, x1: number, y1: number): void {
    const [pw, ph] = this.engine.probeSize;
    const data = this.engine.probe.data;
    let n = 0;
    const cx0 = Math.max(0, Math.floor(x0 * pw));
    const cx1 = Math.min(pw - 1, Math.ceil(x1 * pw));
    const cy0 = Math.max(0, Math.floor(y0 * ph));
    const cy1 = Math.min(ph - 1, Math.ceil(y1 * ph));
    for (let y = cy0; y <= cy1; y++) {
      const row = ph - 1 - y; // texture origin is bottom-left
      for (let x = cx0; x <= cx1; x++) {
        const i = (row * pw + x) * 4;
        this.lumaScratch[n++] = linearToOklab(data[i], data[i + 1], data[i + 2])[0];
      }
    }
    if (n === 0) return;
    const view = this.lumaScratch.subarray(0, n).sort();
    // Wider tails than the p10/p90 in the brief: the 32x18 probe averages away small bright spots (see EVIDENCE.md).
    const low = view[Math.floor(PROBE_LOW_PERCENTILE * (n - 1))];
    const high = view[Math.floor(PROBE_HIGH_PERCENTILE * (n - 1))];
    // Peak-hold: the range widens instantly and narrows slowly, so a moving swirl cannot slip under the contrast margin.
    this.bgP10 = Math.min(low, this.bgP10 + PROBE_HOLD_RELEASE);
    this.bgP90 = Math.max(high, this.bgP90 - PROBE_HOLD_RELEASE);
  }
}
