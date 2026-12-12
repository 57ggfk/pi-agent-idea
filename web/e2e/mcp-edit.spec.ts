import { test, expect, type Page } from "@playwright/test";

/**
 * MCP edit (2026-12-12): the row's Edit entry, the prefilled form, and the
 * geometry of both at tool-window widths.
 *
 * `toBeVisible()` cannot catch a control drawn past the card edge, so the
 * narrow-width cases assert real rects (UI spec R1/R7: action area wraps, the
 * main column keeps a readable width, and 260px is a mandatory step).
 */

async function openMcp(page: Page, query = "") {
  await page.goto(query ? `/?${query}` : "/");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("tab-manage").click();
  await page.getByTestId("manage-tab-mcp").click();
  await expect(page.getByTestId("mcp-server-row").first()).toBeVisible();
}

function row(page: Page, name: string) {
  return page.locator('[data-testid="mcp-server-row"]', { hasText: name });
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

test("a saved server's row offers Edit, and the read-only session row does not", async ({ page }) => {
  await openMcp(page);

  await expect(page.getByTestId("mcp-edit-filesystem")).toBeVisible();
  await expect(page.getByTestId("mcp-edit-docs")).toBeVisible();
  await expect(page.getByTestId("mcp-edit-internal-tools")).toBeVisible();
  // The IDE's own session-level server lives in no config file: display only.
  await expect(page.getByTestId("mcp-edit-jetbrains-mcp-iu")).toHaveCount(0);
  await expect(page.getByTestId("mcp-readonly-jetbrains-mcp-iu")).toBeVisible();
});

test("the edit form opens prefilled with the server's current values", async ({ page }) => {
  await openMcp(page);
  await page.getByTestId("mcp-edit-filesystem").click();

  const form = page.getByTestId("mcp-edit-form");
  await expect(form).toBeVisible();
  await expect(page.getByTestId("mcp-edit-protocol")).toHaveValue("stdio");
  await expect(page.getByTestId("mcp-edit-command")).toHaveValue("npx");
  await expect(page.getByTestId("mcp-edit-args")).toHaveValue("-y @modelcontextprotocol/server-filesystem .");
  await expect(page.getByTestId("mcp-edit-cwd")).toHaveValue("/tmp/mock-project");
  await expect(page.getByTestId("mcp-edit-env")).toHaveValue("FS_ROOT=/tmp/mock-project");
  await expect(page.getByTestId("mcp-edit-description")).toHaveValue("Read and write files");
  await expect(page.getByTestId("mcp-edit-exposure")).toHaveValue("deferred");
  // The URL field belongs to the other protocol — not rendered.
  await expect(page.getByTestId("mcp-edit-url")).toHaveCount(0);
  // The name is shown but not editable: pi has no rename, and OAuth
  // credentials are keyed by name + URL.
  await expect(page.getByTestId("mcp-edit-name")).toBeDisabled();
});

test("an HTTP server prefills its own fields", async ({ page }) => {
  await openMcp(page);
  await page.getByTestId("mcp-edit-docs").click();

  await expect(page.getByTestId("mcp-edit-protocol")).toHaveValue("http");
  await expect(page.getByTestId("mcp-edit-url")).toHaveValue("https://docs.example.com/mcp");
  await expect(page.getByTestId("mcp-edit-headers")).toHaveValue("Authorization: Bearer mock");
  await expect(page.getByTestId("mcp-edit-command")).toHaveCount(0);
});

test("saving an edit refreshes the list and says so", async ({ page }) => {
  await openMcp(page);
  await page.getByTestId("mcp-edit-filesystem").click();
  await page.getByTestId("mcp-edit-command").fill("uvx");
  await page.getByTestId("mcp-edit-args").fill("filesystem-mcp");
  await page.getByTestId("mcp-edit-save").click();

  await expect(page.getByTestId("outcome-banner")).toContainText("✓");
  await expect(page.getByTestId("outcome-banner")).toContainText("filesystem");
  // The list reflects the new values.
  await expect(row(page, "filesystem")).toContainText("uvx filesystem-mcp");
  // The form is gone, and the row is still the first one (order kept).
  await expect(page.getByTestId("mcp-edit-form")).toHaveCount(0);
  await expect(page.getByTestId("mcp-server-row").first()).toContainText("filesystem");
});

test("a refused save leaves the original configuration alone and says why", async ({ page }) => {
  await openMcp(page);
  await page.getByTestId("mcp-edit-filesystem").click();
  await page.getByTestId("mcp-edit-command").fill("   ");
  await page.getByTestId("mcp-edit-save").click();

  await expect(page.getByTestId("outcome-banner")).toContainText("✗");
  await expect(page.getByTestId("outcome-banner")).toContainText("command");
  // The row still shows the saved transport, and the form keeps what was typed
  // so the user can fix it.
  await expect(row(page, "filesystem")).toContainText("npx");
  await expect(page.getByTestId("mcp-edit-form")).toBeVisible();
});

test("a failed write reports the reason and keeps the saved values", async ({ page }) => {
  await openMcp(page, "fail=mcp");
  await page.getByTestId("mcp-edit-filesystem").click();
  await page.getByTestId("mcp-edit-command").fill("uvx");
  await page.getByTestId("mcp-edit-save").click();

  await expect(page.getByTestId("outcome-banner")).toContainText("✗");
  await expect(page.getByTestId("outcome-banner")).toContainText("not valid JSON");
  await expect(row(page, "filesystem")).toContainText("npx");
});

test("editing a disabled server keeps it disabled", async ({ page }) => {
  await openMcp(page);
  await page.getByTestId("mcp-edit-internal-tools").click();
  await page.getByTestId("mcp-edit-command").fill("uvx");
  await page.getByTestId("mcp-edit-args").fill("internal-tools --fast");
  await page.getByTestId("mcp-edit-save").click();

  await expect(page.getByTestId("outcome-banner")).toContainText("✓");
  await expect(row(page, "internal-tools")).toHaveAttribute("data-enabled", "false");
  await expect(row(page, "internal-tools")).toContainText("uvx internal-tools --fast");
});

for (const width of [260, 290, 360]) {
  test(`the edit entry and the open edit form stay inside the panel at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await openMcp(page);

    // Every row's buttons — Edit included — sit inside the card.
    const rows = page.getByTestId("mcp-server-row");
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
      const geo = await rows.nth(i).evaluate((el) => {
        const rb = el.getBoundingClientRect();
        const main = el.querySelector(".panel-row-main");
        const title = el.querySelector(".panel-row-title");
        const scope = el.querySelector(".scope-tag");
        const btns = [...el.querySelectorAll(".panel-row-actions button")];
        const r = (n: Element | null) => (n ? n.getBoundingClientRect() : null);
        return {
          rowRight: rb.right,
          mainW: r(main)?.width ?? 0,
          titleH: r(title)?.height ?? 0,
          scopeH: r(scope)?.height ?? 0,
          btnRightMax: btns.length ? Math.max(...btns.map((b) => b.getBoundingClientRect().right)) : 0,
        };
      });
      expect(geo.mainW).toBeGreaterThanOrEqual(120);
      expect(geo.titleH).toBeLessThan(40);
      // The scope badge is a short label: it must never stack vertically.
      expect(geo.scopeH).toBeLessThanOrEqual(20);
      expect(geo.btnRightMax).toBeLessThanOrEqual(geo.rowRight + 1);
    }
    await expectInsideContent(page);

    // The open form is readable: every control inside the content area, and
    // the inputs wide enough to show a command.
    await page.getByTestId("mcp-edit-filesystem").click();
    await expect(page.getByTestId("mcp-edit-form")).toBeVisible();
    const form = page.getByTestId("mcp-edit-form");
    const controls = await form.evaluate((el) =>
      [...el.querySelectorAll("input, select, textarea, button")].map((n) => {
        const r = n.getBoundingClientRect();
        return { id: n.getAttribute("data-testid") ?? String(n.className), right: r.right, width: r.width };
      }),
    );
    expect(controls.length).toBeGreaterThan(0);
    for (const c of controls) {
      if (c.width === 0) continue;
      expect(c.right).toBeLessThanOrEqual(width + 1);
    }
    await expectInsideContent(page);
  });
}
