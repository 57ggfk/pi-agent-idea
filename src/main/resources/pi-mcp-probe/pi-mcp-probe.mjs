// pi-mcp-probe.mjs — one-shot MCP connection test from the IDE plugin.
//
// Spawned by PiMcpProbe.kt as: node pi-mcp-probe.mjs <piPath>
// Protocol (JSON-lines): exactly ONE line on stdin, ONE object on stdout.
//   in : {"command":..,"args":[..],"env":{..},"cwd":..,"url":..,"headers":{..},"timeoutMs":15000}
//   out: {"ok":bool,"state":..,"toolCount":N,"durationMs":N,"errorKind":..,"error":..,"tools":[..]}
//
// The MCP client is NOT bundled: pi's own install is the runtime. We resolve
// @earendil-works/pi-mcp from pi's package root (walked up from argv[2]), so
// probe and CLI always speak the same protocol version. env/headers VALUES are
// never echoed back — only their key names appear in any message.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const OUT = process.stdout;
const send = (obj) => OUT.write(JSON.stringify(obj) + "\n");
// Any SDK chatter must not corrupt the one-line protocol.
console.log = (...a) => console.error(...a);
console.info = (...a) => console.error(...a);

const fail = (errorKind, error) => {
  send({ ok: false, state: "error", errorKind, error: String(error?.message ?? error).slice(0, 500) });
  process.exit(1);
};

// --- resolve @earendil-works/pi-mcp from pi's install -----------------------

function findPackageRoot(piPath) {
  let cur;
  try { cur = fs.realpathSync(piPath); } catch { cur = piPath; }
  try {
    if (fs.statSync(cur).isDirectory()) cur = path.join(cur, "package.json");
  } catch {
    throw new Error(`pi binary not found at ${piPath}`);
  }
  // npm-global layouts keep the package at
  // <prefix>/node_modules/@earendil-works/pi-coding-agent, so each level is
  // checked both as its own package root and inside node_modules.
  const PI_PKG = "@earendil-works/pi-coding-agent";
  let dir = path.dirname(cur);
  for (let i = 0; i < 12; i++) {
    const direct = path.join(dir, "package.json");
    const nested = path.join(dir, "node_modules", PI_PKG, "package.json");
    for (const candidate of [direct, nested]) {
      try {
        const pkg = JSON.parse(fs.readFileSync(candidate, "utf8"));
        if (pkg?.name === PI_PKG) return path.dirname(candidate);
      } catch { /* keep walking up */ }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("pi package root not found above " + piPath);
}

// --- never echo a secret value ----------------------------------------------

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

// --- main -------------------------------------------------------------------

const piPath = process.argv[2];
if (!piPath) fail("unknown", new Error("usage: pi-mcp-probe.mjs <piPath>"));

const raw = await new Promise((resolve) => {
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { buf += c; });
  process.stdin.on("end", () => resolve(buf.trim()));
  // Safety: if the parent never closes stdin, do not hang forever.
  setTimeout(() => resolve(buf.trim()), 5000);
});
if (!raw) fail("format", new Error("no configuration line received on stdin"));

let cfg;
try {
  cfg = JSON.parse(raw);
} catch (e) {
  fail("format", new Error("configuration line is not valid JSON: " + e.message));
}

const timeoutMs = Number(cfg.timeoutMs) > 0 ? Number(cfg.timeoutMs) : 15000;
const hasUrl = typeof cfg.url === "string" && cfg.url.trim() !== "";
const hasCommand = typeof cfg.command === "string" && cfg.command.trim() !== "";
if (!hasUrl && !hasCommand) {
  fail("format", new Error("a url (Streamable HTTP) or a command (stdio) is required"));
}

let root;
try { root = findPackageRoot(piPath); } catch (e) { fail("unknown", e); }

// Prefer pi's own resolution so a hoisted/deduped install still resolves.
let mcp;
try {
  const req = createRequire(path.join(root, "package.json"));
  mcp = req("@earendil-works/pi-mcp");
} catch {
  try {
    mcp = await import(pathToFileURL(path.join(root, "node_modules", "@earendil-works", "pi-mcp", "dist", "index.js")).href);
  } catch (e) {
    fail("unknown", new Error("cannot load @earendil-works/pi-mcp from " + root + ": " + e.message));
  }
}

const { McpClient, StdioTransport, StreamableHttpTransport, McpError, McpAuthRequiredError, McpTimeoutError, McpHttpError } = mcp;

function classify(error) {
  if (error instanceof McpTimeoutError) return "timeout";
  if (error instanceof McpAuthRequiredError) return "auth";
  if (error instanceof McpHttpError && error.status === 401) return "auth";
  if (typeof error?.code === "number" && error.code === 401) return "auth";
  if (error instanceof McpError) return "protocol";
  const msg = String(error?.message ?? error);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|fetch failed|network/i.test(msg)) return "timeout";
  if (/ENOENT|spawn|not found|cannot find|is not recognized/i.test(msg)) return "spawn";
  return "unknown";
}

// pi-mcp's client.connect() wraps a failed transport start (a missing
// command surfaces as ENOENT from cross-spawn) into a generic
// "MCP connection closed", so the spawn failure cannot be told apart from
// a server that died mid-handshake. Probe the command separately first: a
// stdio server that cannot be launched is a spawn failure, period.
async function probeSpawn(cfg) {
  if (typeof cfg.command !== "string" || cfg.command.trim() === "") return null;
  const { spawn } = await import("node:child_process");
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(cfg.command.trim(), Array.isArray(cfg.args) ? cfg.args.map(String) : [], {
      cwd: typeof cfg.cwd === "string" && cfg.cwd.trim() !== "" ? cfg.cwd.trim() : process.cwd(),
      // Inherit PATH (plus env): a bare "node npx …" command only resolves
      // through the parent's PATH — without it every stdio probe would fail
      // as a spawn failure even when the interpreter is installed.
      env: { ...process.env, ...(cfg.env ?? {}) },
      stdio: ["ignore", "ignore", "ignore"],
      windowsHide: true,
      shell: process.platform === "win32" && /\.(cmd|bat)$/.test(cfg.command.trim()),
    });
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      resolve({ errorKind: "spawn", error: String(error?.message ?? error) });
      try { child.kill(); } catch { /* already gone */ }
    });
    child.once("spawn", () => {
      if (settled) return;
      settled = true;
      resolve(null);
      try { child.kill(); } catch { /* already gone */ }
    });
  });
}

// A stdio command that cannot be launched is reported as a spawn failure
// before the handshake, so it never masquerades as "connection closed".
const spawnFailure = await probeSpawn(cfg);
if (spawnFailure) {
  send({ ok: false, state: "error", errorKind: spawnFailure.errorKind, target: cfg.command.trim(), error: scrub(spawnFailure.error), durationMs: 0 });
  process.exit(1);
}

let transport;
if (hasUrl) {
  const headers = {};
  for (const [k, v] of Object.entries(cfg.headers ?? {})) {
    if (typeof k === "string" && typeof v === "string") headers[k] = v;
  }
  transport = new StreamableHttpTransport({ url: cfg.url.trim(), headers });
} else {
  const env = {};
  for (const [k, v] of Object.entries(cfg.env ?? {})) {
    if (typeof k === "string" && typeof v === "string") env[k] = v;
  }
  const cwd = typeof cfg.cwd === "string" && cfg.cwd.trim() !== "" ? cfg.cwd.trim() : process.cwd();
  transport = new StdioTransport({
    command: cfg.command.trim(),
    args: Array.isArray(cfg.args) ? cfg.args.map(String) : undefined,
    cwd,
    env,
    stderr: "pipe",
  });
}

const client = new McpClient({ name: "pi-agent-idea-probe", version: "1.0.0", requestTimeoutMs: timeoutMs });
const started = Date.now();
let ok = false;
try {
  await client.connect(transport);
  const tools = client.serverCapabilities?.tools ? await client.listTools() : [];
  const durationMs = Date.now() - started;
  ok = true;
  send({
    ok: true,
    state: "connected",
    toolCount: Array.isArray(tools) ? tools.length : 0,
    durationMs,
    // inputSchema rides along so the tool catalog can render each tool's
    // parameters (name / type / required) without a second handshake.
    tools: Array.isArray(tools)
      ? tools.map((t) => ({ name: t?.name, description: t?.description, inputSchema: t?.inputSchema ?? null }))
      : [],
  });
} catch (error) {
  const kind = classify(error);
  const where = hasUrl ? cfg.url.trim() : cfg.command.trim();
  let message = scrub(error?.message ?? error);
  if (hasUrl) message += headerNote(cfg.headers);
  send({ ok: false, state: "error", errorKind: kind, target: where, error: message, durationMs: Date.now() - started });
} finally {
  try { await client.close(); } catch { /* the transport may already be gone */ }
}
process.exit(ok ? 0 : 1);
