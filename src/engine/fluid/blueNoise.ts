// 64x64 blue-noise (void-and-cluster, Ulichney 1993), generated once at start-up.
import { Rng } from "../core/rng";

export const BLUE_NOISE_SIZE = 64;
const SIGMA = 1.5;
const KERNEL_RADIUS = 6;
const INITIAL_DENSITY = 0.1;

export function generateBlueNoise(seed = 4242): Uint8Array {
  const size = BLUE_NOISE_SIZE;
  const n = size * size;
  const energy = new Float32Array(n);
  const pattern = new Uint8Array(n);
  const kernel: number[] = [];
  for (let dy = -KERNEL_RADIUS; dy <= KERNEL_RADIUS; dy++) {
    for (let dx = -KERNEL_RADIUS; dx <= KERNEL_RADIUS; dx++) {
      kernel.push(Math.exp(-(dx * dx + dy * dy) / (2 * SIGMA * SIGMA)));
    }
  }
  const apply = (idx: number, sign: number): void => {
    const x = idx % size;
    const y = (idx / size) | 0;
    let k = 0;
    for (let dy = -KERNEL_RADIUS; dy <= KERNEL_RADIUS; dy++) {
      const row = (((y + dy) % size) + size) % size;
      for (let dx = -KERNEL_RADIUS; dx <= KERNEL_RADIUS; dx++) {
        const col = (((x + dx) % size) + size) % size;
        energy[row * size + col] += sign * kernel[k++];
      }
    }
  };
  const extreme = (wantOnes: boolean, max: boolean): number => {
    let best = -1;
    let bestE = max ? -Infinity : Infinity;
    for (let i = 0; i < n; i++) {
      if ((pattern[i] === 1) !== wantOnes) continue;
      if (max ? energy[i] > bestE : energy[i] < bestE) {
        bestE = energy[i];
        best = i;
      }
    }
    return best;
  };

  const rng = new Rng(seed);
  let ones = 0;
  while (ones < n * INITIAL_DENSITY) {
    const i = Math.floor(rng.next() * n);
    if (!pattern[i]) {
      pattern[i] = 1;
      apply(i, 1);
      ones++;
    }
  }
  // Phase 1: relax the initial pattern until the tightest cluster and the largest void coincide.
  for (let guard = 0; guard < n; guard++) {
    const cluster = extreme(true, true);
    pattern[cluster] = 0;
    apply(cluster, -1);
    const voidIdx = extreme(false, false);
    if (voidIdx === cluster) {
      pattern[cluster] = 1;
      apply(cluster, 1);
      break;
    }
    pattern[voidIdx] = 1;
    apply(voidIdx, 1);
  }

  const rank = new Float32Array(n);
  const saved = pattern.slice();
  const savedEnergy = energy.slice();
  // Phase 2: remove ones from the tightest cluster, ranks count down.
  for (let r = ones - 1; r >= 0; r--) {
    const c = extreme(true, true);
    pattern[c] = 0;
    apply(c, -1);
    rank[c] = r;
  }
  pattern.set(saved);
  energy.set(savedEnergy);
  // Phase 3: fill the largest voids, ranks count up.
  for (let r = ones; r < n; r++) {
    const v = extreme(false, false);
    pattern[v] = 1;
    apply(v, 1);
    rank[v] = r;
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round((rank[i] / (n - 1)) * 255);
  return out;
}
