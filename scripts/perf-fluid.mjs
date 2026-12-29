// Samples the in-app statistics overlay (key "d") for 60 s while a track plays and lyrics scroll.
// SwiftShader (software GL) numbers are only a relative baseline, not a statement about real GPUs.
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(process.env.PW_PATH ?? "/tmp/pw/");
const { chromium } = require("playwright");
const base = process.argv[2] ?? "http://localhost:3100";
const secs = Number(process.argv[3] ?? 60);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
await page.goto(base);
await page.waitForSelector(".go:not([disabled])", { timeout: 120000 });
await page.click(".go");
await page.fill(".explore input", "Blinding Lights The Weeknd");
await page.waitForSelector(".row-main", { timeout: 20000 });
await page.click(".row-main");
await page.keyboard.press("Escape");
await page.keyboard.press("d");
// frame-time probe in the page: rAF deltas
await page.evaluate(() => { window.__dt = []; let last = performance.now(); const f = (n) => { window.__dt.push(n - last); last = n; requestAnimationFrame(f); }; requestAnimationFrame(f); });
await page.waitForTimeout(8000);
const samples = [];
for (let i = 0; i < secs / 5; i++) { await page.waitForTimeout(5000); samples.push(await page.evaluate(() => document.querySelector(".stats")?.textContent?.replace(/\s+/g, " ") ?? "")); }
const dt = await page.evaluate(() => window.__dt.slice(60));
dt.sort((a, b) => a - b);
const pct = (p) => dt[Math.min(dt.length - 1, Math.floor(dt.length * p))];
const out = { seconds: secs, frames: dt.length, mainThreadRaf: { p50: +pct(0.5).toFixed(1), p95: +pct(0.95).toFixed(1), p99: +pct(0.99).toFixed(1), max: +dt[dt.length - 1].toFixed(1), over50ms: dt.filter((x) => x > 50).length }, overlaySamples: samples };
fs.writeFileSync(process.argv[4] ?? "docs/data/perf-after.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
await browser.close();
