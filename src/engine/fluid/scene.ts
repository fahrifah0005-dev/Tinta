// InkScene: owns the engine, director, palette springs, quality governor and the frame schedule.
// The simulation runs on a FIXED tick (split into two halves on separate display frames) and every
// display refresh shows a motion-compensated blend of the two latest ticks.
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

const PALETTE_OMEGA = 1.6;
const BLUR_OMEGA = 7;
const STATS_INTERVAL_SEC = 0.6;
const PROBE_INTERVAL_SEC = 0.25;
const SMOKE_REFRESH_TICKS = 10;
const CHAIN_LEAD_SEC = 0.5;
const PROBE_HOLD_RELEASE = 0.01;
const PROBE_LOW_PERCENTILE = 0.04;
const PROBE_HIGH_PERCENTILE = 0.96;
const WARMUP_DT = 1 / 30;
const WARMUP_BUDGET_MS = 10;
const WARMUP_MAX_STEPS_PER_TICK = 3;

export interface SceneSettings extends DirectorSettings {
  /** Overall time scale of the liquid (1 = real time). */
  flow: number;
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
  motion: 0.85,
  flow: 0.8,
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
  /** Lyric-background percentiles (OKLab L) from the latest probe. */
  bgP10 = 0.2;
  bgP90 = 0.4;
  probeEnabled = false;
  probeFresh = false;

  private readonly palFlat = new Float32Array(PALETTE_SIZE * 3);
  private readonly tmpPal = new Float32Array(PALETTE_SIZE * 3);
  private readonly statsPacked = new Float32Array(256 * 6);
  private readonly lumaScratch = new Float32Array(32 * 18);
  private statsReady = false;
  private statsTimer = 0;
  private probeTimer = 0;
  private tickCount = 0;
  /** Seconds since the displayed pair of frames was rotated. */
  private phase = 0;
  private stage: 0 | 1 | 2 = 0; // 0: idle, 1: velocity done, 2: back frame ready
  private tickDt = 1 / 30;
  private simDt = 1 / 30;
  private shownDt = 1 / 30;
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

  static async create(canvas: HTMLCanvasElement | OffscreenCanvas, palette: InkPalette, seed: number, startLevel: number): Promise<InkScene> {
    const engine = await InkEngine.create(canvas);
    return new InkScene(engine, palette, seed, startLevel);
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.engine.configure(cssW, cssH, dpr, this.engine.dyeW > 0 ? this.engine.level : this.governor.level);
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
    this.fillPalette();
  }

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

  private fillPalette(): void {
    const hue = this.director.dyn.hueShiftDeg;
    for (let i = 0; i < PALETTE_SIZE; i++) {
      this.palFlat[i * 3] = this.palSpring.values[i * 3];
      this.palFlat[i * 3 + 1] = this.palSpring.values[i * 3 + 1];
      this.palFlat[i * 3 + 2] = this.palSpring.values[i * 3 + 2] + (i === 0 ? 0 : hue);
    }
  }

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
    if (this.gpuFence) gl.deleteSync(this.gpuFence);
    this.gpuFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }

  /** Run simulation steps hidden behind the intro (paced by GPU fences). Returns true when finished. */
  warmup(remaining: { n: number }, features: FeatureTracker, s: SceneSettings): boolean {
    if (this.gpuBusy()) return false;
    const start = performance.now();
    let done = 0;
    while (remaining.n > 0 && done < WARMUP_MAX_STEPS_PER_TICK && performance.now() - start < WARMUP_BUDGET_MS) {
      done++;
      features.update(0, WARMUP_DT, false, 0, 1);
      this.director.update(WARMUP_DT * 2.5, features, this.palette, s, this.queue, null);
      this.syncDynamicParams(s);
      this.engine.step(WARMUP_DT, this.simTime, this.params, QUALITY_LEVELS[this.governor.level].pressure, this.queue);
      this.simTime += WARMUP_DT;
      remaining.n--;
    }
    this.engine.compose(this.params, this.palFlat, this.blur.value);
    this.engine.rotate(true);
    this.engine.present(this.params, 0, WARMUP_DT);
    this.fenceNow();
    return remaining.n <= 0;
  }

  private syncDynamicParams(s: SceneSettings): void {
    const d = this.director.dyn;
    this.params.vorticity = DEFAULT_SIM.vorticity * d.vorticityScale;
    this.params.current = DEFAULT_SIM.current * d.currentScale * s.motion;
    this.params.maxSpeed = DEFAULT_SIM.maxSpeed * (0.55 + 0.45 * s.motion);
    this.params.gyre = d.gyre;
    this.params.gloss = s.gloss / 100;
    this.params.dither = s.dither;
  }

  private beginTick(features: FeatureTracker, songTime: number, playing: boolean, s: SceneSettings): void {
    const q = QUALITY_LEVELS[this.engine.level];
    this.tickDt = 1 / q.tickHz;
    // Constant step size: no timing jitter can ever reach the physics.
    this.simDt = this.tickDt * s.flow;
    const dt = this.tickDt;
    this.palSpring.update(dt);
    this.smokeSpring.update(dt);
    this.blur.target = s.blur / 100;
    this.blur.update(dt);
    this.fillPalette();
    if (this.tickCount % SMOKE_REFRESH_TICKS === 0) this.refreshSmokeColors();
    features.update(songTime, dt, playing, CHAIN_LEAD_SEC, s.sensitivity);
    this.director.update(dt, features, this.palette, s, this.queue, this.statsReady ? this.statsPacked : null);
    this.syncDynamicParams(s);
    this.engine.stepVelocity(this.simDt, this.simTime, this.params, q.pressure, this.queue);
    this.tickCount++;
  }

  private finishTick(): void {
    this.engine.stepScalars(this.simDt, this.simTime, this.params);
    this.simTime += this.simDt;
    this.engine.compose(this.params, this.palFlat, this.blur.value);
    this.scheduleReadbacks(this.tickDt);
  }

  /** One display refresh. */
  frame(frameMs: number, features: FeatureTracker, songTime: number, playing: boolean, s: SceneSettings, cssW: number, cssH: number, dpr: number): void {
    this.probeFresh = false;
    const locked = s.lockLevel >= 0;
    const auto = this.governor.update(frameMs, locked);
    const target = locked ? s.lockLevel : s.powerSave ? Math.max(auto, 2) : auto;
    const aspectChanged = Math.abs(this.engine.dyeW / this.engine.dyeH - cssW / cssH) > 0.02;
    if (target !== this.engine.level || aspectChanged) this.engine.configure(cssW, cssH, dpr, target);
    if (this.engine.framesDirty) {
      // Fresh render targets: rebuild both displayed frames from the (resampled) fluid state.
      this.engine.compose(this.params, this.palFlat, this.blur.value);
      this.engine.rotate(true);
      this.stage = 0;
      this.phase = 0;
    }

    this.phase += Math.min(frameMs, 50) / 1000;
    if (this.stage === 2 && this.phase >= this.tickDt - 0.004) {
      this.shownDt = this.simDt;
      this.engine.rotate();
      this.phase = Math.min(Math.max(0, this.phase - this.tickDt), this.tickDt * 0.5);
      this.stage = 0;
    }
    if (this.stage !== 2 && !this.gpuBusy()) {
      if (this.stage === 0) {
        this.beginTick(features, songTime, playing, s);
        this.stage = 1;
        // Very slow displays (or a late frame): do both halves now.
        if (frameMs > this.tickDt * 870) {
          this.finishTick();
          this.stage = 2;
        }
        this.fenceNow();
      } else if (this.phase >= this.tickDt * 0.3) {
        this.finishTick();
        this.stage = 2;
        this.fenceNow();
      }
    }
    this.engine.present(this.params, Math.min(1, Math.max(0, this.phase / this.tickDt)), this.shownDt);
  }

  private scheduleReadbacks(dt: number): void {
    const e = this.engine;
    this.statsTimer += dt;
    this.probeTimer += dt;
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
    if (e.probe.poll()) this.probeFresh = true;
    if (this.statsTimer > STATS_INTERVAL_SEC) {
      this.statsTimer = 0;
      e.requestStats();
    }
    if (this.probeEnabled && this.probeTimer > PROBE_INTERVAL_SEC) {
      this.probeTimer = 0;
      e.requestProbe();
    }
  }

  /** OKLab L percentiles of the probe over a uv rectangle (origin top-left, like the DOM). */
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
    const low = view[Math.floor(PROBE_LOW_PERCENTILE * (n - 1))];
    const high = view[Math.floor(PROBE_HIGH_PERCENTILE * (n - 1))];
    // Peak-hold: the range widens instantly and narrows slowly, so a moving swirl cannot slip under the contrast margin.
    this.bgP10 = Math.min(low, this.bgP10 + PROBE_HOLD_RELEASE);
    this.bgP90 = Math.max(high, this.bgP90 - PROBE_HOLD_RELEASE);
  }
}
