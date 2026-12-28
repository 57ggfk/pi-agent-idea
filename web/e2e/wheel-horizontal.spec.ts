import { expect, test, type Locator, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

/**
 * Issue #33 — horizontal wheel direction and the manage tab strip.
 *
 * Windows JCEF delivers WM_MOUSEHWHEEL / Shift+wheel with the opposite
 * deltaX sign from the OS (measured with web/probe-wheel-horizontal.mjs);
 * a normal Windows Chromium delivers the OS sign (control probe, same
 * machine). Playwright's CDP wheel cannot reproduce JCEF's `shiftKey=true` on
 * a plain horizontal tilt (the AWT horizontal-wheel bridge sets it), so the
 * tests override navigator.platform and dispatch the exact measured event
 * shapes deterministically on every CI OS.
 * The real-machine probe remains the final JCEF check.
 */

async function usePlatform(page: Page, platform: string) {
  await page.addInitScript((value) => {
    Object.defineProperty(navigator, "platform", { get: () => value });
  }, platform);
}

type WheelShape = {
  deltaX: number;
  deltaY: number;
  shiftKey: boolean;
};

async function dispatchWheel(el: Locator, shape: WheelShape) {
  await el.evaluate((node, s) => {
    const event = new WheelEvent("wheel", {
      deltaX: s.deltaX,
      deltaY: s.deltaY,
      shiftKey: s.shiftKey,
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(event);
  }, shape);
}

async function center(el: Locator) {
  const box = await el.boundingBox();
  if (!box) throw new Error("element has no box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function openManageTabs(page: Page) {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("tab-manage").click();
  await expect(page.locator(".manage-tabs")).toBeVisible();
  const metrics = await page.locator(".manage-tabs").evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
  const point = await center(page.locator(".manage-tabs"));
  await page.mouse.move(point.x, point.y);
  return point;
}

const tabsLeft = (page: Page) =>
  page.locator(".manage-tabs").evaluate((el) => Math.round(el.scrollLeft));

async function parkTabs(page: Page, value: number) {
  await page.locator(".manage-tabs").evaluate((el, v) => {
    el.scrollLeft = v;
  }, value);
}

async function sendMarkdown(page: Page, knob: "longline" | "csv-wide") {
  await gotoWithRunningPi(page, `/?md=${knob}&pistate=1`);
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("composer-input").fill("show me the data");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/, { timeout: 20_000 });
  await expect(page.getByTestId("status-dot")).not.toHaveClass(/busy/, { timeout: 45_000 });
}

test("manage tabs map a plain wheel notch to horizontal scrolling", async ({ page }) => {
  await openManageTabs(page);
  await parkTabs(page, 100);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => tabsLeft(page)).toBe(200);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => tabsLeft(page)).toBe(100);
});

test("manage tabs map small plain wheel deltas to horizontal scrolling (R35)", async ({ page }) => {
  await openManageTabs(page);
  await parkTabs(page, 100);
  await page.mouse.wheel(0, 25);
  await expect.poll(() => tabsLeft(page), { timeout: 2_000 }).toBe(125);
  await page.mouse.wheel(0, -25);
  await expect.poll(() => tabsLeft(page), { timeout: 2_000 }).toBe(100);
});

test("the manage tab scrollbar can be dragged in both directions (R35)", async ({ page }) => {
  await openManageTabs(page);
  const strip = page.locator(".manage-tabs");
  const track = await strip.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const bottom = box.bottom - parseFloat(getComputedStyle(el).borderBottomWidth);
    const top = box.top + el.clientTop + el.clientHeight;
    return { left: box.left, right: box.right, top, bottom, thumbWidth: el.clientWidth ** 2 / el.scrollWidth };
  });
  expect(track.bottom - track.top).toBeGreaterThan(0);
  const x = track.left + track.thumbWidth / 2;
  const y = (track.top + track.bottom) / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(track.right - 2, y, { steps: 10 });
  await page.mouse.up();

  const end = await strip.evaluate((el) => el.scrollWidth - el.clientWidth);
  await expect.poll(() => tabsLeft(page)).toBe(end);
  const lastTab = await strip.locator(".tab").last().boundingBox();
  expect(lastTab!.x + lastTab!.width).toBeLessThanOrEqual(track.right);

  await page.mouse.move(track.right - track.thumbWidth / 2, y);
  await page.mouse.down();
  await page.mouse.move(track.left + 2, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => tabsLeft(page)).toBe(0);
});

test("manage tabs correct the JCEF horizontal sign on Windows, including small deltas", async ({ page }) => {
  await usePlatform(page, "Win32");
  await openManageTabs(page);
  const firstTab = page.locator(".manage-tabs .tab").first();

  // JCEF's raw shape: a rightward tilt (OS +120) arrives as deltaX=-100 with
  // shiftKey=true, so the takeover restores a rightward scroll (+100).
  await parkTabs(page, 100);
  await dispatchWheel(firstTab, { deltaX: -100, deltaY: 0, shiftKey: true });
  await expect.poll(() => tabsLeft(page)).toBe(200);

  await parkTabs(page, 100);
  await dispatchWheel(firstTab, { deltaX: 100, deltaY: 0, shiftKey: true });
  await expect.poll(() => tabsLeft(page)).toBe(0);

  // A 12px dribble is below NOTCH_MIN_PX but still needs the sign correction.
  await parkTabs(page, 100);
  await dispatchWheel(firstTab, { deltaX: -12, deltaY: 0, shiftKey: true });
  await expect.poll(() => tabsLeft(page)).toBe(112);

  // At the right edge, raw deltaX=-100 means "scroll right" once corrected.
  // Letting the inverted event reach the browser would bounce the strip left.
  await parkTabs(page, 9999);
  const max = await tabsLeft(page);
  await dispatchWheel(firstTab, { deltaX: -100, deltaY: 0, shiftKey: true });
  await page.waitForTimeout(150);
  expect(await tabsLeft(page)).toBe(max);
});

test("a normal Windows Chromium keeps its native horizontal sign", async ({ page }) => {
  await usePlatform(page, "Win32");
  await openManageTabs(page);

  // Control probe shape (Chrome 156, same machine): rightward tilt arrives as
  // deltaX=+100, shiftKey=false and already means right. Playwright's CDP
  // wheel delivers that same shape.
  await parkTabs(page, 100);
  await page.mouse.wheel(100, 0);
  await expect.poll(() => tabsLeft(page)).toBe(200);

  await parkTabs(page, 100);
  await page.mouse.wheel(-100, 0);
  await expect.poll(() => tabsLeft(page)).toBe(0);
});

test("manage tabs keep the native horizontal sign on non-Windows platforms", async ({ page }) => {
  await usePlatform(page, "Linux x86_64");
  await openManageTabs(page);

  await parkTabs(page, 100);
  await page.mouse.wheel(100, 0);
  await expect.poll(() => tabsLeft(page)).toBe(200);

  await parkTabs(page, 100);
  await page.mouse.wheel(-100, 0);
  await expect.poll(() => tabsLeft(page)).toBe(0);
});

test("manage tabs accept Shift+wheel and JCEF-converted horizontal deltas", async ({ page }) => {
  await usePlatform(page, "Win32");
  await openManageTabs(page);

  // Playwright's Shift+wheel arrives as deltaY=100, shiftKey=true.
  await parkTabs(page, 100);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 100);
  await page.keyboard.up("Shift");
  await expect.poll(() => tabsLeft(page)).toBe(200);

  // The real JCEF shape: Chromium converted Shift+wheel to deltaX=-100 with
  // shiftKey=true.
  await parkTabs(page, 100);
  await dispatchWheel(page.locator(".manage-tabs .tab").first(), {
    deltaX: -100,
    deltaY: 0,
    shiftKey: true,
  });
  await expect.poll(() => tabsLeft(page)).toBe(200);
});

test("off Windows, a horizontal edge is left to the browser for chaining", async ({ page }) => {
  await usePlatform(page, "Linux x86_64");
  await openManageTabs(page);
  await parkTabs(page, 9999);
  const max = await tabsLeft(page);

  const edge = await page.locator(".manage-tabs .tab").first().evaluate((el) => {
    let prevented = true;
    const record = (event: WheelEvent) => {
      prevented = event.defaultPrevented;
    };
    window.addEventListener("wheel", record);
    el.dispatchEvent(
      new WheelEvent("wheel", { deltaX: 100, deltaY: 0, bubbles: true, cancelable: true }),
    );
    window.removeEventListener("wheel", record);
    const strip = el.closest(".manage-tabs") as HTMLElement;
    return { prevented, scrollLeft: Math.round(strip.scrollLeft) };
  });
  expect(edge.prevented).toBe(false);
  expect(edge.scrollLeft).toBe(max);
});

test("Windows horizontal gestures chain to an outer scroller with the corrected direction", async ({ page }) => {
  await usePlatform(page, "Win32");
  await openManageTabs(page);

  const chained = await page.evaluate(() => {
    const outer = document.createElement("div");
    outer.id = "probe-outer-x";
    outer.style.cssText =
      "position:fixed;left:0;top:0;width:100px;height:40px;overflow-x:auto;z-index:99999";
    const inner = document.createElement("div");
    inner.id = "probe-inner-x";
    inner.style.cssText = "width:500px;height:20px;overflow-x:auto";
    const content = document.createElement("div");
    content.style.cssText = "width:1000px;height:10px";
    inner.appendChild(content);
    outer.appendChild(inner);
    document.body.appendChild(outer);

    inner.scrollLeft = inner.scrollWidth;
    outer.scrollLeft = 50;
    const before = { inner: Math.round(inner.scrollLeft), outer: Math.round(outer.scrollLeft) };

    let prevented = false;
    const record = (event: WheelEvent) => {
      prevented = event.defaultPrevented;
    };
    window.addEventListener("wheel", record);
    content.dispatchEvent(
      new WheelEvent("wheel", {
        deltaX: -100,
        deltaY: 0,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    window.removeEventListener("wheel", record);

    const after = { inner: Math.round(inner.scrollLeft), outer: Math.round(outer.scrollLeft) };
    outer.remove();
    return { before, after, prevented };
  });
  expect(chained.before.inner).toBeGreaterThan(0);
  expect(chained.after.inner).toBe(chained.before.inner);
  expect(chained.after.outer).toBe(chained.before.outer + 100);
  expect(chained.prevented).toBe(true);
});

test("a code block owns horizontal gestures while vertical wheel still scrolls the transcript", async ({ page }) => {
  await usePlatform(page, "Win32");
  await page.setViewportSize({ width: 500, height: 420 });
  await sendMarkdown(page, "longline");

  const pre = page.locator(".markdown .block-shell pre").first();
  await expect(pre).toBeVisible();
  const metrics = await pre.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    max: el.scrollWidth - el.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);

  const list = page.getByTestId("message-list");
  await list.evaluate((el) => {
    el.scrollTop = 0;
  });
  // Compute the aim point AFTER parking the transcript at the top: the block
  // was above the viewport at the auto-followed bottom, and a point measured
  // there lands on the tab bar instead.
  const point = await center(pre);
  await page.mouse.move(point.x, point.y);
  await pre.evaluate((el) => {
    el.scrollLeft = 100;
  });

  // JCEF's raw rightward shape is deltaX=-100; corrected, it scrolls right.
  await dispatchWheel(pre, { deltaX: -100, deltaY: 0, shiftKey: true });
  await expect.poll(() => pre.evaluate((el) => Math.round(el.scrollLeft))).toBe(200);
  // Raw leftward deltaX=+100; corrected, it scrolls left.
  await dispatchWheel(pre, { deltaX: 100, deltaY: 0, shiftKey: true });
  await expect.poll(() => pre.evaluate((el) => Math.round(el.scrollLeft))).toBe(100);

  // Vertical wheel over the code block must still drive the transcript.
  await page.mouse.wheel(0, 100);
  await expect.poll(() => pre.evaluate((el) => Math.round(el.scrollLeft))).toBe(100);
  await expect.poll(() => list.evaluate((el) => Math.round(el.scrollTop))).toBeGreaterThan(0);

  // Shift+wheel must scroll the block right, not the transcript.
  await pre.evaluate((el) => {
    el.scrollLeft = 100;
  });
  await list.evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 100);
  await page.keyboard.up("Shift");
  await expect.poll(() => pre.evaluate((el) => Math.round(el.scrollLeft))).toBe(200);
  await expect.poll(() => list.evaluate((el) => Math.round(el.scrollTop))).toBe(0);

  // At the right edge, raw deltaX=-100 is a corrected "scroll right" and must
  // not bounce the block back left through the inverted native path.
  await pre.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await page.evaluate(() => {
    (window as unknown as { __edgeWheel?: { prevented: boolean } }).__edgeWheel = undefined;
    window.addEventListener(
      "wheel",
      (event) => {
        (window as unknown as { __edgeWheel?: { prevented: boolean } }).__edgeWheel = {
          prevented: event.defaultPrevented,
        };
      },
      { once: true },
    );
  });
  await dispatchWheel(pre, { deltaX: -100, deltaY: 0, shiftKey: true });
  await page.waitForTimeout(150);
  expect(await pre.evaluate((el) => Math.round(el.scrollLeft))).toBe(metrics.max);
  expect(
    await page.evaluate(
      () => (window as unknown as { __edgeWheel?: { prevented: boolean } }).__edgeWheel?.prevented,
    ),
  ).toBe(true);
});

test("a wide table owns horizontal gestures and leaves vertical wheel to the transcript", async ({ page }) => {
  await usePlatform(page, "Win32");
  await page.setViewportSize({ width: 500, height: 420 });
  await sendMarkdown(page, "csv-wide");

  const wrap = page.locator(".markdown .csv-table-wrap").first();
  await expect(wrap).toBeVisible();
  const metrics = await wrap.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);

  const list = page.getByTestId("message-list");
  await list.evaluate((el) => {
    el.scrollTop = 0;
  });
  const point = await center(wrap);
  await page.mouse.move(point.x, point.y);
  await wrap.evaluate((el) => {
    el.scrollLeft = 100;
  });

  await dispatchWheel(wrap, { deltaX: -100, deltaY: 0, shiftKey: true });
  await expect.poll(() => wrap.evaluate((el) => Math.round(el.scrollLeft))).toBe(200);
  await dispatchWheel(wrap, { deltaX: 100, deltaY: 0, shiftKey: true });
  await expect.poll(() => wrap.evaluate((el) => Math.round(el.scrollLeft))).toBe(100);

  await page.mouse.wheel(0, 100);
  await expect.poll(() => wrap.evaluate((el) => Math.round(el.scrollLeft))).toBe(100);
  await expect.poll(() => list.evaluate((el) => Math.round(el.scrollTop))).toBeGreaterThan(0);
});

test("an open modal keeps horizontal wheel isolated", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("composer-input").fill("hello");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/, { timeout: 20_000 });
  await expect(page.getByTestId("status-dot")).not.toHaveClass(/busy/, { timeout: 45_000 });
  await page.getByTestId("new-session").click();
  await expect(page.getByTestId("confirm-dialog")).toBeVisible();

  const prevented = await page.evaluate(() => {
    const target = document.querySelector('[data-testid="message-list"]')!;
    let seen = true;
    const record = (event: WheelEvent) => {
      seen = event.defaultPrevented;
    };
    window.addEventListener("wheel", record);
    target.dispatchEvent(
      new WheelEvent("wheel", { deltaX: 100, deltaY: 0, bubbles: true, cancelable: true }),
    );
    window.removeEventListener("wheel", record);
    return seen;
  });
  expect(prevented).toBe(false);
});
