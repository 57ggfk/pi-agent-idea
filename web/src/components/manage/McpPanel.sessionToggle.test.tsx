// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";

// Issue #49 / JCEF_UI_SPEC R30: the session-level `jetbrains` card offers a
// manual switch synced with the IDE master switch; manual re-enable is refused
// while the IDE's own MCP server switch is off.

const h = vi.hoisted(() => ({
  calls: [] as Array<{ method: string; params: unknown }>,
  servers: [] as Array<Record<string, unknown>>,
  masterEnabled: true,
}));

vi.mock("../../bridge", () => ({ getBridge: () => Promise.resolve({ kind: "mock", request: () => Promise.resolve({}), onEvent() {} }) }));

import McpPanel from "./McpPanel";
import { manageApi } from "../../manage";
import type { Bridge } from "../../bridge/types";
import { initI18n } from "../../i18n";

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await initI18n("en", "en");
});

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

afterEach(() => {
  for (const m of mounted) {
    act(() => m.root.unmount());
    m.container.remove();
  }
  mounted.length = 0;
  h.calls.length = 0;
  h.servers = [];
  h.masterEnabled = true;
});

function api(): ReturnType<typeof manageApi> {
  const bridge = {
    kind: "mock",
    request: (method: string, params?: unknown) => {
      h.calls.push({ method, params });
      if (method === "manage.mcpList") {
        return Promise.resolve({ ok: true, raw: { servers: h.servers, errors: [] } });
      }
      if (method === "manage.mcpSetEnabled") {
        const p = params as { enabled?: boolean };
        h.masterEnabled = p.enabled !== false;
        // Reflect the toggle in the next list response like the backend does.
        h.servers = h.servers.map((s) =>
          s.readonly === true ? { ...s, enabled: h.masterEnabled, state: h.masterEnabled ? "connected" : "disabled" } : s,
        );
        return Promise.resolve({ ok: true, scope: "session", enabled: h.masterEnabled });
      }
      return Promise.resolve({ ok: true });
    },
    onEvent() {},
  } as unknown as Bridge;
  return manageApi(bridge);
}

async function mount(): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<McpPanel api={api()} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  mounted.push({ root, container });
  return container;
}

async function click(container: HTMLElement, testId: string): Promise<void> {
  const el = container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`no element ${testId}`);
  await act(async () => {
    el.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const lastMcpSet = () =>
  h.calls.filter((c) => c.method === "manage.mcpSetEnabled").at(-1)?.params;

describe("the session-level card switch (R30 / Issue #49)", () => {
  it("toggles via scope=session and stays visible when off so it can be re-enabled", async () => {
    h.servers = [
      { name: "jetbrains", scope: "session", readonly: true, state: "connected", enabled: true, ideAvailable: true, url: "http://127.0.0.1:64542/stream" },
    ];
    const container = await mount();
    const sw = container.querySelector('[data-testid="mcp-toggle-jetbrains"]') as HTMLButtonElement;
    expect(sw).not.toBeNull();
    expect(sw.getAttribute("aria-checked")).toBe("true");

    await click(container, "mcp-toggle-jetbrains");
    expect(lastMcpSet()).toEqual({ name: "jetbrains", scope: "session", enabled: false });

    // Row stays on screen with the off switch, ready to be turned back on.
    const offSwitch = container.querySelector('[data-testid="mcp-toggle-jetbrains"]') as HTMLButtonElement;
    expect(offSwitch).not.toBeNull();
    expect(offSwitch.getAttribute("aria-checked")).toBe("false");
    expect(offSwitch.disabled).toBe(false);

    await click(container, "mcp-toggle-jetbrains");
    expect(lastMcpSet()).toEqual({ name: "jetbrains", scope: "session", enabled: true });
  });

  it("locks manual turn-on when the IDE's own MCP server is off", async () => {
    h.servers = [
      { name: "jetbrains", scope: "session", readonly: true, state: "disabled", enabled: false, ideAvailable: false, url: "", hint: "settings.jetbrainsMcp.notDetected" },
    ];
    const container = await mount();
    const sw = container.querySelector('[data-testid="mcp-toggle-jetbrains"]') as HTMLButtonElement;
    expect(sw).not.toBeNull();
    expect(sw.disabled).toBe(true);
    expect(container.textContent).toContain("IDE's MCP server is switched off");

    await click(container, "mcp-toggle-jetbrains");
    expect(lastMcpSet()).toBeUndefined();
  });

  it("same-frame rapid clicks fire only one toggle and session toggle never re-runs mcpList (R31)", async () => {
    h.servers = [
      { name: "jetbrains", scope: "session", readonly: true, state: "connected", enabled: true, ideAvailable: true, url: "http://127.0.0.1:64542/stream" },
    ];
    const container = await mount();
    const listCallsAfterMount = h.calls.filter((c) => c.method === "manage.mcpList").length;
    const sw = container.querySelector('[data-testid="mcp-toggle-jetbrains"]') as HTMLButtonElement;

    // Fire a burst synchronously before React can re-render `disabled`.
    await act(async () => {
      for (let i = 0; i < 10; i++) sw.click();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    const setCalls = h.calls.filter((c) => c.method === "manage.mcpSetEnabled");
    expect(setCalls.length).toBe(1);
    // Still just the initial mcpList — zero extra `pi mcp list` spawns from toggling.
    expect(h.calls.filter((c) => c.method === "manage.mcpList").length).toBe(listCallsAfterMount);
  });

  it("locks Test connection and Tools when the IDE MCP server is off", async () => {
    h.servers = [
      { name: "jetbrains", scope: "session", readonly: true, state: "unavailable", enabled: true, ideAvailable: false, url: "http://127.0.0.1:64542/stream", hint: "settings.jetbrainsMcp.notDetected" },
    ];
    const container = await mount();
    const probe = container.querySelector('[data-testid="mcp-probe-jetbrains"]') as HTMLButtonElement;
    const tools = container.querySelector('[data-testid="mcp-tools-jetbrains"]') as HTMLButtonElement;
    const sw = container.querySelector('[data-testid="mcp-toggle-jetbrains"]') as HTMLButtonElement;
    expect(sw.disabled).toBe(true);
    expect(probe.disabled).toBe(true);
    expect(tools.disabled).toBe(true);
    await click(container, "mcp-probe-jetbrains");
    expect(h.calls.some((c) => c.method === "manage.mcpProbe")).toBe(false);
  });
});
