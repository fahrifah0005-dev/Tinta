// WebGL2 ink engine: persistent 6-colour concentration fluid + smoke layer + glass blur + dithered output.
// No allocation happens inside step()/render(): uniform scratch arrays and targets are created up front.
import { AsyncReader, GL, GpuTimer } from "../gl/glutil";
import type { DoubleTarget, Program, RenderTarget } from "../gl/glutil";
import { PALETTE_SIZE } from "../color/palette";
import { Rng } from "../core/rng";
import { BLUE_NOISE_SIZE, generateBlueNoise } from "./blueNoise";
import { BLUR_LEVELS, FRAG } from "./shaders";
import { SplatQueue } from "./splats";

export interface QualityLevel {
  dye: number;
  sim: number;
  pressure: number;
  smoke: number;
  /** Canvas backing-store scale relative to CSS pixels (1 = native up to the cap). */
  scale: number;
}

export const QUALITY_LEVELS: QualityLevel[] = [
  { dye: 720, sim: 200, pressure: 22, smoke: 0.8, scale: 1 },
  { dye: 540, sim: 160, pressure: 16, smoke: 0.7, scale: 0.85 },
  { dye: 400, sim: 128, pressure: 12, smoke: 0.65, scale: 0.7 },
  { dye: 300, sim: 96, pressure: 8, smoke: 0.6, scale: 0.55 },
  { dye: 170, sim: 64, pressure: 6, smoke: 0.6, scale: 0.4 },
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
}

export const DEFAULT_SIM: SimParams = {
  vorticity: 16,
  current: 1.7,
  relax: 0.1,
  gyre: 0,
  buoyancy: 0.5,
  velocityDecay: 0.06,
  sharpen: 0.5,
  smokeDecay: 0.55,
  smokeOpacity: 0.55,
  smokeTurbulence: 0.55,
  displaySharpness: 1.25,
  gloss: 0.12,
  vignette: 0.18,
  dither: true,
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
  final: Program;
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
  private down: RenderTarget[] = [];
  private up: RenderTarget[] = [];
  private statsTargetA!: RenderTarget;
  private statsTargetB!: RenderTarget;
  private probeTarget!: RenderTarget;
  private readonly blueNoise: WebGLTexture;
  private aspect = 16 / 9;

  private readonly scratchMomV = new Float32Array(32);
  private readonly scratchVort = new Float32Array(32);
  private readonly scratchHeavy = new Float32Array(PALETTE_SIZE);
  private readonly scratchSeed = new Float32Array(24);
  private readonly scratchTarget = new Float32Array(PALETTE_SIZE);
  /** Blur levels bound for the last render (for probe reuse). */
  private blurLow = 0;
  private blurMix = 0;
  private blurTop = 0;

  private constructor(readonly canvas: HTMLCanvasElement) {
    this.g = new GL(canvas);
    const g = this.g;
    this.gpuTimer = new GpuTimer(g.gl);
    const mk = (name: keyof Programs): Program => g.createProgram(name, FRAG[name]);
    this.p = {
      copy: mk("copy"), copyMrt: mk("copyMrt"), scale: mk("scale"), initInk: mk("initInk"), velSplat: mk("velSplat"),
      forces: mk("forces"), curl: mk("curl"), vorticity: mk("vorticity"), divergence: mk("divergence"),
      pressure: mk("pressure"), gradient: mk("gradient"), advectVel: mk("advectVel"), advectInk: mk("advectInk"),
      macInk: mk("macInk"), inkSplat: mk("inkSplat"), smokeSplat: mk("smokeSplat"), advectSmoke: mk("advectSmoke"),
      color: mk("color"), blurDown: mk("blurDown"), blurUp: mk("blurUp"), final: mk("final"), probe: mk("probe"), stats: mk("stats"),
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

  static async create(canvas: HTMLCanvasElement): Promise<InkEngine> {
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
    const maxSide = 1920;
    const scale = Math.min(dpr, 1.25) * q.scale;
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
      singles: [this.divergence, this.curl, this.inkTmp, this.colorRT, ...this.down.slice(1), ...this.up.slice(1)],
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

  /** One simulation substep. `queue` (optional) is consumed before the solver runs. */
  step(dt: number, time: number, P: SimParams, pressureIters: number, queue: SplatQueue | null): void {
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

  /** Compose colour, blur pyramid (only the levels needed) and present to the canvas. */
  render(P: SimParams, palette: Float32Array, blur01: number): void {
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

    const t = Math.min(BLUR_LEVELS, Math.max(0, blur01 * BLUR_LEVELS));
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

    p = this.p.final;
    g.use(p);
    this.bindBlurPair(p);
    g.sampler(p, "uBlue", 2, this.blueNoise);
    g.u1f(p, "uFrame", this.frame++);
    g.u1f(p, "uDither", P.dither ? 1 : 0);
    g.u1f(p, "uVignette", P.vignette);
    g.draw(null, this.canvas.width, this.canvas.height);
    this.gpuTimer.end();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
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
    this.bindBlurPair(p);
    g.draw(this.probeTarget);
    this.probe.request();
  }

  /** Test-only synchronous read of the composed colour (linear light, RGBA float). Not used in the hot path. */
  debugReadColor(w: number, h: number): Float32Array {
    const g = this.g;
    const gl = g.gl;
    const target = g.createTarget(w, h, g.formats.rgba32, 1, true, false);
    const p = this.p.probe;
    g.use(p);
    this.bindBlurPair(p);
    g.draw(target);
    const out = new Float32Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    g.deleteTarget(target);
    return out;
  }

  /** Test-only: mean total concentration (must stay 1) and per-colour means over the whole dye field. */
  debugConcentrations(): number[] {
    const g = this.g;
    const gl = g.gl;
    const target = g.createTarget(4, 4, g.formats.rgba32, 1, true, false);
    const out: number[] = [];
    const p = this.p.stats;
    g.use(p);
    g.u2f(p, "uCells", 4, 4);
    for (let t = 0; t < 2; t++) {
      g.sampler(p, "uTex", 0, this.ink.read.textures[t]);
      g.draw(target);
      const buf = new Float32Array(64);
      gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.FLOAT, buf);
      for (let c = 0; c < 4; c++) {
        let s = 0;
        for (let i = 0; i < 16; i++) s += buf[i * 4 + c];
        out.push(s / 16);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    g.deleteTarget(target);
    return out.slice(0, 4).concat(out.slice(4, 6));
  }

  get statsCells(): number {
    return STATS_CELLS;
  }
  get probeSize(): [number, number] {
    return [PROBE_W, PROBE_H];
  }
}
