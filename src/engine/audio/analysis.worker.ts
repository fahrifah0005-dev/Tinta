// Offline beat/onset analysis off the main thread.
import { analyse, downmix } from "./analysis";

export interface AnalyseRequest {
  id: number;
  channels: Float32Array[];
  sampleRate: number;
}

const scope = self as unknown as Worker;
scope.onmessage = (event: MessageEvent<AnalyseRequest>) => {
  const { id, channels, sampleRate } = event.data;
  const r = analyse(downmix(channels), sampleRate);
  scope.postMessage({ id, result: r }, [r.bands.buffer, r.onsetTime.buffer, r.onsetStrength.buffer, r.onsetKind.buffer, r.novelty.buffer, r.intensity.buffer] as ArrayBuffer[]);
};
