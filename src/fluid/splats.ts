// Pre-allocated splat queue: the director pushes, the engine consumes once per frame (no per-frame allocation).
import { INK_SPLAT_MAX, MOMENTUM_SPLAT_MAX, SMOKE_SPLAT_MAX, VORTEX_MAX } from "./shaders";

export class SplatQueue {
  momN = 0;
  readonly mom = new Float32Array(MOMENTUM_SPLAT_MAX * 4);
  /** Velocity in height-units per second. */
  readonly momV = new Float32Array(MOMENTUM_SPLAT_MAX * 2);
  vortN = 0;
  /** x, y, radius, circulation (height-units per second). */
  readonly vort = new Float32Array(VORTEX_MAX * 4);
  inkN = 0;
  readonly ink = new Float32Array(INK_SPLAT_MAX * 4);
  readonly inkDir = new Float32Array(INK_SPLAT_MAX * 4);
  smokeN = 0;
  readonly smoke = new Float32Array(SMOKE_SPLAT_MAX * 4);
  readonly smokeColor = new Float32Array(SMOKE_SPLAT_MAX * 4);
  readonly smokeDir = new Float32Array(SMOKE_SPLAT_MAX * 2);
  dropped = 0;

  clear(): void {
    this.momN = 0;
    this.vortN = 0;
    this.inkN = 0;
    this.smokeN = 0;
  }

  momentum(x: number, y: number, radius: number, vx: number, vy: number): void {
    if (this.momN >= MOMENTUM_SPLAT_MAX) return void this.dropped++;
    const i = this.momN++;
    this.mom[i * 4] = x;
    this.mom[i * 4 + 1] = y;
    this.mom[i * 4 + 2] = radius;
    this.momV[i * 2] = vx;
    this.momV[i * 2 + 1] = vy;
  }

  vortex(x: number, y: number, radius: number, circulation: number): void {
    if (this.vortN >= VORTEX_MAX) return void this.dropped++;
    const i = this.vortN++;
    this.vort[i * 4] = x;
    this.vort[i * 4 + 1] = y;
    this.vort[i * 4 + 2] = radius;
    this.vort[i * 4 + 3] = circulation;
  }

  inkBlob(x: number, y: number, radius: number, amount: number, dirX: number, dirY: number, stretch: number, colorIndex: number): void {
    if (this.inkN >= INK_SPLAT_MAX) return void this.dropped++;
    const i = this.inkN++;
    this.ink[i * 4] = x;
    this.ink[i * 4 + 1] = y;
    this.ink[i * 4 + 2] = radius;
    this.ink[i * 4 + 3] = amount;
    this.inkDir[i * 4] = dirX;
    this.inkDir[i * 4 + 1] = dirY;
    this.inkDir[i * 4 + 2] = stretch;
    this.inkDir[i * 4 + 3] = colorIndex;
  }

  smokePuff(x: number, y: number, radius: number, amount: number, r: number, g: number, b: number, dirX: number, dirY: number, stretch: number): void {
    if (this.smokeN >= SMOKE_SPLAT_MAX) return void this.dropped++;
    const i = this.smokeN++;
    this.smoke[i * 4] = x;
    this.smoke[i * 4 + 1] = y;
    this.smoke[i * 4 + 2] = radius;
    this.smoke[i * 4 + 3] = amount;
    this.smokeColor[i * 4] = r;
    this.smokeColor[i * 4 + 1] = g;
    this.smokeColor[i * 4 + 2] = b;
    this.smokeColor[i * 4 + 3] = stretch;
    this.smokeDir[i * 2] = dirX;
    this.smokeDir[i * 2 + 1] = dirY;
  }
}
