import { expect, test } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

const INPUT = "[data-testid=composer-input]";
const MENU = "[data-testid=plus-menu]";

test("plus trigger survives a JCEF duplicate beforeinput after preventDefault", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  const field = page.locator(INPUT);
  await field.click();

  // Reproduce the real JCEF race: keydown key="+" is consumed by the app,
  // but Chromium/JCEF still emits beforeinput + input for "+" on the same
  // keystroke. The menu must stay open and the draft must stay empty.
  await page.evaluate(() => {
    const ta = document.querySelector('[data-testid="composer-input"]') as HTMLTextAreaElement;
    ta.focus();
    const keydown = new KeyboardEvent("keydown", {
      key: "+",
      code: "Equal",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    ta.dispatchEvent(keydown);
    if (!keydown.defaultPrevented) throw new Error("keydown was not consumed by the trigger");
    const before = new InputEvent("beforeinput", { inputType: "insertText", data: "+", bubbles: true, cancelable: true });
    ta.dispatchEvent(before);
    if (before.defaultPrevented) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(ta, ta.value.slice(0, ta.selectionStart) + "+" + ta.value.slice(ta.selectionEnd));
    ta.setSelectionRange(ta.selectionStart + 1, ta.selectionStart + 1);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  });

  await expect(page.locator(MENU)).toBeVisible();
  // The `+` stays visible in the draft; only a duplicate insertion from JCEF
  // is suppressed.
  await expect(field).toHaveValue("+");
  await expect(field).toHaveAttribute("data-menu", "plus");
});
