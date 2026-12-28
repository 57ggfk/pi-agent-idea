import { test, expect, type Page } from "@playwright/test";

/**
 * The automatic JetBrains MCP registration (2026-12-14) as the user sees it.
 *
 * The row is wired in without anyone ticking a box, so the panel has to SAY
 * that — and it has to say it readably at tool-window widths, with the
 * "no port yet" reason spelled out instead of failing silently. `toBeVisible()`
 * only proves a non-empty box, so these assert real rects.
 */
async function openMcp(page: Page, knob = "") {
  const query = knob ? `?mcpsession=${knob}` : "";
  await page.goto(`/${query}`);
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("tab-manage").click();
  await page.getByTestId("manage-tab-mcp").click();
  await expect(page.getByTestId("mcp-server-row").first()).toBeVisible();
}

/** The banner must sit inside the panel, wrap instead of overflowing, and be
 *  tall enough to be read (a status nobody can read is no status). */
async function expectBannerInside(page: Page) {
  const banner = page.getByTestId("mcp-auto-state");
  await expect(banner).toBeVisible();
  const box = (await banner.boundingBox())!;
  const app = (await page.locator(".app").first().boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(app.x - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(app.x + app.width + 1);
  // One short sentence at 360px wraps to a few lines; a 200px+ tall banner
  // would mean the text stacked into a column instead of wrapping.
  expect(box.height).toBeLessThan(140);
  const overflow = await banner.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  // The panel itself must not have grown a horizontal scrollbar.
  const docOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(docOverflow).toBeLessThanOrEqual(1);
}

for (const width of [360, 430]) {
  test(`the automatic connection is announced inside the panel at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await openMcp(page);

    const banner = page.getByTestId("mcp-auto-state");
    await expect(banner).toHaveAttribute("data-state", "connected");
    // It must name the manual off switch, or the user has no way to stop it.
    await expect(banner).toContainText("master switch");
    await expect(page.getByTestId("mcp-auto-hint")).toHaveCount(0);
    await expectBannerInside(page);

    // The row itself stays read-only: the lifecycle belongs to the switch.
    await expect(page.getByTestId("mcp-readonly-jetbrains")).toBeVisible();
    await expect(page.getByTestId("mcp-remove-jetbrains")).toHaveCount(0);
    await expect(page.getByTestId("mcp-edit-jetbrains")).toHaveCount(0);
    await page.screenshot({ path: `test-results/mcp-auto-connected-${width}.png` });
  });
}

test("a port that is not known yet is explained, not silently dropped", async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 760 });
  await openMcp(page, "portunknown");

  await expect(page.getByTestId("mcp-auto-state")).toHaveAttribute("data-state", "pending");
  const hint = page.getByTestId("mcp-auto-hint");
  await expect(hint).toBeVisible();
  // The backend's own settings key must never reach the screen.
  await expect(hint).not.toContainText("settings.jetbrainsMcp");
  await expect(hint).toContainText("port");
  await expectBannerInside(page);
  await page.screenshot({ path: "test-results/mcp-auto-port-unknown-430.png" });
});

test("an IDE whose MCP server is off says where to turn it on", async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 760 });
  await openMcp(page, "ideoff");

  await expect(page.getByTestId("mcp-auto-state")).toHaveAttribute("data-state", "unavailable");
  const hint = page.getByTestId("mcp-auto-hint");
  await expect(hint).toContainText("MCP Server");
  // The registration survives: the row is still there, only unavailable.
  await expect(page.getByTestId("mcp-readonly-jetbrains")).toBeVisible();
  await expectBannerInside(page);
  await page.screenshot({ path: "test-results/mcp-auto-ide-off-430.png" });
});

test("with the master switch off the card stays visible, off, and can be turned back on", async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 760 });
  await openMcp(page, "off");

  await expect(page.getByTestId("mcp-auto-state")).toHaveAttribute("data-state", "disabled");
  await expect(page.getByTestId("mcp-readonly-jetbrains")).toBeVisible();
  const toggle = page.getByTestId("mcp-toggle-jetbrains");
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(page.getByTestId("mcp-toggle-jetbrains")).toHaveAttribute("aria-checked", "true");
  // Local immediate update reports pending (no pi marker yet), without a slow re-list.
  await expect(page.getByTestId("mcp-auto-state")).toHaveAttribute("data-state", "pending");
  // The file-based rows are untouched by the master switch.
  await expect(page.getByTestId("mcp-server-row").first()).toBeVisible();
  await page.screenshot({ path: "test-results/mcp-auto-switch-off-430.png" });
});

test("while the IDE's MCP server is off, the switch and Test connection are locked with a visible reason", async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 760 });
  await openMcp(page, "ideoff");

  const toggle = page.getByTestId("mcp-toggle-jetbrains");
  await expect(toggle).toBeDisabled();
  await expect(page.getByTestId("mcp-probe-jetbrains")).toBeDisabled();
  await expect(page.getByTestId("mcp-auto-hint")).toBeVisible();
  await expect(page.getByTestId("mcp-auto-hint")).toContainText("MCP Server");
  await expectBannerInside(page);
});
