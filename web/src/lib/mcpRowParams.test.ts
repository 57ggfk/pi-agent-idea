import { describe, expect, it } from "vitest";
import { probeParams, removeParams } from "./mcpRowParams";

/**
 * The bridge params a server row's actions must carry (2026-12-13).
 *
 * A row knows which file defines its server, and every action on it has to
 * address that file. Two actions used to drop the row's scope on the way to the
 * bridge:
 *
 *  - Remove sent `{ name }` only, so `pi mcp remove` ran without `--local` and
 *    could only ever touch the user-level file — removing a project row deleted
 *    (or failed to find) a same-named global server instead;
 *  - Test connection sent `{ name }` only, so the backend fell back to the
 *    user-level file and a project row was tested against a same-named global
 *    server (or reported that the global file has none).
 *
 * The repository has no DOM interaction layer, so the contract is pinned on
 * these pure builders rather than on a click.
 */

describe("removeParams", () => {
  it("a project row asks pi for the project file", () => {
    expect(removeParams({ name: "internal-tools", scope: "project" })).toEqual({
      name: "internal-tools",
      local: true,
    });
  });

  it("a user-level row does not pass local, so it can never touch .pi/mcp.json", () => {
    const params = removeParams({ name: "filesystem", scope: "global" });
    expect(params).toEqual({ name: "filesystem" });
    expect(params.local).toBeUndefined();
  });

  it("carries the row's own name verbatim", () => {
    expect(removeParams({ name: "srv_1-x", scope: "project" }).name).toBe("srv_1-x");
  });
});

describe("probeParams", () => {
  it("a project row is tested against the project file", () => {
    expect(probeParams({ name: "internal-tools", scope: "project" })).toEqual({
      name: "internal-tools",
      scope: "project",
    });
  });

  it("a user-level row is tested against the user-level file", () => {
    expect(probeParams({ name: "filesystem", scope: "global" })).toEqual({
      name: "filesystem",
      scope: "global",
    });
  });

  it("a session-level row carries its endpoint and no scope — it is in no config file", () => {
    const params = probeParams({
      name: "jetbrains-mcp-iu",
      scope: "session",
      url: "http://127.0.0.1:64342/stream",
    });
    expect(params).toEqual({ name: "jetbrains-mcp-iu", url: "http://127.0.0.1:64342/stream" });
    expect(params.scope).toBeUndefined();
  });

  it("a saved row never carries a url — the backend reads the entry from the file", () => {
    // A url would make the backend treat the payload as an unsaved config and
    // probe that instead of the saved entry.
    expect(probeParams({ name: "docs", scope: "project" }).url).toBeUndefined();
  });
});
