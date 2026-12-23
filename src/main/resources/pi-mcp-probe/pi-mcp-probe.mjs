// pi-mcp-probe.mjs — one-shot MCP connection test from the IDE plugin.
//
// Spawned by PiMcpProbe.kt as: node pi-mcp-probe.mjs <piPath>
// Protocol (JSON-lines): exactly ONE line on stdin, ONE object on stdout.
//   in : {"command":..,"args":[..],"env":{..},"cwd":..,"url":..,"headers":{..},"timeoutMs":15000}
//   out: {"ok":bool,"state":..,"toolCount":N,"durationMs":N,"errorKind":..,"error":..,"tools":[..]}
//
// 058 rework: the probe NO LONGER imports pi bundled @earendil-works/pi-mcp.
// That required locating pi package root, which broke on pi-installer layouts
// (~/.pi/agent/bin/pi.cmd) and on machines without npm-global. The MCP wire
// protocol is plain JSON-RPC; mcp-client-lite.mjs implements the two calls the
// probe needs with Node built-ins, so ANY runnable pi can be tested.

import { probeHttp, probeStdio, McpLiteError } from "./mcp-client-lite.mjs";

const OUT = process.stdout;
const send = (obj) => OUT.write(JSON.stringify(obj) + "\n");
console.log = (...a) => console.error(...a);
console.info = (...a) => console.error(...a);

const fail = (errorKind, error) => {
  send({ ok: false, state: "error", errorKind, error: String(error?.message ?? error).slice(0, 500) });
  process.exit(1);
};

function scrub(message) {
  return String(message ?? "")
    .split(/\s+/)
    .map((tok) => (tok.length > 24 && /^[A-Za-z0-9._~+/=-]+$/.test(tok) ? tok.slice(0, 6) + "…" : tok))
    .join(" ")
    .slice(0, 500);
}
function headerNote(headers) {
  const keys = Object.keys(headers ?? {});
  if (!keys.length) return "";
  return " (headers sent: " + keys.join(", ") + ")";
}
function classify(error) {
  if (error instanceof McpLiteError) return error.kind;
  const msg = String(error?.message ?? error);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|fetch failed|network|timed out/i.test(msg)) return "timeout";
  if (/ENOENT|spawn|not found|cannot find|is not recognized/i.test(msg)) return "spawn";
  return "unknown";
}

// -- main -------------------------------------------------------------------
const raw = await new Promise((resolve) => {
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { buf += c; });
  process.stdin.on("end", () => resolve(buf.trim()));
  setTimeout(() => resolve(buf.trim()), 5000);
});
if (!raw) fail("format", new Error("no configuration line received on stdin"));

let cfg;
try { cfg = JSON.parse(raw); } catch (e) {
  fail("format", new Error("configuration line is not valid JSON: " + e.message));
}

const timeoutMs = Number(cfg.timeoutMs) > 0 ? Number(cfg.timeoutMs) : 15000;
const hasUrl = typeof cfg.url === "string" && cfg.url.trim() !== "";
const hasCommand = typeof cfg.command === "string" && cfg.command.trim() !== "";
if (!hasUrl && !hasCommand) fail("format", new Error("a url (Streamable HTTP) or a command (stdio) is required"));

const started = Date.now();
let ok = false;
try {
  let res;
  if (hasUrl) {
    const headers = {};
    for (const [k, v] of Object.entries(cfg.headers ?? {})) {
      if (typeof k === "string" && typeof v === "string") headers[k] = v;
    }
    res = await probeHttp(cfg.url.trim(), { headers, timeoutMs, fetchImpl: fetch });
  } else {
    res = await probeStdio({
      command: cfg.command.trim(),
      args: Array.isArray(cfg.args) ? cfg.args.map(String) : [],
      cwd: typeof cfg.cwd === "string" && cfg.cwd.trim() !== "" ? cfg.cwd.trim() : process.cwd(),
      env: cfg.env ?? {},
    }, { timeoutMs });
  }
  ok = true;
  send({
    ok: true, state: "connected", toolCount: res.tools.length,
    durationMs: Date.now() - started, tools: res.tools,
  });
} catch (error) {
  const kind = classify(error);
  const where = hasUrl ? cfg.url.trim() : cfg.command.trim();
  let message = scrub(error?.message ?? error);
  if (hasUrl) message += headerNote(cfg.headers);
  send({ ok: false, state: "error", errorKind: kind, target: where, error: message, durationMs: Date.now() - started });
}
process.exit(ok ? 0 : 1);
