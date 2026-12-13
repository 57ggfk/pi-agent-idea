import { describe, expect, it } from "vitest";
import { mcpNameClash } from "./mcpNameClash";

/**
 * The add form must never overwrite a saved entry (2026-12-13).
 *
 * The form writes the user-level `mcp.json`, and `pi mcp add` replaces the
 * whole entry there — a duplicate name would silently drop the OAuth
 * credentials, the enabled state, `timeout` and `toolExposure`.
 */

const userRow = { name: "filesystem", scope: "global" };
const projectRow = { name: "internal-tools", scope: "project" };
const sessionRow = { name: "jetbrains", scope: "session", readonly: true };
const rows = [userRow, projectRow, sessionRow];

describe("mcpNameClash", () => {
  it("a user-level row of that name blocks the add", () => {
    expect(mcpNameClash(rows, "filesystem")).toEqual({ row: userRow, kind: "saved" });
  });

  it("a project row does not block it — it is a definition in another file", () => {
    // Adding the user-level server overwrites nothing, and an override row's
    // Edit refuses, so refusing here would be a dead end.
    expect(mcpNameClash(rows, "internal-tools")).toBeNull();
  });

  it("the session row blocks it, as its own kind — an added entry would be hidden behind it", () => {
    expect(mcpNameClash(rows, "jetbrains")).toEqual({ row: sessionRow, kind: "session" });
  });

  it("a row without a scope is the user-level file, like the panel treats it", () => {
    const bare = { name: "docs" };
    expect(mcpNameClash([bare], "docs")).toEqual({ row: bare, kind: "saved" });
  });

  it("a user-level row still blocks when a project row of the same name is listed too", () => {
    const project = { name: "shared", scope: "project" };
    const user = { name: "shared", scope: "global" };
    expect(mcpNameClash([project, user], "shared")).toEqual({ row: user, kind: "saved" });
  });

  it("a free name clashes with nothing", () => {
    expect(mcpNameClash(rows, "tools")).toBeNull();
  });

  it("the name is compared trimmed and exactly — pi's names are case-sensitive", () => {
    expect(mcpNameClash(rows, "  filesystem  ")).toEqual({ row: userRow, kind: "saved" });
    expect(mcpNameClash(rows, "FileSystem")).toBeNull();
    expect(mcpNameClash(rows, "filesystem2")).toBeNull();
  });

  it("a blank name never clashes (the form refuses it earlier)", () => {
    expect(mcpNameClash(rows, "")).toBeNull();
    expect(mcpNameClash(rows, "   ")).toBeNull();
  });

  it("an empty list never clashes", () => {
    expect(mcpNameClash([], "filesystem")).toBeNull();
  });
});
