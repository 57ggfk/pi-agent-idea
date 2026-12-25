import { describe, expect, it } from "vitest";
import {
  CONTEXT_LIMITS,
  formatContextBlocks,
  toContextBlocks,
  type ContextBlock,
} from "./types";
import { usePiStore } from "./store";

function block(overrides: Partial<ContextBlock> = {}): ContextBlock {
  return {
    id: "ctx-1",
    kind: "terminal",
    source: "Terminal — build",
    content: "FAIL: expected 1",
    truncated: false,
    ...overrides,
  };
}

describe("Issue #40 context block contract", () => {
  it("parses only valid blocks and caps oversized content", () => {
    const parsed = toContextBlocks([
      { id: "a", kind: "terminal", source: "T", content: "line 1", truncated: false, itemCount: 1 },
      { id: "b", kind: "unknown", source: "T", content: "ignored" },
      { id: "c", kind: "problems", source: "P", content: "", truncated: false },
      { id: "d", kind: "terminal", source: "T", content: "x".repeat(CONTEXT_LIMITS.terminalMaxChars + 500) },
    ]);
    expect(parsed.map((b) => b.id)).toEqual(["a", "d"]);
    expect(parsed[1].truncated).toBe(true);
    expect(parsed[1].content.length).toBeLessThanOrEqual(CONTEXT_LIMITS.terminalMaxChars);
    expect(parsed[1].note).toBeTruthy();
  });

  it("formats context with source, kind and truncation note", () => {
    const text = formatContextBlocks([
      block({ kind: "problems", source: "src/Main.kt", content: "- [ERROR] bad (src/Main.kt:3:1, id=X)", truncated: true, note: "truncated" }),
    ]);
    expect(text).toContain("problems");
    expect(text).toContain("src/Main.kt");
    expect(text).toContain("[ERROR] bad");
    expect(text).toContain("truncated");
  });

  it("appends context without overwriting draft or auto-sending", async () => {
    usePiStore.setState({ contextBlocks: [], pendingPrompt: null, tab: "manage" });
    usePiStore.getState().addContextBlocks([block()]);
    // IDE context never touches pendingPrompt; the user's draft belongs to Composer.
    expect(usePiStore.getState().pendingPrompt).toBeNull();
    expect(usePiStore.getState().tab).toBe("chat");
    expect(usePiStore.getState().contextBlocks).toHaveLength(1);
    usePiStore.getState().addContextBlocks([block({ id: "ctx-2", source: "Run: app" })]);
    expect(usePiStore.getState().contextBlocks.map((b) => b.id)).toEqual(["ctx-1", "ctx-2"]);
    usePiStore.getState().removeContextBlock("ctx-1");
    expect(usePiStore.getState().contextBlocks.map((b) => b.id)).toEqual(["ctx-2"]);
  });
});
