// Visual check: loads the app, starts a track and captures every required viewport + overflow assertions.
// Usage: node scripts/shots.mjs <outDir> [baseUrl]   (needs playwright; see docs/TESTING.md)
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(process.env.PW_PATH ?? "/tmp/pw/");
const { chromium } = require("playwright");
const out = process.argv[2] ?? "docs/screens/after";
const base = process.argv[3] ?? "http://localhost:3100";
fs.mkdirSync(out, { recursive: true });
const VIEWPORTS = [
  { name: "360x640", w: 360, h: 640, touch: true }, { name: "390x844", w: 390, h: 844, touch: true }, { name: "412x915", w: 412, h: 915, touch: true },
  { name: "768x1024", w: 768, h: 1024, touch: true }, { name: "1440x900", w: 1440, h: 900 }, { name: "844x390-landscape", w: 844, h: 390, touch: true },
];
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
const report = [];
for (const v of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: v.w, height: v.h }, hasTouch: !!v.touch, isMobile: !!v.touch, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
  await page.goto(base, { waitUntil: "load" });
  await page.waitForSelector(".go:not([disabled])", { timeout: 90000 }).catch(() => errors.push("start button never enabled"));
  await page.screenshot({ path: `${out}/${v.name}-0-start.png` });
  await page.click(".go").catch(() => {});
  await page.waitForSelector(".explore input", { timeout: 8000 }).catch(() => {});
  await page.fill(".explore input", "Blinding Lights The Weeknd").catch(() => {});
  await page.waitForSelector(".row-main", { timeout: 20000 }).catch(() => errors.push("no search result"));
  await page.click(".row-main").catch(() => {});
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".track-text h1", { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(9000);
  await page.screenshot({ path: `${out}/${v.name}-1-cover.png` });
  if (v.w < 700 || v.h < 480 && v.w < 560) {
    await page.click('[role="tab"]:has-text("Lirik")').catch(() => {});
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${out}/${v.name}-2-lyrics.png` });
  }
  await page.click('.lyrics-gear').catch(() => {});
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}/${v.name}-3-lyrics-sheet.png` });
  await page.keyboard.press("Escape");
  // geometry assertions
  const geo = await page.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right) }; };
    const vis = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).visibility !== "hidden"; };
    const over = [...document.querySelectorAll(".shell *")].filter((e) => { if (getComputedStyle(e).visibility === "hidden") return false; const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > innerWidth + 1 || b.left < -1) && !e.closest(".lyrics-track,.ink,.explore"); }).slice(0, 3).map((e) => e.className || e.tagName);
    const small = [...document.querySelectorAll(".shell button")].filter((e) => { if (getComputedStyle(e).visibility === "hidden" || getComputedStyle(e).display === "none") return false; if (e.closest(".pane-cover") && getComputedStyle(e.closest(".pane-cover")).visibility === "hidden") return false; const b = e.getBoundingClientRect(); return b.width && (b.width < 43.5 || b.height < 43.5) && !e.closest('[role=tablist]'); }).map((e) => e.getAttribute("aria-label") || e.textContent).slice(0, 4);
    return { vw: innerWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth, head: r(".head"), art: vis(".pane-cover") ? r(".art") : null, foot: r(".foot"), over, small, font: getComputedStyle(document.querySelector(".track-text h1")).fontFamily.slice(0, 40) };
  });
  report.push({ viewport: v.name, errors, ...geo });
  await ctx.close();
}
await browser.close();
fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
for (const r of report) console.log(JSON.stringify(r));
