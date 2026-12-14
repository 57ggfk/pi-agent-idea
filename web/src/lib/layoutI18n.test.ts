import { describe, expect, it } from "vitest";
import zh from "../i18n/locales/zh";
import en from "../i18n/locales/en";
import { normalizeKind } from "./mcpProbe";

describe("058 rework: the layout error is fully translated everywhere", () => {
  it("probe and tools-failed both have a layout key in zh and en", () => {
    for (const [name, dict] of [["zh", zh], ["en", en]] as const) {
      expect((dict as Record<string, string>)["manage.mcp.probe.layout"], name).toBeTruthy();
      expect((dict as Record<string, string>)["manage.mcp.toolsFailed.layout"], name).toBeTruthy();
    }
  });
  it("layout survives normalizeKind so no raw key reaches the UI", () => {
    expect(normalizeKind("layout")).toBe("layout");
    expect(normalizeKind("a-completely-new-kind")).toBe("unknown");
  });
});
