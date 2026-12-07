import { describe, expect, it } from "vitest";
import { assistantGroupStarts } from "./messageMerge";
import type { ChatItem } from "../store/types";

function item(role: ChatItem["role"]): ChatItem {
  return { id: 1, role, blocks: [], done: true };
}

describe("assistantGroupStarts", () => {
  it("empty list → empty", () => {
    expect(assistantGroupStarts([])).toEqual([]);
  });

  it("three consecutive assistants → only first starts", () => {
    const items = [item("assistant"), item("assistant"), item("assistant")];
    expect(assistantGroupStarts(items)).toEqual([true, false, false]);
  });

  it("user breaks the group → next assistant starts again", () => {
    const items = [item("assistant"), item("user"), item("assistant"), item("assistant")];
    expect(assistantGroupStarts(items)).toEqual([true, false, true, false]);
  });

  it("leading user → first assistant starts", () => {
    const items = [item("user"), item("assistant"), item("assistant"), item("assistant")];
    expect(assistantGroupStarts(items)).toEqual([false, true, false, false]);
  });

  it("system is a boundary: a following assistant starts a new group", () => {
    const items = [item("assistant"), item("system"), item("assistant")];
    expect(assistantGroupStarts(items)).toEqual([true, false, true]);
  });

  it("assistant then user → group closes, no phantom start", () => {
    const items = [item("assistant"), item("assistant"), item("user"), item("assistant")];
    expect(assistantGroupStarts(items)).toEqual([true, false, false, true]);
  });
});
