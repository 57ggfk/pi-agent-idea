// Tool-catalog schema mapping (spec 20261209-110300 US5).
//
// The repository has no DOM test environment, so the mapping is a pure
// function (tested directly) and the catalog's deferred-hint rendering is
// pinned through renderToStaticMarkup, the same way mcpProbe.test.tsx does it.

import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { i18n, initI18n } from "../i18n";
import { schemaToParams, SCHEMA_TRUNCATE_BYTES } from "./mcpTools";
import { McpToolCatalog } from "../components/manage/McpToolCatalog";
import type { McpToolsResult } from "../manage";

const t = (i18n.t as (key: string, options?: Record<string, unknown>) => string).bind(i18n);

beforeAll(async () => {
  await initI18n("en", "en");
});

describe("schemaToParams", () => {
  it("an empty schema yields no params and no truncation", () => {
    expect(schemaToParams({})).toEqual({ params: [], truncated: false });
    expect(schemaToParams(null)).toEqual({ params: [], truncated: false });
    expect(schemaToParams(undefined)).toEqual({ params: [], truncated: false });
  });

  it("required marks the named param", () => {
    const { params } = schemaToParams({
      type: "object",
      properties: { a: { type: "string" }, b: { type: "integer" } },
      required: ["a"],
    });
    expect(params.find((p) => p.name === "a")?.required).toBe(true);
    expect(params.find((p) => p.name === "b")?.required).toBe(false);
  });

  it("anyOf unions collapse to one labeled row", () => {
    const { params } = schemaToParams({
      type: "object",
      properties: { v: { anyOf: [{ type: "string" }, { type: "number" }] } },
      required: ["v"],
    });
    expect(params[0].type).toBe("string | number");
  });

  it("nested objects give children", () => {
    const { params } = schemaToParams({
      type: "object",
      properties: {
        loc: {
          type: "object",
          properties: { line: { type: "integer" }, file: { type: "string" } },
          required: ["line"],
        },
      },
    });
    const loc = params[0];
    expect(loc.type).toBe("object");
    expect(loc.children?.length).toBe(2);
    expect(loc.children?.find((c) => c.name === "line")?.required).toBe(true);
    expect(loc.children?.find((c) => c.name === "file")?.required).toBe(false);
  });

  it("a schema above the byte cap reports truncated", () => {
    const big = {
      type: "object",
      properties: { blob: { type: "string", description: "x".repeat(SCHEMA_TRUNCATE_BYTES + 100) } },
    };
    const { truncated, params } = schemaToParams(big);
    expect(truncated).toBe(true);
    expect(params).toEqual([]);
  });
});

describe("McpToolCatalog rendering", () => {
  const result: McpToolsResult = {
    ok: true,
    state: "connected",
    exposure: "deferred",
    durationMs: 37,
    tools: [
      { name: "search_files", description: "Search by glob", inputSchema: { type: "object", properties: { pattern: { type: "string" } }, required: ["pattern"] } },
    ],
  };

  it("shows the deferred hint when exposure is deferred", () => {
    const html = renderToStaticMarkup(<McpToolCatalog result={result} t={t} />);
    expect(html).toContain("mcp-tools-deferred-hint");
    expect(html).toContain("tool_search");
  });

  it("starts collapsed: the summary names the count and the tool NAMES, no descriptions", () => {
    // The audit finding: an open catalog pushed the panel to 1113% of the
    // viewport. Collapsed by default, the catalog is one summary row plus a
    // scannable line of tool names (20261210 feedback #3).
    const html = renderToStaticMarkup(<McpToolCatalog result={result} t={t} />);
    expect(html).toContain("mcp-tool-catalog-summary");
    expect(html).toContain("mcp-tool-catalog-toggle");
    expect(html).toContain("mcp-tool-names-collapsed");
    expect(html).toContain("mcp-tool-name-search_files");
    expect(html).toContain("search_files");
    // Descriptions and params tables only appear once expanded.
    expect(html).not.toContain("mcp-tool-row");
    expect(html).not.toContain("Search by glob");
    expect(html).not.toContain("mcp-tool-expand-search_files");
    expect(html).not.toContain("mcp-tool-param-table");
  });

  it("hides the hint for direct exposure", () => {
    const direct = { ...result, exposure: "direct" };
    const html = renderToStaticMarkup(<McpToolCatalog result={direct} t={t} />);
    expect(html).not.toContain("mcp-tools-deferred-hint");
  });

  it("a failed catalog names the reason instead of rendering nothing (US5-3)", () => {
    const failed = { ok: false, errorKind: "spawn", error: "spawn npx ENOENT" } as McpToolsResult;
    const html = renderToStaticMarkup(<McpToolCatalog result={failed} t={t} />);
    expect(html).toContain("mcp-tools-failed");
    expect(html).toContain('data-probe-kind="spawn"');
    expect(html).toContain("command");
    expect(html).toContain("spawn npx ENOENT");
  });

  it("no result at all renders nothing", () => {
    expect(renderToStaticMarkup(<McpToolCatalog result={null} t={t} />)).toBe("");
  });

  it("empty tool list explains itself instead of a blank table", () => {
    const empty = { ...result, tools: [] };
    const html = renderToStaticMarkup(<McpToolCatalog result={empty} t={t} />);
    expect(html).toContain("mcp-tools-empty");
  });
});
