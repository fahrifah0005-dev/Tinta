// Connects the page to the render host: a Web Worker with OffscreenCanvas when possible, main thread otherwise.
import { createHost } from "@/engine/host";
import type { FromHost, ToHost } from "@/engine/host";

export interface Renderer {
  send(m: ToHost, transfer?: Transferable[]): void;
  canvas: HTMLCanvasElement | OffscreenCanvas;
  offthread: boolean;
  dispose(): void;
}

function workerCapable(): boolean {
  try {
    if (typeof OffscreenCanvas === "undefined" || !("transferControlToOffscreen" in HTMLCanvasElement.prototype)) return false;
    return !!new OffscreenCanvas(1, 1).getContext("webgl2");
  } catch {
    return false;
  }
}

export function createRenderer(container: HTMLElement, onMessage: (m: FromHost) => void, forceMain = false): Renderer {
  const el = document.createElement("canvas");
  el.className = "ink-canvas";
  el.setAttribute("aria-hidden", "true");
  container.replaceChildren(el);

  if (!forceMain && workerCapable()) {
    const worker = new Worker(new URL("../engine/host.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<FromHost>) => onMessage(e.data);
    worker.onerror = (e) => onMessage({ type: "failed", message: e.message || "worker error" });
    const canvas = el.transferControlToOffscreen();
    return {
      canvas,
      offthread: true,
      send: (m, transfer) => worker.postMessage(m, transfer ?? []),
      dispose: () => worker.terminate(),
    };
  }
  const handle = createHost(onMessage);
  return { canvas: el, offthread: false, send: (m) => handle(m), dispose: () => handle({ type: "dispose" }) };
}
