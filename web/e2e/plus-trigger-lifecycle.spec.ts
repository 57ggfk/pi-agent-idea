import { expect, test } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";
import { pickFiles } from "./helpers/attach";

const INPUT = "[data-testid=composer-input]";
const MENU = "[data-testid=plus-menu]";
const SUBMENU = "[data-testid=plus-submenu]";

test("typed + persists through Escape and outside click, but is consumed when a menu or submenu item runs", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  const field = page.locator(INPUT);
  await field.click();

  await field.press("+");
  await expect(page.locator(MENU)).toBeVisible();
  await expect(field).toHaveValue("+");
  await field.press("Escape");
  await expect(page.locator(MENU)).toHaveCount(0);
  await expect(field).toHaveValue("+");

  await field.fill("");
  await field.press("+");
  await expect(page.locator(MENU)).toBeVisible();
  await page.locator(".tabs").click({ position: { x: 4, y: 4 } });
  await expect(page.locator(MENU)).toHaveCount(0);
  await expect(field).toHaveValue("+");

  await field.fill("");
  await field.press("+");
  await expect(page.locator(MENU)).toBeVisible();
  await page.locator('[data-submenu="command-submenu"]').click();
  await expect(page.getByTestId("plus-submenu-item").filter({ hasText: "fix-tests" })).toBeVisible();
  await expect(page.locator(MENU)).toBeVisible();
  await expect(page.getByTestId("plus-menu-btn")).toHaveAttribute("aria-expanded", "true");
  await expect(field).toHaveValue("");
  await page.getByTestId("plus-submenu-item").filter({ hasText: "fix-tests" }).click();
  await expect(field).toHaveValue("/fix-tests ");
  await expect(page.locator(MENU)).toHaveCount(0);
  await expect(page.locator(SUBMENU)).toHaveCount(0);
});

test("keyboard selection removes only the trigger, even when returning from a submenu", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  const field = page.locator(INPUT);
  await field.fill("C++ ");
  await field.press("End");
  await field.press("+");
  await field.press("ArrowDown");
  await field.press("ArrowDown");
  await field.press("ArrowRight");
  await expect(page.locator(SUBMENU)).toBeVisible();
  await expect(field).toHaveValue("C++ ");
  await page.getByTestId("plus-submenu-search").press("Escape");
  await expect(page.locator(SUBMENU)).toHaveCount(0);
  await field.press("Escape");
  await expect(page.locator(MENU)).toHaveCount(0);
  await expect(field).toHaveValue("C++ ");
});

test("a dismissed + belongs to the draft when the button opens a new menu", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  const field = page.locator(INPUT);
  await field.press("+");
  await page.getByTestId("plus-menu-btn").click();
  await expect(page.locator(MENU)).toHaveCount(0);
  await expect(field).toHaveValue("+");
  await page.getByTestId("plus-menu-btn").click();
  await page.locator('[data-testid="plus-menu-item"][data-kind="file-ref"]').click();
  await expect(field).toHaveValue("+ @");
});

test("Enter picks a file at the trigger position after keyboard navigation", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await pickFiles(page, [{ name: ".gitignore", mimeType: "text/plain" }]);
  const field = page.locator(INPUT);
  await field.fill("a+b");
  await field.press("Home");
  await field.press("+");
  await expect(field).toHaveValue("+a+b");
  await field.press("ArrowDown");
  await field.press("ArrowUp");
  await field.press("Enter");
  await expect(page.locator(MENU)).toHaveCount(0);
  await expect(field).toHaveValue("@.gitignore  a+b");
});

test("typed + is consumed by Add file/image, leaving only the reference or image chip", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  const field = page.locator(INPUT);

  await pickFiles(page, [{ name: "demo.ts", mimeType: "text/plain", path: "/tmp/mock-project/demo.ts" }]);
  await field.click();
  await field.press("+");
  await expect(page.locator(MENU)).toBeVisible();
  await expect(field).toHaveValue("+");
  await field.press("ArrowDown");
  await page.locator('[data-testid="plus-menu-item"][data-kind="attach"]').click();
  await expect.poll(() => field.inputValue()).toBe("@demo.ts  ");

  await field.fill("");
  await pickFiles(page, [{
    name: "tiny.png",
    mimeType: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  }]);
  await field.click();
  await field.press("+");
  await expect(page.locator(MENU)).toBeVisible();
  await page.locator('[data-testid="plus-menu-item"][data-kind="attach"]').click();
  await expect.poll(() => field.inputValue()).toBe("");
  await expect(page.getByTestId("image-chips").locator("img")).toHaveCount(1);
});
