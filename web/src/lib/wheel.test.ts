import { describe, expect, it } from "vitest";
import {
  NOTCH_MIN_PX,
  WHEEL_GAIN,
  horizontalWheelPixels,
  jcefHorizontalIsInverted,
  wheelIntent,
  wheelPixels,
} from "./wheel";

/**
 * `findScroller` / `installWheelGain` need a real layout (scrollHeight,
 * clientHeight, clamping), so they are covered in `e2e/wheel-gain.spec.ts`.
 * The conversion is the part worth pinning here: getting the mode wrong turns
 * a 3-line notch into 3 pixels.
 */
describe("wheelPixels", () => {
  it("passes pixel deltas through untouched", () => {
    expect(wheelPixels(120, 0, 756)).toBe(120);
    expect(wheelPixels(-53, 0, 756)).toBe(-53);
  });

  it("turns line deltas into pixels", () => {
    expect(wheelPixels(3, 1, 756)).toBe(48);
    expect(wheelPixels(-3, 1, 756)).toBe(-48);
  });

  it("turns page deltas into the viewport height", () => {
    expect(wheelPixels(1, 2, 756)).toBe(756);
    expect(wheelPixels(-2, 2, 400)).toBe(-800);
  });
});

describe("measured defaults", () => {
  // The real machine sends one detent as deltaY=100 and Chromium already moves
  // 100px, so the takeover must NOT lengthen the step: the defect was the
  // 190ms animation, not the distance. If this ever changes, the probe run in
  // `web/probe-wheel-scale.mjs` is the thing to re-read first.
  it("keeps the browser's 100px notch instead of inventing a new distance", () => {
    expect(WHEEL_GAIN).toBe(1);
    expect(wheelPixels(100, 0, 756) * WHEEL_GAIN).toBe(100);
  });

  it("counts a detent as ≥40px and a trackpad dribble as less", () => {
    expect(NOTCH_MIN_PX).toBe(40);
    expect(wheelPixels(100, 0, 756)).toBeGreaterThanOrEqual(NOTCH_MIN_PX);
    expect(wheelPixels(12, 0, 756)).toBeLessThan(NOTCH_MIN_PX);
    // A 3-line delta is a detent too (mode 1 normalises to 48px).
    expect(wheelPixels(3, 1, 756)).toBeGreaterThanOrEqual(NOTCH_MIN_PX);
  });
});

describe("wheelIntent", () => {
  it("routes horizontal-dominant gestures to the horizontal axis", () => {
    expect(wheelIntent(100, 0, false)).toEqual({
      axis: "x",
      delta: 100,
      horizontalChannel: true,
    });
    expect(wheelIntent(-12, 0, false)).toEqual({
      axis: "x",
      delta: -12,
      horizontalChannel: true,
    });
  });

  it("routes Shift+wheel to the horizontal axis, whether or not the browser converted it", () => {
    expect(wheelIntent(0, 100, true)).toEqual({
      axis: "x",
      delta: 100,
      horizontalChannel: false,
    });
    expect(wheelIntent(-100, 0, true)).toEqual({
      axis: "x",
      delta: -100,
      horizontalChannel: true,
    });
  });

  it("keeps a vertical-dominant gesture on the vertical axis", () => {
    expect(wheelIntent(0, 100, false)).toEqual({
      axis: "y",
      delta: 100,
      horizontalChannel: false,
    });
    expect(wheelIntent(12, 100, false)).toEqual({
      axis: "y",
      delta: 100,
      horizontalChannel: false,
    });
  });
});

describe("horizontalWheelPixels", () => {
  // Real Windows JCEF probe (web/probe-wheel-horizontal.mjs): WM_MOUSEHWHEEL
  // +120 and Shift+WM_MOUSEWHEEL +120 both arrive with deltaX=-100, which
  // scrolls the wrong way until the sign is inverted.
  it("inverts the JCEF horizontal channel on Windows", () => {
    expect(horizontalWheelPixels(100, 0, 360, "Win32", true, true)).toBe(-100);
    expect(horizontalWheelPixels(-100, 0, 360, "Win32", true, true)).toBe(100);
  });

  it("leaves native horizontal direction alone on macOS and Linux", () => {
    expect(horizontalWheelPixels(100, 0, 360, "MacIntel", true, true)).toBe(100);
    expect(horizontalWheelPixels(100, 0, 360, "Linux x86_64", true, true)).toBe(100);
  });

  it("leaves a normal Windows Chromium's native sign untouched", () => {
    // Control probe on the same machine: Chrome 156 delivers deltaX=+100,
    // wheelDeltaX=-120 for a rightward tilt and already scrolls right.
    expect(horizontalWheelPixels(100, 0, 360, "Win32", true, false)).toBe(100);
  });

  it("maps Shift+wheel's deltaY to the same horizontal direction on every platform", () => {
    expect(horizontalWheelPixels(100, 0, 360, "Win32", false)).toBe(100);
    expect(horizontalWheelPixels(100, 0, 360, "MacIntel", false)).toBe(100);
    expect(horizontalWheelPixels(-3, 1, 360, "Win32", false)).toBe(-48);
  });
});

describe("jcefHorizontalIsInverted", () => {
  // Captured shapes: JCEF 144 marks BOTH a pure tilt and Shift+wheel as
  // deltaX channel events with shiftKey=true; Chrome 156 delivers a pure
  // tilt with shiftKey=false (a real Shift+tilt also sets it, an accepted
  // ambiguity documented in wheel.ts).
  it("recognises the JCEF horizontal channel fingerprint on Windows", () => {
    expect(jcefHorizontalIsInverted({ deltaX: -100, shiftKey: true }, "Win32")).toBe(true);
    expect(jcefHorizontalIsInverted({ deltaX: 100, shiftKey: true }, "Win32")).toBe(true);
  });

  it("does not flag a normal Windows Chromium pure tilt", () => {
    expect(jcefHorizontalIsInverted({ deltaX: 100, shiftKey: false }, "Win32")).toBe(false);
    expect(jcefHorizontalIsInverted({ deltaX: -100, shiftKey: false }, "Win32")).toBe(false);
  });

  it("never flags a non-Windows platform or a zero horizontal delta", () => {
    expect(jcefHorizontalIsInverted({ deltaX: 100, shiftKey: true }, "Linux x86_64")).toBe(false);
    expect(jcefHorizontalIsInverted({ deltaX: 100, shiftKey: true }, "MacIntel")).toBe(false);
    expect(jcefHorizontalIsInverted({ deltaX: 0, shiftKey: true }, "Win32")).toBe(false);
  });
});
