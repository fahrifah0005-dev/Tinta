// Offline analysis and demo-track synthesis live off the main thread (no task > 50 ms on the UI thread).
import { analyse, downmix } from "./analysis";
import type { AnalysisResult } from "./analysis";
import { renderDemoTrack } from "./synth";
import type { DemoTruth } from "./synth";

export type WorkerRequest =
  | { type: "analyse"; id: number; channels: Float32Array[]; sampleRate: number }
  | { type: "demo"; id: number; sampleRate: number };

export interface WorkerResponse {
  id: number;
  result: AnalysisResult;
  left?: Float32Array;
  right?: Float32Array;
  truth?: DemoTruth;
}

function transferablesOf(r: AnalysisResult): ArrayBuffer[] {
  return [r.bands.buffer, r.onsetTime.buffer, r.onsetStrength.buffer, r.onsetKind.buffer, r.novelty.buffer, r.intensity.buffer] as ArrayBuffer[];
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === "analyse") {
    const result = analyse(downmix(msg.channels), msg.sampleRate);
    const response: WorkerResponse = { id: msg.id, result };
    (self as unknown as Worker).postMessage(response, transferablesOf(result));
  } else {
    const track = renderDemoTrack(msg.sampleRate);
    const result = analyse(downmix([track.left, track.right]), msg.sampleRate);
    const response: WorkerResponse = { id: msg.id, result, left: track.left, right: track.right, truth: track.truth };
    (self as unknown as Worker).postMessage(response, [...transferablesOf(result), track.left.buffer, track.right.buffer] as ArrayBuffer[]);
  }
};
