import { describe, expect, it } from "vitest";
import {
  isSessionServer,
  mergeSessionRow,
  rowActions,
  scopeTag,
  sessionAutoState,
  sessionHintKey,
  sessionProbeDisabled,
  sessionToggleLocked,
  showsEmptyState,
  showsLoadingState,
} from "./mcpPanelStates";

describe("mcpPanelStates", () => {
  it("loading during fetch — the empty state must not render (user-reported bug)", () => {
    // pi mcp list waits ~60s connecting servers; during that window the panel
    // used to render the empty state, reading as "no servers configured".
    expect(showsLoadingState(true)).toBe(true);
    expect(showsEmptyState(true, 0)).toBe(false);
    expect(showsEmptyState(true, 2)).toBe(false);
  });

  it("after the fetch lands, an empty result shows the empty state", () => {
    expect(showsLoadingState(false)).toBe(false);
    expect(showsEmptyState(false, 0)).toBe(true);
  });

  it("servers present never show the empty state", () => {
    expect(showsEmptyState(false, 3)).toBe(false);
  });
});

// The plugin-provided session-level server (spec 20261211-145322).
describe("the session-level server row", () => {
  it("is recognised by the readonly flag", () => {
    expect(isSessionServer({ readonly: true })).toBe(true);
    expect(isSessionServer({ readonly: false })).toBe(false);
    expect(isSessionServer({})).toBe(false);
  });

  it("gets its own scope tag — it is in no config file", () => {
    expect(scopeTag({ readonly: true })).toBe("session");
    expect(scopeTag({ scope: "project" })).toBe("project");
    expect(scopeTag({ scope: "global" })).toBe("user");
    expect(scopeTag({})).toBe("user");
  });

  it("offers the master-switch toggle plus read-only probes, and no file actions (Issue #49)", () => {
    const actions = rowActions({ readonly: true });
    expect(actions.probe).toBe(true);
    expect(actions.tools).toBe(true);
    expect(actions.toggle).toBe(true);
    expect(actions.login).toBe(false);
    expect(actions.logout).toBe(false);
    expect(actions.remove).toBe(false);
    expect(actions.edit).toBe(false);
  });

  // Automatic registration (2026-12-14): the row is wired in without the
  // user ticking anything, so the panel must be able to say which state it is
  // in — and a file-based row must never be mistaken for one.
  it("reports the automatic state of a session row", () => {
    expect(sessionAutoState({ readonly: true, state: "connected", auto: true })).toBe("connected");
    expect(sessionAutoState({ readonly: true, state: "pending" })).toBe("pending");
    expect(sessionAutoState({ readonly: true, state: "unavailable" })).toBe("unavailable");
    expect(sessionAutoState({ readonly: true, state: "error" })).toBe("error");
    // No state at all is not a claim of connection.
    expect(sessionAutoState({ readonly: true })).toBe("pending");
  });

  it("never treats a file-based server as an automatically connected one", () => {
    expect(sessionAutoState({ scope: "global", state: "connected" })).toBeNull();
    expect(sessionAutoState({ scope: "project", state: "connected" })).toBeNull();
    expect(sessionHintKey({ scope: "global", hint: "settings.jetbrainsMcp.notDetected" })).toBeNull();
  });

  it("maps a broken registration extension to its own wording (Edge E)", () => {
    // The backend sends the settings key; the panel must not render it raw,
    // and it must not fall back to the "no port yet" wording.
    expect(sessionHintKey({ readonly: true, hint: "settings.jetbrainsMcp.extensionFailed" }))
      .toBe("manage.mcp.sessionHint.extensionFailed");
    expect(sessionHintKey({ scope: "global", hint: "settings.jetbrainsMcp.extensionFailed" })).toBeNull();
  });

  it("maps the backend hint to the panel's wording", () => {
    // The backend sends its own settings key; the panel must not render it raw.
    expect(sessionHintKey({ readonly: true, hint: "settings.jetbrainsMcp.enabledPortUnknown" }))
      .toBe("manage.mcp.sessionHint.portUnknown");
    expect(sessionHintKey({ readonly: true, hint: "settings.jetbrainsMcp.notDetected" }))
      .toBe("manage.mcp.sessionHint.ideOff");
    // A live row carries no hint: nothing is missing.
    expect(sessionHintKey({ readonly: true, state: "connected" })).toBeNull();
  });

  it("keeps every action for a normal server", () => {
    const actions = rowActions({ scope: "global" });
    expect(actions).toEqual({
      probe: true,
      tools: true,
      toggle: true,
      login: true,
      logout: true,
      remove: true,
      edit: true,
    });
  });

  it("mergeSessionRow replaces/inserts/removes only the session row (R32)", () => {
    const rows: Array<{ name: string; scope?: string; readonly?: boolean; state?: string; enabled?: boolean }> =
      [{ name: "fs", scope: "global" }, { name: "jetbrains", readonly: true, state: "connected" }];
    const merged = mergeSessionRow(rows, { name: "jetbrains", readonly: true, state: "unavailable", enabled: true });
    expect(merged.length).toBe(2);
    expect(merged[1].state).toBe("unavailable");
    // Undefined keeps rows untouched (transient bad response guard).
    expect(mergeSessionRow(merged, undefined)).toBe(merged);
    // Null removes session row; non-empty list inserts it.
    expect(mergeSessionRow(merged, null).length).toBe(1);
    expect(mergeSessionRow([{ name: "fs" }], { name: "jetbrains", readonly: true }).length).toBe(2);
  });

  it("locks the switch whenever the IDE's own MCP server is off (R30)", () => {
    expect(sessionToggleLocked({ readonly: true, enabled: false, ideAvailable: false })).toBe(true);
    expect(sessionToggleLocked({ readonly: true, enabled: true, ideAvailable: false })).toBe(true);
    expect(sessionToggleLocked({ readonly: true, enabled: false, ideAvailable: true })).toBe(false);
    expect(sessionToggleLocked({ readonly: true, enabled: false })).toBe(false);
    expect(sessionToggleLocked({ scope: "global", enabled: false, ideAvailable: false })).toBe(false);
  });

  it("disables Test connection / Tools on a session row when IDE MCP is off or port is unknown", () => {
    expect(sessionProbeDisabled({ readonly: true, ideAvailable: false, url: "http://127.0.0.1:64542/stream" })).toBe(true);
    expect(sessionProbeDisabled({ readonly: true, ideAvailable: true, url: "" })).toBe(true);
    expect(sessionProbeDisabled({ readonly: true, ideAvailable: true })).toBe(true);
    expect(sessionProbeDisabled({ readonly: true, ideAvailable: true, url: "http://127.0.0.1:64542/stream" })).toBe(false);
  });

  it("reports disabled state and no hint when the master switch is off", () => {
    expect(sessionAutoState({ readonly: true, enabled: false, state: "connected" })).toBe("disabled");
    expect(sessionHintKey({ readonly: true, enabled: false, hint: "settings.jetbrainsMcp.enabledPortUnknown" })).toBeNull();
  });
});
