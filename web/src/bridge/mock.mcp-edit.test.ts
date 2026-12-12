import { describe, expect, it } from "vitest";
import { MockBridge } from "./mock";

/**
 * The mock's MCP edit contract (2026-12-12).
 *
 * The real backend rewrites only the keys the form owns and copies the rest of
 * the entry untouched — pi has no `mcp update`, and `pi mcp add` would drop
 * `enabled`, `timeout`, `toolExposure` and `oauth`. The mock has to behave the
 * same way, or the e2e would prove nothing about the real write.
 */

type Entry = Record<string, unknown> & { name: string; scope: string };
type ListResult = { ok: boolean; raw: { servers: Entry[] } };
type GetResult = { ok: boolean; entry?: Entry; error?: string };
type UpdateResult = { ok: boolean; name?: string; scope?: string; error?: string };

async function get(bridge: MockBridge, name: string, scope: string) {
  return bridge.request<GetResult>("manage.mcpGet", { name, scope });
}

async function update(bridge: MockBridge, params: Record<string, unknown>) {
  return bridge.request<UpdateResult>("manage.mcpUpdate", params);
}

async function list(bridge: MockBridge) {
  return bridge.request<ListResult>("manage.mcpList");
}

describe("MockBridge MCP edit", () => {
  it("mcpGet answers with the saved entry's form fields only", async () => {
    const bridge = new MockBridge();
    const res = await get(bridge, "filesystem", "global");

    expect(res.ok).toBe(true);
    expect(res.entry).toMatchObject({
      name: "filesystem",
      scope: "global",
      definesServer: true,
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
      env: { FS_ROOT: "/tmp/mock-project" },
      cwd: "/tmp/mock-project",
      description: "Read and write files",
      exposure: "deferred",
    });
    // The file carries no `enabled` key (pi's default is true); an edit must
    // not invent one, so the form entry reports exactly what the file holds.
    expect(res.entry).not.toHaveProperty("enabled");
    // Credentials and per-tool exposure never cross the bridge.
    expect(res.entry).not.toHaveProperty("oauth");
    expect(res.entry).not.toHaveProperty("toolExposure");
    expect(res.entry).not.toHaveProperty("timeout");
  });

  it("mcpGet reports an HTTP server as such", async () => {
    const bridge = new MockBridge();
    const res = await get(bridge, "docs", "global");

    expect(res.entry).toMatchObject({
      url: "https://docs.example.com/mcp",
      headers: { Authorization: "Bearer mock" },
      exposure: "direct",
    });
    expect(res.entry).not.toHaveProperty("command");
  });

  it("mcpGet refuses the plugin's session-level row", async () => {
    const bridge = new MockBridge();
    const res = await get(bridge, "jetbrains-mcp-iu", "session");

    expect(res.ok).toBe(false);
    expect(res.error).toContain("read-only");
  });

  it("mcpGet refuses a name that is not in that file", async () => {
    const bridge = new MockBridge();
    const res = await get(bridge, "nope", "global");

    expect(res.ok).toBe(false);
    expect(res.error).toContain("no MCP server named");
  });

  it("mcpUpdate rewrites the form fields and keeps what the form does not own", async () => {
    const bridge = new MockBridge();

    const res = await update(bridge, {
      name: "filesystem",
      scope: "global",
      command: "uvx",
      args: ["filesystem-mcp"],
      env: { TOKEN: "abc" },
      cwd: "/tmp/other",
      description: "new text",
      exposure: "direct",
    });
    expect(res.ok).toBe(true);

    const entry = (await get(bridge, "filesystem", "global")).entry!;
    expect(entry).toMatchObject({
      command: "uvx",
      args: ["filesystem-mcp"],
      env: { TOKEN: "abc" },
      cwd: "/tmp/other",
      description: "new text",
      exposure: "direct",
    });
    // `enabled` is not the form's to change, and an entry without the key
    // must not grow one.
    expect(entry).not.toHaveProperty("enabled");
  });

  it("an omitted optional field is removed, an omitted exposure keeps the saved one", async () => {
    const bridge = new MockBridge();

    // args/env/cwd/description cleared in the form → gone from the entry.
    const res = await update(bridge, { name: "filesystem", scope: "global", command: "uvx" });
    expect(res.ok).toBe(true);

    const entry = (await get(bridge, "filesystem", "global")).entry!;
    expect(entry.command).toBe("uvx");
    expect(entry).not.toHaveProperty("args");
    expect(entry).not.toHaveProperty("env");
    expect(entry).not.toHaveProperty("cwd");
    expect(entry).not.toHaveProperty("description");
    // The saved exposure was not sent, so it must survive.
    expect(entry.exposure).toBe("deferred");
  });

  it("a successful update shows up in the list, in the same place", async () => {
    const bridge = new MockBridge();
    const before = (await list(bridge)).raw.servers.map((s) => s.name);

    await update(bridge, {
      name: "filesystem",
      scope: "global",
      command: "uvx",
      args: ["filesystem-mcp"],
      exposure: "deferred",
    });

    const after = (await list(bridge)).raw.servers;
    expect(after.map((s) => s.name)).toEqual(before);
    expect(after.find((s) => s.name === "filesystem")?.transport).toBe("uvx filesystem-mcp");
  });

  it("a refused update leaves the saved entry exactly as it was", async () => {
    const bridge = new MockBridge();
    const before = (await get(bridge, "filesystem", "global")).entry;

    const both = await update(bridge, {
      name: "filesystem",
      scope: "global",
      command: "uvx",
      url: "https://example.com/mcp",
    });
    expect(both.ok).toBe(false);
    expect(both.error).toContain("command or a URL");

    const badExposure = await update(bridge, {
      name: "filesystem",
      scope: "global",
      command: "uvx",
      exposure: "banana",
    });
    expect(badExposure.ok).toBe(false);

    expect((await get(bridge, "filesystem", "global")).entry).toEqual(before);
  });

  it("an update that would change the arguments of a disabled server keeps it disabled", async () => {
    const bridge = new MockBridge();

    await update(bridge, {
      name: "internal-tools",
      scope: "project",
      command: "uvx",
      args: ["internal-tools", "--fast"],
    });

    const entry = (await get(bridge, "internal-tools", "project")).entry!;
    expect(entry).toMatchObject({ command: "uvx", args: ["internal-tools", "--fast"], enabled: false });
  });

  it("switching transport drops the old transport's keys", async () => {
    const bridge = new MockBridge();

    const res = await update(bridge, {
      name: "filesystem",
      scope: "global",
      url: "https://example.com/mcp",
      headers: { Authorization: "Bearer x" },
    });
    expect(res.ok).toBe(true);

    const entry = (await get(bridge, "filesystem", "global")).entry!;
    expect(entry.url).toBe("https://example.com/mcp");
    expect(entry).not.toHaveProperty("command");
    expect(entry).not.toHaveProperty("args");
    expect(entry).not.toHaveProperty("env");
    expect(entry).not.toHaveProperty("cwd");
  });
});
