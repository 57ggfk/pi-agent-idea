import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Call = { method: string; params: Record<string, unknown>; at: number };

const h = vi.hoisted(() => {
  const state = {
    calls: [] as Call[],
    rpc: new Map<string, (cmd: Record<string, unknown>) => unknown>(),
    methods: new Map<string, (params: unknown) => unknown>(),
    piHandler: null as ((name: string, data: unknown) => void) | null,
  };
  const bridge = {
    kind: "mock" as const,
    request<T>(method: string, params?: unknown): Promise<T> {
      state.calls.push({ method, params: (params ?? {}) as Record<string, unknown>, at: Date.now() });
      if (method === "rpc.request") {
        const cmd = ((params as { command?: Record<string, unknown> })?.command ?? {}) as Record<
          string,
          unknown
        >;
        const handler = state.rpc.get(String(cmd["type"]));
        if (!handler) return Promise.resolve({ success: true, data: {} } as T);
        try {
          return Promise.resolve({ success: true, data: handler(cmd) } as T);
        } catch (e) {
          return Promise.resolve({ success: false, error: (e as Error).message } as T);
        }
      }
      const handler = state.methods.get(method);
      return Promise.resolve((handler ? handler(params) : {}) as T);
    },
    onEvent(handler: (name: string, data: unknown) => void) {
      state.piHandler = handler;
    },
  };
  return { state, bridge };
});

vi.mock("../bridge", () => ({ getBridge: () => Promise.resolve(h.bridge) }));

import { usePiStore } from "./store";

const publishCalls = () =>
  h.state.calls
    .filter((call) => call.method === "status.publish")
    .map((call) => call.params);

const runningState = () => ({
  ready: true,
  piStatus: "running" as const,
  model: { id: "deepseek-chat", name: "DeepSeek Chat", provider: "deepseek" },
  autoCompaction: true,
  autoRetry: true,
  approvalMode: "ask" as const,
  settingsError: null,
});

describe("status.publish snapshot contract (Issue #36)", () => {
  beforeAll(async () => {
    h.state.rpc.set("get_state", () => ({
      model: { id: "deepseek-chat", name: "DeepSeek Chat", provider: "deepseek" },
      autoCompactionEnabled: true,
    }));
    h.state.methods.set("approval.getPolicy", () => ({ mode: "ask", allow: [] }));
    h.state.methods.set("config.getPrefs", () => ({ autoRetry: true }));
    await usePiStore.getState().init();
  });

  beforeEach(() => {
    h.state.calls.length = 0;
    h.state.rpc.clear();
    h.state.methods.clear();
    usePiStore.setState(runningState());
  });

  it("publishes model and options for a running connection", () => {
    expect(publishCalls().at(-1)).toEqual({
      model: { id: "deepseek-chat", name: "DeepSeek Chat", provider: "deepseek" },
      autoCompaction: true,
      autoRetry: true,
      approvalMode: "ask",
    });
  });

  it("republishes after option and model changes", async () => {
    h.state.rpc.set("set_auto_compaction", () => ({}));
    h.state.rpc.set("set_auto_retry", () => ({}));
    h.state.rpc.set("set_model", () => ({
      id: "new-model",
      name: "New Model",
      provider: "new-provider",
      apiKey: "sk-secret",
    }));
    h.state.methods.set("approval.setPolicy", () => ({ ok: true }));
    h.state.methods.set("config.setPrefs", () => ({ ok: true }));

    await usePiStore.getState().setAutoCompaction(false);
    expect(publishCalls().at(-1)).toMatchObject({ autoCompaction: false });

    await usePiStore.getState().setAutoRetry(false);
    expect(publishCalls().at(-1)).toMatchObject({ autoRetry: false });

    await usePiStore.getState().setApprovalMode("yolo");
    expect(publishCalls().at(-1)).toMatchObject({ approvalMode: "yolo" });

    await usePiStore.getState().setModel("new-provider", "new-model");
    const latest = publishCalls().at(-1) as Record<string, unknown>;
    expect(latest.model).toEqual({
      id: "new-model",
      name: "New Model",
      provider: "new-provider",
    });
    expect(JSON.stringify(latest)).not.toContain("secret");
    expect(JSON.stringify(latest)).not.toContain("apiKey");
  });

  it("publishes the reverted value after a failed switch", async () => {
    h.state.methods.set("approval.setPolicy", () => Promise.reject(new Error("denied")));
    await usePiStore.getState().setApprovalMode("yolo");
    expect(usePiStore.getState().approvalMode).toBe("ask");
    expect(publishCalls().at(-1)).toMatchObject({ approvalMode: "ask" });
  });

  it("clears transient model and auto-compaction when pi exits", () => {
    h.state.piHandler?.("pi-state", { status: "exited", message: "boom" });
    expect(publishCalls().at(-1)).toEqual({
      model: null,
      autoCompaction: null,
      autoRetry: true,
      approvalMode: "ask",
    });
  });
});
