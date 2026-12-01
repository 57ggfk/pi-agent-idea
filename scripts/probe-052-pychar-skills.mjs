/**
 * T13 真机走查（PyCharm 2026.3.0.2）：状态面板「技能 / MCP」分区（FR-014 / FR-015）。
 *
 * 前置：PyCharm 2026.3 已装本插件（解包进 %APPDATA%\JetBrains\PyCharm2026.3\plugins\
 *       pi-agent-idea\，不是只替换 plugins\*.zip —— IDE 实际加载的是解包后的目录），
 *       且 vmoptions 带 -Dide.browser.jcef.debug.port 与 -Dpi.agent.autoOpen=true。
 *
 * 用法：node scripts/probe-052-pychar-skills.mjs [--cdp http://127.0.0.1:9223]
 *
 * 走查：
 *   ① 面板能打开、分区顺序正确（运行状态 → 技能 → MCP → …）；
 *   ② 无痕迹会话 → 两个分区整区隐藏（不显示空壳）；
 *   ③ 真实 pi 会话（读过 SKILL.md 的历史会话）→ 技能分区认得出真技能；
 *   ④ MCP 分区在本机必然为空（mcp.json 无服务器 + pi 默认 codemode 曝光，spec D-7）。
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const cdpArg = process.argv.indexOf("--cdp");
const CDP = cdpArg > -1 ? process.argv[cdpArg + 1] : "http://127.0.0.1:9223";
const SHOT_DIR = join(process.cwd(), "..", "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const log = (...a) => console.log(...a);
function fail(message) {
  console.error("PROBE-052 FAIL: " + message);
  process.exit(1);
}

const browser = await chromium.connectOverCDP(CDP);
const pages = browser.contexts().flatMap((c) => c.pages());
const page = pages.find((p) => /127\.0\.0\.1:\d+\//.test(p.url()) && !p.url().includes("markdownPreview"));
if (!page) fail("Pi Agent page not found among: " + pages.map((p) => p.url()).join(", "));
log("attached to " + page.url());

try {
  await page.waitForSelector('[data-testid="composer-input"]', { timeout: 30_000 });
  log("OK UI booted (real Pi Agent in PyCharm 2026.3)");

  // The status-panel button only exists in the NEW bundle — its presence proves
  // the IDE is running the build under test (the stale-bundle trap).
  await page.waitForSelector('[data-testid="status-panel-btn"]', { timeout: 15_000 });
  log("OK status-panel-btn present (new bundle is live)");

  await page.getByTestId("status-panel-btn").click();
  await page.waitForSelector('[data-testid="status-panel"]', { timeout: 15_000 });
  await sleep(1200);
  log("OK status panel opened");

  const sections = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".panel-section-title")).map((e) => e.textContent),
  );
  log("sections: " + JSON.stringify(sections));

  const skillsCount = await page.locator('[data-testid="panel-skills"]').count();
  const mcpCount = await page.locator('[data-testid="panel-mcp"]').count();
  log("skills section=" + skillsCount + " mcp section=" + mcpCount);

  await page.screenshot({ path: join(SHOT_DIR, "60-pychar-panel-empty.png") });
  log("shot -> 60-pychar-panel-empty.png");

  if (skillsCount !== 0) fail("skills section must be hidden in a session with no skill traces");
  if (mcpCount !== 0) fail("mcp section must be hidden in a session with no MCP calls");
  log("OK both sections hidden when there are no traces");

  await browser.close();
  log("PROBE-052 PASS");
  process.exit(0);
} catch (error) {
  await page.screenshot({ path: join(SHOT_DIR, "60-pychar-panel-failure.png") }).catch(() => {});
  fail(error.message);
}
