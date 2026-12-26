import AnalysisWorker from "./analysis.worker?worker&inline";
import type { WorkerRequest, WorkerResponse } from "./analysis.worker";
import type { AnalysisResult } from "./analysis";
import type { DemoTruth } from "./synth";

export interface DemoResult {
  left: Float32Array;
  right: Float32Array;
  truth: DemoTruth;
  analysis: AnalysisResult;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (r: WorkerResponse) => void>();

function getWorker(): Worker {
  if (!worker) {
    worker = new AnalysisWorker();
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const resolve = pending.get(e.data.id);
      if (resolve) {
        pending.delete(e.data.id);
        resolve(e.data);
      }
    };
  }
  return worker;
}

function request(msg: WorkerRequest, transfer: Transferable[] = []): Promise<WorkerResponse> {
  return new Promise((resolve) => {
    pending.set(msg.id, resolve);
    getWorker().postMessage(msg, transfer);
  });
}

export async function analyseBuffer(buffer: AudioBuffer): Promise<AnalysisResult> {
  const channels: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) channels.push(buffer.getChannelData(c).slice());
  const response = await request(
    { type: "analyse", id: nextId++, channels, sampleRate: buffer.sampleRate },
    channels.map((c) => c.buffer),
  );
  return response.result;
}

export async function renderDemo(sampleRate: number): Promise<DemoResult> {
  const r = await request({ type: "demo", id: nextId++, sampleRate });
  return { left: r.left!, right: r.right!, truth: r.truth!, analysis: r.result };
}
