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

/** Sets a controlled input/select's value the way React expects. */
async function fill(container: HTMLElement, testId: string, value: string): Promise<void> {
  const el = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`no element ${testId}`);
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  await act(async () => {
    setter?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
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

describe("the add form refuses a name that already exists", () => {
  it("writes nothing and points at Edit instead of replacing the entry", async () => {
    // `pi mcp add` replaces the whole entry, so a duplicate name would drop
    // the stored OAuth credentials, the enabled state, `timeout` and
    // `toolExposure` behind a success banner.
    h.servers = [{ name: "docs", scope: "global", state: "connected", tools: ["t"], enabled: true }];
    const container = await mount();

    await click(container, "mcp-add-toggle");
    await fill(container, "mcp-add-protocol", "stdio");
    await fill(container, "mcp-add-name", "docs");
    await fill(container, "mcp-add-command", "uvx");
    await click(container, "mcp-add-submit");

    expect(h.calls.some((c) => c.method === "manage.mcpAdd")).toBe(false);
    const banner = container.querySelector('[data-testid="outcome-banner"]');
    expect(banner?.textContent ?? "").toContain("already exists");
    // The form stays open with what was typed.
    expect(container.querySelector('[data-testid="mcp-add-form"]')).not.toBeNull();
  });

  it("a project row of the same name does not block it, and a session row says pick another name", async () => {
    h.servers = [
      { name: "internal-tools", scope: "project", state: "connected", tools: ["t"], enabled: true },
      { name: "jetbrains", scope: "session", readonly: true, state: "connected", enabled: true, url: "http://127.0.0.1:64342/stream" },
    ];
    const container = await mount();

    // The project row lives in another file: adding the user-level server
    // overwrites nothing, and that row's Edit refuses, so blocking would be a
    // dead end.
    await click(container, "mcp-add-toggle");
    await fill(container, "mcp-add-protocol", "stdio");
    await fill(container, "mcp-add-name", "internal-tools");
    await fill(container, "mcp-add-command", "uvx");
    await click(container, "mcp-add-submit");
    expect(lastCall("manage.mcpAdd")).toMatchObject({ name: "internal-tools" });
    // A successful add closes the form; open it again for the next name.
    expect(container.querySelector('[data-testid="mcp-add-form"]')).toBeNull();

    // The session row has no Edit to offer, so the wording must not promise one.
    await click(container, "mcp-add-toggle");
    await fill(container, "mcp-add-protocol", "stdio");
    await fill(container, "mcp-add-name", "jetbrains");
    await fill(container, "mcp-add-command", "uvx");
    const addsBefore = h.calls.filter((c) => c.method === "manage.mcpAdd").length;
    await click(container, "mcp-add-submit");

    expect(h.calls.filter((c) => c.method === "manage.mcpAdd").length).toBe(addsBefore);
    const banner = container.querySelector('[data-testid="outcome-banner"]');
    expect(banner?.textContent ?? "").toContain("pick another name");
    expect(banner?.textContent ?? "").not.toContain("Edit");
  });

  it("a free name is still added", async () => {
    h.servers = [{ name: "docs", scope: "global", state: "connected", tools: ["t"], enabled: true }];
    const container = await mount();

    await click(container, "mcp-add-toggle");
    await fill(container, "mcp-add-protocol", "stdio");
    await fill(container, "mcp-add-name", "tools");
    await fill(container, "mcp-add-command", "uvx");
    await click(container, "mcp-add-submit");

    expect(lastCall("manage.mcpAdd")).toMatchObject({ name: "tools", command: "uvx" });
  });
});

describe("the automatic connection is announced in the panel", () => {
  it("says the IDE's tools were connected without the user ticking anything", async () => {
    h.servers = [
      {
        name: "jetbrains",
        scope: "session",
        readonly: true,
        state: "connected",
        auto: true,
        enabled: true,
        url: "http://127.0.0.1:64342/stream",
        exposure: "deferred",
      },
    ];
    const container = await mount();

    const banner = container.querySelector('[data-testid="mcp-auto-state"]');
    expect(banner).not.toBeNull();
    expect(banner?.getAttribute("data-state")).toBe("connected");
    // It must name the manual off switch, or the user has no way to stop it.
    expect(banner?.textContent ?? "").toContain("master switch");
    // A live row has nothing missing, so no hint sentence rides along.
    expect(container.querySelector('[data-testid="mcp-auto-hint"]')).toBeNull();
  });

  it("explains a port that is not known yet instead of failing silently", async () => {
    h.servers = [
      {
        name: "jetbrains",
        scope: "session",
        readonly: true,
        state: "pending",
        enabled: true,
        url: "",
        exposure: "deferred",
        hint: "settings.jetbrainsMcp.enabledPortUnknown",
      },
    ];
    const container = await mount();

    const banner = container.querySelector('[data-testid="mcp-auto-state"]');
    expect(banner?.getAttribute("data-state")).toBe("pending");
    const hint = container.querySelector('[data-testid="mcp-auto-hint"]');
    expect(hint).not.toBeNull();
    // The backend's own settings key must never reach the screen.
    expect(hint?.textContent ?? "").not.toContain("settings.jetbrainsMcp");
    expect(hint?.textContent ?? "").toContain("port");
  });

  it("an IDE whose MCP server is off reads as paused, not as waiting for a session", async () => {
    h.servers = [
      {
        name: "jetbrains",
        scope: "session",
        readonly: true,
        state: "unavailable",
        enabled: true,
        url: "http://127.0.0.1:64342/stream",
        exposure: "deferred",
        error: "MCP is off in this IDE",
        hint: "settings.jetbrainsMcp.notDetected",
      },
    ];
    const container = await mount();

    // The row must not claim it is merely waiting for a pi session: the IDE's
    // own server is off, and that is what the user has to fix.
    const row = container.querySelector('[data-testid="mcp-server-row"]');
    expect(row?.textContent ?? "").toContain("paused");
    expect(row?.textContent ?? "").not.toContain("no pi session has registered");
  });

  it("shows no automatic-connection banner when this IDE registers nothing", async () => {
    // The master switch is off: no session row at all, so nothing to announce.
    h.servers = [{ name: "filesystem", scope: "global", state: "connected", tools: ["t"], enabled: true }];
    const container = await mount();

    expect(container.querySelector('[data-testid="mcp-auto-state"]')).toBeNull();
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
