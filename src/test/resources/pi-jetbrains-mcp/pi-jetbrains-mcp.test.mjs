// node --test: the pi extension that registers this IDE's MCP server in the
// session, driven without a pi process and without a real timer.
// Run: node --test src/test/resources/pi-jetbrains-mcp/pi-jetbrains-mcp.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createJetbrainsMcpRegistrar } from "../../../main/resources/pi-jetbrains-mcp/pi-jetbrains-mcp.js";

/** A pi API stub that records what the extension registers / unregisters. */
function fakePi({ supported = true } = {}) {
  const calls = { register: [], unregister: [] };
  const handlers = new Map();
  const pi = {
    on(event, handler) { handlers.set(event, handler); },
  };
  if (supported) {
    pi.registerMcpServer = (name, config) => { calls.register.push({ name, config }); };
    pi.unregisterMcpServer = (name) => { calls.unregister.push(name); };
  }
  return { pi, calls, handlers };
}

function workspace() {
  const dir = mkdtempSync(path.join(tmpdir(), "pi-jb-mcp-"));
  return {
    dir,
    configPath: path.join(dir, "session.json"),
    markerPath: path.join(dir, "session.marker.json"),
    write(overrides = {}) {
      writeFileSync(path.join(dir, "session.json"), JSON.stringify({
        serverName: "jetbrains",
        url: "http://127.0.0.1:64342/stream",
        exposure: "deferred",
        markerPath: path.join(dir, "session.marker.json"),
        ...overrides,
      }));
    },
    remove() { rmSync(path.join(dir, "session.json"), { force: true }); },
    marker() {
      return existsSync(path.join(dir, "session.marker.json"))
        ? JSON.parse(readFileSync(path.join(dir, "session.marker.json"), "utf8"))
        : null;
    },
    cleanup() { rmSync(dir, { recursive: true, force: true }); },
  };
}

test("a session config present at start is registered immediately", () => {
  const ws = workspace();
  try {
    ws.write();
    const { pi, calls } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    assert.deepEqual(calls.register, [{
      name: "jetbrains",
      config: { url: "http://127.0.0.1:64342/stream", exposure: "deferred" },
    }]);
    assert.equal(registrar.registered().url, "http://127.0.0.1:64342/stream");
    // The marker is what the settings page and the panel read.
    assert.equal(ws.marker().ok, true);
    assert.equal(ws.marker().serverName, "jetbrains");
  } finally { ws.cleanup(); }
});

test("a port that appears AFTER pi started is registered on the next pass", () => {
  const ws = workspace();
  try {
    // pi started while the IDE had not published its port yet.
    const { pi, calls } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);
    assert.deepEqual(calls.register, []);
    assert.equal(registrar.registered(), null);

    ws.write({ url: "http://127.0.0.1:64542/stream" });
    registrar.apply();

    assert.equal(calls.register.length, 1);
    assert.equal(calls.register[0].config.url, "http://127.0.0.1:64542/stream");
    assert.equal(ws.marker().url, "http://127.0.0.1:64542/stream");
  } finally { ws.cleanup(); }
});

test("an unchanged config is not registered again", () => {
  const ws = workspace();
  try {
    ws.write();
    const { pi, calls } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    registrar.apply();
    registrar.apply();

    // Re-registering the same name would replace pi's registration for no
    // reason; the extension compares first.
    assert.equal(calls.register.length, 1);
    assert.deepEqual(calls.unregister, []);
  } finally { ws.cleanup(); }
});

test("a changed port is re-registered", () => {
  const ws = workspace();
  try {
    ws.write();
    const { pi, calls } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    ws.write({ url: "http://127.0.0.1:60000/stream" });
    registrar.apply();

    assert.equal(calls.register.length, 2);
    assert.equal(calls.register[1].config.url, "http://127.0.0.1:60000/stream");
  } finally { ws.cleanup(); }
});

test("a changed exposure is re-registered", () => {
  const ws = workspace();
  try {
    ws.write();
    const { pi, calls } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    ws.write({ exposure: "direct" });
    registrar.apply();

    assert.equal(calls.register.length, 2);
    assert.equal(calls.register[1].config.exposure, "direct");
  } finally { ws.cleanup(); }
});

test("the master switch turned off unregisters what the session holds", () => {
  const ws = workspace();
  try {
    ws.write();
    const { pi, calls } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);
    assert.equal(registrar.registered() !== null, true);

    // The plugin removed the session config: the session must stop carrying
    // the server, and the marker must not keep claiming a connection.
    ws.remove();
    registrar.apply();

    assert.deepEqual(calls.unregister, ["jetbrains"]);
    assert.equal(registrar.registered(), null);
    assert.equal(ws.marker(), null);
  } finally { ws.cleanup(); }
});

test("nothing held means nothing to unregister when the switch goes off", () => {
  const ws = workspace();
  try {
    const { pi, calls } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    registrar.apply();

    assert.deepEqual(calls.unregister, []);
    assert.deepEqual(calls.register, []);
  } finally { ws.cleanup(); }
});

test("a renamed server drops the old registration instead of carrying both", () => {
  const ws = workspace();
  try {
    ws.write();
    const { pi, calls } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    ws.write({ serverName: "jetbrains-mcp-iu" });
    registrar.apply();

    assert.deepEqual(calls.unregister, ["jetbrains"]);
    assert.equal(calls.register.at(-1).name, "jetbrains-mcp-iu");
  } finally { ws.cleanup(); }
});

test("old pi without registerMcpServer registers nothing and says why", () => {
  const ws = workspace();
  try {
    ws.write();
    const { pi, calls } = fakePi({ supported: false });
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    assert.deepEqual(calls.register, []);
    assert.equal(registrar.registered(), null);
    const marker = ws.marker();
    assert.equal(marker.ok, false);
    assert.equal(marker.reason, "unsupported");
    // Never falls back to writing a global mcp.json: an old pi cannot isolate.
    assert.equal(existsSync(path.join(ws.dir, "mcp.json")), false);

    // A second pass must not rewrite the marker.
    const before = readFileSync(ws.markerPath, "utf8");
    registrar.apply();
    assert.equal(readFileSync(ws.markerPath, "utf8"), before);
  } finally { ws.cleanup(); }
});

test("a registration error is reported and leaves nothing registered", () => {
  const ws = workspace();
  try {
    ws.write();
    const pi = {
      on() {},
      registerMcpServer() { throw new Error("invalid config"); },
      unregisterMcpServer() {},
    };
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    assert.equal(registrar.registered(), null);
    assert.equal(ws.marker().ok, false);
    assert.equal(ws.marker().reason, "error");
    assert.match(ws.marker().message, /invalid config/);
  } finally { ws.cleanup(); }
});

test("a half-written config registers nothing and never throws", () => {
  const ws = workspace();
  try {
    writeFileSync(ws.configPath, "{ not json");
    const { pi, calls } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    assert.deepEqual(calls.register, []);
    assert.equal(registrar.registered(), null);
  } finally { ws.cleanup(); }
});

test("shutdown unregisters what the session still holds", () => {
  const ws = workspace();
  try {
    ws.write();
    const { pi, calls, handlers } = fakePi();
    const registrar = createJetbrainsMcpRegistrar(pi, ws.configPath, 0);

    registrar.stop();
    const held = registrar.registered();
    pi.unregisterMcpServer(held.serverName);

    assert.deepEqual(calls.unregister, ["jetbrains"]);
    assert.equal(handlers.has("session_shutdown"), false);
  } finally { ws.cleanup(); }
});
