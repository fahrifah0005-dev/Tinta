// The Director turns audio features + time into continuous stirring and discrete drops.
// Everything it injects lives on in the fluid; nothing is an "effect with a lifetime".
import type { FeatureTracker } from "../audio/features";
import type { InkPalette } from "../color/palette";
import { Rng } from "../core/rng";
import type { SplatQueue } from "./splats";

export interface DirectorSettings {
  reactive: boolean;
  sensitivity: number;
  kick: number;
  snare: number;
  hat: number;
  bass: number;
  vocal: number;
  motion: number;
}

export interface DynamicParams {
  gyre: number;
  vorticityScale: number;
  currentScale: number;
  hueShiftDeg: number;
  smokeBoost: number;
}

const STIRRERS = 3;
const SMOKE_EMITTERS = 6;
const DROP_BUDGET_PER_SEC = 1.6;
const DROP_BUDGET_MAX = 2;
const AMBIENT_DROP_SEC = 6.5;
const SECTION_COOLDOWN_SEC = 12;
const SECTION_NOVELTY = 0.74;
/** A drop is not an impulse: it unfolds over this long with a sine-bell envelope. */
const BLOOM_SEC = 1.7;
const BLOOM_MAX = 6;
/** Stirring values were tuned per 60 Hz frame; multiply by dt * 60 so they are frame-rate independent. */
const REF_HZ = 60;
const GOVERNOR_COOLDOWN_SEC = 1.1;
const GOVERNOR_ERROR = 0.03;
const RECENT_POSITIONS = 4;
const MIN_POSITION_GAP = 0.22;
const TWO_PI = Math.PI * 2;

interface Bloom {
  live: boolean;
  age: number;
  x: number;
  y: number;
  radius: number;
  strength: number;
  dx: number;
  dy: number;
  color: number;
  stretch: number;
  amount: number;
}

interface Stirrer {
  fx: number;
  fy: number;
  px: number;
  py: number;
  ax: number;
  ay: number;
  color: number;
}

interface Emitter {
  fx: number;
  fy: number;
  px: number;
  py: number;
  rate: number;
  acc: number;
  tint: number;
}

export class Director {
  readonly dyn: DynamicParams = { gyre: 0, vorticityScale: 1, currentScale: 1, hueShiftDeg: 0, smokeBoost: 1 };
  /** Linear-light smoke colours (3 x rgb), refreshed by the scene when the palette moves. */
  readonly smokeRgb = new Float32Array(9);
  dropsSpawned = 0;

  private readonly blooms: Bloom[] = Array.from({ length: BLOOM_MAX }, () => ({ live: false, age: 0, x: 0, y: 0, radius: 0, strength: 0, dx: 0, dy: 0, color: 0, stretch: 1, amount: 0 }));
  private readonly rng: Rng;
  private readonly stirrers: Stirrer[] = [];
  private readonly emitters: Emitter[] = [];
  private readonly recent = new Float32Array(RECENT_POSITIONS * 2);
  private recentIdx = 0;
  private budget = DROP_BUDGET_MAX;
  private ambientTimer = 1.2;
  private sectionCooldown = 0;
  private governorCooldown = 0;
  private hueShiftTarget = 0;
  private t = 0;

  constructor(seed: number) {
    this.rng = new Rng(seed);
    const r = this.rng;
    for (let i = 0; i < STIRRERS; i++) {
      this.stirrers.push({
        fx: r.range(0.05, 0.13) * (1 + i * 0.37),
        fy: r.range(0.06, 0.15) * (1 + i * 0.29),
        px: r.range(0, TWO_PI),
        py: r.range(0, TWO_PI),
        ax: r.range(0.28, 0.42),
        ay: r.range(0.26, 0.4),
        color: 1 + i,
      });
    }
    for (let i = 0; i < SMOKE_EMITTERS; i++) {
      this.emitters.push({
        fx: r.range(0.04, 0.11) * (1 + i * 0.23),
        fy: r.range(0.05, 0.12) * (1 + i * 0.19),
        px: r.range(0, TWO_PI),
        py: r.range(0, TWO_PI),
        rate: r.range(2.2, 4.2),
        acc: r.next(),
        tint: i % 3,
      });
    }
    this.recent.fill(-1);
  }

  /** Schedule a drop: an ink bloom that opens gradually with a gentle vortex pair (mushroom / jellyfish). */
  drop(x: number, y: number, radius: number, strength: number, angle: number, colorIdx: number, stretch = 1, amount = 0.9): void {
    let slot = this.blooms.find((b) => !b.live);
    if (!slot) slot = this.blooms.reduce((a, b) => (a.age > b.age ? a : b));
    Object.assign(slot, { live: true, age: 0, x, y, radius, strength, dx: Math.cos(angle), dy: Math.sin(angle), color: colorIdx, stretch, amount });
    this.dropsSpawned++;
    this.recent[this.recentIdx * 2] = x;
    this.recent[this.recentIdx * 2 + 1] = y;
    this.recentIdx = (this.recentIdx + 1) % RECENT_POSITIONS;
  }

  private flushBlooms(dt: number, q: SplatQueue): void {
    for (const b of this.blooms) {
      if (!b.live) continue;
      const t0 = b.age / BLOOM_SEC;
      b.age += dt;
      const t1 = Math.min(1, b.age / BLOOM_SEC);
      // Share of the whole gesture that happens in this step (integral of the sine bell).
      const share = 0.5 * (Math.cos(Math.PI * t0) - Math.cos(Math.PI * t1));
      const grow = 0.45 + 0.55 * (1 - (1 - t1) * (1 - t1));
      const r = b.radius * grow;
      // Per-step opacity such that all steps together reach `amount`.
      const alpha = 1 - Math.pow(1 - Math.min(0.97, b.amount), share * 1.6);
      if (t0 < 0.7) q.inkBlob(b.x, b.y, r, alpha, b.dx, b.dy, b.stretch, b.color);
      const nx = -b.dy;
      const ny = b.dx;
      const sep = r * 0.85;
      const s = b.strength * share * 1.15;
      q.vortex(b.x + nx * sep, b.y + ny * sep, r * 1.1, s);
      q.vortex(b.x - nx * sep, b.y - ny * sep, r * 1.1, -s);
      q.momentum(b.x, b.y, r * 1.25, b.dx * s * 0.45, b.dy * s * 0.45);
      if (t1 >= 1) b.live = false;
    }
  }

  private freePosition(out: { x: number; y: number }): void {
    for (let attempt = 0; attempt < 6; attempt++) {
      const x = this.rng.range(0.06, 0.94);
      const y = this.rng.range(0.12, 0.94);
      let ok = true;
      for (let i = 0; i < RECENT_POSITIONS; i++) {
        const rx = this.recent[i * 2];
        if (rx < 0) continue;
        if (Math.hypot(x - rx, y - this.recent[i * 2 + 1]) < MIN_POSITION_GAP) ok = false;
      }
      out.x = x;
      out.y = y;
      if (ok) return;
    }
  }

  private readonly pos = { x: 0.5, y: 0.5 };

  private pickColor(p: InkPalette, oppositeChance: number): number {
    if (this.rng.next() < oppositeChance) return this.rng.next() < 0.6 ? 4 : 5;
    const r = this.rng.next();
    if (p.kind === "dark") return r < 0.6 ? 1 : r < 0.85 ? 2 : 3;
    return r < 0.42 ? 1 : r < 0.72 ? 2 : 3;
  }

  /** Feed one frame: queue continuous stirring, onset drops, smoke emission and the palette governor. */
  update(dt: number, f: FeatureTracker, p: InkPalette, s: DirectorSettings, q: SplatQueue, stats: Float32Array | null): void {
    this.t += dt;
    const t = this.t;
    const m = s.motion;
    this.budget = Math.min(DROP_BUDGET_MAX, this.budget + DROP_BUDGET_PER_SEC * dt);
    this.sectionCooldown -= dt;
    this.governorCooldown -= dt;

    const reactive = s.reactive && f.hasAnalysis;
    const bass = reactive ? f.bands[0] * 0.5 + f.bands[1] * 0.5 : 0;
    const mid = reactive ? f.bands[3] : 0;
    const air = reactive ? f.bands[4] : 0;
    const gain = s.sensitivity;
    const energy = reactive ? f.intensity : 0.25;

    // Continuous stirrers on Lissajous paths. Mid/vocal energy raises their speed and radius.
    for (let i = 0; i < STIRRERS; i++) {
      const st = this.stirrers[i];
      const wx = TWO_PI * st.fx;
      const wy = TWO_PI * st.fy;
      const x = 0.5 + st.ax * Math.sin(wx * t + st.px);
      const y = 0.5 + st.ay * Math.sin(wy * t + st.py);
      const vx = st.ax * wx * Math.cos(wx * t + st.px);
      const vy = st.ay * wy * Math.cos(wy * t + st.py);
      const push = (0.45 + 0.7 * mid * s.vocal * gain + 0.3 * energy) * m * dt * REF_HZ * 0.6;
      q.momentum(x, y, 0.09 + 0.04 * mid * s.vocal, vx * push, vy * push);
    }

    this.dyn.gyre = (reactive ? (bass * 0.22 + 0.05) * Math.sin(t * 0.13) * s.bass : 0.018 * Math.sin(t * 0.11)) * m;
    this.dyn.vorticityScale = 1 + 0.25 * mid * s.vocal + 0.1 * air;
    this.dyn.currentScale = (0.85 + 0.3 * energy + 0.18 * bass * s.bass) * (0.4 + 0.6 * m);
    this.dyn.smokeBoost = 1 + 0.6 * air * s.hat;

    // Section change: rotate the palette a little and add a burst of opposite-colour drops.
    if (reactive && f.novelty > SECTION_NOVELTY && this.sectionCooldown <= 0) {
      this.sectionCooldown = SECTION_COOLDOWN_SEC;
      this.hueShiftTarget = this.hueShiftTarget > 0 ? -16 : 16;
      for (let i = 0; i < 3; i++) {
        this.freePosition(this.pos);
        this.drop(this.pos.x, this.pos.y, this.rng.range(0.085, 0.12), 0.55 * m, -Math.PI / 2 + this.rng.gauss() * 0.7, this.pickColor(p, 0.7));
      }
    }
    this.dyn.hueShiftDeg += (this.hueShiftTarget - this.dyn.hueShiftDeg) * (1 - Math.exp(-dt / 9));

    // Onset-driven drops (events arrive early so the dipole lands on the beat).
    const oppositeChance = 0.28 + 0.3 * (reactive ? f.novelty : 0);
    for (let i = 0; i < f.eventCount && reactive; i++) {
      const kind = f.eventKind[i];
      const str = f.eventStrength[i] * gain;
      if (this.budget < 1) break;
      this.freePosition(this.pos);
      if (kind === 0) {
        if (str * s.kick < 0.24) continue;
        this.budget -= 1;
        this.drop(this.pos.x, this.pos.y, (0.07 + 0.045 * str) * (1 + 0.5 * bass), (0.32 + 0.32 * str) * s.kick * m, -Math.PI / 2 + this.rng.gauss() * 0.45, this.pickColor(p, oppositeChance * 0.6));
      } else if (kind === 1) {
        if (str * s.snare < 0.12) continue;
        this.budget -= 1;
        // Snare: an elongated streak that glides sideways.
        const dir = (this.rng.next() < 0.5 ? 0 : Math.PI) + this.rng.gauss() * 0.3;
        this.drop(this.pos.x, this.pos.y, 0.035 + 0.02 * str, (0.3 + 0.3 * str) * s.snare * m, dir, this.pickColor(p, 0.7), 2.8, 0.8);
      } else {
        if (str * s.hat < 0.35) continue;
        this.budget -= 0.35;
        // Hat: fine ripple on the surface + a tiny bright puff.
        q.momentum(this.pos.x, this.pos.y, 0.03, this.rng.gauss() * 0.035 * s.hat * m, this.rng.gauss() * 0.035 * s.hat * m);
        q.smokePuff(this.pos.x, this.pos.y, 0.028, 0.5, this.smokeRgb[3], this.smokeRgb[4], this.smokeRgb[5], 1, 0, 1);
      }
    }
    f.eventCount = 0;

    // Ambient drops keep complexity alive without audio (and in quiet passages).
    this.ambientTimer -= dt * (0.6 + energy);
    if (this.ambientTimer <= 0) {
      this.ambientTimer = AMBIENT_DROP_SEC * this.rng.range(0.6, 1.4);
      this.freePosition(this.pos);
      this.drop(this.pos.x, this.pos.y, this.rng.range(0.06, 0.1), this.rng.range(0.35, 0.7) * m, -Math.PI / 2 + this.rng.gauss() * 0.9, this.pickColor(p, 0.3));
    }

    this.flushBlooms(dt, q);

    // Smoke emitters on slow Lissajous paths: dense wisps everywhere, dissipating gently.
    for (let i = 0; i < SMOKE_EMITTERS; i++) {
      const e = this.emitters[i];
      e.acc += dt * e.rate * (0.8 + 0.6 * energy) * this.dyn.smokeBoost;
      if (e.acc < 1) continue;
      e.acc -= 1;
      const wx = TWO_PI * e.fx;
      const wy = TWO_PI * e.fy;
      const x = 0.5 + 0.46 * Math.sin(wx * t + e.px);
      const y = 0.5 + 0.44 * Math.sin(wy * t + e.py);
      const dx = Math.cos(wx * t + e.px) * wx;
      const dy = Math.cos(wy * t + e.py) * wy;
      const len = Math.hypot(dx, dy) + 1e-5;
      const o = e.tint * 3;
      q.smokePuff(x, y, this.rng.range(0.03, 0.06), 0.3 + 0.2 * air, this.smokeRgb[o], this.smokeRgb[o + 1], this.smokeRgb[o + 2], dx / len, dy / len, 2.4);
    }

    // Palette governor: if a colour is under-represented, drop some in the emptiest cell (never delete ink).
    if (stats && this.governorCooldown <= 0) this.governPalette(stats, p, q);
  }

  /** stats: 16x16 cells x (c0..c3) then (c4,c5,_,_) packed by the scene as [cells*6]. */
  private governPalette(stats: Float32Array, p: InkPalette, q: SplatQueue): void {
    const cells = stats.length / 6;
    let worst = -1;
    let worstErr = GOVERNOR_ERROR;
    for (let c = 0; c < 6; c++) {
      let mean = 0;
      for (let i = 0; i < cells; i++) mean += stats[i * 6 + c];
      mean /= cells;
      const err = p.targets[c] - mean;
      if (err > worstErr) {
        worstErr = err;
        worst = c;
      }
    }
    if (worst < 0) return;
    const side = Math.round(Math.sqrt(cells));
    let bestCell = 0;
    let bestVal = Infinity;
    for (let i = 0; i < cells; i++) {
      const v = stats[i * 6 + worst] + this.rng.next() * 0.04;
      if (v < bestVal) {
        bestVal = v;
        bestCell = i;
      }
    }
    const x = ((bestCell % side) + 0.5) / side;
    const y = (Math.floor(bestCell / side) + 0.5) / side;
    this.governorCooldown = GOVERNOR_COOLDOWN_SEC;
    this.drop(x, y, 0.1 + worstErr * 0.3, 0.55, -Math.PI / 2 + this.rng.gauss() * 0.6, worst, 1, 0.75);
  }
}
