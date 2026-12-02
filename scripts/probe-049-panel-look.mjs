/**
 * 状态面板视觉走查：截图对比改版前后。
 * 用法：node scripts/probe-049-panel-look.mjs [--port 5199]
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const portArg = process.argv.indexOf("--port");
const PORT = portArg > -1 ? process.argv[portArg + 1] : "5199";
const BASE = `http://localhost:${PORT}`;
const SHOT_DIR = join(process.cwd(), "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 432, height: 900 }, deviceScaleFactor: 2 });

// ?panel=1 gives jobs (chain 2/3) + output files; ?panel=todo adds the checklist.
await page.goto(`${BASE}/?panel=1&pistate=1`);
await page.waitForSelector('[data-testid="empty-state"]', { timeout: 20_000 });
await page.getByTestId("composer-input").fill("look probe");
await page.getByTestId("send-btn").click();
await page.waitForSelector('[data-testid="panel-job"]', { timeout: 20_000 });
await sleep(1500);

await page.getByTestId("status-panel-btn").click();
await page.waitForSelector('[data-testid="status-panel"]', { timeout: 10_000 });
await sleep(800);

await page.screenshot({ path: join(SHOT_DIR, "50-panel-look-expanded.png") });
console.log("shot → 50-panel-look-expanded.png");

// Collapse one section to show the accordion affordance.
await page.getByTestId("panel-output-head").click();
await sleep(500);
await page.screenshot({ path: join(SHOT_DIR, "51-panel-look-collapsed.png") });
console.log("shot → 51-panel-look-collapsed.png");

// The tab bar with the status button next to the outline.
await page.getByTestId("status-panel-close").click();
await sleep(400);
await page.screenshot({ path: join(SHOT_DIR, "52-tabbar.png"), clip: { x: 0, y: 0, width: 432, height: 60 } });
console.log("shot → 52-tabbar.png");

// Dark theme too — the panel must read in both.
await page.getByTestId("status-panel-btn").click();
await sleep(600);
await page.evaluate(() => {
  document.documentElement.classList.add("theme-dark");
  document.body.setAttribute("data-theme", "dark");
});
await sleep(400);
await page.screenshot({ path: join(SHOT_DIR, "53-panel-look-dark.png") });
console.log("shot → 53-panel-look-dark.png");

await browser.close();
