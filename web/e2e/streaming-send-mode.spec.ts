import { test, expect, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * Issue #39 — send mode only applies while streaming.
 *
 * Idle sends are always direct prompts; the streaming menu offers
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

test("idle caret is disabled, mode menu has three streaming options and no legacy auto", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("send-mode-caret")).toBeDisabled();
  await expect(page.getByTestId("send-mode-caret")).toHaveAttribute(
    "title",
    "Send mode applies only while the agent is running",
  );

  await page.getByTestId("composer-input").fill("first question");
  await page.getByTestId("send-btn").click();
  await waitStreaming(page);

  await expect(page.getByTestId("send-mode-caret")).toBeEnabled();
  await page.getByTestId("send-mode-caret").click();
  await expect(page.getByTestId("send-mode-menu")).toBeVisible();
  await expect(page.getByTestId("send-mode-auto")).toHaveCount(0);
  await expect(page.getByTestId("send-mode-immediate")).toBeVisible();
  await expect(page.getByTestId("send-mode-steer")).toBeVisible();
  await expect(page.getByTestId("send-mode-followUp")).toBeVisible();
  await expect(page.getByTestId("send-mode-immediate")).toContainText("Interrupt the current run");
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
  await page.getByTestId("composer-input").fill("queued after reload");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("queue-row").first()).toHaveAttribute("data-mode", "followUp");

  await open(page);
  await expect(page.getByTestId("send-mode-caret")).toBeDisabled();
  await page.getByTestId("composer-input").fill("idle direct send");
  await page.getByTestId("send-btn").click();
  await waitStreaming(page);
  await expect(page.getByTestId("queue-row")).toHaveCount(0);
  await expect(page.getByText("idle direct send", { exact: true }).first()).toBeVisible();

  await page.getByTestId("send-mode-caret").click();
  await expect(page.getByTestId("send-mode-followUp")).toHaveClass(/slash-active/);
  await page.getByTestId("send-mode-followUp").click();
  await page.getByTestId("composer-input").fill("still remembered");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("queue-row").first()).toHaveAttribute("data-mode", "followUp");
});
