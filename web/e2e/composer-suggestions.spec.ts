import { expect, test, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * Issue #42 — Composer inline suggestion.
 *
 * The suggestion is an affordance of the EMPTY composer after a turn settles:
 * grey inline text + a Tab badge, accepted by Tab or badge click without
 * sending. These assertions cover both the interaction and the geometry
 * (constitution II / JCEF_UI_SPEC R14).
 */

const SUGGESTION = "[data-testid=composer-suggestion]";
const BADGE = "[data-testid=composer-suggestion-badge]";
const INPUT = "[data-testid=composer-input]";

async function settleTurn(page: Page) {
  await page.locator(INPUT).fill("fix the login redirect");
  await page.getByTestId("send-btn").click();
  await expect(page.locator(SUGGESTION)).toBeVisible({ timeout: 30_000 });
}

test.beforeEach(async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
});

test("suggestion appears when idle, is grey inline text with a Tab badge, and fits the composer box", async ({ page }) => {
  await settleTurn(page);
  const s = await page.evaluate(() => {
    const sug = document.querySelector("[data-testid=composer-suggestion]") as HTMLElement;
    const badge = document.querySelector("[data-testid=composer-suggestion-badge]") as HTMLElement;
    const box = document.querySelector(".composer-box") as HTMLElement;
    const app = document.querySelector(".app") as HTMLElement;
    const r = sug.getBoundingClientRect();
    const br = badge.getBoundingClientRect();
    const x = box.getBoundingClientRect();
    const a = app.getBoundingClientRect();
    return {
      text: sug.querySelector("[data-testid=composer-suggestion-text]")?.textContent ?? "",
      color: getComputedStyle(sug.querySelector("[data-testid=composer-suggestion-text]") as HTMLElement).color,
      inputColor: getComputedStyle(document.querySelector("[data-testid=composer-input]") as HTMLElement).color,
      tip: badge.getAttribute("data-tip"),
      badgeText: badge.textContent ?? "",
      badgeHeight: br.height,
      insideBox: r.left >= x.left && r.right <= x.right + 1 && r.top >= x.top && r.bottom <= x.bottom + 1,
      insideApp: r.left >= a.left && r.right <= a.right + 1,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  expect(s.text.length).toBeGreaterThan(0);
  expect(s.color).toBe("rgb(106, 114, 128)");
  expect(s.color).not.toBe(s.inputColor);
  expect(s.tip).toBe("Accept suggestion");
  expect(s.badgeText).toContain("Tab");
  expect(s.badgeHeight).toBeLessThanOrEqual(22);
  expect(s.insideBox).toBe(true);
  expect(s.insideApp).toBe(true);
  expect(s.horizontalOverflow).toBe(false);
  // The suggestion and the native placeholder are affordances of the SAME
  // empty first line — showing both paints one garbled row. While a suggestion
  // is visible the placeholder must be blank, and it must come back when the
  // suggestion leaves.
  expect(await page.locator(INPUT).getAttribute("placeholder")).toBe("");
});

test("Tab accepts the suggestion into the composer without sending it", async ({ page }) => {
  await settleTurn(page);
  const expected = (await page.locator("[data-testid=composer-suggestion-text]").textContent()) ?? "";
  await page.locator(INPUT).press("Tab");
  await expect(page.locator(SUGGESTION)).toHaveCount(0);
  await expect(page.locator(INPUT)).toHaveValue(expected);
  // One user item in the transcript — accepting must never send a second one.
  await expect(page.locator("[data-testid=item-user]")).toHaveCount(1);
});

test("clicking the Tab badge accepts the suggestion without sending it", async ({ page }) => {
  await settleTurn(page);
  const expected = (await page.locator("[data-testid=composer-suggestion-text]").textContent()) ?? "";
  await page.locator(BADGE).click();
  await expect(page.locator(SUGGESTION)).toHaveCount(0);
  await expect(page.locator(INPUT)).toHaveValue(expected);
  await expect(page.locator("[data-testid=item-user]")).toHaveCount(1);
});

test("typing or Esc hides the suggestion; a draft prevents it from appearing", async ({ page }) => {
  await settleTurn(page);
  await expect(page.locator(INPUT)).toHaveValue("");
  await page.locator(INPUT).press("Escape");
  await expect(page.locator(SUGGESTION)).toHaveCount(0);
  // Typing keeps any suggestion hidden and never overwrites the draft.
  await page.locator(INPUT).type("my own draft");
  await expect(page.locator(INPUT)).toHaveValue("my own draft");
  await expect(page.locator(SUGGESTION)).toHaveCount(0);
  await expect(page.locator("[data-testid=item-user]")).toHaveCount(1);
});

test("typing + hides the suggestion and restores the placeholder", async ({ page }) => {
  await settleTurn(page);
  await expect(page.locator(SUGGESTION)).toBeVisible();
  await expect(page.locator(INPUT)).toHaveAttribute("placeholder", "");
  await page.locator(INPUT).press("+");
  await expect(page.getByTestId("plus-menu")).toBeVisible();
  await expect(page.locator(SUGGESTION)).toHaveCount(0);
  expect(await page.locator(INPUT).getAttribute("placeholder")).toContain("+");
  await page.locator(INPUT).press("Escape");
  await expect(page.getByTestId("plus-menu")).toHaveCount(0);
  await expect(page.locator(SUGGESTION)).toHaveCount(0);
  expect(await page.locator(INPUT).getAttribute("placeholder")).toContain("+");
});

test("with no suggestion, Tab keeps the normal focus cycle", async ({ page }) => {
  await page.locator(INPUT).focus();
  await page.locator(INPUT).press("Tab");
  const active = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "");
  expect(active).not.toBe("composer-input");
  expect(await page.locator(INPUT).inputValue()).toBe("");
});

test("Chinese locale shows a localized suggestion and accept tooltip", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1&locale=zh");
  await settleTurn(page);
  const text = (await page.locator("[data-testid=composer-suggestion-text]").textContent()) ?? "";
  expect(text).toMatch(/[\u4e00-\u9fff]/);
  expect(await page.locator(BADGE).getAttribute("data-tip")).toBe("接受建议");
});

test("model bridge failure falls back silently to the local suggestion", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1&suggestionfail=1");
  await settleTurn(page);
  await expect(page.locator(SUGGESTION)).toBeVisible();
  await expect(page.locator("[data-testid=notice-error]")).toHaveCount(0);
});

test("model bridge success replaces the local suggestion", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1&suggestiontext=Check%20edge%20cases%20and%20add%20tests");
  await settleTurn(page);
  await expect(page.locator("[data-testid=composer-suggestion-text]")).toHaveText(
    "Check edge cases and add tests",
  );
});
