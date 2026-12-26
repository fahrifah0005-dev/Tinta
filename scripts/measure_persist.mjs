import { launch, sleep } from "./pw.mjs";
import { labImage, coverage, edgeDensity, hueEntropy, meanAbsDiff, phash, hamming } from "./lib.mjs";
import fs from "node:fs";
const W = 64, H = 36, SECONDS = 60, STEP_MS = 1000;
const { browser, page, logs } = await launch({ width: 640, height: 360 });
page.setDefaultTimeout(150000);
await page.goto("http://localhost:5173/?level=4&warm=60");
await page.waitForFunction(() => window.__ink?.controller.getSnapshot().phase === "ready");
const base = await page.evaluate(() => { const p = window.__ink.controller.getSnapshot().palette.entries[0]; return p; });
const baseLab = [base.L, base.C * Math.cos((base.h * Math.PI) / 180), base.C * Math.sin((base.h * Math.PI) / 180)];
await page.evaluate(() => { window.__ink.resetMetrics(); window.__ink.controller.updateSettings({ blur: 0 }); });
await sleep(1500);
const rows = [], hashes = [], heap = [], conc = [];
let prev = null; const diffs = [];
const t0 = Date.now();
while ((Date.now() - t0) / 1000 < SECONDS) {
  const arr = await page.evaluate(([w, h]) => window.__ink.color(w, h), [W, H]);
  const lab = labImage(arr, W, H);
  const tsec = (Date.now() - t0) / 1000;
  rows.push({ t: +tsec.toFixed(1), coverage: +coverage(lab, W * H, baseLab).toFixed(3), edge: +edgeDensity(lab, W, H).toFixed(4), hueEntropy: +hueEntropy(lab, W * H).toFixed(3) });
  hashes.push(phash(lab, W, H));
  if (prev) diffs.push(meanAbsDiff(lab, prev));
  prev = lab;
  heap.push(await page.evaluate(() => performance.memory.usedJSHeapSize / 1048576));
  if (rows.length % 10 === 0) conc.push(await page.evaluate(() => window.__ink.concentrations()));
  await sleep(STEP_MS);
}
const summary = await page.evaluate(() => window.__ink.summary());
const lt = await page.evaluate(() => window.__ink.longTasks());
const info = await page.evaluate(() => window.__ink.info());
// anti-repetition: smallest Hamming distance between frames >= 10 s apart (a loop would give ~0)
let minFar = 64, minNear = 64;
for (let i = 0; i < hashes.length; i++) for (let j = i + 1; j < hashes.length; j++) { const d = hamming(hashes[i], hashes[j]); if (j - i >= 10) minFar = Math.min(minFar, d); else if (j - i === 1) minNear = Math.min(minNear, d); }
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const first = rows.slice(0, 10), last = rows.slice(-10);
const out = {
  seconds: SECONDS, samples: rows.length,
  coverage: { first10: +mean(first.map((r) => r.coverage)).toFixed(3), last10: +mean(last.map((r) => r.coverage)).toFixed(3), min: Math.min(...rows.map((r) => r.coverage)) },
  edge: { first10: +mean(first.map((r) => r.edge)).toFixed(4), last10: +mean(last.map((r) => r.edge)).toFixed(4), min: Math.min(...rows.map((r) => r.edge)) },
  hueEntropyBits: { first10: +mean(first.map((r) => r.hueEntropy)).toFixed(3), last10: +mean(last.map((r) => r.hueEntropy)).toFixed(3), min: Math.min(...rows.map((r) => r.hueEntropy)) },
  frameDiff: { mean: +mean(diffs).toFixed(4), max: +Math.max(...diffs).toFixed(4), note: "mean abs OKLab diff between samples ~1s apart" },
  phash: { minHammingFarApart10s: minFar, minHammingConsecutive: minNear, of: 64 },
  concentrationSums: conc.map((c) => +c.reduce((a, v) => a + v, 0).toFixed(4)),
  frames: summary, longTasks: lt, info,
  heapMB: { min: +Math.min(...heap).toFixed(1), max: +Math.max(...heap).toFixed(1), drops_gt_1MB: heap.slice(1).filter((v, i) => heap[i] - v > 1).length },
  consoleIssues: logs.filter((l) => !l.includes("READ-usage")).length,
};
fs.writeFileSync("evidence/persistence.json", JSON.stringify({ out, rows }, null, 1));
console.log(JSON.stringify(out, null, 1));
await page.screenshot({ path: "evidence/ink_after60s.png" });
await browser.close();
