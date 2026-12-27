import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { Controller } from "../app/controller";

const REFRESH_MS = 250;

export function Stats({ controller }: { controller: Controller }): ReactElement {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let last = 0;
    const hook = (t: number, _dt: number, now: number): void => {
      if (now - last < REFRESH_MS || !ref.current || !controller.scene) return;
      last = now;
      const sc = controller.scene;
      const e = sc.engine;
      const m = controller.metrics.summary(240);
      const a = controller.audio;
      ref.current.textContent =
        `fps ${(1000 / Math.max(m.meanMs, 0.1)).toFixed(1)}  frame ${m.meanMs.toFixed(1)} ms  p95 ${m.p95.toFixed(1)}  p99 ${m.p99.toFixed(1)}\n` +
        `jank ${m.jankPct.toFixed(1)}%  longtask ${controller.metrics.longTasks}  CLS ${controller.metrics.cls.toFixed(3)}\n` +
        `gpu ${e.gpuTimer.supported ? e.gpuTimer.lastMs.toFixed(1) + " ms" : "n/a"}  dye ${e.dyeW}x${e.dyeH}  sim ${e.simW}x${e.simH}  level ${e.level}\n` +
        `audio t ${t.toFixed(2)}s  out-lat ${(a.latency * 1000).toFixed(0)} ms  calib ${(a.calibrationSec * 1000).toFixed(0)} ms\n` +
        `drops ${sc.director.dropsSpawned}  queue-drop ${sc.queue.dropped}  bg L ${sc.bgP10.toFixed(2)}-${sc.bgP90.toFixed(2)}`;
    };
    controller.frameHooks.add(hook);
    return () => void controller.frameHooks.delete(hook);
  }, [controller]);
  return <pre className="stats" ref={ref} aria-hidden="true" />;
}
