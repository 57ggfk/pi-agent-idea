import { expect, test } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * 聊天区留白收窄（specs/20261207-124340-chat-area-width）。
 *
 * 留白来自共享内容列上限 `--content-max`（旧值 780px）在宽面板里居中；本用例证明
 * 「宽窗正文更宽、窄窗不溢出、四列仍同轴」。所有测量都是真实点击发送后的几何，
 * 不是 toBeVisible —— 一个非空包围盒证明不了用户真的看得见。
 */

interface Box {
  left: number;
  right: number;
  width: number;
}

type Measure = {
  col: Box | null;
  composer: Box | null;
  body: Box | null;
  overflow: number;
};

/** Document-level horizontal overflow (must be ≤ 0 at every width). */
const docOverflow = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const de = document.documentElement;
    return de.scrollWidth - de.clientWidth;
  });

/** Message column, composer inner column, the assistant body and the overflow. */
const measure = (page: import("@playwright/test").Page) =>
  page.evaluate((): Measure => {
    const box = (sel: string): Box | null => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { left: b.left, right: b.right, width: b.width };
    };
    const de = document.documentElement;
    return {
      col: box(".message-col"),
      composer: box(".composer-inner"),
      body: box(".item-assistant .item-body"),
      overflow: de.scrollWidth - de.clientWidth,
    };
  });

/** Real user gesture: type into the composer, click the send button. */
async function send(page: import("@playwright/test").Page, text: string) {
  await page.getByTestId("composer-input").fill(text);
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("item-assistant").first()).toBeVisible({ timeout: 20_000 });
}

/** US1 — 宽窗正文列明显宽于旧的 780px 上限，且正文/输入框仍同轴同宽。 */
test("US1: wide transcript is wider than the old 780px cap (real send)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("composer-input")).toBeVisible();

  await send(page, "measure the chat column width");
  // Wait for the mock run to settle so the assistant body is final-width.
  await expect(page.locator(".item-assistant .markdown").last()).toContainText("hello from mock pi", {
    timeout: 30_000,
  });

  const m = await measure(page);
  expect(m.col, "message column is missing").not.toBeNull();
  expect(m.composer, "composer column is missing").not.toBeNull();
  expect(m.body, "assistant body is missing").not.toBeNull();

  // The core change: the column climbed out of the old 780px ceiling.
  expect(m.col!.width, "message column is not wider than the old 780px cap").toBeGreaterThan(780);
  // The visible prose got the wider column too (not just the wrapper).
  expect(m.body!.width, "assistant prose did not get the wider column").toBeGreaterThan(780);
  // The input box and the message column still share one box, not just one centre.
  expect(Math.abs(m.col!.width - m.composer!.width), "column and composer disagree on width").toBeLessThanOrEqual(1);
  expect(Math.abs(m.col!.left - m.composer!.left), "column and composer are not on one axis").toBeLessThanOrEqual(1);
  expect(Math.abs(m.col!.right - m.composer!.right), "column and composer disagree on the right edge").toBeLessThanOrEqual(1);
  expect(m.overflow, "document overflows horizontally at 1280px").toBeLessThanOrEqual(0);
});

/** US1 — 在 1100 / 1280 / 1440 三档都突破 780，并随窗口单调不减。 */
test("US1: transcript uses more width as the window grows", async ({ page }) => {
  const got: number[] = [];
  for (const width of [1100, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
  await gotoWithRunningPi(page, "/?pistate=1");
    await expect(page.getByTestId("composer-input")).toBeVisible();

    const m = await measure(page);
    expect(m.col, "message column is missing at " + width + "px").not.toBeNull();
    expect(m.col!.width, "message column still capped at 780px at " + width + "px").toBeGreaterThan(780);
    expect(m.overflow, "document overflows at " + width + "px").toBeLessThanOrEqual(0);
    got.push(m.col!.width);
  }
  // Wider window must not be narrower content (currently capped, so equality is the floor).
  expect(got[1], "content shrank from 1100 to 1280").toBeGreaterThanOrEqual(got[0] - 1);
  expect(got[2], "content shrank from 1280 to 1440").toBeGreaterThanOrEqual(got[1] - 1);
});

/** US2 — 窄窗全档：空态与真实消息在场时都不得横向溢出。 */
test("US2: no horizontal overflow as the window narrows (real send)", async ({ page }) => {
  for (const width of [360, 420, 520, 640, 720, 900]) {
    await page.setViewportSize({ width, height: 760 });
  await gotoWithRunningPi(page, "/?pistate=1");
    await expect(page.getByTestId("composer-input")).toBeVisible();

    expect(await docOverflow(page), "empty state overflows at " + width + "px").toBeLessThanOrEqual(0);

    await send(page, "narrow width check");
    expect(await docOverflow(page), "busy transcript overflows at " + width + "px").toBeLessThanOrEqual(0);
  }
});

/** US2 — 各档宽度下消息列与输入框仍同一条内容轴（左/右/宽一致）。 */
test("US2: message column and composer stay on one axis at every width", async ({ page }) => {
  for (const width of [360, 680, 900, 1280]) {
    await page.setViewportSize({ width, height: 760 });
  await gotoWithRunningPi(page, "/?pistate=1");
    await expect(page.getByTestId("composer-input")).toBeVisible();

    const m = await measure(page);
    expect(m.col, "message column is missing at " + width + "px").not.toBeNull();
    expect(m.composer, "composer column is missing at " + width + "px").not.toBeNull();
    expect(Math.abs(m.col!.left - m.composer!.left), "left edges differ at " + width + "px").toBeLessThanOrEqual(1);
    expect(Math.abs(m.col!.width - m.composer!.width), "widths differ at " + width + "px").toBeLessThanOrEqual(1);
    expect(Math.abs(m.col!.right - m.composer!.right), "right edges differ at " + width + "px").toBeLessThanOrEqual(1);
  }
});
