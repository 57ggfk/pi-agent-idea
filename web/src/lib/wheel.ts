/**
 * Wheel sensitivity.
 *
 * The report: "scrolling feels slower than the IDE editor right above it".
 *
 * Measured before changing anything (`web/probe-wheel-scale.mjs`, real notches
 * via WM_MOUSEWHEEL into WebStorm's JCEF panel): one detent arrives as
 * deltaY=100 and moves the transcript exactly 100px — *more* than the editor's
 * three lines (58px), so the distance is not the complaint. What is: those
 * 100px are spent on a ~190ms animation (25ms→6px, 58ms→24px, 108ms→66px),
 * so a second notch queues behind the first and the view falls behind the
 * hand. The editor moved instantly, hence "the webview is slower".
 *
 * Neither the system wheel setting nor `scroll-behavior` is reachable from
 * inside the panel, so the only lever is to take the gesture over and apply
 * the delta in one frame.
 *
 * One capture-phase listener at the document level keeps every scrollable box
 * — transcript, session list, pickers, tool output — at the same speed.
 * Boundaries stay the browser's job: when the box under the pointer cannot
 * move in the gesture's direction the event is left alone, so native chaining
 * to the next scrollable ancestor still happens (the 022 scroll-chaining
 * latch fix rides on exactly that behaviour).
 *
 * Horizontal gestures (tilt wheels, touchpads, Shift+wheel) go through the
 * same takeover. Windows JCEF delivers the horizontal channel with the
 * opposite sign from the OS (measured with `web/probe-wheel-horizontal.mjs`),
 * while a normal Windows Chromium delivers the OS direction correctly (control
 * probe, same machine). Only JCEF's event is corrected: Windows JCEF marks
 * horizontal-channel wheel events with `shiftKey=true` even when no Shift key
 * is held (AWT's horizontal-wheel bridge), whereas a normal Chromium tilt has
 * `shiftKey=false`. A plain Shift+wheel that normal Chromium still reports as
 * `deltaY` is routed sideways without ever being negated. An explicit
 * `[data-wheel-axis="x"]` strip also maps a plain
 * vertical notch sideways — arbitrary `overflow-x: auto` boxes do not,
 * otherwise code blocks and wide tables would steal the transcript's wheel.
 *
 * Opt-outs, in order of precedence:
 *  - ctrl/meta (pinch-zoom);
 *  - any open modal (`[aria-modal="true"]`): untouched — the two dialogs
 *    preventDefault their own wheel to keep the page behind them still, and a
 *    capture-phase listener would run *before* their React handler;
 *  - `[data-no-wheel-gain]`: escape hatch for a scroller that wants the raw
 *    gesture.
 */

/**
 * 1.0 — measured, not guessed (`web/probe-wheel-scale.mjs`, WebStorm/JCEF,
 * 463×916 panel): one real detent arrives as deltaY=100 and Chromium moves
 * exactly 100px, which is already ~1.7× the IDE editor's three lines (58px).
 * The distance was never the problem; the *animation* was — the same 100px
 * took 190ms to settle (25ms→6px, 58ms→24px, 108ms→66px, 191ms→100px), so a
 * second notch queued behind the first and the view fell behind the hand.
 * With the takeover the same notch lands in one frame.
 *
 * Left as a named constant because taste still gets a vote: 1.25/1.5 make each
 * notch proportionally longer (measured 150px at 1.5), which is one line to
 * change if this turns out too timid on a real desk.
 */
export const WHEEL_GAIN = 1;

/**
 * A detent is ~100px; trackpad and touch gestures arrive as a dribble of a few
 * pixels each. Those are left to the browser: their motion is continuous, so
 * the animation is doing real smoothing work rather than adding lag.
 */
export const NOTCH_MIN_PX = 40;

export type WheelAxis = "x" | "y";

export interface WheelIntent {
  axis: WheelAxis;
  delta: number;
  /** True when the event carried the gesture on `deltaX` (the horizontal
   *  channel), false when Shift+wheel arrived as `deltaY` and we mapped it
   *  sideways ourselves. */
  horizontalChannel: boolean;
}

/** CSS pixels an event of `deltaY` moves, for the three delta modes. */
export function wheelPixels(deltaY: number, deltaMode: number, pageHeight: number): number {
  if (deltaMode === 1) return deltaY * 16; // DOM_DELTA_LINE
  if (deltaMode === 2) return deltaY * pageHeight; // DOM_DELTA_PAGE
  return deltaY; // DOM_DELTA_PIXEL
}

/**
 * Which axis a wheel event means.
 *
 * Shift+wheel is horizontal even when the browser hands it over as `deltaY`:
 * taking the vertical path first would consume the notch before Chromium
 * converted it. A horizontal-dominant `deltaX` keeps its channel flag so the
 * Windows sign correction can be limited to the channel JCEF actually flips.
 */
export function wheelIntent(
  deltaX: number,
  deltaY: number,
  shiftKey: boolean,
): WheelIntent | null {
  if (shiftKey) {
    if (deltaX !== 0) return { axis: "x", delta: deltaX, horizontalChannel: true };
    if (deltaY !== 0) return { axis: "x", delta: deltaY, horizontalChannel: false };
    return null;
  }
  if (deltaX !== 0 && Math.abs(deltaX) >= Math.abs(deltaY)) {
    return { axis: "x", delta: deltaX, horizontalChannel: true };
  }
  if (deltaY !== 0) return { axis: "y", delta: deltaY, horizontalChannel: false };
  return null;
}

const isWindowsPlatform = (platform: string) => /^win/i.test(platform);

/**
 * Whether this horizontal event is the inverted shape Windows JCEF produces.
 *
 * Measured on the real machine (`web/probe-wheel-horizontal.mjs`):
 * `WM_MOUSEHWHEEL +120` (right) arrives as `deltaX=-100, shiftKey=true`, and
 * `Shift+WM_MOUSEWHEEL +120` (up) as `deltaX=+100, shiftKey=true` — both
 * opposite to the OS. A normal Windows Chromium (same input helper, same
 * machine) delivers `deltaX=+100, shiftKey=false` for the same rightward
 * tilt and already scrolls right. `shiftKey` is the one field that separates
 * the two hosts for a horizontal channel; `wheelDeltaX` is just the legacy
 * opposite-sign mirror of `deltaX` in both.
 *
 * Known ambiguity: a real Shift+horizontal-tilt in a normal Windows Chromium
 * also sets `shiftKey=true`, so it would be treated as JCEF and reversed.
 * Plain tilt/touchpad gestures and plain Shift+vertical-wheel (which normal
 * Chromium reports as `deltaY`, routed without a channel flag) are unaffected.
 */
export function jcefHorizontalIsInverted(
  event: { deltaX: number; shiftKey: boolean },
  platform: string,
): boolean {
  return isWindowsPlatform(platform) && event.deltaX !== 0 && event.shiftKey;
}

/**
 * CSS pixels a horizontal gesture moves, with the OS direction restored.
 *
 * Real Windows JCEF (web/probe-wheel-horizontal.mjs): WM_MOUSEHWHEEL +120 and
 * Shift+WM_MOUSEWHEEL +120 both arrive as `deltaX=-100`, so the browser's
 * native movement is backwards until the horizontal channel is negated.
 * Shift+wheel that still arrives as `deltaY` is already in the right
 * direction and is never flipped.
 */
export function horizontalWheelPixels(
  delta: number,
  deltaMode: number,
  pageWidth: number,
  platform: string,
  horizontalChannel: boolean,
  inverted = false,
): number {
  const px = wheelPixels(delta, deltaMode, pageWidth);
  return horizontalChannel && inverted && isWindowsPlatform(platform) ? -px : px;
}

const canScroll = (el: Element, axis: WheelAxis): el is HTMLElement => {
  if (!(el instanceof HTMLElement)) return false;
  const style = getComputedStyle(el);
  const overflow = axis === "x" ? style.overflowX : style.overflowY;
  if (overflow !== "auto" && overflow !== "scroll" && overflow !== "overlay") return false;
  return axis === "x"
    ? el.scrollWidth - el.clientWidth > 1
    : el.scrollHeight - el.clientHeight > 1;
};

const canMove = (el: HTMLElement, delta: number, axis: WheelAxis): boolean => {
  const pos = axis === "x" ? el.scrollLeft : el.scrollTop;
  const size = axis === "x" ? el.clientWidth : el.clientHeight;
  const total = axis === "x" ? el.scrollWidth : el.scrollHeight;
  const atStart = pos <= 0;
  const atEnd = pos + size >= total - 1;
  return !((delta < 0 && atStart) || (delta > 0 && atEnd));
};

/**
 * The innermost ancestor that can actually take this gesture. A box already
 * parked at the edge the gesture would move away from is *not* it: swallowing
 * the notch there is what makes a long list feel stuck.
 */
export function findScroller(
  from: Element | null,
  delta: number,
  axis: WheelAxis = "y",
): HTMLElement | null {
  let el: Element | null = from;
  while (el && el !== document.body && el !== document.documentElement) {
    if (canScroll(el, axis) && canMove(el, delta, axis)) return el;
    el = el.parentElement;
  }
  return null;
}

/** Only explicit horizontal strips opt into plain-vertical-wheel mapping. */
function findHorizontalStrip(from: Element | null): HTMLElement | null {
  let el: Element | null = from;
  while (el && el !== document.body && el !== document.documentElement) {
    if (
      el instanceof HTMLElement &&
      el.matches('[data-wheel-axis="x"]') &&
      canScroll(el, "x")
    ) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

function blockingModal(): boolean {
  return !!document.querySelector('[aria-modal="true"]');
}

/**
 * Installs the takeover once. Returns the remover — `main.tsx` keeps it so a
 * hot reload replaces the listener instead of stacking a second one (two
 * listeners means 2.25x, which is the kind of bug nobody attributes to HMR).
 */
export function installWheelGain(gain: number = WHEEL_GAIN): () => void {
  /** Is this gesture a detent (one notch) rather than a continuous dribble? */
  const isNotch = (event: WheelEvent, delta: number) =>
    event.deltaMode === 2 ||
    Math.abs(event.deltaMode === 1 ? delta * 16 : delta) >= NOTCH_MIN_PX;

  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey) return;
    const intent = wheelIntent(event.deltaX, event.deltaY, event.shiftKey);
    if (!intent) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("[data-no-wheel-gain]")) return;
    if (blockingModal()) return;

    const platform = navigator.platform ?? "";

    if (intent.axis === "x") {
      const needsSignFix =
        intent.horizontalChannel &&
        jcefHorizontalIsInverted({ deltaX: intent.delta, shiftKey: event.shiftKey }, platform);
      // In JCEF every horizontal delta is corrected, including trackpad
      // dribbles — otherwise the native inverted sign still wins. Elsewhere
      // a continuous dribble is already correct and stays native.
      if (!needsSignFix && !isNotch(event, intent.delta)) return;

      // Edge checks must use the corrected direction, or an inverted event
      // would pick the edge-locked inner box and never reach an ancestor.
      const direction = needsSignFix ? -intent.delta : intent.delta;
      const el = findScroller(target, direction, "x");
      if (!el) {
        // JCEF's raw deltaX is inverted; handing it back would bounce the
        // inner box the wrong way. findScroller already looked for an
        // ancestor that can take the gesture, so swallowing here preserves
        // chaining without the bounce.
        if (needsSignFix) event.preventDefault();
        return;
      }

      const px =
        horizontalWheelPixels(
          intent.delta,
          event.deltaMode,
          el.clientWidth,
          platform,
          intent.horizontalChannel,
          needsSignFix,
        ) * gain;
      const before = el.scrollLeft;
      el.scrollLeft = before + px;
      if (el.scrollLeft === before) {
        if (needsSignFix) event.preventDefault();
        return;
      }
      event.preventDefault();
      return;
    }

    if (!isNotch(event, intent.delta)) return;

    // A plain vertical notch over an explicit horizontal strip scrolls it
    // sideways. Only opted-in strips do this; code blocks and wide tables
    // keep the transcript's vertical wheel.
    const strip = findHorizontalStrip(target);
    if (strip) {
      const deltaPx = wheelPixels(intent.delta, event.deltaMode, strip.clientWidth) * gain;
      if (canMove(strip, deltaPx, "x")) {
        const before = strip.scrollLeft;
        strip.scrollLeft = before + deltaPx;
        if (strip.scrollLeft !== before) {
          event.preventDefault();
          return;
        }
      }
      // At the strip's edge, fall through to the vertical scroller so the
      // gesture chains instead of being swallowed.
    }

    const el = findScroller(target, intent.delta, "y");
    if (!el) return;

    const before = el.scrollTop;
    el.scrollTop = before + wheelPixels(intent.delta, event.deltaMode, el.clientHeight) * gain;
    // Clamped to the edge: hand the rest back to the browser so it can chain.
    if (el.scrollTop === before) return;
    event.preventDefault();
  };

  document.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => document.removeEventListener("wheel", onWheel, { capture: true });
}
