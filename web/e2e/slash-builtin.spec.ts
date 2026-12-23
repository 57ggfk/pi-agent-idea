import { test, expect } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * Built-in slash commands (0.5.12 first pass): pi's TUI-layer commands lead
 * the slash menu and execute on plugin surfaces instead of being sent to the
 * LLM as text. The RPC-side commands (templates / skills / extensions) keep
 * their text-insert behavior — covered in chat.spec.ts ("/sk" → Tab).
 */

test.beforeEach(async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toBeVisible();
});

test("slash menu lists the seven built-ins before pi-side commands", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.pressSequentially("/");
  const menu = page.getByTestId("slash-menu");
  await expect(menu).toBeVisible();
  const names = await menu.locator(".slash-name").allInnerTexts();
  expect(names.slice(0, 7)).toEqual([
    "/model",
    "/thinking",
    "/new",
    "/compact",
    "/clone",
    "/resume",
    "/settings",
  ]);
});

test("/model opens the model picker and clears the input", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.pressSequentially("/model");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("model-popover")).toBeVisible();
  // The command executed — the typed text must not linger (or go out as a message).
  await expect(input).toHaveValue("");
});

test("a consumed picker signal must not survive a tab round-trip (PyCharm real-machine find)", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.pressSequentially("/model");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("model-popover")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("model-popover")).not.toBeVisible();
  // Composer unmounts on a tab switch; a stale signal re-fired the mount
  // effect and auto-opened the picker on return (real-machine 2026-11-28).
  await page.getByTestId("tab-sessions").click();
  await page.getByTestId("tab-chat").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await expect(page.getByTestId("model-popover")).not.toBeVisible();
});

test("/resume switches to the sessions tab", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.pressSequentially("/resume");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("sessions-view")).toBeVisible();
  await expect(page.getByTestId("tab-chat")).not.toHaveClass(/tab-active/);
});

test("/settings switches to the manage tab", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.pressSequentially("/settings");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("manage-view")).toBeVisible();
});

test("/clone confirms, then copies the whole session (not a fork at the last message)", async ({ page }) => {
  // There must be something to copy: an empty session is refused by pi
  // (1bbfcec — see the empty-session test below). The run has to be IDLE
  // too: cloning while pi is still streaming is refused as well.
  await page.getByTestId("composer-input").fill("Fix the failing tests");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("item-user")).toHaveCount(1);
  await expect(page.locator(".markdown").last()).toContainText("hello from mock pi", { timeout: 30_000 });
  await expect(page.getByTestId("abort-btn")).toHaveCount(0);

  const input = page.getByTestId("composer-input");
  await input.pressSequentially("/clone");
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("confirm-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("confirm-title")).toHaveText(/copy this session/i);
  // Confirming runs pi's clone RPC — a copy of the whole transcript at the
  // current position. A fork would branch at the last user message and drop
  // everything after it (found on the real machine 2026-11-28).
  await page.getByTestId("confirm-ok").click();
  await expect(dialog).toHaveCount(0);
  // The copy lands in the session list as its own row (pi clones the active
  // branch into a new session file); the current transcript stays.
  await page.getByTestId("tab-sessions").click();
  await expect(page.getByTestId("sessions-view")).toBeVisible();
  await expect(page.locator(".session-name").filter({ hasText: "Cloned session" })).toHaveCount(1);
});

test("/clone on an empty session says there is nothing to copy", async ({ page }) => {
  // pi refuses to clone a session that never had a message; the plugin
  // says so in Chinese instead of showing a confirm dialog for a copy that
  // could not happen (1bbfcec).
  const input = page.getByTestId("composer-input");
  await input.pressSequentially("/clone");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
  await expect(page.getByTestId("system-item")).toContainText(/还没有可复制的内容|nothing to copy/);
});

test("a partial query still filters across built-ins and pi-side commands", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.pressSequentially("/se");
  const menu = page.getByTestId("slash-menu");
  await expect(menu).toBeVisible();
  // "se" hits the built-in /settings and no mock command starts with it.
  const names = await menu.locator(".slash-name").allInnerTexts();
  expect(names[0]).toBe("/settings");
});
