import { expect, test, type Page } from "@playwright/test";

/**
 * Issue #17 supplement — typing "+" at a line start / after whitespace opens
 * the existing plus menu and keeps the "+" visible in the draft until an item
 * is executed. The trigger is deliberately narrower than a general "+"
 * shortcut: ordinary prose keeps its plus.
 */

async function openPage(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toBeVisible();
}

const input = (page: Page) => page.getByTestId("composer-input");
const menu = (page: Page) => page.getByTestId("plus-menu");

async function caretAt(page: Page, start: number, end = start) {
  await input(page).evaluate(
    (el, [s, e]) => {
      const ta = el as HTMLTextAreaElement;
      ta.focus();
      ta.setSelectionRange(s, e);
    },
    [start, end],
  );
}

/**
 * Dispatches a synthetic paste and, when the app does not prevent it, applies
 * the browser's default insertion through the React value setter + input
 * event. Returns whether the app consumed the paste.
 */
async function pasteText(page: Page, text: string): Promise<boolean> {
  return page.evaluate((payload) => {
    const ta = document.querySelector('[data-testid="composer-input"]') as HTMLTextAreaElement;
    const dt = new DataTransfer();
    dt.setData("text/plain", payload);
    const event = new ClipboardEvent("paste", {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    });
    ta.dispatchEvent(event);
    if (event.defaultPrevented) return true;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const next = ta.value.slice(0, start) + payload + ta.value.slice(end);
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(ta, next);
    const caret = start + payload.length;
    ta.setSelectionRange(caret, caret);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    return false;
  }, text);
}

test("typing + at the start opens the menu and keeps + visible until dismissed", async ({ page }) => {
  await openPage(page);
  await input(page).click();
  await input(page).press("+");
  await expect(menu(page)).toBeVisible();
  await expect(input(page)).toHaveValue("+");
  await expect(input(page)).toHaveAttribute("data-menu", "plus");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe(
    "composer-input",
  );
  await input(page).press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue("+");
});

test("typing + through an IME-style Shift+= opens the menu", async ({ page }) => {
  await openPage(page);
  const field = input(page);
  await field.click();
  // A Chinese/Japanese/Korean IME often reports Shift+= as key === "=" with
  // shiftKey true (the "+" lands directly in the textarea). The trigger must
  // not depend on the keyboard layout reporting key === "+".
  await field.press("Shift+=");
  await expect(menu(page)).toBeVisible();
  await expect(field).toHaveValue("+");
  await expect(field).toHaveAttribute("data-menu", "plus");
});

test("Shift+= inside ordinary text stays literal", async ({ page }) => {
  await openPage(page);
  const field = input(page);
  await field.fill("a");
  await caretAt(page, 1);
  await field.press("Shift+=");
  await expect(menu(page)).toHaveCount(0);
  // Playwright's headless Chromium has no keyboard layout, so the un-triggered
  // Shift+= default-inserts "=" rather than the real-IME "+"; the assertion
  // that matters here is the menu staying shut. A real IME inserts "+".
  await expect(field).toHaveValue("a=");
});

test("typing + after whitespace or a newline opens the menu and keeps + visible", async ({ page }) => {
  await openPage(page);
  const field = input(page);
  await field.fill("hello ");
  await caretAt(page, "hello ".length);
  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await expect(field).toHaveValue("hello +");
  await field.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("hello +");

  await field.fill("line 1\n");
  await caretAt(page, "line 1\n".length);
  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await expect(field).toHaveValue("line 1\n+");
});

test("a + inside ordinary text or after punctuation stays literal", async ({ page }) => {
  await openPage(page);
  const field = input(page);
  await field.fill("a");
  await caretAt(page, 1);
  await field.press("+");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("a+");
  await field.press("b");
  await expect(field).toHaveValue("a+b");

  await field.fill("foo(");
  await caretAt(page, 4);
  await field.press("+");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("foo(+");
});

test("the trigger follows the caret and keeps + visible at a valid boundary", async ({ page }) => {
  await openPage(page);
  const field = input(page);

  await field.fill("hello world");
  await caretAt(page, 6);
  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await expect(field).toHaveValue("hello +world");
  expect(await field.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBe(7);
  expect(await field.evaluate((el) => (el as HTMLTextAreaElement).selectionEnd)).toBe(7);
  await field.press("Escape");

  await field.fill("hello world");
  await caretAt(page, 6, 11);
  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await expect(field).toHaveValue("hello +");
  expect(await field.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBe(7);
  await field.press("Escape");

  await field.fill("hello");
  await caretAt(page, 2, 4);
  await field.press("+");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("he+o");
});

test("IME composition and non-keyboard insertion never trigger the menu", async ({ page }) => {
  await openPage(page);
  const field = input(page);
  await field.click();
  await field.evaluate((el) => {
    el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  });
  await field.press("+");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("+");
  await field.evaluate((el) => {
    el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "+" }));
  });

  await field.fill("");
  await field.focus();
  await page.keyboard.insertText("+");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("+");

  await field.fill("");
  await field.focus();
  await field.evaluate((el) => {
    document.execCommand("insertText", false, "+");
  });
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("+");
});

test("pasted + is ordinary text even at a trigger boundary", async ({ page }) => {
  await openPage(page);
  const field = input(page);
  await field.click();

  expect(await pasteText(page, "+")).toBe(false);
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("+");

  await field.fill("hello ");
  await caretAt(page, "hello ".length);
  expect(await pasteText(page, "+")).toBe(false);
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("hello +");
});

test("a + typed while the menu is already open closes it and appends a literal +", async ({ page }) => {
  await openPage(page);
  const field = input(page);
  await field.click();

  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await field.press("+");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("++");
});

test("typing + closes Options and layers Escape with @ and /", async ({ page }) => {
  await openPage(page);
  const field = input(page);

  await page.getByTestId("options-btn").click();
  await expect(page.getByTestId("options-menu")).toBeVisible();
  await field.focus();
  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await expect(page.getByTestId("options-menu")).toHaveCount(0);
  await field.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("+");

  await field.fill("/");
  await caretAt(page, 0);
  await expect(page.getByTestId("slash-menu")).toBeVisible();
  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await expect(page.getByTestId("slash-menu")).toHaveCount(0);
  await field.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("+/");
  await field.press("Escape");
  await expect(field).toHaveValue("+/");

  await field.fill("@");
  await caretAt(page, 0);
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await expect(page.getByTestId("file-menu")).toHaveCount(0);
  await field.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("+@");
  await field.press("Escape");
  await expect(field).toHaveValue("+@");
});

test("typing + closes the model and thinking pickers", async ({ page }) => {
  await openPage(page);
  const field = input(page);

  await page.getByTestId("model-chip").click();
  await expect(page.getByTestId("model-popover")).toBeVisible();
  await field.focus();
  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await expect(page.getByTestId("model-popover")).toHaveCount(0);
  await field.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(field).toHaveValue("+");

  await page.getByTestId("thinking-select").click();
  await expect(page.getByTestId("thinking-menu")).toBeVisible();
  await field.fill("");
  await field.focus();
  await field.press("+");
  await expect(menu(page)).toBeVisible();
  await expect(page.getByTestId("thinking-menu")).toHaveCount(0);
});
