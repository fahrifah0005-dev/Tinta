import ColorWorker from "./color.worker?worker&inline";
import type { ColorRequest, ColorResponse } from "./color.worker";
import type { ExtractedColor } from "./extract";

export const SAMPLE_SIZE = 64;

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (c: ExtractedColor[]) => void>();

function getWorker(): Worker {
  if (!worker) {
    worker = new ColorWorker();
    worker.onmessage = (e: MessageEvent<ColorResponse>) => {
      pending.get(e.data.id)?.(e.data.colors);
      pending.delete(e.data.id);
    };
  }
  return worker;
}

/** Downsample an image to 64x64 and extract colours in a worker. */
export async function extractFromImage(source: CanvasImageSource): Promise<ExtractedColor[]> {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  const pixels = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    const req: ColorRequest = { id, pixels };
    getWorker().postMessage(req, [pixels.buffer]);
  });
}
