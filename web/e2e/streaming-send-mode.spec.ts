import { test, expect, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * Issue #39 — send mode only applies while streaming.
 *
 * Idle sends are always direct prompts; the mode menu offers
 * immediate (interrupt) / steer (default) / follow-up and remembers the choice.
 */

async function open(page: Page, query = "") {
  const url = query ? `/?${query}` : "/";
  await gotoWithRunningPi(page, url + (url.includes("?") ? "&" : "?") + "pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
}

async function waitStreaming(page: Page) {
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/, { timeout: 20_000 });
}

test("send mode is configurable with an empty draft, both idle and streaming (R34)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page);
  const send = page.getByTestId("send-btn");
  const caret = page.getByTestId("send-mode-caret");
  const followUp = page.getByTestId("send-mode-followUp");
  const menu = page.getByTestId("send-mode-menu");
  await expect(send).toBeDisabled();
  await expect(caret).toBeEnabled({ timeout: 2_000 });
  await caret.click();
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(360);
  expect(box!.y + box!.height).toBeLessThanOrEqual(760);
  await expect(page.getByTestId("send-mode-auto")).toHaveCount(0);
  await expect(menu.getByRole("button")).toHaveCount(3);
  await expect(page.getByTestId("send-mode-immediate")).toContainText("Interrupt the current run");
  await followUp.click();
  await expect(page.getByTestId("item-user")).toHaveCount(0);

  const input = page.getByTestId("composer-input");
  await input.fill("first question");
  await send.click();
  await waitStreaming(page);
  await expect(send).toBeDisabled();
  await expect(caret).toBeEnabled();
  await caret.click();
  await expect(followUp).toHaveClass(/slash-active/);
  await caret.click();
  await expect(menu).toHaveCount(0);

  await input.fill("follow-up configured while idle");
  await send.click();
  await expect(page.getByTestId("queue-row").first()).toHaveAttribute("data-mode", "followUp");
});

test("default streaming send steers without aborting", async ({ page }) => {
  await open(page);
  await page.getByTestId("composer-input").fill("start a task");
  await page.getByTestId("send-btn").click();
  await waitStreaming(page);

  await page.getByTestId("composer-input").fill("steer default");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("steer-tag")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("queue-row").first()).toHaveAttribute("data-mode", "steer");
  await expect(page.getByTestId("abort-btn")).toBeVisible();
});

test("immediate interrupts the run, prompts anew, and parks the existing queue", async ({ page }) => {
  await open(page);
  await page.getByTestId("composer-input").fill("long task");
  await page.getByTestId("send-btn").click();
  await waitStreaming(page);

  await page.getByTestId("send-mode-caret").click();
  await page.getByTestId("send-mode-followUp").click();
  await page.getByTestId("composer-input").fill("parked item");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("queue-row")).toHaveCount(1);

  await page.getByTestId("send-mode-caret").click();
  await page.getByTestId("send-mode-immediate").click();
  await page.getByTestId("composer-input").fill("fresh turn");
  await page.getByTestId("send-btn").click();

  await expect(page.getByTestId("queue-paused")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("queue-row").first()).toContainText("parked item");
  await expect(page.getByText("fresh turn", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
});

test("a streaming mode choice is remembered across reloads but idle sends stay direct", async ({ page }) => {
  await open(page);
  await page.getByTestId("composer-input").fill("start a task");
  await page.getByTestId("send-btn").click();
  await waitStreaming(page);

  await page.getByTestId("send-mode-caret").click();
  await page.getByTestId("send-mode-followUp").click();

  await open(page);
  await page.getByTestId("send-mode-caret").click();
  await expect(page.getByTestId("send-mode-followUp")).toHaveClass(/slash-active/);
  await page.getByTestId("send-mode-caret").click();
  await page.getByTestId("composer-input").fill("idle direct send");
  await page.getByTestId("send-btn").click();
  await waitStreaming(page);
  await expect(page.getByTestId("queue-row")).toHaveCount(0);
  await expect(page.getByText("idle direct send", { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId("send-btn")).toHaveAttribute("title", /follow-up/i);
});
