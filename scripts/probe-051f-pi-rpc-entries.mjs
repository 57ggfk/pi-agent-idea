// Compare get_messages vs get_entries on a session that HAS subagent-notify.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = "C:/Users/Administrator/.pi/agent/sessions";
function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".jsonl")) out.push(p);
  }
  return out;
}
const target = walk(root).find(
  (f) => f.includes("IdeaProjects") && fs.readFileSync(f, "utf8").includes("subagent-notify"),
);
console.log("target:", target);

const cwd = "C:/Users/Administrator/IdeaProjects/untitled";
const p = spawn("C:/Users/Administrator/AppData/Roaming/npm/pi.cmd", ["--mode", "rpc"], { cwd, shell: true });
let buf = "";
const pending = new Map();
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
  }
});
let seq = 0;
const send = (cmd) =>
  new Promise((res) => {
    const id = "t" + ++seq;
    pending.set(id, res);
    p.stdin.write(JSON.stringify({ id, ...cmd }) + "\n");
  });

await new Promise((r) => setTimeout(r, 3500));

const variants = [target, target.split(path.sep).join("/")];
for (const attempt of variants) {
  const sw = await send({ type: "switch_session", sessionPath: attempt });
  await new Promise((r) => setTimeout(r, 2500));
  const gm = await send({ type: "get_messages" });
  const msgs = gm?.data?.messages ?? [];
  const ge = await send({ type: "get_entries" });
  const entries = ge?.data?.entries ?? [];
  console.log("--- attempt tail:", attempt.slice(-50));
  console.log("  switch success:", sw?.success, sw?.error ?? "");
  console.log("  get_messages:", msgs.length, "| get_entries:", entries.length);
  const kinds = msgs.reduce((a, m) => {
    const k = (m.role || "?") + (m.customType ? ":" + m.customType : "");
    a[k] = (a[k] || 0) + 1;
    return a;
  }, {});
  console.log("  msg kinds:", JSON.stringify(kinds));
  console.log(
    "  entry types:",
    JSON.stringify(entries.reduce((a, e) => { a[e.type] = (a[e.type] || 0) + 1; return a; }, {})),
  );
  const custom = entries.filter((e) => e.type === "custom_message");
  console.log(
    "  custom_message:",
    custom.length,
    custom.slice(0, 3).map((c) => ({
      ct: c.customType,
      runs: c.details?.runs?.length,
      agent: c.details?.runs?.[0]?.agent,
      status: c.details?.runs?.[0]?.status,
      runId: c.details?.runs?.[0]?.runId,
    })),
  );
  if (msgs.length > 0 || custom.length > 0) break;
}
p.kill();
