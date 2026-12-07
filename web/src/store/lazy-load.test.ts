import { describe, expect, it, vi } from "vitest";

/**
 * 插件实例懒加载 (specs/20261207-124556-plugin-lazy-load).
 *
 * 打开插件实例不该等 pi 冷启动才出界面。现状：init() 把 ready:true 放在
 * get_state / models / commands / stats 全部答完之后——而这些 RPC 正是
 * Kotlin 侧按需拉起 pi 进程的入口，于是首屏被 pi 冷启动阻塞。
 *
 * 这里断言**顺序**：ready 必须在「发出第一个依赖 pi 的读」之前就翻真；
 * 而 pi 依赖的数据（模型表等）最终仍要补齐（最终一致，不丢）。
 *
 * One init() per module: the store keeps an initStarted guard, so the two
 * facts are asserted from the SAME boot — the handlers are planted before it.
 */

const h = vi.hoisted(() => {
  const state = {
    calls: [] as Array<{ method: string }>,
    rpc: new Map<string, (cmd: Record<string, unknown>) => unknown>(),
    piHandler: null as ((name: string, data: unknown) => void) | null,
  };
  const bridge = {
    kind: "mock" as const,
    request<T>(method: string, params?: unknown): Promise<T> {
      state.calls.push({ method });
      if (method === "rpc.request") {
        const cmd = ((params as { command?: Record<string, unknown> })?.command ?? {}) as Record<string, unknown>;
        const handler = state.rpc.get(String(cmd["type"]));
        return Promise.resolve({ success: true, data: handler ? handler(cmd) : {} } as T);
      }
      return Promise.resolve({} as T);
    },
    onEvent(handler: (name: string, data: unknown) => void) {
      state.piHandler = handler;
    },
  };
  return { state, bridge };
});

vi.mock("../bridge", () => ({ getBridge: () => Promise.resolve(h.bridge) }));

import { usePiStore } from "./store";

describe("lazy load: init() is usable before pi answers (spec plugin-lazy-load)", () => {
  it("flips ready before the first pi RPC, then fills the catalog (FR-1/FR-4)", async () => {
    let readyAtFirstPiRpc: boolean | null = null;
    h.state.rpc.set("get_state", () => {
      // The first pi-dependent read: snapshot what the UI would render now.
      readyAtFirstPiRpc = usePiStore.getState().ready;
      return { model: { id: "m", provider: "mock" } };
    });
    h.state.rpc.set("get_available_models", () => ({
      models: [{ id: "m1", provider: "mock", name: "Mock" }],
    }));

    await usePiStore.getState().init();

    // FR-1: ready flipped before init() asked pi for anything — otherwise the
    // whole panel is gated on pi's cold start.
    expect(readyAtFirstPiRpc).toBe(true);
    expect(usePiStore.getState().ready).toBe(true);
    // FR-4: the pi-dependent data still lands once pi answers.
    expect(usePiStore.getState().models.length).toBe(1);
  });
});
