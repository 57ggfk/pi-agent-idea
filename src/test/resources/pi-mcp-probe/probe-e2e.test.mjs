// End-to-end: run the EXACT shipped probe script against a real MCP server.
// The pi path passed as argv[2] points to a NON-EXISTENT kaiyu-style install;
// the probe must still connect because it no longer depends on pi package root.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const probeScript = path.resolve(here, "../../../main/resources/pi-mcp-probe/pi-mcp-probe.mjs");
// Simulate kaiyu machine: pi at ~/.pi/agent/bin/pi.cmd, NO npm package root.
const fakePiPath = "C:/Users/kaiyu/.pi/agent/bin/pi.cmd";

function startMcp() {
  const server = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => body += c);
    req.on("end", () => {
      const m = JSON.parse(body);
      res.setHeader("content-type", "application/json");
      if (m.method === "initialize") {
        res.setHeader("mcp-session-id", "s1");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: {
          protocolVersion: "2025-06-18", capabilities: { tools: {} },
          serverInfo: { name: "stub", version: "1" } } }));
      } else if (m.method === "tools/list") {
        res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [
          { name: "jetbrains_read_file", inputSchema: { type: "object" } } ] } }));
      } else { res.statusCode = 202; res.end(); }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

test("shipped probe connects with a kaiyu-style pi path that has NO package root", async () => {
  const server = await startMcp();
  const url = "http://127.0.0.1:" + server.address().port + "/stream";
  try {
    const result = await new Promise((resolve) => {
      const child = spawn(process.execPath, [probeScript, fakePiPath], { stdio: ["pipe", "pipe", "pipe"] });
      let out = ""; let err = "";
      child.stdout.on("data", (c) => out += c);
      child.stderr.on("data", (c) => err += c);
      child.on("close", (code) => {
        const line = out.trim().split("\n").filter(Boolean).pop();
        resolve({ code, obj: line ? JSON.parse(line) : null, err });
      });
      child.stdin.write(JSON.stringify({ url, timeoutMs: 5000 }) + "\n");
      child.stdin.end();
    });
    assert.equal(result.code, 0, "probe should exit 0; stderr=" + result.err);
    assert.equal(result.obj.ok, true, JSON.stringify(result.obj));
    assert.equal(result.obj.state, "connected");
    assert.equal(result.obj.toolCount, 1);
    assert.equal(result.obj.tools[0].name, "jetbrains_read_file");
  } finally { await new Promise((r) => server.close(r)); }
});
