import { expect, test, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * Issue #34 — Ctrl+Z inside the Composer must always undo the most recent
 * Composer edit, while Ctrl+Z outside the Composer belongs to the IDE.
 *
 * Typing and plain paste use Chromium's native textarea undo stack; folded
 * pastes and IME commits are React-controlled writes that bypass it. The
 * assertions below cover both native and controlled paths in a real browser,
 * plus the focus boundary.
 */

const BIG_MARKDOWN = Array.from({ length: 10 }, (_, index) => `## section ${index}\n\n- item ${index}`).join("\n");

async function open(page: Page) {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
}

const draft = (page: Page) => page.getByTestId("composer-input").inputValue();

/** Focuses the Composer without Playwright's `fill()`, which clears Chromium's
 *  native undo stack before the test can exercise it. */
async function focusComposer(page: Page) {
  await page.getByTestId("composer-input").click();
}

/** Emulates the same React value-setter + input event the browser's native
 *  insertion feeds to onChange (see paste-large-text.spec.ts). */
async function applyNativeLikeInput(page: Page, next: string, inputType = "insertText") {
  await page.evaluate(
    ({ next: value, inputType: type }) => {
      const ta = document.querySelector("[data-testid=composer-input]") as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(ta, value);
      ta.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: type }));
    },
    { next, inputType },
  );
}

async function foldPaste(page: Page, text = BIG_MARKDOWN) {
  await page.evaluate((payload) => {
    const ta = document.querySelector('[data-testid="composer-input"]')!;
    const dt = new DataTransfer();
    dt.setData("text/plain", payload);
    ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

async function commitIme(page: Page, preedit: string, committed: string) {
  await page.evaluate(
    ({ preedit: p, committed: c }) => {
      const ta = document.querySelector("[data-testid=composer-input]") as HTMLTextAreaElement;
      ta.focus();
      ta.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
      ta.setRangeText(p, ta.selectionStart, ta.selectionEnd, "end");
      ta.dispatchEvent(new InputEvent("input", { bubbles: true, data: p, isComposing: true, inputType: "insertCompositionText" }));
      ta.setRangeText(c, ta.selectionStart - p.length, ta.selectionEnd, "end");
      ta.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: c }));
    },
    { preedit, committed },
  );
  await applyNativeLikeInput(page, await draft(page), "insertFromComposition");
}

test("typing, plain paste and folded paste each undo one step (Ctrl+Z)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const ta = page.getByTestId("composer-input");
  await focusComposer(page);
  await page.keyboard.type("hello undo world");
  await expect(ta).toHaveValue("hello undo world");

  await ta.press("Control+Z");
  await expect(ta).toHaveValue("hello undo worl");
  await ta.press("Control+Z");
  await expect(ta).toHaveValue("hello undo wor");

  await page.evaluate(() => navigator.clipboard.writeText(" BETA"));
  await ta.press("Control+V");
  await expect(ta).toHaveValue("hello undo wor BETA");
  await ta.press("Control+Z");
  await expect(ta).toHaveValue("hello undo wor");

  await foldPaste(page);
  await expect(page.getByTestId("paste-chip")).toHaveCount(1);
  const folded = await draft(page);
  expect(folded).toContain("[Pasted Markdown #");
  expect(folded).not.toContain("section 0");

  await ta.press("Control+Z");
  await expect(ta).toHaveValue("hello undo wor");
  await expect(page.getByTestId("paste-chip")).toHaveCount(0);
});

test("IME composition commit undoes the committed text, not a stale native step", async ({ page }) => {
  await open(page);
  const ta = page.getByTestId("composer-input");
  await focusComposer(page);
  await page.keyboard.type("alpha");
  await page.evaluate(() => {
    (window as unknown as { __composerUndoHandled?: boolean }).__composerUndoHandled = false;
    window.addEventListener("keydown", (event) => {
      if (event.key.toLowerCase() === "z" && (event.ctrlKey || event.metaKey) && event.defaultPrevented) {
        (window as unknown as { __composerUndoHandled?: boolean }).__composerUndoHandled = true;
      }
    }, false);
  });
  await commitIme(page, "ni", "你好");
  await expect(ta).toHaveValue("alpha你好");

  await ta.press("Control+Z");
  await expect(ta).toHaveValue("alpha");
});

test("Ctrl+Z outside the Composer does not intercept IDE undo", async ({ page }) => {
  await open(page);
  const ta = page.getByTestId("composer-input");
  await focusComposer(page);
  await page.keyboard.type("keep my draft");
  await expect(ta).toHaveValue("keep my draft");
  // Switching to Manage unmounts the Composer; its onKeyDown handler cannot
  // see Ctrl+Z while the IDE owns focus (no document-level hijack).
  await page.getByTestId("tab-manage").click();
  await expect(page.getByTestId("tab-manage")).toBeFocused();
  await expect(ta).toHaveCount(0);

  await page.evaluate(() => {
    (window as unknown as { __ideUndoCount: number }).__ideUndoCount = 0;
    (window as unknown as { __composerUndoHandled?: boolean }).__composerUndoHandled = false;
    window.addEventListener(
      "keydown",
      (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
          (window as unknown as { __ideUndoCount: number }).__ideUndoCount += 1;
          if (event.defaultPrevented) {
            (window as unknown as { __composerUndoHandled?: boolean }).__composerUndoHandled = true;
          }
          (window as unknown as { __ideUndoTarget?: string }).__ideUndoTarget =
            event.target instanceof HTMLElement ? event.target.getAttribute("data-testid") ?? event.target.tagName : "unknown";
        }
      },
      false,
    );
  });
  await page.keyboard.press("Control+Z");
  const status = await page.evaluate(() => ({
    reachedPage: (window as unknown as { __ideUndoCount: number }).__ideUndoCount,
    handled: Boolean((window as unknown as { __composerUndoHandled?: boolean }).__composerUndoHandled),
    target: (window as unknown as { __ideUndoTarget?: string }).__ideUndoTarget,
    focused: document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName,
  }));
  expect(status.handled).toBe(false);
  expect(status.reachedPage).toBeGreaterThan(0);
  expect(status.target).not.toBe("composer-input");
  await page.getByTestId("tab-chat").click();
  await expect(ta).toHaveCount(1);
});
