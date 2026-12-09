// Connection-test banner states (spec 20261209-110300 US4).
//
// The repository has no DOM test environment, so the classification logic is
// a pure function (tested directly) and the banner's three-state rendering is
// pinned through renderToStaticMarkup, the same way PromptsPanel.test.tsx
// pins its element trees.

import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { i18n, initI18n } from "../i18n";
import { describeProbeResult, normalizeKind } from "./mcpProbe";
import type { McpProbeResult } from "../manage";

// i18next types keys as a literal union; the test keys are runtime strings,
// so widen the signature once here instead of at every call site.
const t = (i18n.t as (key: string, options?: Record<string, unknown>) => string).bind(i18n);

beforeAll(async () => {
  await initI18n("en", "en");
});

describe("normalizeKind", () => {
  it("keeps the five known failure classes", () => {
    for (const k of ["timeout", "auth", "format", "spawn", "protocol"]) {
      expect(normalizeKind(k)).toBe(k);
    }
  });

  it("folds absent/unknown into unknown so the switch is total", () => {
    expect(normalizeKind(undefined)).toBe("unknown");
    expect(normalizeKind("bogus")).toBe("unknown");
    expect(normalizeKind("")).toBe("unknown");
  });
});

describe("describeProbeResult", () => {
  it("success carries the tool count and duration", () => {
    const line = describeProbeResult({
      ok: true,
      state: "connected",
      toolCount: 59,
      durationMs: 63,
    } as McpProbeResult);
    expect(line.ok).toBe(true);
    expect(line.kind).toBe("ok");
    expect(line.params.count).toBe(59);
    expect(line.params.ms).toBe(63);
  });

  it("timeout keeps the wait and the raw detail", () => {
    const line = describeProbeResult({
      ok: false,
      state: "error",
      errorKind: "timeout",
      durationMs: 15000,
      error: "connect timed out after 15000ms",
    } as McpProbeResult);
    expect(line.kind).toBe("timeout");
    expect(line.params.detail).toContain("timed out");
  });

  it("auth maps to its own banner", () => {
    const line = describeProbeResult({
      ok: false,
      state: "error",
      errorKind: "auth",
      error: "requires authentication",
    } as McpProbeResult);
    expect(line.kind).toBe("auth");
  });

  it("format maps to its own banner", () => {
    const line = describeProbeResult({
      ok: false,
      state: "error",
      errorKind: "format",
      error: "Invalid MCP tools/list result",
    } as McpProbeResult);
    expect(line.kind).toBe("format");
  });
});

describe("banner translation", () => {
  it("the three required failure states are distinct, human-readable lines", () => {
    const timeout = t("manage.mcp.probe.timeout", { ms: 15000, detail: "x" });
    const auth = t("manage.mcp.probe.auth", { detail: "x" });
    const format = t("manage.mcp.probe.format", { detail: "x" });
    expect(timeout).not.toBe(auth);
    expect(auth).not.toBe(format);
    expect(timeout).toContain("15000");
    expect(auth).toContain("Authentication");
    expect(format).toContain("valid MCP result");
  });

  it("success shows count and ms in one line", () => {
    const ok = t("manage.mcp.probe.ok", { count: 59, ms: 63 });
    expect(ok).toContain("59");
    expect(ok).toContain("63ms");
  });
});

describe("banner element", () => {
  it("success renders with a data-probe-kind of ok", () => {
    const line = describeProbeResult({ ok: true, toolCount: 11, durationMs: 42 } as McpProbeResult);
    const html = renderToStaticMarkup(
      <div
        className={`outcome-banner ${line.ok ? "outcome-ok" : "outcome-fail"}`}
        data-testid="mcp-probe-result"
        data-probe-kind={line.kind}
      >
        {t(line.textKey, line.params)}
      </div>,
    );
    expect(html).toContain('data-probe-kind="ok"');
    expect(html).toContain("11");
    expect(html).toContain("42ms");
  });

  it("timeout renders the failure banner and the wait", () => {
    const line = describeProbeResult({
      ok: false,
      errorKind: "timeout",
      durationMs: 15000,
      error: "connect timed out",
    } as McpProbeResult);
    const html = renderToStaticMarkup(
      <div className={`outcome-banner ${line.ok ? "outcome-ok" : "outcome-fail"}`} data-probe-kind={line.kind}>
        {t(line.textKey, line.params)}
      </div>,
    );
    expect(html).toContain("outcome-fail");
    expect(html).toContain("15000");
  });
});
