import { launch, sleep } from "./pw.mjs";
import { labImage, meanAbsDiff } from "./lib.mjs";
import { PNG } from "/tmp/pw/node_modules/pngjs/lib/png.js";
import fs from "node:fs";
const KINDS = ["demo", "black", "black-red-text", "white", "pastel", "grayscale", "colorful"];
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const Y = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const cr = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const { browser, page, logs } = await launch({ width: 1280, height: 720 });
page.setDefaultTimeout(150000);
await page.goto("http://localhost:5173/?level=4&warm=40");
await page.waitForFunction(() => window.__ink?.controller.getSnapshot().phase === "ready");
await page.click("button.go");
await page.waitForFunction(() => window.__ink.controller.getSnapshot().playing === true, null, { timeout: 60000 });
await page.evaluate(() => window.__ink.controller.seek(40));
const table = [];
for (const k of KINDS) {
  await page.evaluate(() => window.__ink.controller.seek(20));
  await page.evaluate((kind) => window.__ink.fixture(kind), k);
  await sleep(9000);
  await page.mouse.move(300, 300);
  await sleep(500);
  await page.screenshot({ path: `evidence/cover_${k}.png` });
  const st = await page.evaluate(() => {
    const s = window.__ink.controller.getSnapshot();
    const cs = getComputedStyle(document.documentElement);
    const r = window.__ink.controller.lyricRegion;
    return { palette: s.palette.entries.map((e, i) => ({ role: s.palette.roles[i], L: +e.L.toFixed(2), C: +e.C.toFixed(3), h: Math.round(((e.h % 360) + 360) % 360) })), theme: s.palette.theme, kind: s.palette.kind, extracted: s.extracted.map((e) => ({ L: +e.L.toFixed(2), C: +e.C.toFixed(3), h: Math.round(e.h), area: +e.area.toFixed(3) })), lc: s.lyricColor, activeCss: cs.getPropertyValue("--lyric-active"), inactiveCss: cs.getPropertyValue("--lyric-inactive"), scrimCss: cs.getPropertyValue("--scrim"), region: r, vw: innerWidth, vh: innerHeight };
  });
  // cross-check: hide the text, screenshot the lyric column, compute contrast from REAL pixels.
  await page.addStyleTag({ content: ".lyrics-track{visibility:hidden !important}" });
  await sleep(400);
  const clip = { x: Math.round(st.region.x0 * st.vw), y: Math.round(st.region.y0 * st.vh), width: Math.round((st.region.x1 - st.region.x0) * st.vw), height: Math.round((st.region.y1 - st.region.y0) * st.vh) };
  const png = PNG.sync.read(await page.screenshot({ clip }));
  const ys = [];
  for (let i = 0; i < png.width * png.height; i++) ys.push(Y(png.data[i * 4], png.data[i * 4 + 1], png.data[i * 4 + 2]));
  ys.sort((a, b) => a - b);
  const p10 = ys[Math.floor(0.1 * (ys.length - 1))], p90 = ys[Math.floor(0.9 * (ys.length - 1))];
  const parse = (s) => s.match(/\d+/g).map(Number);
  const ta = parse(st.activeCss), ti = parse(st.inactiveCss);
  const yA = Y(...ta), yI = Y(...ti);
  const independent = { active: +Math.min(cr(yA, p10), cr(yA, p90)).toFixed(2), inactive: +Math.min(cr(yI, p10), cr(yI, p90)).toFixed(2), pixelY: [+p10.toFixed(3), +p90.toFixed(3)] };
  await page.evaluate(() => document.querySelectorAll("style").forEach((s) => s.textContent.includes("visibility:hidden !important") && s.remove()));
  table.push({ cover: k, kind: st.kind, theme: st.theme, extracted: st.extracted, palette: st.palette, lyricCandidate: st.lc?.name, scrim: st.lc?.scrim, appContrast: st.lc ? { active: +st.lc.contrastActive.toFixed(2), inactive: +st.lc.contrastInactive.toFixed(2) } : null, independent, lockedUnlocked: st.scrimCss });
  console.log(k, JSON.stringify({ theme: st.theme, cand: st.lc?.name, app: table.at(-1).appContrast, indep: independent }));
}
// banding: dither on vs off (blur 100 => smooth gradients). Metric: mean horizontal run-length of identical RGB.
const bandStats = async (dither) => {
  await page.evaluate((d) => window.__ink.controller.updateSettings({ blur: 100, dither: d }), dither);
  await sleep(2500);
  await page.addStyleTag({ content: ".stage,.topbar,.start{visibility:hidden !important}" });
  const png = PNG.sync.read(await page.screenshot({ clip: { x: 0, y: 0, width: 1280, height: 720 } }));
  await page.evaluate(() => document.querySelectorAll("style").forEach((s) => s.textContent.includes("visibility:hidden !important") && s.remove()));
  let runs = 0, runLen = 0; const uniq = new Set();
  for (let y = 0; y < png.height; y += 4) { let len = 1; for (let x = 1; x < png.width; x++) { const i = (y * png.width + x) * 4, j = i - 4; uniq.add(png.data[i] << 16 | png.data[i + 1] << 8 | png.data[i + 2]); if (png.data[i] === png.data[j] && png.data[i + 1] === png.data[j + 1] && png.data[i + 2] === png.data[j + 2]) len++; else { runs++; runLen += len; len = 1; } } }
  return { meanRunLengthPx: +(runLen / runs).toFixed(2), uniqueColors: uniq.size };
};
const banding = { ditherOn: await bandStats(true), ditherOff: await bandStats(false) };
console.log("banding", JSON.stringify(banding));
await page.evaluate(() => window.__ink.controller.updateSettings({ dither: true, blur: 0 }));
await sleep(1500);
// slider jump smoothness: blur 0 -> 100 in a single step; sample every ~250 ms
const series = [];
let prev = labImage(await page.evaluate(() => window.__ink.color(64, 36)), 64, 36);
await page.evaluate(() => window.__ink.controller.updateSettings({ blur: 100 }));
for (let i = 0; i < 14; i++) { await sleep(250); const cur = labImage(await page.evaluate(() => window.__ink.color(64, 36)), 64, 36); series.push(+meanAbsDiff(cur, prev).toFixed(4)); prev = cur; }
console.log("blur-jump diffs", JSON.stringify(series));
// leak: 20 cover changes, heap after forced GC
await page.evaluate(() => window.gc && window.gc());
const heap0 = await page.evaluate(() => performance.memory.usedJSHeapSize / 1048576);
for (let i = 0; i < 20; i++) { await page.evaluate((k) => window.__ink.fixture(k), KINDS[i % KINDS.length]); await sleep(700); }
await sleep(3000);
await page.evaluate(() => window.gc && window.gc());
const heap1 = await page.evaluate(() => performance.memory.usedJSHeapSize / 1048576);
const leak = { heapBeforeMB: +heap0.toFixed(1), heapAfter20CoverChangesMB: +heap1.toFixed(1) };
console.log("leak", JSON.stringify(leak), "CLS", await page.evaluate(() => window.__ink.longTasks()));
fs.writeFileSync("evidence/covers.json", JSON.stringify({ table, banding, blurJump: series, leak }, null, 1));
console.log("LOGS", logs.filter((l) => !l.includes("READ-usage")).slice(0, 8));
await browser.close();
