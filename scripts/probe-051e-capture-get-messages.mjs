/**
 * T9.2 真机核验（协议层）：用 CDP 的 Network domain 抓 `/bridge/poll` 的
 * 响应体，找出 `get_messages` 的回执，看 pi 到底回吐了什么形状。
 *
 * 为什么不用页面内 hook：页面自己的 poll 循环会先消费掉回执，页面内另发
 * POST 抢不到（探针 051c 实测 `seenRespIds: []`）。Network domain 在
 * 协议层被动记录，不与页面抢。
 *
 * 用法：node scripts/probe-051e-capture-get-messages.mjs [--cdp http://127.0.0.1:9222]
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
  console.error("PROBE-051E FAIL: Pi Agent page target not found");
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
const bodies = [];
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.method === "Network.responseReceived" && msg.params?.response?.url?.includes("/bridge/poll")) {
    bodies.push({ url: msg.params.response.url, requestId: msg.params.requestId });
    return;
  }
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
async function click(selector, index = 0) {
  const info = await evaluate(`(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
    const el = els[${index}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { text: (el.textContent || "").slice(0, 60), x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!info) return null;
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: info.x, y: info.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: info.x, y: info.y, button: "left", clickCount: 1 });
  console.log(`  click ${selector}[${index}] → "${info.text}"`);
  return info;
}

await send("Network.enable", {});

// 1. Switch to a session with subagent history (the replay trigger).
await click('[data-testid="tab-sessions"]');
await sleep(1000);
const picked = await evaluate(`(() => {
  const rows = [...document.querySelectorAll('[data-testid="session-row"]')];
  const texts = rows.map((r) => (r.textContent || "").replace(/\\s+/g, " ").trim());
  const idx = texts.findIndex((t) => /subagent/i.test(t));
  return { count: rows.length, idx, name: idx >= 0 ? texts[idx] : texts[0] };
})()`);
console.log("picked:", JSON.stringify(picked));

bodies.length = 0;
await click('[data-testid="session-row"]', picked.idx >= 0 ? picked.idx : 0);
await sleep(6000);

// 2. Pull the poll bodies and look for the get_messages receipt.
const receipts = [];
for (const b of bodies) {
  try {
    const body = await send("Network.getResponseBody", { requestId: b.requestId });
    const parsed = JSON.parse(body.body);
    for (const e of parsed?.events ?? []) {
      const rec = e?.record;
      if (rec?.t === "resp") receipts.push(rec);
    }
  } catch (err) {
    // Body may be gone by the time we ask; skip.
  }
}
console.log(`captured ${bodies.length} poll bodies, ${receipts.length} resp records`);
console.log("resp ids:", receipts.map((r) => `${r.id}:${r.ok ? "ok" : "err"}`).join(", "));

// 3. Summarize the message shapes.
const summary = receipts.map((rec) => {
  const data = rec.data?.data ?? rec.data;
  const messages = Array.isArray(data?.messages) ? data.messages : Array.isArray(data) ? data : null;
  if (!messages) return { id: rec.id, ok: rec.ok, error: rec.error ?? null, noMessages: true, dataKeys: data && typeof data === "object" ? Object.keys(data).slice(0, 10) : null };
  const kinds = {};
  const detailSamples = [];
  for (const m of messages) {
    const role = m?.role ?? "?";
    const customType = m?.customType ?? m?.custom_type;
    const toolName = m?.toolName ?? m?.tool_name;
    const key = role + (customType ? ":" + customType : toolName ? ":" + toolName : "");
    kinds[key] = (kinds[key] ?? 0) + 1;
    if (customType || (toolName === "subagent")) {
      detailSamples.push({
        role, customType, toolName,
        hasDetails: m?.details !== undefined && m?.details !== null,
        detailsKeys: m?.details && typeof m.details === "object" ? Object.keys(m.details) : null,
        runsLen: Array.isArray(m?.details?.runs) ? m.details.runs.length : undefined,
        resultsLen: Array.isArray(m?.details?.results) ? m.details.results.length : undefined,
        firstRun: m?.details?.runs?.[0] ?? null,
      });
    }
  }
  return { id: rec.id, ok: rec.ok, error: rec.error ?? null, messageCount: messages.length, kinds, detailSamples: detailSamples.slice(0, 8) };
});

console.log("=== receipts ===");
console.log(JSON.stringify(summary, null, 1).slice(0, 6000));
writeFileSync(join(SHOT_DIR, "probe-051e-receipts.json"), JSON.stringify(summary, null, 2), "utf8");
await shot("65-idea-replay-capture");
process.exit(0);
