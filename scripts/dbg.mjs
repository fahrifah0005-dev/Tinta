import { launch, sleep } from "./pw.mjs";
const { browser, page, logs } = await launch({ width: 1280, height: 720 });
page.setDefaultTimeout(120000);
await page.goto("http://localhost:5173/?level=4&warm=30");
await page.waitForFunction(() => window.__ink?.controller.getSnapshot().phase === "ready");
await page.click("button.go");
await page.waitForFunction(() => window.__ink.controller.getSnapshot().playing === true, null, { timeout: 60000 });
for (let i = 0; i < 4; i++) {
  await sleep(3000);
  console.log(JSON.stringify(await page.evaluate(() => ({ t: window.__ink.controller.audio.songTime(), ctx: window.__ink.controller.audio.ctx.currentTime, lat: window.__ink.controller.audio.latency, playing: window.__ink.controller.audio.playing, d: [...document.querySelectorAll(".line")].map((e) => e.dataset.d).join(""), tr: document.querySelector(".lyrics-track")?.style.transform }))));
}
await page.evaluate(() => window.__ink.controller.seek(40));
await sleep(4000);
console.log(JSON.stringify(await page.evaluate(() => ({ t: window.__ink.controller.audio.songTime(), d: [...document.querySelectorAll(".line")].map((e) => e.dataset.d).join(""), tr: document.querySelector(".lyrics-track")?.style.transform }))));
console.log(logs.filter((l) => !l.includes("READ-usage")));
await browser.close();
