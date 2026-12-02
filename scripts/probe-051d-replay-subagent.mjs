/**
 * T9.2 真机核验（产品层）：切到**有子代理历史**的会话后，通道 D 的**重放**
 * 路径是否生效——即 store 调 `get_messages` 重建出的 `subagentRuns` 里，
 * 面板的「子代理」分区是否仍然列出那个子代理。
 *
 * 为什么走 UI 而不是直接调 bridge：桥的 POST 是 202 异步入队，回执走 poll
 * 长轮询；页面自己的 poll 循环会先消费掉回执（探针另发 POST 抢不到）。
 * 走 UI 让 store 自己做 switchSession → get_messages → 重建，面板显示
 * 什么，就是用户能拿到什么——这正是 T9.2 要验的产品行为。
 *
 * 用法：node scripts/probe-051d-replay-subagent.mjs [--cdp http://127.0.0.1:9222]
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const cdpArg = process.argv.indexOf("--cdp");
const CDP_HTTP = cdpArg > -1 ? process.argv[cdpArg + 1] : "http://127.0.0.1:9222";
const SHOT_DIR = join(process.cwd(), "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const targets = await (await fetch(`${CDP_HTTP}/json/list`)).json();
const page = targets.filter((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1")).at(-1);
if (!page) {
  console.error("PROBE-051D FAIL: Pi Agent page target not found");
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
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description ?? "evaluate failed");
  }
  return res.result?.value;
}
async function shot(name) {
  const res = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOT_DIR, `${name}.png`), Buffer.from(res.data, "base64"));
  console.log(`  shot → ${name}.png`);
}

/** Click a DOM node by selector; returns the element's text for logging. */
async function click(selector, index = 0) {
  const info = await evaluate(`(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
    const el = els[${index}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { text: (el.textContent || "").slice(0, 80), x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
  })()`);
  if (!info) return null;
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: info.x, y: info.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: info.x, y: info.y, button: "left", clickCount: 1 });
  console.log(`  click ${selector}[${index}] → "${info.text}"`);
  return info;
}

const panelState = () => evaluate(`(() => {
  const p = document.querySelector('[data-testid="status-panel"]');
  if (!p) return { open: false };
  return {
    open: true,
    sections: [...p.querySelectorAll('.panel-section')].map((s) => ({
      t: s.getAttribute('data-testid'),
      title: s.querySelector('.panel-section-title')?.textContent ?? "",
      count: s.querySelector('.panel-section-count')?.textContent ?? "",
      expanded: s.querySelector('.panel-section-head')?.getAttribute('aria-expanded'),
      rows: [...s.querySelectorAll('.panel-job, .panel-subagent, .panel-row-btn')].map((r) =>
        (r.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 60)),
    })),
  };
})()`);

// 1. Open the sessions tab.
await click('[data-testid="tab-sessions"]');
await sleep(1200);

// 2. Find a session whose name mentions a subagent (or take the busiest one).
const picked = await evaluate(`(() => {
  const rows = [...document.querySelectorAll('[data-testid="session-row"]')];
  const texts = rows.map((r) => (r.textContent || "").replace(/\\s+/g, " ").trim());
  const idx = texts.findIndex((t) => /subagent/i.test(t));
  return { count: rows.length, idx, sample: texts.slice(0, 6) };
})()`);
console.log("sessions:", JSON.stringify(picked));
if (!picked.count) {
  console.error("no sessions listed");
  process.exit(1);
}
const target = picked.idx >= 0 ? picked.idx : 0;

// 3. Switch to it (this is what triggers get_messages → rebuild).
await click('[data-testid="session-row"]', target);
await sleep(4000);

// 4. Back to the chat tab and open the status panel.
await click('[data-testid="tab-chat"]');
await sleep(800);
await click('[data-testid="status-panel-btn"]');
await sleep(1500);

const state = await panelState();
console.log("=== panel after replay ===");
console.log(JSON.stringify(state, null, 1).slice(0, 2500));
await shot("64-idea-replay-subagent");

writeFileSync(join(SHOT_DIR, "probe-051d-replay.json"), JSON.stringify({ picked, state }, null, 2), "utf8");
process.exit(0);
