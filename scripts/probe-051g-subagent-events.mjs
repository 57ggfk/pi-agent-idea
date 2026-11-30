/**
 * T9.3 真机核验：真实后台作业期间，pi-subagents 的五个 `subagent:*` 宿主事件
 * 是否出现在 stdout（plan 探针结论 2 预期「否」——它们是进程内总线事件，
 * RPC 模式下不上线）。
 *
 * 做法：直连 pi RPC，发一条会触发子代理的 prompt，然后把 stdout 全量抓下来，
 * 搜 `subagent:` 开头的 event 名；顺带记录实际出现的 event 名清单。
 *
 * 用法：node scripts/probe-051g-subagent-events.mjs
 */
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SHOT_DIR = join(process.cwd(), "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const cwd = "C:/Users/Administrator/IdeaProjects/untitled";
const p = spawn("C:/Users/Administrator/AppData/Roaming/npm/pi.cmd", ["--mode", "rpc"], { cwd, shell: true });

let buf = "";
const events = [];
const pending = new Map();
const responses = [];

p.stdout.on("data", (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.type === "response") responses.push(m);
    // pi streams AgentSessionEvent objects as-is: `{type:"<event-name>", ...}` —
    // there is no `type:"event"` envelope (rpc-mode.js: `output(toJsonEvent(event))`).
    else if (m.type) events.push(m);
  }
});
p.stderr.on("data", (d) => {
  const s = d.toString();
  if (/subagent/i.test(s)) console.log("[stderr]", s.trim().slice(0, 200));
});

let seq = 0;
const send = (cmd) =>
  new Promise((res) => {
    const id = "t" + ++seq;
    pending.set(id, res);
    p.stdin.write(JSON.stringify({ id, ...cmd }) + "\n");
  });

await new Promise((r) => setTimeout(r, 3500));

const PROMPT = "用 subagent 扩展启动一个后台子代理 worker，让它把一句话写进 notes/t9-3-check.txt，然后等它完成。";

console.log("prompting…");
const promptResp = await send({ type: "prompt", message: PROMPT });
console.log("prompt accepted:", JSON.stringify(promptResp).slice(0, 200));

// Give the agent room to run the subagent to completion. pi streams the
// turn as events, so wait for the run to settle rather than for the prompt
// response — the prompt response only acknowledges acceptance.
const deadline = Date.now() + 150_000;
let sawSubagentEvent = false;
let settled = false;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 2000));
  const names = events.map((e) => e.type);
  if (names.some((n) => String(n).startsWith("subagent"))) sawSubagentEvent = true;
  settled = names.some((n) => n === "agent_settled" || n === "message_end");
  if (settled) {
    // The subagent may still be running after the parent turn ends; keep
    // watching a while longer so a late async event is not missed.
    await new Promise((r) => setTimeout(r, 20_000));
    break;
  }
}
console.log("saw settle marker:", settled);

const eventNames = {};
for (const e of events) {
  const n = e.type ?? "(unnamed)";
  eventNames[n] = (eventNames[n] ?? 0) + 1;
}
console.log("\n=== stdout event names (count) ===");
console.log(JSON.stringify(eventNames, null, 1));
console.log("\nsubagent:* events on stdout:", sawSubagentEvent ? "YES" : "NO");

const subagentEvents = events.filter((e) => String(e.type ?? "").startsWith("subagent"));
console.log("subagent event samples:", JSON.stringify(subagentEvents.slice(0, 3)).slice(0, 800));

// The proof that the subagent actually ran: the extension UI request that
// carries channel A's `setWidget(subagent-async)` snapshot. Without it, a
// "no subagent:* events" result would only mean "no subagent ran".
const uiRequests = events.filter((e) => e.type === "extension_ui_request");
console.log(`\n=== extension_ui_request payloads (${uiRequests.length}) ===`);
for (const r of uiRequests) {
  const s = JSON.stringify(r);
  const isWidget = /setWidget|subagent-async/.test(s);
  console.log(`  method=${r.method ?? "?"} widgetKey=${r.widgetKey ?? "-"} isSubagentWidget=${isWidget}`);
  console.log(`    ${s.slice(0, 320)}`);
}

writeFileSync(
  join(SHOT_DIR, "probe-051g-events.json"),
  JSON.stringify({ eventNames, subagentEvents: subagentEvents.slice(0, 10), uiRequests }, null, 2),
  "utf8",
);

// Second proof that the subagent really ran: the file it was asked to write.
const artifact = "C:/Users/Administrator/IdeaProjects/untitled/notes/t9-3-check.txt";
let artifactExists = false;
let artifactBody = "";
try {
  artifactBody = readFileSync(artifact, "utf8");
  artifactExists = true;
} catch {
  artifactExists = false;
}
console.log("\nsubagent artifact exists:", artifactExists, artifactExists ? JSON.stringify(artifactBody.slice(0, 120)) : "");

p.kill();
process.exit(0);
