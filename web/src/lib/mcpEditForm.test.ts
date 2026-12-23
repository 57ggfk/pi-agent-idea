import { describe, expect, it } from "vitest";
import { buildMcpEditPayload, mcpEntryToForm, type McpEntryConfig } from "./mcpEditForm";

/**
 * The edit form's two pure halves (spec: MCP edit, 2026-12-12).
 *
 * pi has no `mcp update`; `pi mcp add` replaces the whole entry and would drop
 * `enabled`/`toolExposure`/`oauth`. Editing is therefore an in-place rewrite of
 * the file entry, and these two functions are where its rules live: what the
 * form shows for a saved entry, and what the bridge is asked to write.
 */

const stdioEntry: McpEntryConfig = {
  name: "filesystem",
  scope: "global",
  command: "npx",
  args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
  env: { TOKEN: "abc", HOME: "C:/x" },
  cwd: "D:/proj",
  description: "reads files",
  exposure: "deferred",
  enabled: false,
};

const httpEntry: McpEntryConfig = {
  name: "docs",
  scope: "global",
  url: "https://example.com/mcp",
  headers: { Authorization: "Bearer x", "X-Test": "1" },
  description: "searches docs",
  exposure: "direct",
};

/** The refusal reason as one string: a key or the parser text. */
function reason(error: { key?: string; text?: string } | null): string {
  if (!error) return "";
  return error.key ?? error.text ?? "";
}

describe("mcpEntryToForm", () => {
  it("prefills every stdio field from the saved entry", () => {
    expect(mcpEntryToForm(stdioEntry)).toEqual({
      name: "filesystem",
      protocol: "stdio",
      command: "npx",
      args: "-y @modelcontextprotocol/server-filesystem .",
      url: "",
      cwd: "D:/proj",
      headers: "",
      env: "TOKEN=abc\nHOME=C:/x",
      description: "reads files",
      exposure: "deferred",
    });
  });

  it("prefills every HTTP field and picks the http protocol", () => {
    const form = mcpEntryToForm(httpEntry);
    expect(form.protocol).toBe("http");
    expect(form.url).toBe("https://example.com/mcp");
    expect(form.headers).toBe("Authorization: Bearer x\nX-Test: 1");
    expect(form.command).toBe("");
  });

  it("leaves exposure blank when the entry has none, so pi's own default survives", () => {
    const { exposure } = mcpEntryToForm({ name: "srv", scope: "global", command: "uvx" });
    expect(exposure).toBe("");
  });

  it("an entry that defines no transport prefills no protocol", () => {
    // A project override row (only enabled/exposure) has nothing to edit; the
    // backend refuses it, and the form must not pretend otherwise.
    expect(mcpEntryToForm({ name: "srv", scope: "project", enabled: false }).protocol).toBe("");
  });
});

describe("buildMcpEditPayload", () => {
  it("writes the saved name even when the form's name field was changed", () => {
    // Renaming is not offered: pi has no rename, and OAuth credentials are
    // keyed by server name + URL, so a new name is a different server.
    const form = { ...mcpEntryToForm(stdioEntry), name: "renamed" };
    const { payload } = buildMcpEditPayload(form, stdioEntry);
    expect(payload!.name).toBe("filesystem");
  });

  it("carries the edited stdio values", () => {
    const form = { ...mcpEntryToForm(stdioEntry), command: "uvx", args: "tools-mcp", cwd: "D:/other" };
    const { payload, error } = buildMcpEditPayload(form, stdioEntry);
    expect(error).toBeNull();
    expect(payload).toEqual({
      name: "filesystem",
      command: "uvx",
      args: ["tools-mcp"],
      cwd: "D:/other",
      env: { TOKEN: "abc", HOME: "C:/x" },
      description: "reads files",
      exposure: "deferred",
    });
  });

  it("switching protocol carries only the new transport's fields", () => {
    const form = { ...mcpEntryToForm(httpEntry), protocol: "stdio" as const, command: "uvx" };
    const { payload } = buildMcpEditPayload(form, httpEntry);
    expect(payload!.command).toBe("uvx");
    expect(payload!.url).toBeUndefined();
    expect(payload!.headers).toBeUndefined();
  });

  it("keeps pi's default exposure when the entry had none and the user picked none", () => {
    const entry: McpEntryConfig = { name: "srv", scope: "global", command: "uvx" };
    const { payload } = buildMcpEditPayload(mcpEntryToForm(entry), entry);
    expect(payload!.exposure).toBeUndefined();
  });

  it("writes the exposure the user picked", () => {
    const entry: McpEntryConfig = { name: "srv", scope: "global", command: "uvx" };
    const form = { ...mcpEntryToForm(entry), exposure: "hidden" };
    const { payload } = buildMcpEditPayload(form, entry);
    expect(payload!.exposure).toBe("hidden");
  });

  it("refuses with the same rules as the add form", () => {
    const emptyCommand = buildMcpEditPayload({ ...mcpEntryToForm(stdioEntry), command: "  " }, stdioEntry);
    expect(emptyCommand.payload).toBeNull();
    expect(reason(emptyCommand.error)).toBe("manage.mcp.commandRequired");

    const badUrl = buildMcpEditPayload({ ...mcpEntryToForm(httpEntry), url: "ftp://x" }, httpEntry);
    expect(badUrl.payload).toBeNull();
    expect(reason(badUrl.error)).toBe("manage.mcp.urlFormat");

    const badEnv = buildMcpEditPayload({ ...mcpEntryToForm(stdioEntry), env: "nonsense" }, stdioEntry);
    expect(badEnv.payload).toBeNull();
    expect(reason(badEnv.error)).toContain("nonsense");
  });
});
