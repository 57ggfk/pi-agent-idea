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

/**
 * Package rows (spec R7): at 252px the non-wrapping row crushed the name column
 * to 22px — the name broke into three lines, the scope badge rendered as
 * 全 / 局 on two lines, and the row grew to 123px. A real tool window can be
 * dragged this narrow, so 260px is a mandatory measurement step.
 */
for (const width of [260, 290, 360, 430, 760]) {
  test(`package rows keep the name, badge and every action readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await openTab(page, "manage-tab-packages", "packages-panel");
    const rows = page.getByTestId("package-row");
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);

    for (let i = 0; i < count; i += 1) {
      const row = rows.nth(i);
      const geo = await row.evaluate((el) => {
        const rb = el.getBoundingClientRect();
        const main = el.querySelector(".panel-row-main");
        const title = el.querySelector(".panel-row-title");
        const scope = el.querySelector(".pkg-scope");
        const btns = [...el.querySelectorAll(".panel-row-actions button")];
        const r = (n: Element | null) => (n ? n.getBoundingClientRect() : null);
        return {
          rowBottom: rb.bottom,
          rowRight: rb.right,
          mainW: r(main)?.width ?? 0,
          titleH: r(title)?.height ?? 0,
          scopeH: r(scope)?.height ?? 0,
          btnBottomMax: btns.length ? Math.max(...btns.map((b) => b.getBoundingClientRect().bottom)) : 0,
          btnRightMax: btns.length ? Math.max(...btns.map((b) => b.getBoundingClientRect().right)) : 0,
        };
      });
      // The name column keeps a readable width instead of collapsing.
      expect(geo.mainW).toBeGreaterThanOrEqual(120);
      // Name and badge stay on one line each.
      expect(geo.titleH).toBeLessThan(40);
      expect(geo.scopeH).toBeLessThanOrEqual(20);
      // Every action sits fully inside the card.
      expect(geo.btnBottomMax).toBeLessThanOrEqual(geo.rowBottom + 1);
      expect(geo.btnRightMax).toBeLessThanOrEqual(geo.rowRight + 1);
    }
    await expectInsideContent(page);
  });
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
