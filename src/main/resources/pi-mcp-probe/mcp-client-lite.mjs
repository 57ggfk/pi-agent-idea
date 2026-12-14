// mcp-client-lite.mjs — a tiny MCP client that needs NOTHING from pi install.
//
// The connection test only needs two JSON-RPC calls: initialize and
// tools/list. Depending on pi bundled @earendil-works/pi-mcp required
// finding pi package root, which broke on non-npm-global installs (e.g.
// pi own installer at ~/.pi/agent/bin/pi.cmd). This module speaks the MCP
// wire protocol directly with Node built-ins, so ANY runnable pi can be
// tested regardless of its install layout.
//
// Protocol reference: pi-mcp 1.7.0 (client.js + transports/streamable-http.js
// read from the installed package). Only the parts the probe uses are here.

const PROTOCOL_VERSION = "2025-06-18";
const CLIENT_INFO = { name: "pi-agent-idea-probe", version: "1.0.0" };

export class McpLiteError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = "McpLiteError";
    this.kind = kind; // timeout | auth | spawn | protocol | format | unknown
  }
}

/** The three wire messages the probe sends, in order. */
export function handshakeMessages() {
  return {
    initialize: {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
    },
    initialized: { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
    listTools: { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  };
}

export function validateInitialize(value) {
  if (!value || typeof value !== "object" ||
      typeof value.protocolVersion !== "string" ||
      !value.capabilities || typeof value.capabilities !== "object" ||
      !value.serverInfo || typeof value.serverInfo.name !== "string") {
    throw new McpLiteError("protocol", "invalid MCP initialize result");
  }
  return value;
}

export function validateTools(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.tools)) {
    throw new McpLiteError("protocol", "invalid MCP tools/list result");
  }
  return value.tools.map((t) => ({
    name: t && t.name, description: t && t.description, inputSchema: (t && t.inputSchema) || null,
  }));
}

/** POST one JSON-RPC message; parse JSON or SSE. fetchImpl/headers injectable. */
export async function httpExchange(url, message, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const timeoutMs = opts.timeoutMs || 15000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "accept": "application/json, text/event-stream",
        ...(opts.sessionId ? { "mcp-session-id": opts.sessionId } : {}),
        ...(opts.headers || {}),
      },
      body: JSON.stringify(message),
      signal: controller.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    if (e && e.name === "AbortError") throw new McpLiteError("timeout", "request timed out after " + timeoutMs + "ms");
    throw new McpLiteError("timeout", "network error: " + ((e && e.message) || e));
  }
  clearTimeout(timer);
  const sessionId = (response.headers && response.headers.get && response.headers.get("mcp-session-id")) || opts.sessionId || null;
  if (response.status === 401 || response.status === 403) throw new McpLiteError("auth", "server returned " + response.status);
  if (!response.ok) throw new McpLiteError("unknown", "server returned HTTP " + response.status);
  const contentType = (response.headers && response.headers.get && response.headers.get("content-type")) || "";
  let payload;
  if (/text\/event-stream/i.test(contentType)) {
    const text = await response.text();
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      try { const obj = JSON.parse(data); if (obj && obj.id === message.id) { payload = obj; break; } } catch {}
    }
  } else {
    const text = await response.text();
    try { payload = JSON.parse(text); } catch { throw new McpLiteError("format", "response is not JSON"); }
  }
  if (!payload) throw new McpLiteError("protocol", "no matching JSON-RPC response");
  if (payload.error) throw new McpLiteError("protocol", "JSON-RPC error " + payload.error.code + ": " + payload.error.message);
  return { result: payload.result, sessionId };
}

/** Full HTTP probe: initialize -> initialized -> tools/list. */
export async function probeHttp(url, opts = {}) {
  const msg = handshakeMessages();
  const init = await httpExchange(url, msg.initialize, opts);
  const state = validateInitialize(init.result);
  try { await httpExchange(url, msg.initialized, { ...opts, sessionId: init.sessionId }); } catch {}
  const listed = await httpExchange(url, msg.listTools, { ...opts, sessionId: init.sessionId });
  return { tools: validateTools(listed.result), protocolVersion: state.protocolVersion };
}

/**
 * stdio transport: spawn a command, exchange newline-delimited JSON-RPC.
 * `spawnImpl` is injectable for tests. A command that cannot launch is
 * classified as "spawn", not masked as a generic connection close.
 */
export async function probeStdio(cfg, opts = {}) {
  const spawn = opts.spawnImpl || (await import("node:child_process")).spawn;
  const timeoutMs = opts.timeoutMs || 15000;
  const child = spawn(cfg.command, Array.isArray(cfg.args) ? cfg.args.map(String) : [], {
    cwd: cfg.cwd || process.cwd(),
    env: { ...process.env, ...(cfg.env || {}) },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const msg = handshakeMessages();
  const pending = new Map();
  let buf = "";
  let settled = false;
  let stderr = "";
  const kill = () => { try { child.kill(); } catch {} };
  child.stderr?.on("data", (c) => { stderr += String(c).slice(0, 2000); });
  child.stdout?.on("data", (chunk) => {
    buf += String(chunk);
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (obj && obj.id !== undefined && pending.has(obj.id)) {
        const p = pending.get(obj.id); pending.delete(obj.id);
        if (obj.error) p.reject(new McpLiteError("protocol", "JSON-RPC error " + obj.error.code));
        else p.resolve(obj.result);
      }
    }
  });
  child.once("error", (e) => {
    if (settled) return; settled = true;
    for (const p of pending.values()) p.reject(new McpLiteError("spawn", "cannot start command: " + ((e && e.message) || e)));
    pending.clear();
  });
  const answer = (id) => new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  const timer = setTimeout(() => {
    if (settled) return; settled = true;
    for (const p of pending.values()) p.reject(new McpLiteError("timeout", "stdio probe timed out"));
    pending.clear(); kill();
  }, timeoutMs);
  try {
    const write = (m) => new Promise((resolve, reject) => child.stdin.write(JSON.stringify(m) + "\n", (e) => e ? reject(e) : resolve()));
    await write(msg.initialize);
    const init = validateInitialize(await answer(1));
    await write(msg.initialized);
    await write(msg.listTools);
    const tools = validateTools(await answer(2));
    return { tools, protocolVersion: init.protocolVersion };
  } catch (e) {
    if (e instanceof McpLiteError) throw e;
    throw new McpLiteError("unknown", ((e && e.message) || e) + (stderr ? " | stderr: " + stderr.slice(-300) : ""));
  } finally {
    clearTimeout(timer); kill();
  }
}
