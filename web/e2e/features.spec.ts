import { test, expect } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";
// Importing App pulls the whole UI graph (bridge, store, components) — this
// doubles as a compile/load smoke test outside the browser bundle.
import App, { ErrorBoundary } from "../src/App";

/**
 * Feature e2e against the MockBridge (vite dev server): @ file completion,
 * code-block copy button, error boundary.
 */

test.beforeEach(async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toBeVisible();
});

test("@ file completion filters and inserts the selected path", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.pressSequentially("@sto");
  const menu = page.getByTestId("file-menu");
  await expect(menu).toBeVisible();
  await expect(menu.locator(".file-item")).toHaveCount(1);
  await expect(menu.locator(".file-item").first()).toContainText("src/store/store.ts");

  await page.keyboard.press("Enter");
  // 045 / FR-5a: a reference token carries the unified two-space trailing,
  // the same text a drag or a paste produces.
  await expect(input).toHaveValue("@src/store/store.ts  ");
  // Menu closes once the token is complete (the trailing space ends the query).
  await expect(menu).toBeHidden();
});

test("@ file menu escape closes the menu but keeps the typed text", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.pressSequentially("@");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("file-menu")).toBeHidden();
  await expect(input).toHaveValue("@");
});

test("code block copy button copies the code and flashes a check", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByTestId("composer-input").fill("show me a code block");
  await page.getByTestId("send-btn").click();

  // The file-link at the end of the final answer marks a settled stream —
  // clicking mid-stream would copy a partial block.
  await expect(page.locator(".markdown .file-link[data-path='src/store/store.ts']").first()).toBeVisible({
    timeout: 30_000,
  });

  const copyBtn = page.locator(".code-copy-btn").first();
  // The action bar is hover-only (041/047 revision): hover the block first,
  // exactly like a user does — the bar lives above the block, outside it.
  await page.locator(".markdown .block-shell pre").first().hover();
  await expect(copyBtn).toBeVisible();
  await copyBtn.click();
  await expect(copyBtn).toHaveText("✓");
  await expect(copyBtn).toHaveText("Copy", { timeout: 5_000 });

  const clip = await page.evaluate(() => navigator.clipboard.readText());
  // Trailing whitespace varies with platform line-ending rendering.
  expect(clip.replace(/\s+$/, "")).toBe("echo hello from mock pi");
});

test("error boundary wraps the app and is exported", async ({ page }) => {
  expect(typeof App).toBe("function");
  expect(typeof ErrorBoundary).toBe("function");
  // The whole app renders inside the boundary (no crash on boot).
  await expect(page.getByTestId("message-list")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toBeVisible();
});

test("edit tool call renders a foldable diff preview", async ({ page }) => {
  await page.getByTestId("composer-input").fill("edit something");
  await page.getByTestId("send-btn").click();
  const editCard = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) });
  await expect(editCard).toBeVisible({ timeout: 30_000 });

  const diff = editCard.locator(".tool-diff");
  // 20261207-234500 紧凑对齐：折叠态的 .tool-diff 是空壳，不再画那条 1px
  // 分隔线（它让 edit 卡比 bash 高 1px），所以折叠态断言「wrapper 在」而不是
  // 「可见」；展开态的可见性与内容在下方断言。
  await expect(diff).toHaveCount(1);
  // B 档：±计数在**头部**（不是第二行的折叠条），头部就是折叠开关。
  const stat = editCard.locator(".tool-card-head .tool-diff-stat");
  await expect(stat).toContainText("+5");
  await expect(stat).toContainText("-3");
  // 右侧不再有「无文字的按钮」（caret 已去掉）；折叠状态挂在头部。
  await expect(editCard.locator(".tool-caret")).toHaveCount(0);
  const head = editCard.locator(".tool-card-head");
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(diff.locator(".diff-line")).toHaveCount(0);
  // write / edit 成功时那句成功文案不渲染输出块。
  await expect(editCard.locator(".tool-output")).toHaveCount(0);
  // 点 ±计数这类**非空白**区域不折叠（只有空白才是开关）——时长已移除
  //（20261207-124311-edit-count-position），由最右端的计数接管该位置的点击语义。
  await editCard.locator(".tool-diff-stat").click();
  await expect(head).toHaveAttribute("aria-expanded", "false");

  // 点卡片空白处（头部）即可展开 —— 开关是整张卡片。
  await editCard.locator(".tool-name").click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(diff.locator(".diff-line.diff-del").first()).toContainText("createRoot");
  await expect(diff.locator(".diff-line.diff-add", { hasText: "StrictMode" }).first()).toBeVisible();
  await expect(editCard.locator(".tool-output")).toHaveCount(0);
  // Well under the 500-line cap: no Show all button.
  await expect(diff.locator(".diff-show-all")).toHaveCount(0);
});

test("write tool call starts folded and unfolds from the head", async ({ page }) => {
  // ?panel=1 的 scripted run 里有一条权威形状的 write（src/feature.ts）。
  await gotoWithRunningPi(page, "/?panel=1&pistate=1");
  await page.getByTestId("composer-input").fill("write a file");
  await page.getByTestId("send-btn").click();
  const writeCard = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "write" }) });
  await expect(writeCard).toBeVisible({ timeout: 30_000 });

  const diff = writeCard.locator(".tool-diff");
  const head = writeCard.locator(".tool-card-head");
  // write 默认折叠：和 edit 一样，避免一次写文件就把会话铺长。
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(diff.locator(".diff-line")).toHaveCount(0);

  await writeCard.locator(".tool-name").click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(diff.locator(".diff-line.diff-add").first()).toContainText("export const feature = true;");
  await expect(writeCard.locator(".tool-output")).toHaveCount(0);

  await writeCard.locator(".tool-name").click();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(diff.locator(".diff-line")).toHaveCount(0);
});

test("a failed edit still shows the output that explains why", async ({ page }) => {
  // ?toolError=1：默认 edit 以错误结果收场。
  await gotoWithRunningPi(page, "/?toolError=1&pistate=1");
  await page.getByTestId("composer-input").fill("edit something");
  await page.getByTestId("send-btn").click();
  const editCard = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) });
  await expect(editCard).toBeVisible({ timeout: 30_000 });
  await expect(editCard).toHaveClass(/tool-error/);

  // 成功文案可以砍，错误原因不行：展开后必须看得见。
  await editCard.locator(".tool-name").click();
  await expect(editCard.locator(".tool-output")).toContainText("permission denied");
});

test("file path references render as clickable ide.openFile links", async ({ page }) => {
  await page.getByTestId("composer-input").fill("reference files");
  await page.getByTestId("send-btn").click();
  // Plain-text reference in the final answer, linkified with its :line suffix.
  const link = page.locator(".markdown .file-link[data-path='src/store/store.ts']").first();
  await expect(link).toBeVisible({ timeout: 30_000 });
  await expect(link).toHaveAttribute("data-line", "1");
  // http(s) "paths" must never be linkified.
  await expect(page.locator(".markdown .file-link[data-path^='http']")).toHaveCount(0);
});

test("edit tool card links its file and offers the IDE diff viewer", async ({ page }) => {
  await page.getByTestId("composer-input").fill("edit something");
  await page.getByTestId("send-btn").click();
  const editCard = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) });
  await expect(editCard).toBeVisible({ timeout: 30_000 });

  // The file path in the card is clickable (opens the file in the IDE).
  const fileLink = editCard.locator(".tool-file-link");
  await expect(fileLink).toBeVisible();
  await expect(fileLink).toContainText("src/main.tsx");

  // The Diff button launches the IDE's native diff viewer (mock resolves).
  const diffBtn = editCard.getByTestId("tool-diff-btn");
  await expect(diffBtn).toBeVisible();
  await diffBtn.click();
});
