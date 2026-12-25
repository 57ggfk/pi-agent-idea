import { describe, expect, test } from "vitest";
import { ComposerUndoStack, isComposerUndoShortcut } from "./composerUndo";

describe("isComposerUndoShortcut", () => {
  const event = (init: Partial<KeyboardEvent> = {}) =>
    ({
      key: "z",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: false,
      ...init,
    }) as KeyboardEvent;

  test("matches Ctrl+Z and Cmd+Z only without modifiers or composition", () => {
    expect(isComposerUndoShortcut(event())).toBe(true);
    expect(isComposerUndoShortcut(event({ key: "Z", ctrlKey: false, metaKey: true }))).toBe(true);
    expect(isComposerUndoShortcut(event({ shiftKey: true }))).toBe(false);
    expect(isComposerUndoShortcut(event({ altKey: true }))).toBe(false);
    expect(isComposerUndoShortcut(event({ isComposing: true }))).toBe(false);
    expect(isComposerUndoShortcut(event({ key: "y" }))).toBe(false);
  });
});

describe("ComposerUndoStack", () => {
  test("pops the latest pre-write value with its selection", () => {
    const stack = new ComposerUndoStack();
    stack.push({ text: "alpha", selectionStart: 2, selectionEnd: 5 });
    stack.push({ text: "alpha[token]", selectionStart: 12, selectionEnd: 12 });
    expect(stack.pop()).toEqual({ value: "alpha[token]", selectionStart: 12, selectionEnd: 12 });
    expect(stack.pop()).toEqual({ value: "alpha", selectionStart: 2, selectionEnd: 5 });
    expect(stack.pop()).toBeNull();
  });

  test("ignores repeated snapshots of the same value", () => {
    const stack = new ComposerUndoStack();
    stack.push({ text: "same", selectionStart: 0, selectionEnd: 0 });
    stack.push({ text: "same", selectionStart: 4, selectionEnd: 4 });
    expect(stack.size).toBe(1);
  });

  test("clear drops all entries", () => {
    const stack = new ComposerUndoStack();
    stack.push({ text: "draft", selectionStart: 0, selectionEnd: 0 });
    stack.clear();
    expect(stack.pop()).toBeNull();
  });

  test("caps the history at the configured limit", () => {
    const stack = new ComposerUndoStack();
    for (let index = 0; index < 150; index++) {
      stack.push({ text: `v${index}`, selectionStart: 0, selectionEnd: 0 });
    }
    expect(stack.size).toBe(100);
    expect(stack.pop()?.value).toBe("v149");
  });
});
