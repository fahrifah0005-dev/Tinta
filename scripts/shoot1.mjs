import { launch, sleep } from "./pw.mjs";
const { browser, page, logs } = await launch({ width: 640, height: 360 });
page.setDefaultTimeout(120000);
await page.goto("http://localhost:5173/?level=4&warm=60");
await page.waitForFunction(() => window.__ink && window.__ink.controller.getSnapshot().phase === "ready", null, { timeout: 170000 });
let t = 0;
for (const target of [0, 6, 20, 40]) {
  await sleep((target - t) * 1000); t = target;
  await page.screenshot({ path: `evidence/ink_t${target}.png` });
  console.log("shot", target, JSON.stringify(await page.evaluate(() => window.__ink.concentrations().map((v) => +v.toFixed(3)))));
}
console.log("LOGS", logs.filter((l) => !l.includes("READ-usage")).slice(0, 10));
await browser.close();
