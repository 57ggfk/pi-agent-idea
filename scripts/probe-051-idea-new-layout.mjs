/**
 * 真机（真实 IDEA）：新布局的截图 —— 手风琴分区 + 状态按钮位置。
 * 用法：node scripts/probe-051-idea-new-layout.mjs [--cdp http://127.0.0.1:9222]
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const cdpArg = process.argv.indexOf("--cdp");
const CDP_HTTP = cdpArg > -1 ? process.argv[cdpArg + 1] : "http://127.0.0.1:9222";
const SHOT_DIR = join(process.cwd(), "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const targets = await (await fetch(`${CDP_HTTP}/json/list`)).json();
const pages = targets.filter((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1"));
const page = pages.at(-1);
if (!page) {
  console.error("no Pi Agent page target");
  process.exit(1);
}
console.log(`attached to ${page.url}`);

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
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? "evaluate failed");
  return res.result?.value;
}
async function shot(name) {
  const res = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOT_DIR, `${name}.png`), Buffer.from(res.data, "base64"));
  console.log(`  shot → ${name}.png`);
}
async function clickSelector(selector) {
  const box = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!box) return false;
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await sleep(700);
  return true;
}

// The tab bar: the status button must sit right of the outline button.
const order = await evaluate(`JSON.stringify([...document.querySelectorAll('.tab-tools [data-testid]')].map((e) => e.getAttribute('data-testid')))`);
console.log("tab tools order:", order);

await clickSelector('[data-testid="status-panel-btn"]');
await sleep(1200);

const state = await evaluate(`(() => {
  const p = document.querySelector('[data-testid="status-panel"]');
  if (!p) return { open: false };
  const r = p.getBoundingClientRect();
  return {
    open: true,
    rect: { top: r.top, right: window.innerWidth - r.right, width: r.width, height: r.height },
    sections: [...p.querySelectorAll('.panel-section')].map((s) => ({
      testid: s.getAttribute('data-testid'),
      title: s.querySelector('.panel-section-title')?.textContent ?? '',
      count: s.querySelector('.panel-section-count')?.textContent ?? '',
      expanded: s.querySelector('.panel-section-head')?.getAttribute('aria-expanded'),
      rows: s.querySelectorAll('.panel-field, .panel-job, .panel-subagent, .panel-todo-item, .panel-row-btn').length,
    })),
  };
})()`);
console.log("panel:", JSON.stringify(state, null, 1).slice(0, 2000));
await shot("60-idea-new-layout");

// Collapse one section and shoot again.
await clickSelector('[data-testid="panel-run-head"]');
await sleep(600);
await shot("61-idea-new-layout-collapsed");
const after = await evaluate(`document.querySelector('[data-testid="panel-run-head"]')?.getAttribute('aria-expanded')`);
console.log("run section expanded after click:", after);
