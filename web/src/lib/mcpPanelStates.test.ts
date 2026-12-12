import { describe, expect, it } from "vitest";
import { isSessionServer, rowActions, scopeTag, showsEmptyState, showsLoadingState } from "./mcpPanelStates";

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

  it("offers only the read-only probes", () => {
    // The user asked for it explicitly: no remove, no disable, no sign-in,
    // and no edit — the row lives in no config file, so there is nothing to write.
    const actions = rowActions({ readonly: true });
    expect(actions.probe).toBe(true);
    expect(actions.tools).toBe(true);
    expect(actions.toggle).toBe(false);
    expect(actions.login).toBe(false);
    expect(actions.logout).toBe(false);
    expect(actions.remove).toBe(false);
    expect(actions.edit).toBe(false);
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
});
