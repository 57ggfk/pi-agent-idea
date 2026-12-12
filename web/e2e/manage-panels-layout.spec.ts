import { test, expect, type Page } from "@playwright/test";

/**
 * Manage-panel geometry (audit 20261212, spec R5/R6 + R1 applied to the
 * toolbars). `toBeVisible()` cannot catch a control drawn past the panel
 * edge or a hint squeezed into a vertical column, so these assert rects.
 */
async function openTab(page: Page, tab: string, ready: string) {
  await page.goto("/");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("tab-manage").click();
  await page.getByTestId(tab).click();
  await expect(page.getByTestId(ready)).toBeVisible();
}

/** Nothing inside the manage content area may cross its right edge. */
async function expectInsideContent(page: Page) {
  const over = await page.evaluate(() => {
    const content = document.querySelector(".manage-content")!;
    const cr = content.getBoundingClientRect();
    const bad: Array<{ id: string; over: number }> = [];
    for (const el of content.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      if (r.right > cr.right + 1) {
        bad.push({ id: el.getAttribute("data-testid") ?? String(el.className), over: Math.round(r.right - cr.right) });
      }
    }
    return bad;
  });
  expect(over).toEqual([]);
}

for (const width of [360, 430, 760]) {
  test(`Packages toolbar keeps every control inside the panel at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await openTab(page, "manage-tab-packages", "packages-panel");
    await expect(page.getByTestId("packages-refresh")).toBeVisible();
    await expectInsideContent(page);
  });

  test(`Auth hint stays one readable line and no row overflows at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await openTab(page, "manage-tab-auth", "auth-panel");
    // R5: the hint used to be squeezed to 26px wide and wrap into 14 lines.
    const hint = page.locator(".auth-check-hint");
    await expect(hint).toBeVisible();
    const box = (await hint.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(120);
    expect(box.height).toBeLessThan(40);
    // R6: no row may spill its actions past the card.
    await expectInsideContent(page);
  });
}

test("a custom provider row never shows two buttons with the same label", async ({ page }) => {
  await openTab(page, "manage-tab-auth", "auth-panel");
  const row = page.locator('[data-testid="auth-provider-row"]').first();
  const labels = (await row.locator("button").allTextContents()).map((s) => s.trim()).filter(Boolean);
  expect(labels.length).toBeGreaterThan(0);
  expect(new Set(labels).size).toBe(labels.length);
});

test("the two destructive actions on a custom provider row say what they delete", async ({ page }) => {
  await openTab(page, "manage-tab-auth", "auth-panel");
  const row = page.locator('[data-testid="auth-provider-row"]').first();
  await expect(row.locator("button", { hasText: "Delete definition" })).toBeVisible();
  await expect(row.locator("button", { hasText: "Remove credential" })).toBeVisible();
});
