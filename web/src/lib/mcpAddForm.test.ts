import { describe, expect, it } from "vitest";
import { buildMcpAddPayload, keyValueLines, type McpAddForm } from "./mcpAddForm";

const baseForm: McpAddForm = {
  name: "",
  protocol: "",
  command: "",
  args: "",
  url: "",
  cwd: "",
  headers: "",
  env: "",
  description: "",
  exposure: "",
};

/** The refusal reason as one string: a key or the parser text. */
function reason(error: { key?: string; text?: string } | null): string {
  if (!error) return "";
  return error.key ?? error.text ?? "";
}

describe("keyValueLines", () => {
  it("parses KEY=VALUE lines and skips blanks", () => {
    const { values, error } = keyValueLines("A=1\n\nB=two words\n");
    expect(error).toBeNull();
    expect(values).toEqual({ A: "1", B: "two words" });
  });

  it("fails the whole parse on the first bad line", () => {
    const { values, error } = keyValueLines("A=1\nbadline\n");
    expect(values).toEqual({ A: "1" });
    expect(error).toContain("badline");
  });

  it("fails on a blank key", () => {
    const { error } = keyValueLines("=value");
    expect(error).toContain("KEY part");
  });

  it("fails on a line with no separator at all", () => {
    const { error } = keyValueLines("no-separator");
    expect(error).toContain("no-separator");
  });

  it("keeps a value that itself contains the separator", () => {
    const { values, error } = keyValueLines("URL=http://a?x=1&y=2");
    expect(error).toBeNull();
    expect(values).toEqual({ URL: "http://a?x=1&y=2" });
  });

  it("supports colon lines for headers", () => {
    const { values, error } = keyValueLines("X-Test: 1", true);
    expect(error).toBeNull();
    expect(values).toEqual({ "X-Test": "1" });
  });
});

describe("buildMcpAddPayload", () => {
  it("without a protocol chosen, the name alone is refused", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "srv" });
    expect(payload).toBeNull();
    expect(reason(error)).toBe("manage.mcp.protocolRequired");
  });

  it("an empty name is refused", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "  ", command: "npx" });
    expect(payload).toBeNull();
    expect(reason(error)).toBe("manage.mcp.nameRequired");
  });

  it("stdio with an empty command is refused", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "srv", protocol: "stdio" });
    expect(payload).toBeNull();
    expect(reason(error)).toBe("manage.mcp.commandRequired");
  });

  it("http with an empty URL is refused", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "srv", protocol: "http" });
    expect(payload).toBeNull();
    expect(reason(error)).toBe("manage.mcp.urlRequired");
  });

  it("http with a non-http(s) URL is refused", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "srv", protocol: "http", url: "ftp://x" });
    expect(payload).toBeNull();
    expect(reason(error)).toBe("manage.mcp.urlFormat");
  });

  it("stdio carries only its own fields — a stray URL value is not written", () => {
    const { payload, error } = buildMcpAddPayload({
      ...baseForm, name: "srv", protocol: "stdio", command: "npx",
      url: "http://x", headers: "A: 1",
    });
    expect(error).toBeNull();
    expect(payload!.url).toBeUndefined();
    expect(payload!.headers).toBeUndefined();
    expect(payload!.command).toBe("npx");
  });

  it("defaults exposure to deferred when the field is blank", () => {
    // deferred keeps the server's tool declarations out of every system
    // prompt; direct is opt-in.
    const { payload } = buildMcpAddPayload({ ...baseForm, name: "srv", protocol: "stdio", command: "npx" });
    expect(payload!["exposure"]).toBe("deferred");
  });

  it("carries the advanced stdio fields", () => {
    const { payload } = buildMcpAddPayload({
      ...baseForm,
      name: "srv",
      protocol: "stdio",
      command: "npx",
      args: "-y  @scope/pkg",
      cwd: "D:/proj",
      env: "TOKEN=abc\nHOME=C:/x",
      description: "does things",
      exposure: "deferred",
    });
    expect(payload!["command"]).toBe("npx");
    expect(payload!["args"]).toEqual(["-y", "@scope/pkg"]);
    expect(payload!["cwd"]).toBe("D:/proj");
    expect(payload!["env"]).toEqual({ TOKEN: "abc", HOME: "C:/x" });
    expect(payload!["description"]).toBe("does things");
    expect(payload!["exposure"]).toBe("deferred");
  });

  it("carries the advanced http fields", () => {
    const { payload } = buildMcpAddPayload({
      ...baseForm,
      name: "srv",
      protocol: "http",
      url: "http://127.0.0.1:64342/sse",
      headers: "Authorization: Bearer x\nX-Test: 1",
      exposure: "hidden",
    });
    expect(payload!["url"]).toBe("http://127.0.0.1:64342/sse");
    expect(payload!["headers"]).toEqual({ Authorization: "Bearer x", "X-Test": "1" });
    expect(payload!["exposure"]).toBe("hidden");
  });

  it("an unknown exposure is refused", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "srv", protocol: "stdio", command: "npx", exposure: "banana" });
    expect(payload).toBeNull();
    expect(reason(error)).toBe("manage.mcp.badExposure");
  });

  it("a bad env line blocks the payload and names the line", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "srv", protocol: "stdio", command: "npx", env: "nonsense" });
    expect(payload).toBeNull();
    expect(reason(error)).toContain("nonsense");
  });

  it("a bad header line blocks the payload too", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "srv", protocol: "http", url: "http://x", headers: "nonsense" });
    expect(payload).toBeNull();
    expect(reason(error)).toContain("nonsense");
  });

  it("a name with spaces or dots is refused (pi's SERVER_NAME regex)", () => {
    for (const bad of ["my server", "a.b", "srv/1", "工具", "srv🎉"]) {
      const { payload, error } = buildMcpAddPayload({ ...baseForm, name: bad, protocol: "stdio", command: "npx" });
      expect(payload).toBeNull();
      expect(reason(error)).toBe("manage.mcp.nameInvalid");
    }
  });

  it("a plain [A-Za-z0-9_-]+ name is accepted", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "srv_1-x", protocol: "stdio", command: "npx" });
    expect(payload!.name).toBe("srv_1-x");
    expect(error).toBeNull();
  });

  it("a bad env line does not block an HTTP save (only its own protocol's line is parsed)", () => {
    const { payload, error } = buildMcpAddPayload({ ...baseForm, name: "srv", protocol: "http", url: "http://x", env: "nonsense" });
    expect(error).toBeNull();
    expect(payload!.url).toBe("http://x");
  });
});
