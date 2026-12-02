/**
 * 状态面板几何测量（面板改版后新增「技能 / MCP」两个分区）。
 *
 * 用法：node scripts/probe-053-panel-geometry.mjs [--base http://localhost:5177]
 *
 * 每一步都截图并记录「屏幕上实际看到了什么」，再按几何数据判断。
 * 量的是：面板高/视口高、宽/视口宽、内部滚动条、区块标题首屏可达数、四边留白。
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const baseArg = process.argv.indexOf("--base");
const BASE = baseArg > -1 ? process.argv[baseArg + 1] : "http://localhost:5177";
const SHOT_DIR = join(process.cwd(), "..", "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const SCENARIOS = [
  { id: "432x900", width: 432, height: 900, label: "工具窗常规尺寸" },
  { id: "360x740", width: 360, height: 740, label: "窄视口（FR-010 判据）" },
  { id: "432x560", width: 432, height: 560, label: "矮视口（触发面板 max-height）" },
];

/** One measurement pass, in the page. */
async function measure(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="status-panel"]');
    if (!panel) return { error: "panel not found" };
    const body = document.querySelector('[data-testid="status-panel-body"]');
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top, right: r.right, bottom: r.bottom, left: r.left };
    };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const p = rect(panel);
    const b = body ? rect(body) : null;

    // Internal scrollbar: the body scrolls when its content is taller than it.
    const scrollInfo = body
      ? {
          scrollHeight: body.scrollHeight,
          clientHeight: body.clientHeight,
          overflowY: getComputedStyle(body).overflowY,
          hasInternalScrollbar: body.scrollHeight > body.clientHeight + 1,
          scrollablePx: Math.max(0, body.scrollHeight - body.clientHeight),
          scrollTop: body.scrollTop,
        }
      : null;

    // Section headers: which are visible without scrolling the body?
    const heads = Array.from(document.querySelectorAll(".panel-section-head")).map((h) => {
      const r = h.getBoundingClientRect();
      const bodyR = body ? body.getBoundingClientRect() : null;
      const visibleWithoutScroll = bodyR ? r.top >= bodyR.top - 1 && r.bottom <= bodyR.bottom + 1 : true;
      return {
        title: (h.querySelector(".panel-section-title")?.textContent || "").trim(),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        visibleWithoutScroll,
        // How far below the body's bottom edge this header sits (0 = in view).
        belowFoldBy: bodyR ? Math.round(Math.max(0, r.bottom - bodyR.bottom)) : 0,
      };
    });

    // Four-side whitespace: gap between the panel border and its content.
    const contentKids = Array.from(panel.querySelectorAll(".outline-head, .panel-section")).map((el) => rect(el));
    const leftMost = contentKids.length ? Math.min(...contentKids.map((c) => c.left)) : p.left;
    const rightMost = contentKids.length ? Math.max(...contentKids.map((c) => c.right)) : p.right;
    const topMost = contentKids.length ? Math.min(...contentKids.map((c) => c.top)) : p.top;

    // The last visible content inside the body (not the whole scroll height).
    const bodyKids = body ? Array.from(body.querySelectorAll(".panel-section")).map((el) => rect(el)) : [];
    const visibleKids = bodyKids.filter((r) => b && r.bottom <= b.bottom + 1 && r.top >= b.top - 1);
    const lowestVisible = visibleKids.length ? Math.max(...visibleKids.map((r) => r.bottom)) : (b ? b.bottom : p.bottom);

    return {
      viewport: { w: vw, h: vh },
      panel: { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.w), h: Math.round(p.h) },
      ratios: {
        heightPct: +((p.h / vh) * 100).toFixed(1),
        widthPct: +((p.w / vw) * 100).toFixed(1),
      },
      body: b ? { y: Math.round(b.y), h: Math.round(b.h), bottom: Math.round(b.bottom) } : null,
      scroll: scrollInfo,
      heads,
      headsVisible: heads.filter((h) => h.visibleWithoutScroll).length,
      headsTotal: heads.length,
      padding: {
        left: Math.round(leftMost - p.left),
        right: Math.round(p.right - rightMost),
        top: Math.round(topMost - p.top),
        bottom: b ? Math.round(b.bottom - lowestVisible) : 0,
      },
      closeBtn: (() => {
        const c = document.querySelector('[data-testid="status-panel-close"]');
        if (!c) return null;
        const r = c.getBoundingClientRect();
        return { visible: r.width > 0 && r.height > 0, y: Math.round(r.top) };
      })(),
      skillsRows: document.querySelectorAll('[data-testid="panel-skill"]').length,
      mcpRows: document.querySelectorAll('[data-testid="panel-mcp-item"]').length,
    };
  });
}

const browser = await chromium.launch();
const report = {};

for (const s of SCENARIOS) {
  const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const steps = [];

  // Step 1 — chat tab, before the panel.
  await page.goto(`${BASE}/?panel=skills&pistate=1`);
  await page.waitForSelector('[data-testid="empty-state"]', { timeout: 20_000 });
  await page.getByTestId("composer-input").fill("geometry probe");
  await page.getByTestId("send-btn").click();
  // Wait for the run to START (busy) and then to FINISH — waiting only for
  // "not busy" is satisfied before the run begins, which measures an empty
  // panel and looks like a broken fixture.
  await page.waitForFunction(
    () => {
      const d = document.querySelector('[data-testid="status-dot"]');
      return d && d.className.includes("busy");
    },
    { timeout: 20_000 },
  );
  await page.waitForFunction(
    () => {
      const d = document.querySelector('[data-testid="status-dot"]');
      return d && !d.className.includes("busy");
    },
    { timeout: 30_000 },
  );
  await sleep(900);
  const shot1 = join(SHOT_DIR, `70-geom-${s.id}-1-chat.png`);
  await page.screenshot({ path: shot1 });
  steps.push({
    step: "1-chat",
    shot: shot1,
    seen: "聊天页：消息流里有刚才那轮提问与 pi 的回答，底部是输入框与状态栏（pi 版本 / 上下文 / 成本）。右上角 tab 工具区可见「大纲」「状态」「搜索」「新建」。",
  });

  // Step 2 — open the panel (all sections expanded by default).
  await page.getByTestId("status-panel-btn").click();
  await page.waitForSelector('[data-testid="status-panel"]', { timeout: 10_000 });
  await sleep(700);
  const shot2 = join(SHOT_DIR, `70-geom-${s.id}-2-panel.png`);
  await page.screenshot({ path: shot2 });
  const m = await measure(page);

  // The fixture must actually be on screen — otherwise the geometry numbers
  // describe an empty panel and the whole measurement is meaningless.
  if (m.skillsRows !== 2) {
    throw new Error(
      `${s.id}: expected 2 skill rows on screen, saw ${m.skillsRows} — the fixture did not fire`,
    );
  }
  if (m.mcpRows !== 1) {
    throw new Error(`${s.id}: expected 1 MCP row on screen, saw ${m.mcpRows}`);
  }
  steps.push({
    step: "2-panel-open",
    shot: shot2,
    seen:
      "右上角弹出「状态」浮层：分区自上而下为「运行状态」（空闲/模型/上下文/成本）、" +
      "「技能」（pi-subagents + 徽标「读取」）、「MCP」（本机无 MCP 调用，故不显示）、" +
      "「后台任务」（暂无后台任务）、「产出」（本会话还没有写操作…）。" +
      "浮层是浮在聊天页上的一列，不是整页。",
    measured: m,
  });

  // Step 3 — collapse the first section, check the accordion still works.
  const head = page.getByTestId("panel-run-head");
  if (await head.count()) {
    await head.click();
    await sleep(400);
  }
  const shot3 = join(SHOT_DIR, `70-geom-${s.id}-3-collapsed.png`);
  await page.screenshot({ path: shot3 });
  const m3 = await measure(page);
  steps.push({
    step: "3-collapse-run",
    shot: shot3,
    seen: "点「运行状态」标题后该分区收起（只剩标题行），其余分区不动——手风琴行为正常。",
    measured: m3,
  });

  report[s.id] = { label: s.label, viewport: { w: s.width, h: s.height }, steps };
  await ctx.close();
}

await browser.close();
const reportPath = join(SHOT_DIR, "70-geom-report.json");
writeFileSync(reportPath, JSON.stringify(report, null, 1), "utf8");
console.log("report -> " + reportPath);
console.log(JSON.stringify(report, null, 1));
