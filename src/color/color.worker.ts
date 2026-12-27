import { extractColors } from "./extract";
import type { ExtractedColor } from "./extract";

export interface ColorRequest {
  id: number;
  pixels: Uint8ClampedArray;
}
export interface ColorResponse {
  id: number;
  colors: ExtractedColor[];
}

self.onmessage = (e: MessageEvent<ColorRequest>) => {
  const response: ColorResponse = { id: e.data.id, colors: extractColors(e.data.pixels) };
  (self as unknown as Worker).postMessage(response);
};
