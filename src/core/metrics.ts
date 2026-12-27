// Smoothness metrics: frame-time histogram, jank, long tasks, layout shift. All buffers are pre-allocated.
const CAPACITY = 4096;
const JANK_RATIO = 1.5;
const LONG_TASK_MS = 50;

export interface FrameSummary {
  frames: number;
  meanMs: number;
  p50: number;
  p95: number;
  p99: number;
  maxMs: number;
  jankPct: number;
  /** Combined score: share of frames beyond 1.5x median plus a penalty for the p99/p50 spread. */
  jankScore: number;
}

export class FrameMetrics {
  private readonly ring = new Float32Array(CAPACITY);
  private readonly scratch = new Float32Array(CAPACITY);
  private count = 0;
  private head = 0;
  longTasks = 0;
  longestTaskMs = 0;
  loafCount = 0;
  cls = 0;

  constructor() {
    this.observe("longtask", (e) => {
      this.longTasks++;
      this.longestTaskMs = Math.max(this.longestTaskMs, e.duration);
      void LONG_TASK_MS;
    });
    this.observe("long-animation-frame", () => {
      this.loafCount++;
    });
    this.observe("layout-shift", (e) => {
      const shift = e as PerformanceEntry & { value: number; hadRecentInput: boolean };
      if (!shift.hadRecentInput) this.cls += shift.value;
    });
  }

  private observe(type: string, cb: (e: PerformanceEntry) => void): void {
    if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes(type)) return;
    new PerformanceObserver((list) => list.getEntries().forEach(cb)).observe({ type, buffered: true });
  }

  push(frameMs: number): void {
    this.ring[this.head] = frameMs;
    this.head = (this.head + 1) % CAPACITY;
    if (this.count < CAPACITY) this.count++;
  }

  reset(): void {
    this.count = 0;
    this.head = 0;
    this.longTasks = 0;
    this.longestTaskMs = 0;
    this.loafCount = 0;
  }

  summary(lastN = CAPACITY): FrameSummary {
    const n = Math.min(this.count, lastN);
    if (n === 0) return { frames: 0, meanMs: 0, p50: 0, p95: 0, p99: 0, maxMs: 0, jankPct: 0, jankScore: 0 };
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = this.ring[(this.head - 1 - i + CAPACITY * 2) % CAPACITY];
      this.scratch[i] = v;
      sum += v;
    }
    const view = this.scratch.subarray(0, n).sort();
    const q = (p: number): number => view[Math.min(n - 1, Math.floor(p * (n - 1)))];
    const p50 = q(0.5);
    let jank = 0;
    for (let i = 0; i < n; i++) if (view[i] > p50 * JANK_RATIO) jank++;
    const jankPct = (jank / n) * 100;
    return { frames: n, meanMs: sum / n, p50, p95: q(0.95), p99: q(0.99), maxMs: view[n - 1], jankPct, jankScore: jankPct + Math.max(0, q(0.99) / Math.max(p50, 0.1) - 1) * 5 };
  }
}
