import { describe, expect, it } from "vitest";
import { resolvePlusTrigger } from "./composerPlusTrigger";

const base = {
  text: "",
  selectionStart: 0,
  selectionEnd: 0,
  key: "+",
};

describe("resolvePlusTrigger", () => {
  it("triggers at the start of an empty draft and keeps the caret at zero", () => {
    expect(resolvePlusTrigger(base)).toEqual({ text: "", caret: 0, textChanged: false });
  });

  it("triggers after spaces, tabs and newlines", () => {
    for (const text of ["hello ", "hello\t", "hello\n", "hello\r\n"]) {
      expect(resolvePlusTrigger({ ...base, text, selectionStart: text.length, selectionEnd: text.length })).toEqual({
        text,
        caret: text.length,
        textChanged: false,
      });
    }
  });

  it("does not trigger in the middle of ordinary text or after punctuation", () => {
    for (const text of ["a", "hello(", "foo-", "看"]) {
      expect(
        resolvePlusTrigger({ ...base, text, selectionStart: text.length, selectionEnd: text.length }),
      ).toBeNull();
    }
  });

  it("consumes a selection at the start or after whitespace", () => {
    expect(
      resolvePlusTrigger({
        ...base,
        text: "hello world",
        selectionStart: 6,
        selectionEnd: 11,
      }),
    ).toEqual({ text: "hello ", caret: 6, textChanged: true });

    expect(
      resolvePlusTrigger({
        ...base,
        text: "hello",
        selectionStart: 0,
        selectionEnd: 5,
      }),
    ).toEqual({ text: "", caret: 0, textChanged: true });
  });

  it("leaves a selection in the middle of a word to the normal + insertion", () => {
    expect(
      resolvePlusTrigger({
        ...base,
        text: "hello",
        selectionStart: 2,
        selectionEnd: 4,
      }),
    ).toBeNull();
  });

  it("ignores composition, modifiers, repeats, non-plus keys and an already-open menu", () => {
    const atStart = { ...base, text: " ", selectionStart: 1, selectionEnd: 1 };
    expect(resolvePlusTrigger({ ...atStart, composing: true })).toBeNull();
    expect(resolvePlusTrigger({ ...atStart, ctrlKey: true })).toBeNull();
    expect(resolvePlusTrigger({ ...atStart, metaKey: true })).toBeNull();
    expect(resolvePlusTrigger({ ...atStart, altKey: true })).toBeNull();
    expect(resolvePlusTrigger({ ...atStart, repeat: true })).toBeNull();
    expect(resolvePlusTrigger({ ...atStart, key: "=" })).toBeNull();
    expect(resolvePlusTrigger({ ...atStart, plusActive: true })).toBeNull();
  });
});
