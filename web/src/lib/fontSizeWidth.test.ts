import { describe, expect, it } from "vitest";
import {
  CHAT_WIDTH_OPTIONS,
  DEFAULT_CHAT_WIDTH,
  DEFAULT_FONT_SIZE,
  FONT_SIZE_OPTIONS,
  clampFontSize,
  fontSizeVariables,
  isChatWidthPreference,
  isFontSizePreference,
  resolveChatWidthMax,
} from "./fontSizeWidth";

describe("font size preference", () => {
  it("exposes the required option order with medium as default", () => {
    expect(FONT_SIZE_OPTIONS.map((option) => option.value)).toEqual([
      "ide",
      "small",
      "medium",
      "large",
    ]);
    expect(DEFAULT_FONT_SIZE).toBe("medium");
  });

  it("validates only known values", () => {
    expect(isFontSizePreference("small")).toBe(true);
    expect(isFontSizePreference("ide")).toBe(true);
    expect(isFontSizePreference("huge")).toBe(false);
    expect(isFontSizePreference(null)).toBe(false);
  });

  it("clamps finite numbers and rejects invalid input", () => {
    expect(clampFontSize(13)).toBe(13);
    expect(clampFontSize(11.5)).toBe(11.5);
    expect(clampFontSize(0)).toBe(9);
    expect(clampFontSize(-4)).toBe(9);
    expect(clampFontSize(100)).toBe(24);
    expect(clampFontSize(Number.NaN)).toBe(13);
    expect(clampFontSize(Number.POSITIVE_INFINITY)).toBe(13);
    expect(clampFontSize("16")).toBe(13);
    expect(clampFontSize(undefined)).toBe(13);
  });

  it("maps each fixed tier to a single editor/UI font-size pair", () => {
    expect(fontSizeVariables("small", { editorFontSize: 18, uiFontSize: 16 })).toEqual({
      "--fs-ui": "11.5px",
      "--fs-editor": "11.5px",
    });
    expect(fontSizeVariables("medium", { editorFontSize: 18, uiFontSize: 16 })).toEqual({
      "--fs-ui": "13px",
      "--fs-editor": "13px",
    });
    expect(fontSizeVariables("large", { editorFontSize: 18, uiFontSize: 16 })).toEqual({
      "--fs-ui": "15px",
      "--fs-editor": "15px",
    });
  });

  it("follows IDE editor and UI font sizes independently", () => {
    expect(fontSizeVariables("ide", { editorFontSize: 16, uiFontSize: 13 })).toEqual({
      "--fs-ui": "13px",
      "--fs-editor": "16px",
    });
    // Invalid IDE sizes fall back to the default 13px without breaking the tier.
    expect(fontSizeVariables("ide", { editorFontSize: -5, uiFontSize: Number.NaN })).toEqual({
      "--fs-ui": "13px",
      "--fs-editor": "9px",
    });
    expect(fontSizeVariables("ide", {})).toEqual({
      "--fs-ui": "13px",
      "--fs-editor": "13px",
    });
  });
});

describe("chat width preference", () => {
  it("exposes medium / narrow / wide in order with medium as default", () => {
    expect(CHAT_WIDTH_OPTIONS.map((option) => option.value)).toEqual([
      "medium",
      "narrow",
      "wide",
    ]);
    expect(DEFAULT_CHAT_WIDTH).toBe("medium");
    expect(isChatWidthPreference("wide")).toBe(true);
    expect(isChatWidthPreference("ultra")).toBe(false);
  });

  it("maps widths onto the shared --content-max axis only", () => {
    expect(resolveChatWidthMax("medium")).toBe("900px");
    expect(resolveChatWidthMax("narrow")).toBe("720px");
    expect(resolveChatWidthMax("wide")).toBe("none");
  });
});
