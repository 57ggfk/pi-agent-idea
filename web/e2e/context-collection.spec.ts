import { expect, test } from "@playwright/test";

declare global {
  interface Window {
    __piMockIde?: (data: unknown) => void;
  }
}

async function pushContext(page: import("@playwright/test").Page, blocks: unknown[]): Promise<void> {
  await page.evaluate((items) => window.__piMockIde?.({ kind: "context", blocks: items }), blocks);
}

test.describe("Issue #40 context collection", () => {
  test("terminal context renders, preserves draft, does not auto-send, and is removable", async ({ page }) => {
    await page.goto("/?mock=1");
    await expect(page.getByTestId("composer-input")).toBeVisible();
    await page.getByTestId("composer-input").fill("我的草稿");
    const before = await page.locator(".item-user").count();

    await pushContext(page, [
      {
        id: "ctx-terminal-1",
        kind: "terminal",
        source: "Terminal — build",
        content: "FAIL: expected 1 but was 2",
        truncated: true,
        note: "已截断：仅保留最近 200 行（共 350 行）",
        itemCount: 200,
      },
    ]);

    const chip = page.getByTestId("context-block");
    await expect(chip).toHaveCount(1);
    await expect(chip).toContainText("Terminal — build");
    await expect(chip).toContainText("已截断");
    expect(await page.getByTestId("composer-input").inputValue()).toBe("我的草稿");
    expect(await page.locator(".item-user").count()).toBe(before);

    await page.getByTestId("context-block-remove").click();
    await expect(chip).toHaveCount(0);
    expect(await page.getByTestId("composer-input").inputValue()).toBe("我的草稿");
  });

  test("problems context truncates, sends once with formatted context, and clears after send", async ({ page }) => {
    await page.goto("/?mock=1");
    await expect(page.getByTestId("composer-input")).toBeVisible();
    await pushContext(page, [
      {
        id: "ctx-problems-1",
        kind: "problems",
        source: "src/Main.kt",
        content: "- [ERROR] Unresolved reference: foo (src/Main.kt:12:5, inspection=KotlinUnresolvedReferenceInspection)",
        truncated: true,
        note: "已截断：共 120 条，仅包含前 50 条",
        itemCount: 50,
      },
    ]);
    const chip = page.getByTestId("context-block");
    await expect(chip).toHaveCount(1);
    await expect(chip).toContainText("已截断：共 120 条");
    // No auto-send on injection.
    await expect(page.locator(".item-user")).toHaveCount(0);

    await page.getByTestId("composer-input").fill("解释这些问题");
    await page.getByTestId("composer-input").press("Enter");
    await expect(page.locator(".item-user")).toHaveCount(1);
    await expect(page.locator(".item-user").first()).toContainText("解释这些问题");
    await expect(page.locator(".item-user").first()).toContainText("Unresolved reference: foo");
    await expect(chip).toHaveCount(0);
  });
});
