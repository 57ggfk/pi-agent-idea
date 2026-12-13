// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";

/**
 * The "the disk holds another pi version" notice is rendered in two places —
 * the diagnostics panel's environment card and the status bar's version chip.
 * Both read the same store facts, and both must word the notice by the
 * *direction* the disk moved: restarting pi is an upgrade when the disk is
 * newer and a downgrade when it is older, and the old wording said "restart
 * pi to use it" for both.
 *
 * Rendered into jsdom with createRoot (like Markdown.latexFence.test.tsx):
 * these components read a zustand store, and a server render reads the
 * store's initial state, so a `setState` before the render would never be
 * seen.
 */

const h = vi.hoisted(() => ({
  bridge: {
    kind: "mock" as const,
    request: () => Promise.resolve({}),
    onEvent() {},
  },
}));

// The store imports getBridge from ../bridge, whose module body probes the
// IDE's loopback server; a unit test has no such server.
vi.mock("../bridge", () => ({ getBridge: () => Promise.resolve(h.bridge) }));

import StatusBar from "./StatusBar";
import DiagnosticsPanel from "./manage/DiagnosticsPanel";
import { usePiStore } from "../store/store";
import { i18n, initI18n } from "../i18n";
import type { Bridge } from "../bridge/types";
import type { manageApi } from "../manage";

beforeAll(async () => {
  // React 18 only flushes act() synchronously when the environment says so;
  // without this flag every render logs "not configured to support act(...)".
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await initI18n("en", "en");
});

const api = {
  environment: () => Promise.resolve(null),
  envUpdate: () => Promise.resolve({ ok: false }),
} as unknown as ReturnType<typeof manageApi>;
const bridge = h.bridge as unknown as Bridge;

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

afterEach(() => {
  for (const m of mounted) {
    act(() => m.root.unmount());
    m.container.remove();
  }
  mounted.length = 0;
});

/**
 * Mounts a component and lets its effects settle inside act().
 *
 * The diagnostics panel reads the environment on entry, so its state update
 * lands a microtask later — an act() that does not await would leave it
 * outside the batch and React would warn about it.
 */
async function mount(node: React.ReactElement): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(node);
    // A macrotask boundary flushes every pending microtask: the panel's
    // environment read is a promise chain that resolves over several ticks,
    // and a state update outside act() makes React warn.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  mounted.push({ root, container });
  return container;
}

/**
 * Puts the two version facts into the store.
 *
 * Inside act() because an earlier tree in the same test is still mounted:
 * a bare setState would re-render it outside act() and React warns.
 */
async function versions(running: string, disk: string): Promise<void> {
  await act(async () => {
    usePiStore.setState({ piVersion: running, piDiskVersion: disk });
  });
}

/** Renders the status bar with the given versions and returns the chip title. */
async function statusBarTitle(running: string, disk: string): Promise<string> {
  await versions(running, disk);
  const el = (await mount(<StatusBar />)).querySelector('[data-testid="status-version"]');
  expect(el, "the status bar renders no version chip").not.toBeNull();
  return el!.getAttribute("title") ?? "";
}

/** Renders the diagnostics panel and returns the disk note's text. */
async function diagnosticsNote(running: string, disk: string): Promise<string> {
  await versions(running, disk);
  const el = (await mount(<DiagnosticsPanel api={api} bridge={bridge} />)).querySelector(
    '[data-testid="env-disk-note"]',
  );
  expect(el, "the diagnostics panel shows no disk note").not.toBeNull();
  return el!.textContent ?? "";
}

describe("the disk-version notice follows the direction (status bar)", () => {
  beforeEach(async () => versions("", ""));

  it("says the disk is newer when it moved ahead of the running pi", async () => {
    expect(await statusBarTitle("1.7.0", "1.8.0")).toBe(
      i18n.t("status.diskVersionUpgrade", { version: "1.8.0", running: "1.7.0" }),
    );
  });

  it("says restarting will downgrade when the disk is older", async () => {
    expect(await statusBarTitle("1.7.0", "1.6.0")).toBe(
      i18n.t("status.diskVersionDowngrade", { version: "1.6.0", running: "1.7.0" }),
    );
  });

  it("never shows the same wording for an upgrade and a downgrade", async () => {
    const upgrade = await statusBarTitle("1.7.0", "1.8.0");
    const downgrade = await statusBarTitle("1.7.0", "1.6.0");
    expect(downgrade).not.toBe(upgrade);
    expect(downgrade).toMatch(/downgrade/i);
  });

  it("keeps the neutral wording when the direction cannot be told", async () => {
    expect(await statusBarTitle("1.4.0-mock", "1.5.0-mock")).toBe(
      i18n.t("status.diskVersionTitle", { version: "1.5.0-mock", running: "1.4.0-mock" }),
    );
  });

  it("still shows the split version chip for a downgrade — it is not hidden", async () => {
    await versions("1.7.0", "1.6.0");
    const chip = (await mount(<StatusBar />)).querySelector('[data-testid="status-version"]');
    expect(chip!.className).toContain("status-version-split");
    expect(chip!.textContent).toContain("1.7.0");
    expect(chip!.textContent).toContain("1.6.0");
  });
});

describe("the disk-version notice follows the direction (diagnostics panel)", () => {
  beforeEach(async () => versions("", ""));

  it("says the disk is newer when it moved ahead of the running pi", async () => {
    expect(await diagnosticsNote("1.7.0", "1.8.0")).toBe(
      i18n.t("status.diskVersionUpgrade", { version: "1.8.0", running: "1.7.0" }),
    );
  });

  it("says restarting will downgrade when the disk is older", async () => {
    expect(await diagnosticsNote("1.7.0", "1.6.0")).toBe(
      i18n.t("status.diskVersionDowngrade", { version: "1.6.0", running: "1.7.0" }),
    );
  });

  it("never shows the same wording for an upgrade and a downgrade", async () => {
    const upgrade = await diagnosticsNote("1.7.0", "1.8.0");
    const downgrade = await diagnosticsNote("1.7.0", "1.6.0");
    expect(downgrade).not.toBe(upgrade);
    expect(downgrade).toMatch(/downgrade/i);
  });

  it("keeps the neutral wording when the direction cannot be told", async () => {
    expect(await diagnosticsNote("1.4.0-mock", "1.5.0-mock")).toBe(
      i18n.t("status.diskVersionTitle", { version: "1.5.0-mock", running: "1.4.0-mock" }),
    );
  });

  it("shows no note when the two versions agree", async () => {
    await versions("1.7.0", "1.7.0");
    const note = (await mount(<DiagnosticsPanel api={api} bridge={bridge} />)).querySelector(
      '[data-testid="env-disk-note"]',
    );
    expect(note).toBeNull();
  });
});

describe("the two places tell the same story", () => {
  beforeEach(async () => versions("", ""));

  it.each([
    ["1.7.0", "1.8.0"],
    ["1.7.0", "1.6.0"],
    ["1.4.0-mock", "1.5.0-mock"],
  ])("running %s / disk %s renders one wording in both places", async (running, disk) => {
    expect(await statusBarTitle(running, disk)).toBe(await diagnosticsNote(running, disk));
  });
});
