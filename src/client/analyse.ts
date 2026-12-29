// Decode a whole track and run beat/onset analysis in a worker, while <audio> is already playing.
import type { AnalysisResult } from "@/engine/audio/analysis";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (r: AnalysisResult) => void>();

export async function analyseUrl(url: string, signal: AbortSignal): Promise<AnalysisResult | null> {
  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  const data = await res.arrayBuffer();
  // Decoding needs no user gesture on an offline context; 32 kHz is plenty for onsets.
  const ctx = new OfflineAudioContext(2, 1, 32000);
  const buffer = await ctx.decodeAudioData(data);
  if (signal.aborted) return null;
  if (!worker) {
    worker = new Worker(new URL("../engine/audio/analysis.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; result: AnalysisResult }>) => {
      pending.get(e.data.id)?.(e.data.result);
      pending.delete(e.data.id);
    };
  }
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i).slice());
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    worker!.postMessage({ id, channels, sampleRate: buffer.sampleRate }, channels.map((c) => c.buffer));
  });
}
