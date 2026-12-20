/**
 * Pi Agent plugin — JetBrains IDE MCP server session-level registration extension.
 *
 * Loaded by the JetBrains plugin via `pi --extension <path>` (never installed
 * into ~/.pi/agent/extensions, so terminal pi sessions are unaffected). It
 * registers the current IDE's MCP endpoint with pi IN PROCESS MEMORY via
 * pi.registerMcpServer() — nothing is written to mcp.json, so the registration
 * dies with the pi session (US1/US2), no other IDE's pi can see it (US3/US4),
 * and an untrusted project registers fine because the trust gate only guards
 * file-based .pi/mcp.json (FR-006).
 *
 * Auto registration (2026-12-14): the user no longer ticks a box. The plugin
 * hands over PI_JETBRAINS_MCP_CONFIG whenever the master switch is on, and the
 * session config FILE is the switch from this side:
 *
 *   - file present  -> register (again, when url / exposure / name changed)
 *   - file gone     -> unregister what this session holds, drop the marker
 *
 * The file is re-read on a short timer and before every agent start, because
 * the two things that decide registration are not known when pi starts: the
 * IDE publishes its MCP port only after its own MCP server starts, and the
 * user may flip the master switch while pi runs. A port that appears later is
 * therefore picked up without restarting pi; a master switch turned off
 * unregisters the live session.
 *
 * The endpoint arrives through PI_JETBRAINS_MCP_CONFIG: a small JSON the IDE
 * wrote into the system temp dir (url / exposure / serverName / markerPath —
 * no credentials), mirroring the PI_IDE_ENV_SNAPSHOT pattern (spec 032).
 *
 * Old pi (FR-009): pi.registerMcpServer() exists since pi 0.99.0 (2026-09-29).
 * Older builds — notably the deprecated @mariozechner/pi-coding-agent (stops
 * at 0.73.1) — have no such API. Feature-detect it; when missing, register
 * NOTHING, write a marker file, and let the settings page say so. Never
 * silently fail, never fall back to writing global mcp.json (the user
 * rejected that: an old pi cannot isolate, so it does not pollute).
 */
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";

/** How often the session config is re-read, in milliseconds. */
const DEFAULT_POLL_MS = 3000;

/**
 * The registrar behind the default export, with its dependencies injected so a
 * unit test can drive it without a pi process or a real timer.
 *
 * @param pi         pi's extension API (registerMcpServer / unregisterMcpServer / on)
 * @param configPath the session config file this session reads
 * @param pollMs     re-read interval; 0 disables the timer (tests drive apply())
 */
export function createJetbrainsMcpRegistrar(pi, configPath, pollMs = DEFAULT_POLL_MS) {
  const supported = typeof pi.registerMcpServer === "function";
  /** What this session currently holds: { serverName, url, exposure } or null. */
  let current = null;
  /** Where the plugin reads the outcome from; learned from the config file. */
  let markerPath = null;
  let unsupportedReported = false;
  let timer = null;

  function writeMarker(payload) {
    if (!markerPath) return;
    try {
      writeFileSync(markerPath, JSON.stringify(payload));
    } catch {}
  }

  function clearMarker() {
    if (!markerPath) return;
    try {
      unlinkSync(markerPath);
    } catch {}
  }

  /** Reads the session config, or null when it is absent / half-written. */
  function readConfig() {
    try {
      const config = JSON.parse(readFileSync(configPath, "utf8"));
      if (!config || !config.serverName || !config.url) return null;
      return {
        serverName: String(config.serverName),
        url: String(config.url),
        exposure: String(config.exposure || "deferred"),
        markerPath: config.markerPath ? String(config.markerPath) : null,
      };
    } catch {
      // Missing or half-written file: nothing to register, never fail.
      return null;
    }
  }

  /** Brings this session in line with the session config, whatever it says now. */
  function apply() {
    const config = readConfig();
    if (config && config.markerPath) markerPath = config.markerPath;

    if (!config) {
      // Master switch off (the plugin removed the file): the session must
      // stop carrying the server. Nothing held -> nothing to do.
      if (current) {
        try {
          pi.unregisterMcpServer(current.serverName);
        } catch {}
        current = null;
      }
      clearMarker();
      return;
    }

    if (!supported) {
      // FR-009: old pi without the runtime-registration API. Report once; a
      // config rewrite must not spam the marker.
      if (!unsupportedReported) {
        unsupportedReported = true;
        writeMarker({
          ok: false,
          reason: "unsupported",
          message: "pi < 0.99.0 has no registerMcpServer(); session-level registration needs pi >= 0.99.0",
          serverName: config.serverName,
        });
      }
      return;
    }

    const unchanged =
      current !== null &&
      current.serverName === config.serverName &&
      current.url === config.url &&
      current.exposure === config.exposure;
    if (unchanged) return;

    try {
      // A different name is a different server: drop the old one first, or the
      // session would carry both.
      if (current && current.serverName !== config.serverName) {
        try {
          pi.unregisterMcpServer(current.serverName);
        } catch {}
      }
      pi.registerMcpServer(config.serverName, {
        url: config.url,
        exposure: config.exposure,
      });
      current = { serverName: config.serverName, url: config.url, exposure: config.exposure };
      writeMarker({
        ok: true,
        serverName: config.serverName,
        url: config.url,
        exposure: config.exposure,
        registeredAt: new Date().toISOString(),
      });
    } catch (e) {
      current = null;
      writeMarker({
        ok: false,
        reason: "error",
        message: String(e && e.message ? e.message : e),
        serverName: config.serverName,
      });
    }
  }

  function stop() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  apply();
  if (pollMs > 0) {
    timer = setInterval(apply, pollMs);
    // Never keep the process alive just to watch a file.
    if (typeof timer.unref === "function") timer.unref();
  }

  return {
    apply,
    stop,
    /** What this session holds right now (null when nothing is registered). */
    registered: () => current,
  };
}

export default function (pi) {
  const configPath = process.env.PI_JETBRAINS_MCP_CONFIG;
  // No path: the master switch is off, so this session registers nothing and
  // has nothing to watch.
  if (!configPath) return;

  const registrar = createJetbrainsMcpRegistrar(pi, configPath);

  // A turn is about to start: make sure the session reflects the config now,
  // not up to one poll interval from now.
  pi.on("before_agent_start", () => {
    registrar.apply();
  });

  // Best-effort teardown: pi clears its in-memory registry on session_shutdown
  // anyway; this only guards a reload that would otherwise keep the entry.
  pi.on("session_shutdown", () => {
    registrar.stop();
    const held = registrar.registered();
    if (!held) return;
    try {
      pi.unregisterMcpServer(held.serverName);
    } catch {}
  });
}
