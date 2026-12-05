/**
 * 真机验收（真实 pi）：状态面板「产出」分区只显示文件名，完整路径挂在
 * 行的 data-tip 上、悬浮时由应用内浮层显示（JCEF 不显示原生 title，
 * de41e76 改的）；路径对「工作空间内文件」是相对路径、对「项目外文件」
 * 是绝对路径（baseName + displayPath）。
 *
 * 前置：PI_IDE_E2E=real PI_IDE_E2E_PROJECT=<project> ./gradlew runIde
 * 用法：node scripts/probe-output-filename-real.mjs [--cdp http://127.0.0.1:9222]
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const cdpArg = process.argv.indexOf("--cdp");
const CDP_HTTP = cdpArg > -1 ? process.argv[cdpArg + 1] : "http://127.0.0.1:9222";
const SHOT_DIR = join(process.cwd(), "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

// 工作空间根（与 runIde 的 PI_IDE_E2E_PROJECT 一致）。
const PROJECT_BASE = (process.env.PI_IDE_E2E_PROJECT || join(process.cwd(), "test", "e2e-project")).replace(/\\/g, "/").replace(/\/+$/, "");
const OUTSIDE_ABS = "C:/Users/Administrator/AppData/Local/Temp/pi-outside-panel.txt";
const norm = (s) => (s || "").replace(/\\/g, "/");

const findings = [];
function note(where, what, severity, fix = "") {
  findings.push({ where, what, severity, fix });
  console.log("[" + severity + "] " + where + ": " + what);
}

const targets = await (await fetch(CDP_HTTP + "/json/list")).json();
const pages = targets.filter((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1"));
const page = pages.at(-1);
if (!page) {
  console.error("PROBE FAIL: Pi Agent page target not found");
  process.exit(1);
}
console.log("attached to " + page.url);
console.log("project base =", PROJECT_BASE);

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
async function clickSelector(selector) {
  const box = await evaluate("(() => {\n    const el = document.querySelector(" + JSON.stringify(selector) + ");\n    if (!el) return null;\n    const r = el.getBoundingClientRect();\n    if (!r.width || !r.height) return null;\n    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };\n  })()");
  if (!box) return false;
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await sleep(600);
  return true;
}
async function ensurePanelClosed() {
  const open = await evaluate("(() => {\n    const p = document.querySelector('[data-testid=\"status-panel\"]');\n    return !!(p && p.getBoundingClientRect().height > 0);\n  })()");
  if (open) {
    await clickSelector('[data-testid="status-panel-close"]');
    await sleep(400);
  }
}
async function openPanel() {
  await ensurePanelClosed();
  await clickSelector('[data-testid="status-panel-btn"]');
  await sleep(1200);
}
function outputRows() {
  return evaluate("(() => {\n    return [...document.querySelectorAll('[data-testid=\"panel-output-item\"]')].map((o, index) => ({\n      index,\n      tip: o.getAttribute('data-tip') ?? o.getAttribute('title'),\n      pathText: o.querySelector('[data-testid=\"panel-output-path\"]')?.textContent ?? null,\n    }));\n  })()");
}

/** 悬浮到第 index 行上，等应用内浮层出现后返回它的文字；没出现返回 null。 */
async function hoverTip(index) {
  // 先挪到面板左下角的留白：上一次悬浮的计时器/浮层不该带进这一次测量。
  const corner = await evaluate("(() => {\n    const p = document.querySelector('[data-testid=\"status-panel\"]');\n    if (!p) return null;\n    const r = p.getBoundingClientRect();\n    return { x: r.x + 3, y: r.y + r.height - 3 };\n  })()");
  if (corner) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: corner.x, y: corner.y });
  await sleep(450);
  const box = await evaluate("(() => {\n    const el = document.querySelectorAll('[data-testid=\"panel-output-item\"]')[" + index + "];\n    if (!el) return null;\n    el.scrollIntoView({ block: 'nearest' });\n    const r = el.getBoundingClientRect();\n    if (!r.width || !r.height) return null;\n    return { x: r.x + Math.min(r.width / 2, 60), y: r.y + r.height / 2 };\n  })()");
  if (!box) return null;
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + 2, y: box.y + 1 });
  const shown = "document.querySelector('.tooltip:not([hidden])')";
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    if (await evaluate("!!" + shown)) return evaluate(shown + ".textContent");
  }
  return null;
}

/** 行上的路径是对的还不够——用户看到的是悬浮浮层，它必须给出同一条路径。 */
async function checkHover(row, where) {
  const text = await hoverTip(row.index);
  if (text == null) {
    note(where, "悬浮这一行没有出现路径浮层", "high", "查 TooltipHost 的 pointerover 分发与 350ms 延迟");
    return;
  }
  if (norm(text) === norm(row.tip)) {
    console.log("✓ " + where + " 悬浮浮层显示：" + text);
  } else {
    note(where, "悬浮浮层的文字与行上的路径不一致", "high", "浮层=" + text + "，行=" + row.tip);
  }
}

// --- 1. real pi up? ---
await sleep(6000);
const version = await evaluate("document.querySelector('[data-testid=\"status-version\"]')?.textContent ?? ''");
console.log("pi version on screen:", version);
if (!version || version.includes("mock")) {
  console.error("PROBE FAIL: not a real pi session");
  process.exit(1);
}

// --- 2. ask pi to write TWO absolute-path files: one inside, one outside ---
const INSIDE_ABS = PROJECT_BASE + "/notes/inside-panel.txt";
const PROMPT =
  "Create two files using the write tool, with these EXACT absolute paths and contents:\n" +
  "1) " + INSIDE_ABS + " -> content: inside workspace\n" +
  "2) " + OUTSIDE_ABS + " -> content: outside workspace\n" +
  "Use the write tool for both. Do not use bash.";
await openPanel();
const typed = await evaluate("(() => {\n    const el = document.querySelector('[data-testid=\"composer-input\"]');\n    if (!el) return false;\n    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;\n    setter.call(el, " + JSON.stringify(PROMPT) + ");\n    el.dispatchEvent(new Event('input', { bubbles: true }));\n    return true;\n  })()");
if (!typed) {
  note("产出", "找不到输入框", "high", "");
} else {
  await sleep(500);
  await clickSelector('[data-testid="send-btn"]');
  console.log("prompt sent; waiting for the reply...");
  for (let i = 0; i < 18; i++) {
    await sleep(5000);
    const streaming = await evaluate("document.querySelector('[data-testid=\"status-dot\"]')?.className ?? ''");
    if (!/running|streaming|pulse/i.test(streaming)) break;
  }
  await sleep(2000);

  // --- 3. assert both branches ---
  await openPanel();
  const rows = await outputRows();
  console.log("output rows:", JSON.stringify(rows, null, 1));
  await shot("output-filename-panel");

  const inside = rows.find((r) => norm(r.tip).endsWith("notes/inside-panel.txt"));
  const outside = rows.find((r) => norm(r.tip) === OUTSIDE_ABS || norm(r.tip).endsWith("pi-outside-panel.txt"));

  if (!inside) {
    note("产出·内", "没找到工作空间内文件行（路径提示应含 notes/inside-panel.txt）", "high", "实际行：" + JSON.stringify(rows));
  } else {
    if (inside.pathText === "inside-panel.txt") console.log("✓ 内文件显示文件名：" + inside.pathText);
    else note("产出·内", "显示文本应为 inside-panel.txt，实际=" + inside.pathText, "high", "");
    if (norm(inside.tip) === "notes/inside-panel.txt") console.log("✓ 内文件路径为相对路径：" + inside.tip);
    else note("产出·内", "路径应为相对路径 notes/inside-panel.txt，实际=" + inside.tip, "high", "displayPath 相对分支未生效");
    await checkHover(inside, "产出·内");
  }

  if (!outside) {
    note("产出·外", "没找到项目外文件行（路径提示应为绝对路径 " + OUTSIDE_ABS + "）", "high", "实际行：" + JSON.stringify(rows));
  } else {
    if (outside.pathText === "pi-outside-panel.txt") console.log("✓ 外文件显示文件名：" + outside.pathText);
    else note("产出·外", "显示文本应为 pi-outside-panel.txt，实际=" + outside.pathText, "high", "");
    if (norm(outside.tip) === OUTSIDE_ABS) console.log("✓ 外文件路径为绝对路径：" + outside.tip);
    else note("产出·外", "路径应为绝对路径 " + OUTSIDE_ABS + "，实际=" + outside.tip, "high", "displayPath 绝对分支未生效");
    await checkHover(outside, "产出·外");
  }
}

console.log("\n=== findings ===");
for (const f of findings) console.log("[" + f.severity + "] " + f.where + ": " + f.what + (f.fix ? " -> " + f.fix : ""));
writeFileSync(join(SHOT_DIR, "findings-output-filename.json"), JSON.stringify(findings, null, 2));
console.log("\n" + findings.length + " findings");

const failed = findings.some((f) => f.severity === "high");
console.log(failed ? "PROBE FAIL" : "PROBE PASS");
ws.close();
process.exit(failed ? 1 : 0);
