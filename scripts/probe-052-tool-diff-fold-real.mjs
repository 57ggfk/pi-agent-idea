/**
 * 工具卡 diff 折叠真机验收（B 档，真实 pi + 真实 JCEF）。
 *
 * B 档四条：±计数在头部 / 点头部空白处折叠 / diff 与输出块同时展开收起 /
 * write·edit 成功时不渲染那句成功文案。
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

const FIND = "(() => {\n  const name = %NAME%;\n  const card = [...document.querySelectorAll('.tool-card')].find((c) => (c.querySelector('.tool-name')?.textContent ?? '').trim() === name);\n  window.__card = card ?? null;\n  return !!card;\n})()";
async function findCard(name) {
  return evaluate(FIND.replace("%NAME%", JSON.stringify(name)));
}

/** 点卡片右侧的空白区域 —— 用户要的「点空白区域折叠」。 */
async function clickCardBlank() {
  const box = await evaluate("(() => {\n  const card = window.__card;\n  if (!card) return null;\n  const r = card.getBoundingClientRect();\n  return { x: Math.round(r.right - 10), y: Math.round(r.top + 8) };\n})()");
  if (!box) return false;
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await sleep(700);
  return true;
}

const STATE = "(() => {\n  const card = window.__card;\n  if (!card) return { found: false };\n  const head = card.querySelector('.tool-card-head');\n  const diff = card.querySelector('.tool-diff');\n  const caret = card.querySelector('[data-testid=\"tool-diff-toggle\"]');\n  const stat = card.querySelector('.tool-card-head .tool-diff-stat');\n  const out = card.querySelector('.tool-output');\n  let scrollLayers = 0;\n  let el = card;\n  while (el) {\n    const s = getComputedStyle(el);\n    if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 2) scrollLayers++;\n    el = el.parentElement;\n  }\n  return {\n    found: true,\n    headExpanded: head ? head.getAttribute('aria-expanded') : null,\n    caretExpanded: caret ? caret.getAttribute('aria-expanded') : null,\n    statInHead: !!stat,\n    stat: stat ? (stat.innerText ?? '').replace(/\\s+/g, ' ') : '',\n    lines: diff ? diff.querySelectorAll('.diff-line').length : -1,\n    dels: diff ? [...diff.querySelectorAll('.diff-line.diff-del')].map((e) => e.textContent) : [],\n    adds: diff ? [...diff.querySelectorAll('.diff-line.diff-add')].map((e) => e.textContent) : [],\n    output: out ? (out.innerText ?? '').trim() : null,\n    caretCount: card.querySelectorAll('.tool-caret').length,\n    cardHeight: Math.round(card.getBoundingClientRect().height),\n    scrollLayers,\n  };\n})()";

await sleep(2500);
const version = await evaluate("document.querySelector('[data-testid=\"status-version\"]')?.textContent ?? ''");
console.log("pi version on screen: " + version);
if (!version || version.includes("mock")) {
  console.error("PROBE-052 FAIL: 不是真实 pi 会话");
  process.exit(1);
}

// 已有 edit 卡片吗？没有就让 pi 先 write 再 edit。
let found = await findCard("edit");
if (!found) {
  const typed = await evaluate("(() => {\n  const el = document.querySelector('[data-testid=\"composer-input\"]');\n  if (!el) return false;\n  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;\n  setter.call(el, 'Create a file named probe-052.txt containing exactly: hello. Then use the edit tool to change the word hello to hello world. Do the write first, then the edit.');\n  el.dispatchEvent(new Event('input', { bubbles: true }));\n  return true;\n})()");
  if (!typed) {
    note("输入框", "找不到 composer-input", "high", "");
  } else {
    const box = await evaluate("(() => { const b = document.querySelector('[data-testid=\"send-btn\"]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()");
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
    console.log("prompt sent");
  }
  for (let i = 0; i < 150 && !found; i++) {
    await sleep(1000);
    found = await findCard("edit");
  }
}
if (!found) {
  console.error("PROBE-052 FAIL: 150s 内没有出现 edit 工具卡");
  process.exit(1);
}
console.log("✓ edit 工具卡出现");

// --- edit 折叠态（默认折叠）---
await sleep(1500);
await findCard("edit");
const folded = await evaluate(STATE);
console.log("edit folded: " + JSON.stringify(folded));
await shot("40-real-edit-folded");
if (folded.headExpanded !== "false") note("头部", "edit 默认应折叠 aria-expanded=false，实际 " + folded.headExpanded, "high", "");
if (folded.caretCount !== 0) note("右侧按钮", "右侧仍有 " + folded.caretCount + " 个无文字按钮（caret 应去掉）", "high", "");
if (!folded.statInHead) note("±计数", "计数不在头部", "high", "B 档要求挪到 .tool-card-head 内");
if (!/\+\d/.test(folded.stat) || !/-\d/.test(folded.stat)) note("±计数", "增删行数缺失: " + folded.stat, "medium", "");
if (folded.lines !== 0) note("折叠态", "折叠时不应有 diff 行，实际 " + folded.lines, "high", "");
if (folded.output !== null) note("成功文案", "write/edit 成功不应渲染输出块，实际: " + folded.output, "high", "");

// --- 点「0.0s」这类非空白区域 → 不折叠 ---
const dur = await evaluate("(() => {\n  const card = window.__card;\n  const el = card?.querySelector('.tool-duration');\n  if (!el) return null;\n  const r = el.getBoundingClientRect();\n  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };\n})()");
if (dur) {
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: dur.x, y: dur.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: dur.x, y: dur.y, button: "left", clickCount: 1 });
  await sleep(600);
}
await findCard("edit");
const afterDur = await evaluate(STATE);
console.log("after 0.0s click: " + JSON.stringify({ headExpanded: afterDur.headExpanded, lines: afterDur.lines }));
if (afterDur.headExpanded !== "false") note("非空白区域", "点 0.0s 不应折叠，实际 " + afterDur.headExpanded, "high", "");

// --- 点卡片空白区域 → 展开 ---
await clickCardBlank();
await findCard("edit");
const unfolded = await evaluate(STATE);
console.log("edit unfolded: " + JSON.stringify(unfolded));
await shot("41-real-edit-unfolded");
if (unfolded.headExpanded !== "true") note("头部", "点头部应展开 aria-expanded=true，实际 " + unfolded.headExpanded, "high", "");
if (!(unfolded.lines > 0)) note("展开态", "展开后应有 diff 行，实际 " + unfolded.lines, "high", "");
if (unfolded.output !== null) note("成功文案", "展开后也不应出现成功文案，实际: " + unfolded.output, "high", "");
if (unfolded.scrollLayers > 1) note("滚动层", "卡片内出现 " + unfolded.scrollLayers + " 层滚动", "medium", "");

// --- write 默认展开 + 成功无输出 ---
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
  await shot("42-real-write-unfolded");
  if (w.headExpanded !== "true") note("write 头部", "write 默认应展开，实际 " + w.headExpanded, "high", "");
  if (!(w.lines > 0)) note("write 卡片", "write 默认应展开出内容行，实际 " + w.lines, "high", "");
  if (w.output !== null) note("成功文案", "write 成功不应渲染输出块，实际: " + w.output, "high", "");
  if (!w.statInHead) note("±计数", "write 卡片计数不在头部", "high", "");
}

console.log(findings.length === 0 ? "PROBE-052 PASS" : "PROBE-052 FAIL (" + findings.length + ")");
ws.close();
process.exit(findings.length === 0 ? 0 : 1);
