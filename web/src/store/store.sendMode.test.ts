// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

let storeModule: typeof import("./store");
let usePiStore: typeof import("./store").usePiStore;

async function loadFreshStore() {
  vi.resetModules();
  storeModule = await import("./store");
  usePiStore = storeModule.usePiStore;
}

const commands = (type: string): Array<Record<string, unknown>> =>
  h.state.calls
    .filter((c) => c.method === "rpc.request")
    .map((c) => c.params["command"] as Record<string, unknown>)
    .filter((c) => c["type"] === type);

const methodCalls = (method: string): Array<Record<string, unknown>> =>
  h.state.calls.filter((c) => c.method === method).map((c) => c.params);

const blocksText = (blocks: Array<{ kind: string; text?: string }>): string =>
  blocks.map((block) => block.text ?? "").join("");

const userTexts = (): string[] =>
  usePiStore
    .getState()
    .items.filter((item) => item.role === "user")
    .map((item) => blocksText(item.blocks));

const errorTexts = (): string[] =>
  usePiStore
    .getState()
    .items.filter((item) => item.isError)
    .map((item) => blocksText(item.blocks));

function piEvent(name: string, data: unknown) {
  h.state.piHandler?.(name, data);
}

describe("issue #39 — streaming send mode", () => {
  beforeEach(async () => {
    h.state.calls.length = 0;
    h.state.rpc.clear();
    h.state.methods.clear();
    h.state.piHandler = null;
    localStorage.clear();
    await loadFreshStore();
    await usePiStore.getState().init();
    usePiStore.setState({
      items: [],
      piStatus: "running",
      isStreaming: false,
      aborted: false,
      sendMode: "steer",
      queue: { items: [], paused: false, pauseReason: null, drift: false },
      queueDiscardConfirm: null,
      editing: null,
      pendingPrompt: null,
      pendingSwitch: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("idle send always goes straight to prompt regardless of the remembered mode", async () => {
    usePiStore.setState({ sendMode: "immediate" });
    await usePiStore.getState().send("hello", "steer");
    expect(commands("prompt")).toHaveLength(1);
    expect(commands("abort")).toHaveLength(0);
    expect(methodCalls("queue.enqueue")).toHaveLength(0);
    expect(usePiStore.getState().sendMode).toBe("immediate");
  });

  it("defaults to steer, persists a streaming choice, and migrates legacy auto to steer", async () => {
    expect(usePiStore.getState().sendMode).toBe("steer");

    await usePiStore.getState().setSendMode("followUp");
    expect(usePiStore.getState().sendMode).toBe("followUp");
    expect(methodCalls("config.setPrefs")).toContainEqual({ sendMode: "followUp" });
  });

  it("reads the persisted preference on a fresh load and migrates legacy auto to steer", async () => {
    localStorage.setItem("pi-agent.send-mode", "followUp");
    await loadFreshStore();
    expect(usePiStore.getState().sendMode).toBe("followUp");
    h.state.methods.set("config.getPrefs", () => ({ sendMode: "auto" }));
    await loadFreshStore();
    await usePiStore.getState().init();
    expect(usePiStore.getState().sendMode).toBe("steer");
    expect(localStorage.getItem("pi-agent.send-mode")).toBe("steer");
  });

  it("streaming steer is the default and does not abort", async () => {
    h.state.methods.set("queue.enqueue", () => ({ ok: true, id: "q-1" }));
    usePiStore.setState({ isStreaming: true });
    await usePiStore.getState().send("steer me", usePiStore.getState().sendMode);
    expect(methodCalls("queue.enqueue")).toHaveLength(1);
    expect(methodCalls("queue.enqueue")[0]["mode"]).toBe("steer");
    expect(commands("abort")).toHaveLength(0);
    expect(commands("prompt")).toHaveLength(0);
  });

  it("immediate aborts, waits for session idle, then prompts (not enqueue)", async () => {
    usePiStore.setState({ isStreaming: true });
    const sends: string[] = [];
    h.state.rpc.set("abort", () => {
      sends.push("abort");
      return { success: true };
    });
    h.state.rpc.set("prompt", (cmd) => {
      sends.push(`prompt:${String(cmd["message"])}`);
      return { success: true };
    });

    const pending = usePiStore.getState().send("fresh turn", "immediate");
    await Promise.resolve();
    expect(sends).toEqual(["abort"]);
    expect(methodCalls("queue.enqueue")).toHaveLength(0);

    piEvent("pi", { type: "agent_settled", aborted: true });
    await pending;
    expect(sends).toEqual(["abort", "prompt:fresh turn"]);
    expect(userTexts()).toContain("fresh turn");
    expect(errorTexts()).toEqual([]);
  });

  it("keeps a paused queue with pauseReason=aborted after immediate", async () => {
    usePiStore.setState({
      isStreaming: true,
      queue: {
        items: [
          {
            id: "q-1",
            mode: "followUp",
            text: "parked",
            images: [],
            status: "queued",
            createdAt: 1,
          },
        ],
        paused: false,
        pauseReason: null,
        drift: false,
      },
    });
    h.state.methods.set("queue.get", () => ({
      items: [
        {
          id: "q-1",
          mode: "followUp",
          text: "parked",
          images: [],
          status: "queued",
          createdAt: 1,
        },
      ],
      paused: true,
      pauseReason: "aborted",
      drift: false,
    }));

    const pending = usePiStore.getState().send("fresh turn", "immediate");
    await Promise.resolve();
    piEvent("pi", { type: "agent_settled", aborted: true });
    await pending;

    expect(usePiStore.getState().queue.paused).toBe(true);
    expect(usePiStore.getState().queue.pauseReason).toBe("aborted");
    expect(usePiStore.getState().queue.items.map((i) => i.text)).toEqual(["parked"]);
  });

  it("an abort failure reports an error and never sends prompt", async () => {
    usePiStore.setState({ isStreaming: true });
    h.state.rpc.set("abort", () => {
      throw new Error("abort refused");
    });
    await usePiStore.getState().send("fresh turn", "immediate");
    expect(commands("prompt")).toHaveLength(0);
    expect(methodCalls("queue.enqueue")).toHaveLength(0);
    expect(errorTexts().some((s) => s.includes("abort refused"))).toBe(true);
  });

  it("a failed prompt after abort surfaces the error without retrying or queueing", async () => {
    usePiStore.setState({ isStreaming: true });
    h.state.rpc.set("prompt", () => {
      throw new Error("model endpoint unavailable");
    });
    const pending = usePiStore.getState().send("fresh turn", "immediate");
    await Promise.resolve();
    piEvent("pi", { type: "agent_settled", aborted: true });
    await pending;
    expect(commands("prompt")).toHaveLength(1);
    expect(methodCalls("queue.enqueue")).toHaveLength(0);
    expect(errorTexts().some((s) => s.includes("model endpoint unavailable"))).toBe(true);
  });

  it("rapid consecutive clicks send only the newest message once", async () => {
    usePiStore.setState({ isStreaming: true });
    const first = usePiStore.getState().send("first", "immediate");
    const second = usePiStore.getState().send("second", "immediate");
    piEvent("pi", { type: "agent_settled", aborted: true });
    await Promise.all([first, second]);
    expect(commands("prompt").map((c) => c["message"])).toEqual(["second"]);
    expect(commands("abort")).toHaveLength(2);
    expect(methodCalls("queue.enqueue")).toHaveLength(0);
  });

  it("a session switch while waiting for idle cancels the pending prompt", async () => {
    usePiStore.setState({ isStreaming: true });
    const pending = usePiStore.getState().send("old session", "immediate");
    await Promise.resolve();
    usePiStore.getState().cancelPendingImmediate();
    piEvent("pi", { type: "agent_settled", aborted: true });
    await pending;
    expect(commands("prompt")).toHaveLength(0);
    expect(methodCalls("queue.enqueue")).toHaveLength(0);
  });
});
