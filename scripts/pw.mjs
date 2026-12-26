// Shared Playwright launcher (software WebGL2 via SwiftShader in headless; numbers are RELATIVE, not real-GPU).
import { chromium } from "/tmp/pw/node_modules/playwright/index.mjs";
export async function launch(viewport = { width: 1280, height: 720 }, extra = {}) {
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--enable-precise-memory-info", "--js-flags=--expose-gc"] });
  const ctx = await browser.newContext({ viewport, ...extra });
  const page = await ctx.newPage();
  const logs = [];
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  return { browser, page, logs };
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
