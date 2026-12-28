// Pure visibility rules for the MCP panel's three states, kept out of the
// component so a unit test can pin them without a DOM (the repository has no
// jsdom interaction layer): the empty state must NEVER render while a fetch is
// in flight — pi mcp list really connects every enabled server and takes ~60s,
// and the user reported the tab flashing "no servers configured" during that.
export function showsLoadingState(loading: boolean): boolean {
  return loading;
}

export function showsEmptyState(loading: boolean, serverCount: number): boolean {
  return !loading && serverCount === 0;
}

// -- the plugin's own session-level server (spec 20261211-145322) -----------
//
// The plugin registers the IDE's MCP server at runtime through a pi
// extension, so it lives in no mcp.json and pi's own list never reports it.
// The panel shows it as a READ-ONLY row: the switch that governs it is in
// Settings, and the row may not remove, disable, sign in to or edit it.

export interface McpRowLike {
  readonly?: boolean;
  scope?: string;
}

/** True for the plugin-provided session-level server. */
export function isSessionServer(server: McpRowLike): boolean {
  return server.readonly === true;
}

// -- automatic registration (2026-12-14) -------------------------------------
//
// The row is no longer something the user opted into by ticking a box: the
// plugin registers this IDE's MCP server as soon as it is available and its
// port is known. So the panel has to SAY that — a user who never ticked
// anything must be able to see that the IDE's tools were wired in, and where
// to switch that off. The state comes from the backend row, never guessed.

export interface McpSessionRowLike extends McpRowLike {
  state?: string;
  /** The master-switch value (kept visible even when false — Issue #49). */
  enabled?: boolean;
  /** Whether the IDE's own MCP server switch is currently on. */
  ideAvailable?: boolean;
  /** Session endpoint URL (empty while the port is unknown). */
  url?: string;
  /** True when the backend registered this row automatically and it is live. */
  auto?: boolean;
  /** The settings hint key when no port is known yet; null/absent otherwise. */
  hint?: string;
}

/** What the panel announces about the IDE's own server. */
export type SessionAutoState = "connected" | "pending" | "unavailable" | "error" | "disabled";

/**
 * Which of the four states a session row is in, or null when the row is not
 * the plugin's session-level server at all.
 */
export function sessionAutoState(server: McpSessionRowLike): SessionAutoState | null {
  if (!isSessionServer(server)) return null;
  if (server.enabled === false) return "disabled";
  const state = String(server.state ?? "");
  if (state === "connected") return "connected";
  if (state === "error") return "error";
  if (state === "unavailable") return "unavailable";
  // No marker yet: the master switch is on and an endpoint exists, but no pi
  // session has reported — "pending", never a claim that it is connected.
  return "pending";
}

/**
 * The i18n key for the "no port yet" hint a session row carries, or null.
 *
 * The backend sends one of its own settings keys (it has no frontend bundle),
 * so the mapping lives here where a unit test can pin both branches.
 */
export function sessionHintKey(
  server: McpSessionRowLike,
):
  | "manage.mcp.sessionHint.portUnknown"
  | "manage.mcp.sessionHint.ideOff"
  | "manage.mcp.sessionHint.extensionFailed"
  | null {
  if (!isSessionServer(server)) return null;
  // Off + IDE's own MCP server off: the switch is locked, and the banner must
  // say WHY it is locked rather than only "turned off".
  if (server.enabled === false) {
    return server.ideAvailable === false ? "manage.mcp.sessionHint.ideOff" : null;
  }
  const hint = typeof server.hint === "string" ? server.hint : "";
  if (hint.endsWith("enabledPortUnknown")) return "manage.mcp.sessionHint.portUnknown";
  if (hint.endsWith("notDetected")) return "manage.mcp.sessionHint.ideOff";
  // Edge E: the registration extension could not be installed, so the
  // session will never register — the row must say that, not "loading".
  if (hint.endsWith("extensionFailed")) return "manage.mcp.sessionHint.extensionFailed";
  return null;
}


/**
 * The scope tag a row shows: a third kind beside user and project.
 *
 * The session scope is neither — the server comes from the running IDE, not
 * from a config file — so it needs its own label.
 */
export function scopeTag(server: McpRowLike): "session" | "project" | "user" {
  if (isSessionServer(server)) return "session";
  return server.scope === "project" ? "project" : "user";
}

/** Which actions a row may offer. */
export interface McpRowActions {
  /** Test connection — read-only for every row. */
  probe: boolean;
  /** Show the tool catalog — read-only for every row. */
  tools: boolean;
  /** Enable/disable the server — writes a config file. */
  toggle: boolean;
  /** OAuth sign-in. */
  login: boolean;
  /** OAuth sign-out. */
  logout: boolean;
  /** Remove the server — writes a config file. */
  remove: boolean;
  /** Edit the server's parameters — writes the config file that defines it. */
  edit: boolean;
}

/**
 * The actions a row may offer.
 *
 * A session-level server has no mcp.json file, so it still cannot be removed,
 * edited or signed in to. Its manual switch (Issue #49, R30) is allowed and
 * drives the plugin master switch shared with Settings.
 */
export function rowActions(server: McpRowLike): McpRowActions {
  if (isSessionServer(server)) {
    return { probe: true, tools: true, toggle: true, login: false, logout: false, remove: false, edit: false };
  }
  return { probe: true, tools: true, toggle: true, login: true, logout: true, remove: true, edit: true };
}

/**
 * Whether the session row's switch control itself is locked (R30 / Issue #49):
 * a manual "turn on" is forbidden while the IDE's own MCP server is off.
 * Turning OFF is never locked.
 */
export function sessionToggleLocked(server: McpSessionRowLike): boolean {
  if (!isSessionServer(server)) return false;
  return server.ideAvailable === false;
}

/**
 * Whether "Test connection" / "Tools" on a row must be disabled right now:
 * a session row whose IDE MCP server is off or whose port is unknown cannot
 * be probed (probing would either hit nothing or fall back to mcp.json).
 */
/**
 * Merges a lightweight `manage.mcpSessionState` answer into the current row
 * list without touching file-based rows — used by the 2s silent poller so the
 * `jetbrains` card reflects IDE MCP on/off within 2s without `pi mcp list`.
 */
export function mergeSessionRow<T extends McpRowLike>(servers: T[], session: T | null | undefined): T[] {
  if (session === undefined) return servers;
  if (session === null) return servers.filter((s) => !isSessionServer(s));
  let replaced = false;
  const next: T[] = [];
  for (const s of servers) {
    if (isSessionServer(s)) {
      if (!replaced) next.push(session);
      replaced = true;
    } else {
      next.push(s);
    }
  }
  if (!replaced) next.push(session);
  return next;
}

export function sessionProbeDisabled(server: McpSessionRowLike): boolean {
  if (!isSessionServer(server)) return false;
  return server.ideAvailable === false || !server.url || server.url.trim() === "";
}
