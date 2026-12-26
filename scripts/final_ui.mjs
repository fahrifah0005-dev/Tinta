import { launch, sleep } from "./pw.mjs";
const shots = [];
async function session(name, viewport, opts = {}) {
  const { browser, page, logs } = await launch(viewport, opts.context ?? {});
  page.setDefaultTimeout(150000);
  await page.goto("http://localhost:5173/?level=4&warm=40");
  await page.waitForFunction(() => window.__ink?.controller.getSnapshot().phase === "ready");
  await page.click("button.go");
  await page.waitForFunction(() => window.__ink.controller.getSnapshot().playing === true, null, { timeout: 60000 });
  await page.evaluate(() => window.__ink.controller.seek(40));
  await sleep(6000);
  await page.mouse.move(200, 200);
  await sleep(600);
  await page.screenshot({ path: `evidence/final_${name}.png` });
  if (opts.search) {
    await page.keyboard.press("s");
    await page.fill('input[type="search"]', "slipknot iowa");
    await sleep(9000);
    await page.screenshot({ path: `evidence/final_${name}_search.png` });
    console.log(name, "search cards", await page.evaluate(() => document.querySelectorAll(".card").length), "status:", await page.evaluate(() => document.querySelector(".search div[style]")?.textContent));
    await page.keyboard.press("Escape");
  }
  console.log(name, "issues", logs.filter((l) => !l.includes("READ-usage")).slice(0, 5));
  await browser.close();
}
await session("desktop", { width: 1280, height: 720 }, { search: true });
await session("mobile", { width: 390, height: 844 }, { context: { deviceScaleFactor: 1, isMobile: true, hasTouch: true } });
await session("reduced_motion", { width: 1366, height: 768 }, { context: { reducedMotion: "reduce" } });
