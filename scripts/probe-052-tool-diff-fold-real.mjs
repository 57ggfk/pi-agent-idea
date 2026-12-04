/**
 * 工具卡 diff 折叠真机验收（A 档，真实 pi + 真实 JCEF）。
 *
 * 前置：装好新构建的 zip 并重启 IDE，Pi Agent 工具窗打开（JCEF CDP :9222）。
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

/** 按工具名把卡片挂到 window.__card（浏览器没有 :text-is）。 */
const FIND = "(() => {\n  const name = %NAME%;\n  const cards = [...document.querySelectorAll('.tool-card')];\n  const card = cards.find((c) => (c.querySelector('.tool-name')?.textContent ?? '').trim() === name);\n  window.__card = card ?? null;\n  return !!card;\n})()";

async function findCard(name) {
  return evaluate(FIND.replace("%NAME%", JSON.stringify(name)));
}

async function clickToggle() {
  const box = await evaluate("(() => {\n  const card = window.__card;\n  if (!card) return null;\n  const el = card.querySelector('[data-testid=\"tool-diff-toggle\"]');\n  if (!el) return null;\n  const r = el.getBoundingClientRect();\n  if (!r.width || !r.height) return null;\n  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };\n})()");
  if (!box) return false;
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await sleep(700);
  return true;
}

const STATE = "(() => {\n  const card = window.__card;\n  if (!card) return { found: false };\n  const diff = card.querySelector('.tool-diff');\n  const toggle = card.querySelector('[data-testid=\"tool-diff-toggle\"]');\n  let scrollLayers = 0;\n  let el = card;\n  while (el) {\n    const s = getComputedStyle(el);\n    if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 2) scrollLayers++;\n    el = el.parentElement;\n  }\n  return {\n    found: true,\n    hasDiff: !!diff,\n    expanded: toggle ? toggle.getAttribute('aria-expanded') : null,\n    label: toggle ? (toggle.textContent ?? '').trim() : '',\n    lines: diff ? diff.querySelectorAll('.diff-line').length : -1,\n    dels: diff ? [...diff.querySelectorAll('.diff-line.diff-del')].map((e) => e.textContent) : [],\n    adds: diff ? [...diff.querySelectorAll('.diff-line.diff-add')].map((e) => e.textContent) : [],\n    stat: diff ? (diff.querySelector('.tool-diff-stat')?.innerText ?? '').replace(/\\s+/g, ' ') : '',\n    cardHeight: Math.round(card.getBoundingClientRect().height),\n    scrollLayers,\n  };\n})()";

// --- 1. 真 pi 在跑？ ---------------------------------------------------------
await sleep(2500);
const version = await evaluate("document.querySelector('[data-testid=\"status-version\"]')?.textContent ?? ''");
console.log("pi version on screen: " + version);
if (!version || version.includes("mock")) {
  console.error("PROBE-052 FAIL: 不是真实 pi 会话");
  process.exit(1);
}

// --- 2. 已有 edit 卡片吗？没有就让 pi 先 write 再 edit -----------------------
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

// --- 3. 折叠态断言 + 截图 ----------------------------------------------------
await sleep(1500);
await findCard("edit");
const folded = await evaluate(STATE);
console.log("folded: " + JSON.stringify(folded));
await shot("30-real-edit-folded");
if (!folded.hasDiff) note("edit 卡片", "没有 .tool-diff —— 真机形状没被认出来", "high", "查 toolDiffFor 的 edits 解析");
if (folded.expanded !== "false") note("折叠条", "edit 默认应折叠 aria-expanded=false，实际 " + folded.expanded, "high", "");
if (folded.lines !== 0) note("折叠态", "折叠时不应渲染 diff 行，实际 " + folded.lines, "high", "");
if (!/\+\d/.test(folded.stat) || !/-\d/.test(folded.stat)) note("折叠条", "增删行数缺失: " + folded.stat, "medium", "");

// --- 4. 展开态断言 + 截图 ----------------------------------------------------
await clickToggle();
await findCard("edit");
const unfolded = await evaluate(STATE);
console.log("unfolded: " + JSON.stringify(unfolded));
await shot("31-real-edit-unfolded");
if (unfolded.expanded !== "true") note("折叠条", "点击后应展开 aria-expanded=true，实际 " + unfolded.expanded, "high", "");
if (!(unfolded.lines > 0)) note("展开态", "展开后应有 diff 行，实际 " + unfolded.lines, "high", "");
if (unfolded.scrollLayers > 1) note("滚动层", "卡片内出现 " + unfolded.scrollLayers + " 层滚动 —— 嵌套滚动没去干净", "medium", "");

// --- 5. write 卡片默认展开 ---------------------------------------------------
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
  await shot("32-real-write-unfolded");
  if (w.expanded !== "true") note("write 折叠条", "write 默认应展开，实际 " + w.expanded, "high", "");
  if (!(w.lines > 0)) note("write 卡片", "write 默认应展开出内容行，实际 " + w.lines, "high", "");
}

console.log(findings.length === 0 ? "PROBE-052 PASS" : "PROBE-052 FAIL (" + findings.length + ")");
ws.close();
process.exit(findings.length === 0 ? 0 : 1);
