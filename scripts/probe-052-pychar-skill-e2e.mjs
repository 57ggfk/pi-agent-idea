import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const SHOT_DIR = join(process.cwd(), "..", "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });
const browser = await chromium.connectOverCDP("http://127.0.0.1:9223");
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => /127\.0\.0\.1:\d+\//.test(p.url()) && !p.url().includes("markdownPreview"));
await page.waitForSelector('[data-testid="status-panel-btn"]', { timeout: 30_000 });

// Make sure we start from a closed panel (the toggle is exclusive).
if (await page.locator('[data-testid="status-panel"]').count()) {
  await page.getByTestId("status-panel-close").click();
  await sleep(600);
}
await page.getByTestId("status-panel-btn").click();
await page.waitForSelector('[data-testid="status-panel"]', { timeout: 20_000 });
await sleep(2000);

const skills = await page.evaluate(() =>
  Array.from(document.querySelectorAll('[data-testid="panel-skill"]')).map((e) => ({
    name: e.querySelector('[data-testid="panel-skill-name"]')?.textContent ?? "",
    sources: e.getAttribute("data-sources") ?? "",
    text: (e.textContent || "").trim().replace(/\s+/g, " "),
  })),
);
const mcp = await page.evaluate(() =>
  Array.from(document.querySelectorAll('[data-testid="panel-mcp-item"]')).map((e) => (e.textContent || "").trim().replace(/\s+/g, " ")),
);
const sections = await page.evaluate(() =>
  Array.from(document.querySelectorAll(".panel-section-title")).map((e) => e.textContent),
);
console.log("sections: " + JSON.stringify(sections));
console.log("skills: " + JSON.stringify(skills, null, 1));
console.log("mcp: " + JSON.stringify(mcp));

await page.screenshot({ path: join(SHOT_DIR, "62-pychar-panel-skill-real.png") });
console.log("shot -> 62-pychar-panel-skill-real.png");

if (skills.length === 0) {
  console.error("PROBE-052 FAIL: skills section empty after a real SKILL.md read");
  process.exit(1);
}
console.log("PROBE-052 PASS: skills = " + skills.map((s) => s.name).join(", "));
await browser.close();
process.exit(0);
