import { describe, expect, it } from "vitest";
import { showsEmptyState, showsLoadingState } from "./mcpPanelStates";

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
