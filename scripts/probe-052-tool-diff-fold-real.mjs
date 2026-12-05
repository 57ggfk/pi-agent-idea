/**
 * 工具卡折叠真机验收（真实 pi + 真实 JCEF）。
 *
 * 覆盖：头部计数 / 无 caret / 点空白折叠 / 展开不跳底（内容往下挤） /
 * 输出框内点击不折叠 / write·edit 成功不渲染输出。
 *
 * 前置：装好新构建的 zip 并重启 IDE，Pi Agent 工具窗打开（CDP :9222）。
 * 用法：node scripts/probe-052-tool-diff-fold-real.mjs [--cdp http://127.0.0.1:9222]
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const cdpArg = process.argv.indexOf("--cdp");
const CDP_HTTP = cdpArg > -1 ? process.argv[cdpArg + 1] : "http://127.0.0.1:9222";
const SHOT_DIR = join(process.cwd(), "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const findings = [];
function note(where, what, severity, fix = "") {
  findings.push({ where, what, severity, fix });
  console.log("[" + severity + "] " + where + ": " + what);
}

const targets = await (await fetch(CDP_HTTP + "/json/list")).json();
const pages = targets.filter((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1"));
const page = pages.at(-1);
if (!page) {
  console.error("PROBE-052 FAIL: Pi Agent page target not found (工具窗没开?)");
  process.exit(1);
}
console.log("attached to " + page.url);

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = () => reject(new Error("ws error"));
});
let seq = 0;
const pending = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  }
};
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expression) {
  const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description ?? "evaluate failed");
  }
  return res.result?.value;
}
async function shot(name) {
  const res = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOT_DIR, name + ".png"), Buffer.from(res.data, "base64"));
  console.log("  shot -> " + name + ".png");
}
async function click(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(700);
}

// 报错的调用没有 diff 也没有 ±计数，不是这张探针量的卡：免费模型时不时把 edit
// 的参数发成嵌套形状（pi 校验直接拒），第一张 edit 卡常常就是报错卡。跳过
// .tool-error；若该工具的每次调用都报错，下面的等待会超时并把原因说出来。
const FIND = "(() => {\n  const name = %NAME%;\n  const card = [...document.querySelectorAll('.tool-card:not(.tool-error)')].find((c) => (c.querySelector('.tool-name')?.textContent ?? '').trim() === name);\n  window.__card = card ?? null;\n  return !!card;\n})()";
async function findCard(name) {
  return evaluate(FIND.replace("%NAME%", JSON.stringify(name)));
}

const STATE = "(() => {\n  const card = window.__card;\n  if (!card) return { found: false };\n  const head = card.querySelector('.tool-card-head');\n  const diff = card.querySelector('.tool-diff');\n  const stat = card.querySelector('.tool-card-head .tool-diff-stat');\n  const out = card.querySelector('.tool-output');\n  const hr = head.getBoundingClientRect();\n  let scrollLayers = 0;\n  let el = card;\n  while (el) {\n    const s = getComputedStyle(el);\n    if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 2) scrollLayers++;\n    el = el.parentElement;\n  }\n  return {\n    found: true,\n    headExpanded: head.getAttribute('aria-expanded'),\n    headY: Math.round(hr.top),\n    statInHead: !!stat,\n    stat: stat ? (stat.innerText ?? '').replace(/\\s+/g, ' ') : '',\n    lines: diff ? diff.querySelectorAll('.diff-line').length : -1,\n    output: out ? (out.innerText ?? '').trim() : null,\n    caretCount: card.querySelectorAll('.tool-caret').length,\n    cardHeight: Math.round(card.getBoundingClientRect().height),\n    scrollLayers,\n  };\n})()";

/** 卡片右侧的空白（头部内、路径按钮之外）。 */
const blankPt = () => evaluate("(() => {\n  const c = window.__card;\n  if (!c) return null;\n  const btn = c.querySelector('.tool-file-link');\n  const meta = c.querySelector('.tool-meta');\n  const hr = c.querySelector('.tool-card-head').getBoundingClientRect();\n  if (btn && meta) {\n    const br = btn.getBoundingClientRect();\n    const mr = meta.getBoundingClientRect();\n    return { x: Math.round((br.right + mr.left) / 2), y: Math.round(br.top + br.height / 2) };\n  }\n  return { x: Math.round(hr.right - 12), y: Math.round(hr.top + hr.height / 2) };\n})()");

/** 输出框里文字下面的空白。 */
const outputBlankPt = () => evaluate("(() => {\n  const out = window.__card?.querySelector('.tool-output');\n  if (!out) return null;\n  const r = out.getBoundingClientRect();\n  const range = document.createRange();\n  range.selectNodeContents(out);\n  const rects = [...range.getClientRects()];\n  const tb = rects.length ? Math.max(...rects.map((x) => x.bottom)) : r.top;\n  return { x: Math.round(r.left + 40), y: Math.round(Math.min(tb + 6, r.bottom - 4)) };\n})()");

await sleep(2500);
const version = await evaluate("document.querySelector('[data-testid=\"status-version\"]')?.textContent ?? ''");
console.log("pi version on screen: " + version);
if (!version || version.includes("mock")) {
  console.error("PROBE-052 FAIL: 不是真实 pi 会话");
  process.exit(1);
}

// --- 新开会话：重启插件后恢复的旧会话里工具卡不会渲染（另说），而且 pi 可能
//     记得旧结果直接回答、不调工具 —— 新会话 + 唯一文件名才逼它真动手 ---
const FILE = "probe-052-" + Date.now() + ".txt";
await evaluate("(() => { const b = document.querySelector('[data-testid=\"new-session\"]'); if (b) b.click(); return !!b; })()");
// 当前会话有内容时，这一下只会弹出「新建会话？」确认（007 US3）：不点「新建」，
// 提示词就发不出去（发送键的点击落在遮罩上），探针会以「没出现 edit 卡」收场。
for (let i = 0; i < 12; i++) {
  const confirmed = await evaluate("(() => { const ok = document.querySelector('[data-testid=\"confirm-ok\"]'); if (!ok) return false; ok.click(); return true; })()");
  if (confirmed) {
    console.log("non-empty session: confirmed the New Session dialog");
    break;
  }
  await sleep(250);
}
await sleep(3000);

let found = await findCard("edit");
if (!found) {
  const typed = await evaluate("(() => {\n  const el = document.querySelector('[data-testid=\"composer-input\"]');\n  if (!el) return false;\n  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;\n  setter.call(el, 'Create a file named " + FILE + " containing exactly: hello. Then use the edit tool to change the word hello to hello world. Then read the file back. Do the write first, then the edit, then the read.');\n  el.dispatchEvent(new Event('input', { bubbles: true }));\n  return true;\n})()");
  if (!typed) {
    note("输入框", "找不到 composer-input", "high", "");
  } else {
    const box = await evaluate("(() => { const b = document.querySelector('[data-testid=\"send-btn\"]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()");
    await click(box.x, box.y);
    console.log("prompt sent");
  }
  for (let i = 0; i < 150 && !found; i++) {
    await sleep(1000);
    found = await findCard("edit");
  }
}
if (!found) {
  const errored = await evaluate("document.querySelectorAll('.tool-card.tool-error').length");
  console.error(
    "PROBE-052 FAIL: 150s 内没有出现 edit 工具卡" +
      (errored ? "（有 " + errored + " 张报错的工具卡：模型发出的调用参数不合法，不是面板缺陷——换个模型或重跑）" : ""),
  );
  process.exit(1);
}
console.log("✓ edit 工具卡出现");

// --- 等 pi 跑完再量 ---
// 流式还在往下长时列表跟着底部走，卡片「自己往上跑」是流造成的、不是展开造成的；
// 不等跑完，「展开不跳底」必误报（2026-12-05 真机）。busy 才是流式状态——
// running 只表示 pi 进程活着。
for (let i = 0; i < 150; i++) {
  const busy = await evaluate("document.querySelector('[data-testid=\"status-dot\"]')?.classList.contains('busy') ?? false");
  if (!busy) break;
  await sleep(1000);
}
await sleep(1500);
await findCard("edit");
// 跑完后最终回答可能把卡片顶出视口：看不见才把它滚进来，看得见就保持「贴着底部」
// 的原状——那正是下面这条断言要验的最坏情况。
const visible = await evaluate("(() => {\n  const c = window.__card;\n  if (!c) return false;\n  const r = c.getBoundingClientRect();\n  const l = document.querySelector('[data-testid=\"message-list\"]').getBoundingClientRect();\n  return r.top >= l.top && r.bottom <= l.bottom;\n})()");
if (!visible) {
  await evaluate("window.__card.scrollIntoView({ block: 'center' })");
  await sleep(600);
}

// --- edit 折叠态 ---
await sleep(1500);
await findCard("edit");
const folded = await evaluate(STATE);
console.log("edit folded: " + JSON.stringify(folded));
await shot("50-real-edit-folded");
if (folded.headExpanded !== "false") note("头部", "edit 默认应折叠 aria-expanded=false，实际 " + folded.headExpanded, "high", "");
if (!folded.statInHead) note("±计数", "计数不在头部", "high", "");
if (!/\+\d/.test(folded.stat) || !/-\d/.test(folded.stat)) note("±计数", "增删行数缺失: " + folded.stat, "medium", "");
if (folded.lines !== 0) note("折叠态", "折叠时不应有 diff 行，实际 " + folded.lines, "high", "");
if (folded.output !== null) note("成功文案", "write/edit 成功不应渲染输出块，实际: " + folded.output, "high", "");
if (folded.caretCount !== 0) note("右侧按钮", "右侧仍有无文字按钮（caret 应去掉）", "high", "");

// --- 点空白 → 展开，且卡片不往上跑 ---
const headYBefore = folded.headY;
const bp = await blankPt();
if (bp) await click(bp.x, bp.y);
await findCard("edit");
const unfolded = await evaluate(STATE);
console.log("edit unfolded: " + JSON.stringify(unfolded));
await shot("51-real-edit-unfolded");
if (unfolded.headExpanded !== "true") note("空白点击", "点空白应展开，实际 " + unfolded.headExpanded, "high", "");
if (Math.abs(unfolded.headY - headYBefore) > 2) {
  note("展开不跳底", "展开时卡片自己往上跑了 " + (headYBefore - unfolded.headY) + "px（列表跳底）", "high", "");
}
if (!(unfolded.lines > 0)) note("展开态", "展开后应有 diff 行，实际 " + unfolded.lines, "high", "");
if (unfolded.output !== null) note("成功文案", "展开后也不应出现成功文案", "high", "");
if (unfolded.scrollLayers > 1) note("滚动层", "卡片内出现 " + unfolded.scrollLayers + " 层滚动", "medium", "");

// --- write 默认展开 ---
let writeFound = await findCard("write");
for (let i = 0; i < 40 && !writeFound; i++) {
  await sleep(1000);
  writeFound = await findCard("write");
}
if (!writeFound) {
  note("write 卡片", "没等到 write 工具卡", "medium", "");
} else {
  await sleep(1500);
  await findCard("write");
  const w = await evaluate(STATE);
  console.log("write: " + JSON.stringify(w));
  await shot("52-real-write-unfolded");
  if (w.headExpanded !== "true") note("write 头部", "write 默认应展开，实际 " + w.headExpanded, "high", "");
  if (!(w.lines > 0)) note("write 卡片", "write 默认应展开出内容行，实际 " + w.lines, "high", "");
  if (w.output !== null) note("成功文案", "write 成功不应渲染输出块", "high", "");
}

// --- read 卡片：输出框内点击不折叠 ---
let readFound = await findCard("read");
for (let i = 0; i < 60 && !readFound; i++) {
  await sleep(1000);
  readFound = await findCard("read");
}
if (!readFound) {
  note("read 卡片", "没等到 read 工具卡（输出框那条测不到）", "medium", "");
} else {
  await sleep(1500);
  await findCard("read");
  const r0 = await evaluate(STATE);
  console.log("read: " + JSON.stringify(r0));
  if (r0.headExpanded !== "true") {
    const h = await evaluate("(() => { const r = window.__card.querySelector('.tool-card-head').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height/2) }; })()");
    await click(h.x, h.y);
    await findCard("read");
  }
  await shot("53-real-read-expanded");
  const op = await outputBlankPt();
  if (op) {
    const before = await evaluate(STATE);
    await click(op.x, op.y);
    await findCard("read");
    const after = await evaluate(STATE);
    console.log("read 输出框内点击: " + before.headExpanded + " -> " + after.headExpanded);
    if (after.headExpanded !== "true") note("输出框", "点输出框内（含文字下的空白）不应折叠，实际 " + after.headExpanded, "high", "");
  } else {
    note("read 卡片", "read 卡片没有输出框", "medium", "");
  }
}

console.log("探针文件: " + FILE);
console.log(findings.length === 0 ? "PROBE-052 PASS" : "PROBE-052 FAIL (" + findings.length + ")");
ws.close();
process.exit(findings.length === 0 ? 0 : 1);
