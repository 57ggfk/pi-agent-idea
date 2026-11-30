/**
 * T9.2 真机核验：会话重载后 `get_messages` 是否回吐 custom(subagent-notify)
 * 与 toolResult details —— 通道 D 的**重放**路径证据。
 *
 * 与 probe-051b（布局走查）互补：本脚本不点 UI，直接在页面里发一条
 * `rpc.request {command:{type:"get_messages"}}`，并**拦住 poll 流**抓回执
 * （POST /bridge 是 202 立即返回，结果走长轮询回传——这点与直觉相反）。
 *
 * 重点看回吐的 messages 里有没有：
 *   - `role:"custom"` 且 `customType==="subagent-notify"`（details.runs[]）
 *   - `role:"toolResult"` 且 `toolName==="subagent"`（details.results[]）
 *
 * 用法：node scripts/probe-051c-get-messages.mjs [--cdp http://127.0.0.1:9222]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const cdpArg = process.argv.indexOf("--cdp");
const CDP_HTTP = cdpArg > -1 ? process.argv[cdpArg + 1] : "http://127.0.0.1:9222";
const SHOT_DIR = join(process.cwd(), "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const targets = await (await fetch(`${CDP_HTTP}/json/list`)).json();
const page = targets.filter((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1")).at(-1);
if (!page) {
  console.error("PROBE-051C FAIL: Pi Agent page target not found");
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

/**
 * Inside the page: hook fetch so the poll responses can be scanned for our
 * response id, then post the command.
 */
const summary = await evaluate(`(async () => {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const instance = new URLSearchParams(window.location.search).get("instance") ?? "1";
  const REQ_ID = "probe-051c-" + Date.now();

  const seen = [];
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const resp = await origFetch(input, init);
    const url = typeof input === "string" ? input : (input && input.url) || "";
    if (url.includes("/bridge/poll")) {
      try {
        const clone = resp.clone();
        const body = await clone.json();
        for (const e of body?.events ?? []) {
          const rec = e?.record;
          if (rec && rec.t === "resp") seen.push(rec);
        }
      } catch { /* not json — ignore */ }
    }
    return resp;
  };

  const post = await fetch("/bridge?instance=" + instance, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { "X-Pi-Token": token } : {}) },
    body: JSON.stringify({
      t: "rpc.request",
      id: REQ_ID,
      p: { command: { type: "get_messages" } },
    }),
  });
  const postStatus = post.status;

  // The poll loop long-polls for up to 20s, so a reply can take a full
  // long-poll cycle to show up. Give it several cycles.
  let rec = null;
  for (let i = 0; i < 120 && !rec; i++) {
    await new Promise((r) => setTimeout(r, 500));
    rec = seen.find((r) => r.id === REQ_ID) ?? null;
  }
  window.fetch = origFetch;

  if (!rec) {
    return { postStatus, gotReceipt: false, seenRespIds: seen.map((r) => r.id) };
  }
  const data = rec.data?.data ?? rec.data;
  const messages = Array.isArray(data?.messages) ? data.messages : Array.isArray(data) ? data : [];
  const kinds = {};
  const interesting = [];
  for (const m of messages) {
    const role = m?.role ?? "?";
    const customType = m?.customType ?? m?.custom_type;
    const toolName = m?.toolName ?? m?.tool_name;
    const key = role + (customType ? ":" + customType : toolName ? ":" + toolName : "");
    kinds[key] = (kinds[key] ?? 0) + 1;
    if ((role === "custom" && customType === "subagent-notify") ||
        (role === "toolResult" && toolName === "subagent")) {
      interesting.push({
        role, customType, toolName,
        hasDetails: m?.details !== undefined && m?.details !== null,
        detailsKeys: m?.details && typeof m.details === "object" ? Object.keys(m.details) : null,
        runsLen: Array.isArray(m?.details?.runs) ? m.details.runs.length : undefined,
        resultsLen: Array.isArray(m?.details?.results) ? m.details.results.length : undefined,
        firstRun: m?.details?.runs?.[0] ?? null,
        firstResult: m?.details?.results?.[0] ?? null,
      });
    }
  }
  return {
    postStatus,
    gotReceipt: true,
    ok: rec.ok,
    error: rec.error ?? null,
    dataKeys: data && typeof data === "object" ? Object.keys(data).slice(0, 12) : null,
    messageCount: messages.length,
    kinds,
    interestingCount: interesting.length,
    interesting: interesting.slice(0, 6),
  };
})()`);

console.log("=== get_messages summary ===");
console.log(JSON.stringify(summary, null, 1).slice(0, 5000));
writeFileSync(join(SHOT_DIR, "probe-051c-get-messages.json"), JSON.stringify(summary, null, 2), "utf8");

// The live panel: the realtime path (channels A/D-live) side by side.
const panel = await evaluate(`(() => {
  const p = document.querySelector('[data-testid="status-panel"]');
  if (!p) return { open: false };
  return {
    open: true,
    sections: [...p.querySelectorAll('.panel-section')].map((s) => ({
      t: s.getAttribute('data-testid'),
      expanded: s.querySelector('.panel-section-head')?.getAttribute('aria-expanded'),
      rows: s.querySelectorAll('.panel-job, .panel-subagent, .panel-row-btn, .panel-field').length,
    })),
  };
})()`);
console.log("=== live panel ===");
console.log(JSON.stringify(panel));
process.exit(0);
