// Invisible quality governor: EMA of frame time (GPU time when available) with hysteresis.
// It only ever changes one level at a time, and the engine resamples state so nothing pops.
const EMA_RATE = 0.06;
const DEGRADE_AFTER_SEC = 1.8;
const UPGRADE_AFTER_SEC = 9;
const DEGRADE_RATIO = 1.22;
const UPGRADE_RATIO = 0.62;

export class QualityGovernor {
  level: number;
  emaMs = 16;
  private overSec = 0;
  private underSec = 0;

  constructor(
    private readonly maxLevel: number,
    startLevel: number,
  ) {
    this.level = startLevel;
  }

  /** @param frameMs wall time between frames, @param budgetMs target (1000 / refresh or frame-cap). */
  update(frameMs: number, gpuMs: number, budgetMs: number, dt: number, locked: boolean): number {
    const cost = gpuMs > 0 ? Math.max(gpuMs, frameMs * 0.5) : frameMs;
    this.emaMs += (Math.min(cost, 200) - this.emaMs) * EMA_RATE;
    if (locked) return this.level;
    if (this.emaMs > budgetMs * DEGRADE_RATIO) {
      this.overSec += dt;
      this.underSec = 0;
    } else if (this.emaMs < budgetMs * UPGRADE_RATIO) {
      this.underSec += dt;
      this.overSec = 0;
    } else {
      this.overSec = Math.max(0, this.overSec - dt);
      this.underSec = Math.max(0, this.underSec - dt);
    }
    if (this.overSec > DEGRADE_AFTER_SEC && this.level < this.maxLevel) {
      this.level++;
      this.overSec = 0;
      this.emaMs = budgetMs;
    } else if (this.underSec > UPGRADE_AFTER_SEC && this.level > 0) {
      this.level--;
      this.underSec = 0;
      this.emaMs = budgetMs;
    }
    return this.level;
  }
}
