// Invisible quality governor based on MISSED display frames, which works with or without GPU timers
// and on any refresh rate. (The old EMA-of-frame-time rule could never upgrade again under vsync.)
const WINDOW_SEC = 2;
const DEGRADE_MISS_RATIO = 0.14;
const UPGRADE_AFTER_SEC = 14;

export class QualityGovernor {
  level: number;
  missRatio = 0;
  /** Estimated display refresh interval in ms. */
  refreshMs = 16.7;
  private readonly samples = new Float32Array(90);
  private sampleN = 0;
  private winSec = 0;
  private frames = 0;
  private missed = 0;
  private cleanSec = 0;
  private backoff = 1;
  private sinceUpgrade = 1e3;

  constructor(
    private readonly maxLevel: number,
    startLevel: number,
  ) {
    this.level = startLevel;
  }

  update(frameMs: number, locked: boolean): number {
    if (frameMs <= 0 || frameMs > 250) return this.level; // tab switch / debugger pause
    this.samples[this.sampleN++ % this.samples.length] = frameMs;
    if (this.sampleN % 45 === 0) {
      const n = Math.min(this.sampleN, this.samples.length);
      const sorted = this.samples.slice(0, n).sort();
      // The fastest frames are present-only frames, so they reveal the true vsync interval.
      this.refreshMs = Math.min(34, Math.max(6, sorted[Math.floor(n * 0.15)]));
    }
    const budget = Math.max(16.7, this.refreshMs);
    this.frames++;
    if (frameMs > budget * 1.5) this.missed++;
    this.winSec += frameMs / 1000;
    this.sinceUpgrade += frameMs / 1000;
    if (this.winSec < WINDOW_SEC) return this.level;
    this.missRatio = this.missed / this.frames;
    const sec = this.winSec;
    this.winSec = 0;
    this.frames = 0;
    this.missed = 0;
    if (locked) return this.level;
    if (this.missRatio > DEGRADE_MISS_RATIO && this.level < this.maxLevel) {
      this.level++;
      this.cleanSec = 0;
      // If the last upgrade caused this, wait much longer before trying again (no oscillation).
      if (this.sinceUpgrade < 10) this.backoff = Math.min(16, this.backoff * 2);
    } else if (this.missRatio < 0.02) {
      this.cleanSec += sec;
      if (this.cleanSec > UPGRADE_AFTER_SEC * this.backoff && this.level > 0) {
        this.level--;
        this.cleanSec = 0;
        this.sinceUpgrade = 0;
      }
    } else {
      this.cleanSec = 0;
    }
    return this.level;
  }
}
