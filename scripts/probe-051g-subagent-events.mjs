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
import { writeFileSync, mkdirSync } from "node:fs";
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
    else if (m.type === "event") events.push(m);
    else if (m.type === "response") responses.push(m);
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
const promptResp = await send({ type: "prompt", text: PROMPT });
console.log("prompt accepted:", JSON.stringify(promptResp).slice(0, 200));

// Give the agent room to run the subagent to completion.
const deadline = Date.now() + 120_000;
let sawSubagentEvent = false;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 2000));
  const names = events.map((e) => e.event ?? e.name ?? e.type);
  if (names.some((n) => String(n).startsWith("subagent"))) { sawSubagentEvent = true; }
  const settled = responses.some((r) => r.command === "prompt" && r.data && (r.data.cancelled !== undefined));
  if (settled && Date.now() > deadline - 100_000) break;
  if (settled) { await new Promise((r) => setTimeout(r, 8000)); break; }
}

const eventNames = {};
for (const e of events) {
  const n = e.event ?? e.name ?? "(unnamed)";
  eventNames[n] = (eventNames[n] ?? 0) + 1;
}
console.log("\n=== stdout event names (count) ===");
console.log(JSON.stringify(eventNames, null, 1));
console.log("\nsubagent:* events on stdout:", sawSubagentEvent ? "YES" : "NO");

const subagentEvents = events.filter((e) => String(e.event ?? e.name ?? "").startsWith("subagent"));
console.log("subagent event samples:", JSON.stringify(subagentEvents.slice(0, 3)).slice(0, 800));

writeFileSync(
  join(SHOT_DIR, "probe-051g-events.json"),
  JSON.stringify({ eventNames, subagentEvents: subagentEvents.slice(0, 10) }, null, 2),
  "utf8",
);
p.kill();
process.exit(0);
