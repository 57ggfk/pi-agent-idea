/**
 * Pi Agent plugin — JetBrains IDE MCP server session-level registration extension.
 *
 * Loaded by the JetBrains plugin via `pi --extension <path>` (never installed
 * into ~/.pi/agent/extensions, so terminal pi sessions are unaffected). On every
 * agent start it registers the current IDE's MCP endpoint with pi IN PROCESS
 * MEMORY via pi.registerMcpServer() — nothing is written to mcp.json, so the
 * registration dies with the pi session (US1/US2), no other IDE's pi can see
 * it (US3/US4), and an untrusted project registers fine because the trust
 * gate only guards file-based .pi/mcp.json (FR-006).
 *
 * The endpoint arrives through PI_JETBRAINS_MCP_CONFIG: a small JSON the IDE
 * wrote into the system temp dir (url / exposure / serverName — no credentials),
 * mirroring the PI_IDE_ENV_SNAPSHOT pattern (spec 032).
 *
 * Old pi (FR-009): pi.registerMcpServer() exists since pi 0.99.0 (2026-09-29).
 * Older builds — notably the deprecated @mariozechner/pi-coding-agent (stops
 * at 0.73.1) — have no such API. Feature-detect it; when missing, register
 * NOTHING, write a marker file, and let the settings page say so. Never
 * silently fail, never fall back to writing global mcp.json (the user
 * rejected that: an old pi cannot isolate, so it does not pollute).
 */
import { readFileSync, writeFileSync } from "node:fs";

export default function (pi) {
  const configPath = process.env.PI_JETBRAINS_MCP_CONFIG;
  if (!configPath) return; // no session-level registration requested

  let config;
  try {
    config = JSON.parse(readFileSync(configPath, "utf8"));
  } catch {
    return; // missing or half-written file: skip this session, never fail
  }
  if (!config || !config.serverName || !config.url) return;

  if (typeof pi.registerMcpServer !== "function") {
    // FR-009: old pi without the runtime-registration API.
    try {
      writeFileSync(config.markerPath, JSON.stringify({
        ok: false,
        reason: "unsupported",
        message: "pi < 0.99.0 has no registerMcpServer(); session-level registration needs pi >= 0.99.0",
        serverName: config.serverName,
      }));
    } catch {}
    return;
  }

  try {
    pi.registerMcpServer(config.serverName, {
      url: config.url,
      exposure: config.exposure || "deferred",
    });
    try {
      writeFileSync(config.markerPath, JSON.stringify({
        ok: true,
        serverName: config.serverName,
        url: config.url,
        exposure: config.exposure || "deferred",
        registeredAt: new Date().toISOString(),
      }));
    } catch {}
  } catch (e) {
    try {
      writeFileSync(config.markerPath, JSON.stringify({
        ok: false,
        reason: "error",
        message: String(e && e.message ? e.message : e),
        serverName: config.serverName,
      }));
    } catch {}
  }

  // Best-effort teardown: pi clears its in-memory registry on session_shutdown
  // anyway; this only guards a reload that would otherwise keep the entry.
  pi.on("session_shutdown", () => {
    try {
      pi.unregisterMcpServer(config.serverName);
    } catch {}
  });
}
