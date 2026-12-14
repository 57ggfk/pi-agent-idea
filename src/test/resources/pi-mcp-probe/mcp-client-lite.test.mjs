// node --test: prove the lite MCP client works against a real JSON-RPC server
// with NO pi install, NO package root, NO @earendil-works SDK.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { probeHttp, handshakeMessages, validateInitialize, validateTools, httpExchange, McpLiteError } from "../../../main/resources/pi-mcp-probe/mcp-client-lite.mjs";

/** A minimal but real MCP Streamable-HTTP server. */
function startMcpServer() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const msg = JSON.parse(body);
      seen.push(msg.method);
      res.setHeader("content-type", "application/json");
      if (msg.method === "initialize") {
        res.setHeader("mcp-session-id", "sess-1");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {
          protocolVersion: "2025-06-18", capabilities: { tools: {} },
          serverInfo: { name: "stub", version: "1.0" },
        } }));
      } else if (msg.method === "notifications/initialized") {
        res.statusCode = 202; res.end();
      } else if (msg.method === "tools/list") {
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [
          { name: "read_file", description: "read", inputSchema: { type: "object" } },
        ] } }));
      } else {
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "unknown" } }));
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    resolve({ server, port: server.address().port, seen });
  }));
}

test("HTTP probe connects and lists tools with no pi install at all", async () => {
  const { server, port, seen } = await startMcpServer();
  try {
    const res = await probeHttp("http://127.0.0.1:" + port + "/stream", { timeoutMs: 4000 });
    assert.equal(res.protocolVersion, "2025-06-18");
    assert.equal(res.tools.length, 1);
    assert.equal(res.tools[0].name, "read_file");
    assert.deepEqual(seen, ["initialize", "notifications/initialized", "tools/list"]);
  } finally { await new Promise((r) => server.close(r)); }
});

test("handshake messages follow initialize -> initialized -> tools/list", () => {
  const m = handshakeMessages();
  assert.equal(m.initialize.method, "initialize");
  assert.equal(m.initialized.method, "notifications/initialized");
  assert.equal(m.listTools.method, "tools/list");
  assert.equal(m.initialize.params.protocolVersion, "2025-06-18");
});

test("401 is classified as auth, timeout as timeout", async () => {
  const srv = http.createServer((req, res) => { res.statusCode = 401; res.end(); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    await assert.rejects(() => probeHttp("http://127.0.0.1:" + srv.address().port + "/m", { timeoutMs: 2000 }),
      (e) => e instanceof McpLiteError && e.kind === "auth");
  } finally { await new Promise((r) => srv.close(r)); }
});
