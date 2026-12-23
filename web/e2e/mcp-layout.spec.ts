import { test, expect, type Page } from "@playwright/test";

/**
 * MCP panel geometry (audit 20261212). `toBeVisible()` cannot catch a button
 * drawn past the card edge, so these assert real rects at tool-window widths.
 */
async function openMcp(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("tab-manage").click();
  await page.getByTestId("manage-tab-mcp").click();
  await expect(page.getByTestId("mcp-server-row").first()).toBeVisible();
}

for (const width of [360, 430]) {
  test(`MCP server rows keep name and all actions inside the card at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await openMcp(page);
    const rows = page.getByTestId("mcp-server-row");
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
      const row = rows.nth(i);
      const box = (await row.boundingBox())!;
      const title = row.locator(".panel-row-title");
      const titleBox = (await title.boundingBox())!;
      // Name never stacks into a vertical column (was 92px tall).
      expect(titleBox.height).toBeLessThan(40);
      const parts = await row.evaluate((el) => {
        const rb = el.getBoundingClientRect();
        return [...el.querySelectorAll("button, .panel-hint")].map((n) => {
          const r = n.getBoundingClientRect();
          return { right: r.right, rowRight: rb.right };
        });
      });
      for (const p of parts) expect(p.right).toBeLessThanOrEqual(p.rowRight + 1);
      expect(box.x).toBeGreaterThanOrEqual(0);
    }
  });
}

test("protocol options render translated labels, not a literal dollar sign", async ({ page }) => {
  await openMcp(page);
  await page.getByTestId("mcp-add-toggle").click();
  const labels = await page.getByTestId("mcp-add-protocol").locator("option").allTextContents();
  expect(labels.every((l) => !l.startsWith("$"))).toBe(true);
});
