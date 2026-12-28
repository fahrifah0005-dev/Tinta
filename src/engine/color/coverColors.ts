import { extractColors } from "./extract";
import type { ExtractedColor } from "./extract";

const SAMPLE_SIZE = 64;

/** Downsample an image to 64x64 and extract its dominant colours. */
export function extractFromImage(source: CanvasImageSource): ExtractedColor[] {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  return extractColors(ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data);
}
