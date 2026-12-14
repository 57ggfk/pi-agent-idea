// stdio end-to-end: the shipped probe must connect to a stdio MCP server
// through a fake kaiyu pi path too (same package-root independence).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const probeScript = path.resolve(here, "../../../main/resources/pi-mcp-probe/pi-mcp-probe.mjs");
const fixture = path.resolve(here, "../../../../scripts/mcp-stdio-fixture.cjs");
const fakePiPath = "C:/Users/kaiyu/.pi/agent/bin/pi.cmd";

test("shipped probe connects to a stdio MCP server with kaiyu-style pi path", async () => {
  const result = await new Promise((resolve) => {
    const child = spawn(process.execPath, [probeScript, fakePiPath], { stdio: ["pipe", "pipe", "pipe"] });
    let out = ""; let err = "";
    child.stdout.on("data", (c) => out += c);
    child.stderr.on("data", (c) => err += c);
    child.on("close", (code) => {
      const line = out.trim().split("\n").filter(Boolean).pop();
      resolve({ code, obj: line ? JSON.parse(line) : null, err });
    });
    child.stdin.write(JSON.stringify({ command: process.execPath, args: [fixture], timeoutMs: 5000 }) + "\n");
    child.stdin.end();
  });
  assert.equal(result.code, 0, "probe should exit 0; stderr=" + result.err);
  assert.equal(result.obj.ok, true, JSON.stringify(result.obj));
  assert.equal(result.obj.toolCount, 1);
  assert.equal(result.obj.tools[0].name, "echo");
});
