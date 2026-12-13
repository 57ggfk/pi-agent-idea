// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";

/**
 * A server row's actions must address the file that defines that row
 * (2026-12-13).
 *
 * mcpRowParams.test.ts pins the params builders; this pins that the panel
 * actually calls them with the row's own scope, by mounting the real panel
 * into jsdom and clicking the real buttons (like piVersionNote.test.tsx does).
 */

const h = vi.hoisted(() => ({
  calls: [] as Array<{ method: string; params: unknown }>,
  servers: [] as Array<Record<string, unknown>>,
}));

// The panel reads i18n and the store through hooks; the store's module body
// probes the IDE's loopback server, which a unit test does not have.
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
});

/** The panel over a bridge that records every call and lists `h.servers`. */
function api(): ReturnType<typeof manageApi> {
  const bridge = {
    kind: "mock",
    request: (method: string, params?: unknown) => {
      h.calls.push({ method, params });
      if (method === "manage.mcpList") {
        return Promise.resolve({ ok: true, raw: { servers: h.servers, errors: [] } });
      }
      if (method === "manage.mcpProbe") {
        return Promise.resolve({ ok: true, state: "connected", toolCount: 1 });
      }
      return Promise.resolve({ ok: true });
    },
    onEvent() {},
  } as unknown as Bridge;
  return manageApi(bridge);
}

/** Mounts the panel and waits for the list to land. */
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

/** Clicks one button by its data-testid, inside act() so state settles. */
async function click(container: HTMLElement, testId: string): Promise<void> {
  const el = container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`no element ${testId}`);
  await act(async () => {
    el.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function lastCall(method: string): unknown {
  return h.calls.filter((c) => c.method === method).at(-1)?.params;
}

describe("a project-level row's actions address the project file", () => {
  it("Remove asks pi for --local and Test connection carries scope=project", async () => {
    h.servers = [{ name: "internal-tools", scope: "project", state: "connected", tools: ["t"], enabled: true }];
    const container = await mount();

    await click(container, "mcp-remove-internal-tools");
    expect(lastCall("manage.mcpRemove")).toEqual({ name: "internal-tools", local: true });

    await click(container, "mcp-probe-internal-tools");
    expect(lastCall("manage.mcpProbe")).toEqual({ name: "internal-tools", scope: "project" });
  });
});

describe("a user-level row's actions address the user-level file", () => {
  it("Remove passes no local and Test connection carries scope=global", async () => {
    h.servers = [{ name: "filesystem", scope: "global", state: "connected", tools: ["t"], enabled: true }];
    const container = await mount();

    await click(container, "mcp-remove-filesystem");
    expect(lastCall("manage.mcpRemove")).toEqual({ name: "filesystem" });

    await click(container, "mcp-probe-filesystem");
    expect(lastCall("manage.mcpProbe")).toEqual({ name: "filesystem", scope: "global" });
  });
});

describe("the session-level row stays read-only", () => {
  it("offers no Remove or Edit, and is probed by its endpoint", async () => {
    h.servers = [
      {
        name: "jetbrains-mcp-iu",
        scope: "session",
        readonly: true,
        state: "connected",
        enabled: true,
        url: "http://127.0.0.1:64342/stream",
        exposure: "deferred",
      },
    ];
    const container = await mount();

    expect(container.querySelector('[data-testid="mcp-readonly-jetbrains-mcp-iu"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mcp-remove-jetbrains-mcp-iu"]')).toBeNull();
    expect(container.querySelector('[data-testid="mcp-edit-jetbrains-mcp-iu"]')).toBeNull();

    await click(container, "mcp-probe-jetbrains-mcp-iu");
    expect(lastCall("manage.mcpProbe")).toEqual({ name: "jetbrains-mcp-iu", url: "http://127.0.0.1:64342/stream" });
    expect(h.calls.some((c) => c.method === "manage.mcpRemove")).toBe(false);
  });
});
