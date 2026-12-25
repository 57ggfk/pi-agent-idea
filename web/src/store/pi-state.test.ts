import { beforeEach, describe, expect, it, vi } from "vitest";

// store.ts guards every access with `typeof localStorage === "undefined"`, so
// under vitest's node environment the dismissal would silently be a no-op. A
// tiny in-memory stub makes the persistence path real (and testable) here.
class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
}

if (typeof globalThis.localStorage === "undefined") {
  (globalThis as unknown as { localStorage: unknown }).localStorage = new MemoryStorage();
}

/**
 * 051: pi 的进程状态由桥接以 `pi-state` 事件推给前端。两件事在这里落地：
 *
 * 1. 退出横幅的标题要用 pi 自己的错误行（`cause`），而不是壳话
 *    「pi process closed stdout (exit code 1)」——真机：cmfc-fis 的
 *    `Unknown provider "ds"` 原本被折在「查看详情」里，用户得展开才知道
 *    该做什么。
 * 2. provider 被删时插件会改用默认模型启动，并把这件事告诉用户
 *    （`notice`）——原来只有一条红色退出横幅，用户既不知道发生了什么，
 *    也无法自救（点「重启」会拿同一份陈旧偏好再失败一次）。
 *
 * 缺陷 1（临时提示 + 切到默认模型）在这里锁定两条新行为：用户关掉一条通知后
 * 它不再重复弹（同一条 fallback 不因重启复现）；默认模型真正落到会话的
 * 当前模型上，而不只是进程临时借用。
 */

const h = vi.hoisted(() => {
  const state = {
    /** Registered by init(); tests dispatch bridge events through it. */
    piHandler: null as ((name: string, data: unknown) => void) | null,
  };
  const bridge = {
    kind: "mock" as const,
    request: () => Promise.resolve({}),
    onEvent(handler: (name: string, data: unknown) => void) {
      state.piHandler = handler;
    },
  };
  return { state, bridge };
});

vi.mock("../bridge", () => ({ getBridge: () => Promise.resolve(h.bridge) }));

import { usePiStore } from "./store";

function emit(data: Record<string, unknown>): void {
  h.state.piHandler?.("pi-state", data);
}

describe("pi-state: exit cause and stale-model notice", () => {
  beforeEach(async () => {
    localStorage.clear();
    // The store is a module singleton; reset the dismissal so one test's
    // dismissal does not leak into the next (the pi-state handler reads it).
    usePiStore.setState({ dismissedNotice: null, piNotice: null });
    await usePiStore.getState().init();
  });

  it("shows pi's own error line instead of the shell message", () => {
    emit({
      status: "exited",
      message: "pi process closed stdout (exit code 1)",
      cause: 'Unknown provider "ds". Use --list-models to see available providers/models.',
      stderr: 'Error: Unknown provider "ds".',
    });

    const s = usePiStore.getState();
    expect(s.piStatus).toBe("exited");
    expect(s.exitMessage).toContain('Unknown provider "ds"');
    expect(s.exitMessage).not.toContain("pi process closed stdout");
  });

  it("carries the stale-model notice to the panel", () => {
    emit({
      status: "running",
      version: "1.6.0",
      notice: { kind: "staleModel", provider: "ds", model: "deepseek-flash" },
    });

    expect(usePiStore.getState().piNotice).toEqual({
      kind: "staleModel",
      provider: "ds",
      model: "deepseek-flash",
    });
  });

  it("clears the notice when a later state carries none", () => {
    emit({ status: "running", version: "1.6.0", notice: { kind: "staleModel", provider: "ds", model: "m" } });
    expect(usePiStore.getState().piNotice).not.toBeNull();

    emit({ status: "running", version: "1.6.0" });
    expect(usePiStore.getState().piNotice).toBeNull();
  });

  it("has no notice before pi reports anything", () => {
    expect(usePiStore.getState().piNotice).toBeNull();
  });

  // -- defect 1: the notice is temporary (dismissible), and the fallback is
  // the session's model, not a silent override. ------------------------------

  it("stays dismissed after the user closes it, across a restart reporting the same fallback", () => {
    emit({ status: "running", notice: { kind: "staleModel", provider: "ds", model: "deepseek-flash" } });
    expect(usePiStore.getState().piNotice).not.toBeNull();

    usePiStore.getState().dismissPiNotice();
    expect(usePiStore.getState().piNotice).toBeNull();

    // A pi restart that reports the SAME fallback must not re-surface it.
    emit({ status: "running", notice: { kind: "staleModel", provider: "ds", model: "deepseek-flash" } });
    expect(usePiStore.getState().piNotice).toBeNull();
  });

  it("surfaces a genuinely different fallback even after dismissing one", () => {
    emit({ status: "running", notice: { kind: "staleModel", provider: "ds", model: "deepseek-flash" } });
    usePiStore.getState().dismissPiNotice();

    emit({ status: "running", notice: { kind: "staleModel", provider: "openrouter", model: "free" } });
    expect(usePiStore.getState().piNotice).toEqual({
      kind: "staleModel",
      provider: "openrouter",
      model: "free",
    });
  });

  it("survives a page reload via localStorage", () => {
    emit({ status: "running", notice: { kind: "staleModel", provider: "ds", model: "deepseek-flash" } });
    usePiStore.getState().dismissPiNotice();

    const stored = JSON.parse(localStorage.getItem("pi-agent.stale-model-notice-dismissed") ?? "null");
    expect(stored).toEqual({ kind: "staleModel", provider: "ds", model: "deepseek-flash" });

    // A fresh store (the reload) reads the dismissal back and stays down.
    emit({ status: "running", notice: { kind: "staleModel", provider: "ds", model: "deepseek-flash" } });
    expect(usePiStore.getState().piNotice).toBeNull();
  });

  it("reconciles the session model to the default pi started on after a fallback", async () => {
    // The store still holds the dead provider/model from before the restart.
    usePiStore.setState({ model: { id: "deepseek-flash", provider: "ds" } });

    const get_state = vi.fn(() =>
      Promise.resolve({ success: true, data: { model: { id: "glm-4", provider: "zai" } } }),
    );
    const origRequest = h.bridge.request;
    h.bridge.request = ((_name: unknown, payload: unknown) =>
      (payload as { command?: { type?: string } })?.command?.type === "get_state"
        ? get_state()
        : Promise.resolve({})) as typeof h.bridge.request;

    emit({
      status: "running",
      notice: { kind: "staleModel", provider: "ds", model: "deepseek-flash" },
    });
    // reconcileFallbackModel is fire-and-forget; flush the microtask queue.
    await Promise.resolve();
    await Promise.resolve();

    expect(usePiStore.getState().model).toEqual({ id: "glm-4", provider: "zai" });
    h.bridge.request = origRequest;
  });

  // -- defect 2: instance gone (pi exited) must be consistent across the whole
  // chain — no title write, no send, no stale title on restart. --------------

  const dispatchPi = (event: Record<string, unknown>) => h.state.piHandler?.("pi", event);

  it("clears the title state when pi exits (no stale title on restart)", () => {
    usePiStore.setState({
      sessionName: "old title",
      manualTitle: true,
      autoTitled: true,
      llmTitled: true,
    });

    emit({ status: "exited", message: "pi installation removed" });

    const s = usePiStore.getState();
    expect(s.piStatus).toBe("exited");
    expect(s.sessionName).toBeUndefined();
    expect(s.manualTitle).toBe(false);
    expect(s.autoTitled).toBe(false);
    expect(s.llmTitled).toBe(false);
  });

  it("does not title from a message_end when pi is not running", () => {
    usePiStore.setState({ piStatus: "exited", sessionName: undefined, autoTitled: false, items: [] });
    // A stale/replayed transcript ending in a user turn must not name anything.
    dispatchPi({ type: "message_end", message: { role: "user", content: "stale question" } });
    expect(usePiStore.getState().autoTitled).toBe(false);
    expect(usePiStore.getState().sessionName).toBeUndefined();
  });

  it("does not title from a message_end before pi ever started (notStarted)", () => {
    usePiStore.setState({ piStatus: "notStarted", sessionName: undefined, autoTitled: false, items: [] });
    dispatchPi({ type: "message_end", message: { role: "user", content: "early" } });
    expect(usePiStore.getState().autoTitled).toBe(false);
  });

  it("does not send a message when pi is not running (no rpc, visible failure)", async () => {
    usePiStore.setState({ piStatus: "exited", items: [] });
    await usePiStore.getState().send("hello", "steer");
    const items = usePiStore.getState().items;
    // The failure is visible (defect 2: "报已退出却还能干活" must not happen).
    expect(items.length).toBeGreaterThan(0);
    expect(items.at(-1)?.isError).toBe(true);
  });

  it("titles normally when pi is running (guard does not break the live path)", () => {
    usePiStore.setState({ piStatus: "running", sessionName: undefined, autoTitled: false, items: [] });
    // A live user turn while running still reaches maybeAutoTitle; the RPC is
    // best-effort here (mock returns {}), but the flag must flip.
    dispatchPi({ type: "message_end", message: { role: "user", content: "live question" } });
    expect(usePiStore.getState().autoTitled).toBe(true);
  });
});
