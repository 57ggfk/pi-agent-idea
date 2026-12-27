import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyItem } from "./types";

type Call = { method: string; params: Record<string, unknown> };

const h = vi.hoisted(() => {
  const state = {
    calls: [] as Call[],
    methods: new Map<string, (params: unknown) => unknown | Promise<unknown>>(),
    piHandler: null as ((name: string, data: unknown) => void) | null,
  };
  const bridge = {
    kind: "mock" as const,
    request<T>(method: string, params?: unknown): Promise<T> {
      state.calls.push({ method, params: (params ?? {}) as Record<string, unknown> });
      if (method === "rpc.request") {
        return Promise.resolve({ success: true, data: {} } as T);
      }
      const handler = state.methods.get(method);
      return Promise.resolve(handler ? (handler(params) as T) : ({} as T));
    },
    onEvent(handler: (name: string, data: unknown) => void) {
      state.piHandler = handler;
    },
  };
  return { state, bridge };
});

vi.mock("../bridge", () => ({ getBridge: () => Promise.resolve(h.bridge) }));

import { usePiStore } from "./store";
import { setLanguage } from "../i18n";

async function boot() {
  h.state.calls.length = 0;
  h.state.methods.clear();
  h.state.methods.set("suggestion.generate", () => ({ error: "no credentials" }));
  await usePiStore.getState().init();
  usePiStore.setState({
    piStatus: "running",
    isStreaming: false,
    aborted: false,
    approvals: [],
    composerSuggestion: null,
    // A normal, non-empty session: a suggestion is meaningful only after
    // there is something to continue from. An empty new session must not
    // show one (user feedback 2026-12-27).
    items: [emptyItem("user", [{ kind: "text", text: "hello from the previous turn", done: true }])],
  });
  h.state.calls.length = 0;
  await setLanguage("en");
}

const emit = (name: string, data: unknown) => {
  expect(h.state.piHandler).toBeTruthy();
  h.state.piHandler!(name, data);
};

describe("composer suggestions: trigger, fallback, hide", () => {
  beforeEach(async () => {
    await boot();
  });

  it("shows a local suggestion after agent_settled and calls the model bridge once", async () => {
    emit("pi", { type: "agent_settled", aborted: false });
    const s = usePiStore.getState().composerSuggestion;
    expect(s).toBeTruthy();
    expect(s!.source).toBe("local");
    expect(s!.text.length).toBeGreaterThan(0);
    await vi.waitFor(() => {
      expect(h.state.calls.some((c) => c.method === "suggestion.generate")).toBe(true);
    });
  });

  it("does not suggest in an empty new session", () => {
    usePiStore.setState({ items: [] });
    emit("pi", { type: "agent_settled", aborted: false });
    expect(usePiStore.getState().composerSuggestion).toBeNull();
    expect(h.state.calls.some((c) => c.method === "suggestion.generate")).toBe(false);
  });

  it("replaces the local suggestion with a model suggestion when available", async () => {
    h.state.methods.set("suggestion.generate", () => ({ suggestion: "Add a regression test for this fix" }));
    emit("pi", { type: "agent_settled", aborted: false });
    await vi.waitFor(() => {
      expect(usePiStore.getState().composerSuggestion?.text).toBe("Add a regression test for this fix");
    });
    expect(usePiStore.getState().composerSuggestion?.source).toBe("model");
  });

  it("silently keeps the local suggestion when model generation fails or times out", async () => {
    h.state.methods.set("suggestion.generate", () => Promise.reject(new Error("timeout")));
    emit("pi", { type: "agent_settled", aborted: false });
    const before = usePiStore.getState().composerSuggestion?.text;
    await new Promise((r) => setTimeout(r, 30));
    expect(usePiStore.getState().composerSuggestion?.text).toBe(before);
    expect(usePiStore.getState().composerSuggestion?.source).toBe("local");
  });

  it("does not generate while streaming without waiting for the user", () => {
    usePiStore.setState({ isStreaming: true, approvals: [] });
    emit("pi", { type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "hi" } });
    expect(usePiStore.getState().composerSuggestion).toBeNull();
    expect(h.state.calls.some((c) => c.method === "suggestion.generate")).toBe(false);
  });

  it("hides the suggestion when a new streaming run starts", () => {
    emit("pi", { type: "agent_settled", aborted: false });
    expect(usePiStore.getState().composerSuggestion).toBeTruthy();
    emit("pi", { type: "agent_start" });
    expect(usePiStore.getState().composerSuggestion).toBeNull();
  });

  it("triggers on a pending approval while waiting for the user", () => {
    emit("pi", {
      type: "extension_ui_request",
      id: "ap-1",
      method: "confirm",
      title: "Allow bash",
      message: "run npm test?",
    });
    expect(usePiStore.getState().composerSuggestion?.text).toBeTruthy();
  });

  it("triggers on an error message and classifies the local fallback", () => {
    emit("pi", { type: "agent_settled", aborted: false });
    usePiStore.setState({ composerSuggestion: null, items: [emptyItem("system", [{ kind: "text", text: "⚠ timeout: etimedout", done: true }])] });
    usePiStore.getState().items[0].isError = true;
    emit("pi", { type: "agent_settled", aborted: false });
    const text = usePiStore.getState().composerSuggestion?.text ?? "";
    expect(text).toMatch(/timeout|重试/i);
  });

  it("invalidates a stale in-flight model result after hide", async () => {
    let resolve!: (v: unknown) => void;
    h.state.methods.set("suggestion.generate", () => new Promise((r) => { resolve = r; }));
    emit("pi", { type: "agent_settled", aborted: false });
    usePiStore.getState().hideSuggestion();
    resolve({ suggestion: "late model answer" });
    await new Promise((r) => setTimeout(r, 30));
    expect(usePiStore.getState().composerSuggestion).toBeNull();
  });
});
