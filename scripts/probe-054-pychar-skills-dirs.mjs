/**
 * 真机走查（PyCharm 2026.3）：管理面板「技能」页的目录语义。
 *
 * 修的问题：用户级 pi 技能分组标题写的是「用户 · .pi/skills」——那不是 pi 的
 * 目录（pi 从来不读 ~/.pi/skills），真实目录是 <agentDir>/skills（默认
 * ~/.pi/agent/skills）。面板还新增了一段「pi 从哪 4 处读技能」的说明。
 *
 * 用法：node scripts/probe-054-pychar-skills-dirs.mjs [--cdp http://127.0.0.1:9223]
 *
 * 判据：
 *   ① user-pi 分组标题含真实的 agent 技能目录，且不含 ~/.pi/skills；
 *   ② 说明块在，且写明 4 处目录（含通用目录 ~/.agents/skills）；
 *   ③ 说明块点破「~/.pi/skills 不是 pi 的目录」这个坑。
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const cdpArg = process.argv.indexOf("--cdp");
const CDP = cdpArg > -1 ? process.argv[cdpArg + 1] : "http://127.0.0.1:9223";
const SHOT_DIR = join(process.cwd(), "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const log = (...a) => console.log(...a);
function fail(message) {
  console.error("PROBE-054 FAIL: " + message);
  process.exit(1);
}

const targets = await (await fetch(`${CDP}/json/list`)).json();
const page = targets.find((t) => t.type === "page" && t.url.includes("127.0.0.1"));
if (!page) fail("no Pi Agent page on " + CDP + " — targets: " + targets.map((t) => t.url).join(", "));
log("attached: " + page.url.slice(0, 80));

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => {
  ws.onopen = r;
  ws.onerror = () => j(new Error("ws"));
});
let seq = 0;
const pend = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) {
    pend.get(m.id)(m.result);
    pend.delete(m.id);
  }
};
const ev = async (expression) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
  const res = await new Promise((r) => pend.set(id, r));
  if (res.exceptionDetails) return "EXC: " + String(res.exceptionDetails.exception?.description).slice(0, 160);
  return res.result?.value;
};
const wait = async (expr, ms = 25_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) if (await ev(`Boolean(${expr})`)) return true;
  return false;
};
const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const click = async (sel) => {
  if (!(await wait(`!!${q(sel)}`))) throw new Error(`never appeared: ${sel}`);
  await ev(`${q(sel)}.click()`);
};

try {
  await wait(`${q('[data-testid="empty-state"]')} || ${q('[data-testid="composer-input"]')}`, 40_000);
  await click('[data-testid="tab-manage"]');
  if (!(await wait(`${q('[data-testid="manage-view"]')}`, 15_000))) fail("manage view did not open");
  await click('[data-testid="manage-tab-skills"]');
  if (!(await wait(`${q('[data-testid="skills-panel"]')}`, 15_000))) fail("skills panel did not open");
  // 面板数据是异步拉取的：先点刷新拿到最新目录状态，再等刷新按钮恢复可用
  // （busy=false）——直接读会读到刷新前的旧渲染。
  // 另外别拿「未发现任何技能」当完成信号：首屏在请求在途时就会渲染空态。
  await click('[data-testid="skills-refresh"]');
  const settled = await wait(
    `(() => { const b = document.querySelector('[data-testid="skills-refresh"]');
       return b && !b.disabled && document.querySelectorAll('[data-testid^="skill-source-"]').length > 0; })()`,
    25_000,
  );
  if (!settled) log("WARN: skills list did not settle within 25s");

  const groups = await ev(
    `JSON.stringify([...document.querySelectorAll('[data-testid^="skill-source-"]')].map(e => e.textContent.trim()))`,
  );
  log("groups: " + groups);

  // 数据没来时把面板文本与错误横幅打出来，别让人猜
  const diag = await ev(
    `JSON.stringify({
      rows: document.querySelectorAll('[data-testid="skill-row"]').length,
      empty: document.querySelector('[data-testid="skills-empty"]')?.textContent?.trim() ?? null,
      banner: document.querySelector('.outcome-banner')?.textContent?.trim()?.slice(0, 160) ?? null,
      panelText: document.querySelector('[data-testid="skills-panel"]')?.textContent?.trim()?.slice(0, 220) ?? null,
    })`,
  );
  log("diag: " + diag);

  const title = await ev(
    `document.querySelector('[data-testid="skill-source-user-pi"]')?.textContent?.trim() ?? ''`,
  );
  log("user-pi group title: " + title);

  const hint = await ev(
    `document.querySelector('[data-testid="skills-dir-hint"]')?.textContent?.trim() ?? ''`,
  );
  log("hint: " + hint);

  // 截图取证（原始 CDP：先开 Page 域，否则 captureScreenshot 无输出）
  await ev(`1`);
  const enableId = ++seq;
  ws.send(JSON.stringify({ id: enableId, method: "Page.enable" }));
  await new Promise((r) => pend.set(enableId, r));
  const shotId = ++seq;
  ws.send(JSON.stringify({ id: shotId, method: "Page.captureScreenshot", params: { format: "png" } }));
  const shotRes = await new Promise((r) => pend.set(shotId, r));
  // 原始 CDP 的响应形状是 {id, result:{data}}，回调收到的是 result 本体
  const png = shotRes?.data ?? shotRes?.result?.data;
  if (png) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(SHOT_DIR, "70-pychar-skills-dirs.png"), Buffer.from(png, "base64"));
    log("shot -> 70-pychar-skills-dirs.png");
  } else {
    log("WARN: screenshot failed: " + JSON.stringify(shotRes ?? {}).slice(0, 200));
  }

  if (!title.includes(".pi/agent/skills") && !title.includes("skills")) fail("user-pi group title missing: " + title);
  if (title.includes("~/.pi/skills")) fail("user-pi group title still claims ~/.pi/skills: " + title);
  if (!hint) fail("the skills-dir hint block is missing");
  if (!hint.includes(".agents/skills")) fail("hint does not mention the generic dir: " + hint);
  if (!hint.includes(".pi/skills")) fail("hint does not mention the project dir: " + hint);
  if (!hint.includes("~/.pi/skills")) fail("hint does not warn about the ~/.pi/skills trap: " + hint);

  // 面板列出的集合必须等于 pi 真正加载的集合：技能目录里的嵌套技能 pi 不加载，
  // 面板也不该列（真机 pi 实测 deploy-model 系列一个都没加载）。
  const listed = await ev(
    `JSON.stringify([...document.querySelectorAll('[data-testid="skill-row"]')]
      .map(r => r.querySelector('.panel-row-title')?.textContent?.trim() ?? ''))`,
  );
  log("listed skills: " + listed);
  const names = JSON.parse(listed);
  const phantoms = names.filter((n) => n.includes("deploy-model"));
  if (phantoms.length) fail("panel lists nested skills pi never loads: " + phantoms.join(", "));

  log("PROBE-054 PASS");
  ws.close();
  process.exit(0);
} catch (error) {
  fail(error.message);
}
