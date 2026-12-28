// WebGL2 ink engine: persistent 6-colour concentration fluid + smoke layer + glass blur + dithered output.
// No allocation happens inside step()/render(): uniform scratch arrays and targets are created up front.
import { AsyncReader, GL, GpuTimer } from "../gl/glutil";
import type { DoubleTarget, Program, RenderTarget } from "../gl/glutil";
import { PALETTE_SIZE } from "../color/palette";
import { Rng } from "../core/rng";
import { BLUE_NOISE_SIZE, generateBlueNoise } from "./blueNoise";
import { BLUR_LEVELS, FRAG, VORTEX_MAX } from "./shaders";
import { SplatQueue } from "./splats";

export interface QualityLevel {
  dye: number;
  sim: number;
  pressure: number;
  smoke: number;
  /** Canvas backing-store scale relative to CSS pixels (1 = native up to the cap). */
  scale: number;
  /** Simulation ticks per second; the display interpolates between ticks. */
  tickHz: number;
}

export const QUALITY_LEVELS: QualityLevel[] = [
  { dye: 720, sim: 200, pressure: 22, smoke: 0.8, scale: 1, tickHz: 30 },
  { dye: 540, sim: 160, pressure: 16, smoke: 0.7, scale: 0.9, tickHz: 30 },
  { dye: 400, sim: 128, pressure: 12, smoke: 0.65, scale: 0.8, tickHz: 30 },
  { dye: 300, sim: 96, pressure: 8, smoke: 0.6, scale: 0.65, tickHz: 24 },
  { dye: 170, sim: 64, pressure: 6, smoke: 0.6, scale: 0.5, tickHz: 20 },
];

export interface SimParams {
  vorticity: number;
  current: number;
  relax: number;
  gyre: number;
  buoyancy: number;
  velocityDecay: number;
  sharpen: number;
  smokeDecay: number;
  smokeOpacity: number;
  smokeTurbulence: number;
  displaySharpness: number;
  gloss: number;
  vignette: number;
  dither: boolean;
  /** Speed ceiling in screen heights per second. */
  maxSpeed: number;
}

export const DEFAULT_SIM: SimParams = {
  vorticity: 13,
  current: 1.4,
  relax: 0.1,
  gyre: 0,
  buoyancy: 0.3,
  velocityDecay: 0.14,
  sharpen: 0.5,
  smokeDecay: 0.55,
  smokeOpacity: 0.55,
  smokeTurbulence: 0.55,
  displaySharpness: 1.25,
  gloss: 0.12,
  vignette: 0.18,
  dither: true,
  maxSpeed: 0.16,
};

const STATS_CELLS = 16;
const PROBE_W = 32;
const PROBE_H = 18;
const BLUR_BLEND = 0.55;

interface Programs {
  copy: Program;
  copyMrt: Program;
  scale: Program;
  initInk: Program;
  velSplat: Program;
  forces: Program;
  curl: Program;
  vorticity: Program;
  divergence: Program;
  pressure: Program;
  gradient: Program;
  advectVel: Program;
  advectInk: Program;
  macInk: Program;
  inkSplat: Program;
  smokeSplat: Program;
  advectSmoke: Program;
  color: Program;
  blurDown: Program;
  blurUp: Program;
  compose: Program;
  present: Program;
  probe: Program;
  stats: Program;
}

export class InkEngine {
  readonly g: GL;
  readonly gpuTimer: GpuTimer;
  level = 0;
  dyeW = 0;
  dyeH = 0;
  simW = 0;
  simH = 0;
  frame = 0;
  statsA!: AsyncReader;
  statsB!: AsyncReader;
  probe!: AsyncReader;

  private readonly p: Programs;
  private vel!: DoubleTarget;
  private pressure!: DoubleTarget;
  private divergence!: RenderTarget;
  private curl!: RenderTarget;
  private ink!: DoubleTarget;
  private inkTmp!: RenderTarget;
  private smoke!: DoubleTarget;
  private colorRT!: RenderTarget;
  /** Composed frames: previous and current are on screen (interpolated), back is being built. */
  private framePrev!: RenderTarget;
  private frameCurr!: RenderTarget;
  private frameBack!: RenderTarget;
  private velShown!: RenderTarget;
  private velBack!: RenderTarget;
  /** True after (re)allocation until frames have been rebuilt. */
  framesDirty = true;
  private down: RenderTarget[] = [];
  private up: RenderTarget[] = [];
  private statsTargetA!: RenderTarget;
  private statsTargetB!: RenderTarget;
  private probeTarget!: RenderTarget;
  private readonly blueNoise: WebGLTexture;
  private aspect = 16 / 9;

  private readonly scratchMomV = new Float32Array(32);
  private readonly scratchVort = new Float32Array(VORTEX_MAX * 4);
  private readonly scratchHeavy = new Float32Array(PALETTE_SIZE);
  private readonly scratchSeed = new Float32Array(24);
  private readonly scratchTarget = new Float32Array(PALETTE_SIZE);
  private blurLow = 0;
  private blurMix = 0;
  private blurTop = 0;

  private constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.g = new GL(canvas);
    const g = this.g;
    this.gpuTimer = new GpuTimer(g.gl);
    const mk = (name: keyof Programs): Program => g.createProgram(name, FRAG[name]);
    this.p = {
      copy: mk("copy"), copyMrt: mk("copyMrt"), scale: mk("scale"), initInk: mk("initInk"), velSplat: mk("velSplat"),
      forces: mk("forces"), curl: mk("curl"), vorticity: mk("vorticity"), divergence: mk("divergence"),
      pressure: mk("pressure"), gradient: mk("gradient"), advectVel: mk("advectVel"), advectInk: mk("advectInk"),
      macInk: mk("macInk"), inkSplat: mk("inkSplat"), smokeSplat: mk("smokeSplat"), advectSmoke: mk("advectSmoke"),
      color: mk("color"), blurDown: mk("blurDown"), blurUp: mk("blurUp"), compose: mk("compose"), present: mk("present"), probe: mk("probe"), stats: mk("stats"),
    };
    const gl = g.gl;
    const noise = generateBlueNoise();
    this.blueNoise = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.blueNoise);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, BLUE_NOISE_SIZE, BLUE_NOISE_SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, noise);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  }

  static async create(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<InkEngine> {
    const engine = new InkEngine(canvas);
    await engine.g.whenProgramsReady();
    return engine;
  }

  get quality(): QualityLevel {
    return QUALITY_LEVELS[this.level];
  }

  /** Resize the canvas backing store and (re)allocate simulation targets, resampling existing state. */
  configure(cssW: number, cssH: number, dpr: number, level: number): void {
    const q = QUALITY_LEVELS[level];
    const maxSide = 2560;
    const scale = Math.min(dpr, 1.5) * q.scale;
    const w = Math.max(2, Math.min(maxSide, Math.round(cssW * scale)));
    const h = Math.max(2, Math.round((cssH * w) / cssW));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const aspect = cssW / cssH;
    const dyeH = q.dye;
    const dyeW = Math.round(dyeH * aspect);
    if (dyeW === this.dyeW && dyeH === this.dyeH) {
      this.level = level;
      return;
    }
    this.aspect = aspect;
    this.allocate(dyeW, dyeH, Math.round(q.sim * aspect), q.sim, Math.round(dyeW * q.smoke), Math.round(dyeH * q.smoke));
    this.level = level;
  }

  private allocate(dyeW: number, dyeH: number, simW: number, simH: number, smokeW: number, smokeH: number): void {
    const g = this.g;
    const f = g.formats;
    const old = this.dyeW > 0 ? { vel: this.vel, ink: this.ink, smoke: this.smoke } : null;
    const oldResources = this.dyeW > 0 ? this.snapshotResources() : null;

    this.dyeW = dyeW;
    this.dyeH = dyeH;
    this.simW = simW;
    this.simH = simH;

    this.vel = g.createDouble(simW, simH, f.rg16);
    this.pressure = g.createDouble(simW, simH, f.r16);
    this.divergence = g.createTarget(simW, simH, f.r16);
    this.curl = g.createTarget(simW, simH, f.r16);
    this.ink = g.createDouble(dyeW, dyeH, f.rgba16, 2);
    this.inkTmp = g.createTarget(dyeW, dyeH, f.rgba16, 2);
    this.smoke = g.createDouble(smokeW, smokeH, f.rgba16);
    this.colorRT = g.createTarget(dyeW, dyeH, f.rgba16);
    this.framePrev = g.createTarget(dyeW, dyeH, f.rgba16);
    this.frameCurr = g.createTarget(dyeW, dyeH, f.rgba16);
    this.frameBack = g.createTarget(dyeW, dyeH, f.rgba16);
    this.velShown = g.createTarget(simW, simH, f.rg16);
    this.velBack = g.createTarget(simW, simH, f.rg16);
    this.framesDirty = true;
    this.down = [];
    this.up = [];
    for (let k = 1; k <= BLUR_LEVELS; k++) {
      const w = Math.max(2, Math.ceil(dyeW / 2 ** k));
      const h = Math.max(2, Math.ceil(dyeH / 2 ** k));
      this.down[k] = g.createTarget(w, h, f.rgba16);
      this.up[k] = g.createTarget(w, h, f.rgba16);
    }
    if (!this.statsTargetA) {
      this.statsTargetA = g.createTarget(STATS_CELLS, STATS_CELLS, f.rgba32, 1, true, false);
      this.statsTargetB = g.createTarget(STATS_CELLS, STATS_CELLS, f.rgba32, 1, true, false);
      this.probeTarget = g.createTarget(PROBE_W, PROBE_H, f.rgba32, 1, true, false);
      this.statsA = new AsyncReader(g, this.statsTargetA);
      this.statsB = new AsyncReader(g, this.statsTargetB);
      this.probe = new AsyncReader(g, this.probeTarget);
    }

    if (old && oldResources) {
      this.copyInto(old.vel.read, this.vel.read, false);
      this.copyInto(old.ink.read, this.ink.read, true);
      this.copyInto(old.smoke.read, this.smoke.read, false);
      this.freeResources(oldResources);
    }
  }

  private snapshotResources(): { doubles: DoubleTarget[]; singles: RenderTarget[] } {
    return {
      doubles: [this.vel, this.pressure, this.ink, this.smoke],
      singles: [this.divergence, this.curl, this.inkTmp, this.colorRT, this.framePrev, this.frameCurr, this.frameBack, this.velShown, this.velBack, ...this.down.slice(1), ...this.up.slice(1)],
    };
  }

  private freeResources(r: { doubles: DoubleTarget[]; singles: RenderTarget[] }): void {
    for (const d of r.doubles) this.g.deleteDouble(d);
    for (const s of r.singles) this.g.deleteTarget(s);
  }

  /** Bilinear resample of a target's contents (used on quality/size changes: no visible pop). */
  private copyInto(src: RenderTarget, dst: RenderTarget, mrt: boolean): void {
    const g = this.g;
    const prog = mrt ? this.p.copyMrt : this.p.copy;
    g.use(prog);
    if (mrt) {
      g.sampler(prog, "uTex0", 0, src.textures[0]);
      g.sampler(prog, "uTex1", 1, src.textures[1]);
    } else {
      g.sampler(prog, "uTex", 0, src.textures[0]);
    }
    g.draw(dst);
  }

  /** Fill the ink with a smooth periodic noise partition following the palette's target proportions. */
  seed(targets: number[], seed: number): void {
    const g = this.g;
    const rng = new Rng(seed);
    for (let i = 0; i < this.scratchSeed.length; i++) this.scratchSeed[i] = rng.range(0, 6.2831853);
    for (let i = 0; i < PALETTE_SIZE; i++) this.scratchTarget[i] = Math.max(0.02, targets[i]);
    const p = this.p.initInk;
    g.use(p);
    g.u4fv(p, "uSeed", this.scratchSeed);
    g.u1fv(p, "uTarget", this.scratchTarget);
    g.u1f(p, "uGain", 2.6);
    g.draw(this.ink.write);
    this.ink.swap();
    this.g.gl.bindFramebuffer(this.g.gl.FRAMEBUFFER, this.vel.read.fbo);
    this.g.gl.clearColor(0, 0, 0, 0);
    this.g.gl.clear(this.g.gl.COLOR_BUFFER_BIT);
    this.g.gl.bindFramebuffer(this.g.gl.FRAMEBUFFER, this.smoke.read.fbo);
    this.g.gl.clear(this.g.gl.COLOR_BUFFER_BIT);
  }

  setHeaviness(h: number[]): void {
    for (let i = 0; i < PALETTE_SIZE; i++) this.scratchHeavy[i] = h[i];
  }

  /** One full simulation step (used for warm-up). */
  step(dt: number, time: number, P: SimParams, pressureIters: number, queue: SplatQueue | null): void {
    this.stepVelocity(dt, time, P, pressureIters, queue);
    this.stepScalars(dt, time, P);
  }

  /** First half of a tick: splats, forces and the pressure solve. */
  stepVelocity(dt: number, time: number, P: SimParams, pressureIters: number, queue: SplatQueue | null): void {
    const g = this.g;
    const simTexelX = 1 / this.simW;
    const simTexelY = 1 / this.simH;
    if (queue) this.applySplats(queue);

    // Forces: base current, gyre, buoyancy.
    let p = this.p.forces;
    g.use(p);
    g.sampler(p, "uVel", 0, this.vel.read.textures[0]);
    g.sampler(p, "uInk0", 1, this.ink.read.textures[0]);
    g.sampler(p, "uInk1", 2, this.ink.read.textures[1]);
    g.u1f(p, "uDt", dt);
    g.u1f(p, "uTime", time);
    g.u1f(p, "uAspect", this.aspect);
    g.u1f(p, "uSimH", this.simH);
    g.u1f(p, "uCurrent", P.current);
    g.u1f(p, "uRelax", P.relax);
    g.u1f(p, "uGyre", P.gyre);
    g.u1f(p, "uBuoy", P.buoyancy);
    g.u1fv(p, "uHeavy", this.scratchHeavy);
    g.u1f(p, "uMaxSpeed", P.maxSpeed);
    g.draw(this.vel.write);
    this.vel.swap();

    p = this.p.curl;
    g.use(p);
    g.sampler(p, "uVel", 0, this.vel.read.textures[0]);
    g.u2f(p, "uTexel", simTexelX, simTexelY);
    g.draw(this.curl);

    p = this.p.vorticity;
    g.use(p);
    g.sampler(p, "uVel", 0, this.vel.read.textures[0]);
    g.sampler(p, "uCurl", 1, this.curl.textures[0]);
    g.u2f(p, "uTexel", simTexelX, simTexelY);
    g.u1f(p, "uStrength", P.vorticity);
    g.u1f(p, "uDt", dt);
    g.draw(this.vel.write);
    this.vel.swap();

    p = this.p.divergence;
    g.use(p);
    g.sampler(p, "uVel", 0, this.vel.read.textures[0]);
    g.u2f(p, "uTexel", simTexelX, simTexelY);
    g.draw(this.divergence);

    p = this.p.scale;
    g.use(p);
    g.sampler(p, "uTex", 0, this.pressure.read.textures[0]);
    g.u1f(p, "uValue", 0.8);
    g.draw(this.pressure.write);
    this.pressure.swap();

    p = this.p.pressure;
    g.use(p);
    g.sampler(p, "uDiv", 1, this.divergence.textures[0]);
    g.u2f(p, "uTexel", simTexelX, simTexelY);
    for (let i = 0; i < pressureIters; i++) {
      g.bindTexture(0, this.pressure.read.textures[0]);
      g.u1i(p, "uPressure", 0);
      g.draw(this.pressure.write);
      this.pressure.swap();
    }

    p = this.p.gradient;
    g.use(p);
    g.sampler(p, "uPressure", 0, this.pressure.read.textures[0]);
    g.sampler(p, "uVel", 1, this.vel.read.textures[0]);
    g.u2f(p, "uTexel", simTexelX, simTexelY);
    g.draw(this.vel.write);
    this.vel.swap();

    p = this.p.advectVel;
    g.use(p);
    g.sampler(p, "uVel", 0, this.vel.read.textures[0]);
    g.u2f(p, "uTexel", simTexelX, simTexelY);
    g.u1f(p, "uDt", dt);
    g.u1f(p, "uDecay", Math.exp(-P.velocityDecay * dt));
    g.draw(this.vel.write);
    this.vel.swap();

  }

  /** Second half of a tick: ink and smoke advection. */
  stepScalars(dt: number, time: number, P: SimParams): void {
    const g = this.g;
    const simTexelX = 1 / this.simW;
    const simTexelY = 1 / this.simH;
    let p: Program;
    // Ink: MacCormack predictor + limited corrector (+ sharpen + renormalise).
    p = this.p.advectInk;
    g.use(p);
    g.sampler(p, "uSrc0", 0, this.ink.read.textures[0]);
    g.sampler(p, "uSrc1", 1, this.ink.read.textures[1]);
    g.sampler(p, "uVel", 2, this.vel.read.textures[0]);
    g.u2f(p, "uSimTexel", simTexelX, simTexelY);
    g.u1f(p, "uDt", dt);
    g.draw(this.inkTmp);

    p = this.p.macInk;
    g.use(p);
    g.sampler(p, "uSrc0", 0, this.ink.read.textures[0]);
    g.sampler(p, "uSrc1", 1, this.ink.read.textures[1]);
    g.sampler(p, "uHat0", 2, this.inkTmp.textures[0]);
    g.sampler(p, "uHat1", 3, this.inkTmp.textures[1]);
    g.sampler(p, "uVel", 4, this.vel.read.textures[0]);
    g.u2f(p, "uSimTexel", simTexelX, simTexelY);
    g.u1f(p, "uDt", dt);
    g.u1f(p, "uSharpen", P.sharpen);
    g.draw(this.ink.write);
    this.ink.swap();

    p = this.p.advectSmoke;
    g.use(p);
    g.sampler(p, "uSmoke", 0, this.smoke.read.textures[0]);
    g.sampler(p, "uVel", 1, this.vel.read.textures[0]);
    g.u2f(p, "uSimTexel", simTexelX, simTexelY);
    g.u1f(p, "uDt", dt);
    g.u1f(p, "uDecay", Math.exp(-P.smokeDecay * dt));
    g.u1f(p, "uTime", time);
    g.u1f(p, "uTurb", P.smokeTurbulence);
    g.u1f(p, "uAspect", this.aspect);
    g.u1f(p, "uSimH", this.simH);
    g.draw(this.smoke.write);
    this.smoke.swap();
  }

  private applySplats(q: SplatQueue): void {
    const g = this.g;
    if (q.momN > 0 || q.vortN > 0) {
      for (let i = 0; i < q.momN * 2; i++) this.scratchMomV[i] = q.momV[i] * this.simH;
      for (let i = 0; i < q.vortN; i++) {
        this.scratchVort[i * 4] = q.vort[i * 4];
        this.scratchVort[i * 4 + 1] = q.vort[i * 4 + 1];
        this.scratchVort[i * 4 + 2] = q.vort[i * 4 + 2];
        this.scratchVort[i * 4 + 3] = q.vort[i * 4 + 3] * this.simH;
      }
      const p = this.p.velSplat;
      g.use(p);
      g.sampler(p, "uVel", 0, this.vel.read.textures[0]);
      g.u1f(p, "uAspect", this.aspect);
      g.u1i(p, "uMomN", q.momN);
      g.u1i(p, "uVortN", q.vortN);
      g.u4fv(p, "uMom", q.mom);
      g.u2fv(p, "uMomV", this.scratchMomV);
      g.u4fv(p, "uVort", this.scratchVort);
      g.draw(this.vel.write);
      this.vel.swap();
    }
    if (q.inkN > 0) {
      const p = this.p.inkSplat;
      g.use(p);
      g.sampler(p, "uInk0", 0, this.ink.read.textures[0]);
      g.sampler(p, "uInk1", 1, this.ink.read.textures[1]);
      g.u1f(p, "uAspect", this.aspect);
      g.u1i(p, "uN", q.inkN);
      g.u4fv(p, "uSp", q.ink);
      g.u4fv(p, "uSd", q.inkDir);
      g.draw(this.ink.write);
      this.ink.swap();
    }
    if (q.smokeN > 0) {
      const p = this.p.smokeSplat;
      g.use(p);
      g.sampler(p, "uSmoke", 0, this.smoke.read.textures[0]);
      g.u1f(p, "uAspect", this.aspect);
      g.u1i(p, "uN", q.smokeN);
      g.u4fv(p, "uSp", q.smoke);
      g.u4fv(p, "uSc", q.smokeColor);
      g.u2fv(p, "uSd", q.smokeDir);
      g.draw(this.smoke.write);
      this.smoke.swap();
    }
    q.clear();
  }

  /** Colour the ink, build the blur pyramid (only the levels needed) and write the back frame. */
  compose(P: SimParams, palette: Float32Array, blur01: number): void {
    const g = this.g;
    const gl = g.gl;
    this.gpuTimer.begin();
    let p = this.p.color;
    g.use(p);
    g.sampler(p, "uInk0", 0, this.ink.read.textures[0]);
    g.sampler(p, "uInk1", 1, this.ink.read.textures[1]);
    g.sampler(p, "uSmoke", 2, this.smoke.read.textures[0]);
    g.u3fv(p, "uPal", palette);
    g.u1f(p, "uSharp", P.displaySharpness);
    g.u1f(p, "uSmokeOpacity", P.smokeOpacity);
    g.u1f(p, "uGloss", P.gloss);
    g.u2f(p, "uTexel", 1 / this.dyeW, 1 / this.dyeH);
    g.draw(this.colorRT);

    const t = Math.min(BLUR_LEVELS - 0.0001, Math.max(0, blur01 * BLUR_LEVELS));
    const low = Math.min(BLUR_LEVELS, Math.floor(t));
    const frac = t - low;
    // One level above `low` is always built when blurring, so crossing an integer level never pops.
    const top = t > 0 ? Math.min(BLUR_LEVELS, low + 1) : 0;
    this.blurTop = top;
    this.blurLow = low;
    this.blurMix = low >= BLUR_LEVELS ? 0 : frac;

    if (top > 0) {
      p = this.p.blurDown;
      g.use(p);
      for (let k = 1; k <= top; k++) {
        const src = k === 1 ? this.colorRT : this.down[k - 1];
        g.sampler(p, "uTex", 0, src.textures[0]);
        g.u2f(p, "uHalfPixel", 0.5 / src.width, 0.5 / src.height);
        g.draw(this.down[k]);
      }
      p = this.p.blurUp;
      g.use(p);
      for (let k = top - 1; k >= 1; k--) {
        const small = k + 1 === top ? this.down[top] : this.up[k + 1];
        g.sampler(p, "uSmall", 0, small.textures[0]);
        g.sampler(p, "uBig", 1, this.down[k].textures[0]);
        g.u2f(p, "uHalfPixel", 0.5 / small.width, 0.5 / small.height);
        g.u1f(p, "uBlend", BLUR_BLEND);
        g.draw(this.up[k]);
      }
    }

    p = this.p.compose;
    g.use(p);
    this.bindBlurPair(p);
    g.draw(this.frameBack);

    // Keep the velocity that produced this frame for motion-compensated display.
    g.use(this.p.copy);
    g.sampler(this.p.copy, "uTex", 0, this.vel.read.textures[0]);
    g.draw(this.velBack);
    this.gpuTimer.end();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Make the freshly composed frame current. With `both`, the previous frame is replaced too. */
  rotate(both = false): void {
    const oldPrev = this.framePrev;
    this.framePrev = this.frameCurr;
    this.frameCurr = this.frameBack;
    this.frameBack = oldPrev;
    const v = this.velShown;
    this.velShown = this.velBack;
    this.velBack = v;
    if (both) {
      this.copyInto(this.frameCurr, this.framePrev, false);
      this.framesDirty = false;
    }
  }

  /** Draw to the canvas: cheap, runs every display refresh. `alpha` in 0..1 between the two ticks. */
  present(P: SimParams, alpha: number, tickDt: number): void {
    const g = this.g;
    const p = this.p.present;
    g.use(p);
    g.sampler(p, "uPrev", 0, this.framePrev.textures[0]);
    g.sampler(p, "uCurr", 1, this.frameCurr.textures[0]);
    g.sampler(p, "uVel", 2, this.velShown.textures[0]);
    g.sampler(p, "uBlue", 3, this.blueNoise);
    g.u2f(p, "uSimTexel", 1 / this.simW, 1 / this.simH);
    g.u1f(p, "uDt", tickDt);
    g.u1f(p, "uAlpha", alpha);
    g.u1f(p, "uFrame", this.frame++ % 1024);
    g.u1f(p, "uDither", P.dither ? 1 : 0);
    g.u1f(p, "uVignette", P.vignette);
    g.draw(null, this.canvas.width, this.canvas.height);
  }

  /** Texture for blur level k: 0 = sharp colour, top = last down level, otherwise the up-pyramid. */
  private levelTarget(k: number): RenderTarget {
    if (k === 0) return this.colorRT;
    return k >= this.blurTop ? this.down[k] : this.up[k];
  }

  private bindBlurPair(p: Program): void {
    const g = this.g;
    const a = this.levelTarget(this.blurLow);
    const b = this.levelTarget(Math.min(BLUR_LEVELS, this.blurLow + 1));
    g.sampler(p, "uA", 0, a.textures[0]);
    g.sampler(p, "uB", 1, b.textures[0]);
    g.u2f(p, "uTexA", 1 / a.width, 1 / a.height);
    g.u2f(p, "uTexB", 1 / b.width, 1 / b.height);
    g.u1f(p, "uMix", this.blurMix);
  }

  /** Cheap statistics + lyric-background probe, both read back asynchronously. */
  requestStats(): void {
    if (this.statsA.busy || this.statsB.busy) return;
    const g = this.g;
    const p = this.p.stats;
    g.use(p);
    g.u2f(p, "uCells", STATS_CELLS, STATS_CELLS);
    g.sampler(p, "uTex", 0, this.ink.read.textures[0]);
    g.draw(this.statsTargetA);
    g.sampler(p, "uTex", 0, this.ink.read.textures[1]);
    g.draw(this.statsTargetB);
    this.statsA.request();
    this.statsB.request();
  }

  requestProbe(): void {
    if (this.probe.busy) return;
    const g = this.g;
    const p = this.p.probe;
    g.use(p);
    g.sampler(p, "uTex", 0, this.frameCurr.textures[0]);
    g.draw(this.probeTarget);
    this.probe.request();
  }

  get statsCells(): number {
    return STATS_CELLS;
  }
  get probeSize(): [number, number] {
    return [PROBE_W, PROBE_H];
  }
}
