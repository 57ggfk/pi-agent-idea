// Protocol → field mapping (spec 20261209-110300 US2), tested as pure functions:
// the repository has no DOM test environment, so "stdio hides url" is asserted
// rather than eyeballed after a redesign.

import { describe, expect, it } from "vitest";
import {
  PROTOCOL_HTTP,
  PROTOCOL_STDIO,
  isFieldRequired,
  isFieldVisible,
  protocolLabelKey,
  transportFields,
} from "./mcpProtocol";

describe("isFieldVisible", () => {
  it("stdio shows command, args, env, cwd and hides url, headers", () => {
    expect(isFieldVisible(PROTOCOL_STDIO, "command")).toBe(true);
    expect(isFieldVisible(PROTOCOL_STDIO, "args")).toBe(true);
    expect(isFieldVisible(PROTOCOL_STDIO, "env")).toBe(true);
    expect(isFieldVisible(PROTOCOL_STDIO, "cwd")).toBe(true);
    expect(isFieldVisible(PROTOCOL_STDIO, "url")).toBe(false);
    expect(isFieldVisible(PROTOCOL_STDIO, "headers")).toBe(false);
  });

  it("http shows url, headers and hides command, args, env, cwd", () => {
    expect(isFieldVisible(PROTOCOL_HTTP, "url")).toBe(true);
    expect(isFieldVisible(PROTOCOL_HTTP, "headers")).toBe(true);
    expect(isFieldVisible(PROTOCOL_HTTP, "command")).toBe(false);
    expect(isFieldVisible(PROTOCOL_HTTP, "args")).toBe(false);
    expect(isFieldVisible(PROTOCOL_HTTP, "env")).toBe(false);
    expect(isFieldVisible(PROTOCOL_HTTP, "cwd")).toBe(false);
  });

  it("protocol-independent fields are always visible", () => {
    for (const field of ["name", "description", "exposure"]) {
      expect(isFieldVisible(PROTOCOL_STDIO, field)).toBe(true);
      expect(isFieldVisible(PROTOCOL_HTTP, field)).toBe(true);
      expect(isFieldVisible("", field)).toBe(true);
    }
  });

  it("no protocol chosen hides every transport field", () => {
    for (const field of ["command", "url", "args", "env", "cwd", "headers"]) {
      expect(isFieldVisible("", field)).toBe(false);
    }
  });
});

describe("isFieldRequired", () => {
  it("command is required only under stdio, url only under http", () => {
    expect(isFieldRequired(PROTOCOL_STDIO, "command")).toBe(true);
    expect(isFieldRequired(PROTOCOL_STDIO, "args")).toBe(false);
    expect(isFieldRequired(PROTOCOL_HTTP, "url")).toBe(true);
    expect(isFieldRequired(PROTOCOL_HTTP, "headers")).toBe(false);
  });

  it("the name is required under every protocol", () => {
    expect(isFieldRequired(PROTOCOL_STDIO, "name")).toBe(true);
    expect(isFieldRequired(PROTOCOL_HTTP, "name")).toBe(true);
  });
});

describe("transportFields", () => {
  it("lists one protocol's transport fields in form order", () => {
    expect(transportFields(PROTOCOL_STDIO)).toEqual(["command", "args", "env", "cwd"]);
    expect(transportFields(PROTOCOL_HTTP)).toEqual(["url", "headers"]);
  });
});

describe("protocolLabelKey", () => {
  it("maps ids to locale keys with a placeholder for the unselected", () => {
    expect(protocolLabelKey(PROTOCOL_STDIO)).toBe("manage.mcp.protocol.stdio");
    expect(protocolLabelKey(PROTOCOL_HTTP)).toBe("manage.mcp.protocol.http");
    expect(protocolLabelKey("")).toBe("manage.mcp.protocol.pick");
  });
});
