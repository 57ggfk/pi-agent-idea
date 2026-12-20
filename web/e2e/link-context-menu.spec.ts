import { expect, test, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * spec 20261204-221808（原生菜单改造）：链接把路径交给 CEF 原生菜单的 e2e。
 *
 * 原生菜单**不在 DOM 里**（由 Kotlin 的 `contextMenuHandler` 往 `CefMenuModel`
 * 追加），所以这里能钉的是**通道本身**：
 * - 每个文件 / 目录链接都带 `href="pi-path:<encoded>"`，路径可无损还原——
 *   这是 CEF `CefContextMenuParams.linkUrl` 能拿到路径的**唯一**前提；
 * - 右键**不再被前端拦截**（不 `preventDefault`）：拦掉就等于没有菜单；
 * - 左键仍然拦掉 `pi-path:` 的默认导航，且 IDE 拒绝时不留痕迹；
 * - 判不出来（不存在 / 互联网路径）时**不成链接**，也就没有菜单。
 *
 * 菜单项集合、能力降级、动作结果由 Kotlin 侧 `LinkMenuTest` 钉死；菜单外观与
 * 真实动作只能真机确认。
 */

declare global {
  interface Window {
    __piMockIde?: (data: unknown) => void;
    __piMockPathKnobs?: (knobs: {
      probe?: Record<string, "file" | "dir" | "none">;
      capabilities?: { canRevealFile: boolean; canOpenDirectory: boolean };
      remote?: boolean;
    }) => void;
  }
}

async function setKnobs(
  page: Page,
  knobs: Parameters<NonNullable<Window["__piMockPathKnobs"]>>[0],
) {
  await page.evaluate((k) => window.__piMockPathKnobs?.(k), knobs);
}

/** Sends a prompt and waits for the assistant reply to land. */
async function ask(page: Page, text: string) {
  const input = page.getByTestId("composer-input");
  await input.fill(text);
  await input.press("Enter");
  await expect(page.getByTestId("item-assistant").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".markdown").first()).toBeVisible({ timeout: 15_000 });
}

/** 右键是否被前端拦截（`defaultPrevented`）。 */
async function contextMenuPrevented(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`no element for ${sel}`);
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  }, selector);
}

test.beforeEach(async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toBeVisible();
});

test("a file link carries its path in a pi-path href", async ({ page }) => {
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  const link = page.locator(".markdown .file-link").first();
  await expect(link).toHaveCount(1);
  // CEF 只认真链接：`linkUrl` 是原生菜单拿到路径的唯一通道。
  await expect(link).toHaveAttribute("href", /^pi-path:/);
  const href = await link.getAttribute("href");
  expect(decodeURIComponent((href ?? "").replace(/^pi-path:/, ""))).toBe("src/App.tsx");
});

test("right-clicking a link is never intercepted by the frontend", async ({ page }) => {
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");
  // 拦截 = 没有菜单：contextmenu 必须原样冒到 CEF 那一侧。
  expect(await contextMenuPrevented(page, ".markdown .file-link")).toBe(false);
});

test("a directory candidate becomes a link with a pi-path href only when it is a dir", async ({ page }) => {
  await setKnobs(page, { probe: { "src/components": "dir" } });
  await ask(page, "look at src/components");

  const dir = page.locator(".markdown .dir-link").first();
  await expect(dir).toHaveCount(1);
  await expect(dir).toHaveAttribute("href", /^pi-path:/);
  expect(
    decodeURIComponent(((await dir.getAttribute("href")) ?? "").replace(/^pi-path:/, "")),
  ).toBe("src/components");
  // 前端自绘菜单已删：目录没有「在 IDE 中打开」由 LinkMenuTest 钉死。
  await expect(page.getByTestId("link-context-menu")).toHaveCount(0);
});

test("a missing directory candidate is never linkified, so it has no menu", async ({ page }) => {
  // 目录候选必须经 `ide.probePaths` 确认（§7.3 前端不得凭后缀猜），所以
  // 「不存在」在这里表现为**不成链接**。带扩展名的文本路径由 `TEXT_FILE_RE`
  // 直接圈定（既有设计），它的「不存在」由 Kotlin 侧 `LinkMenu.decide` 拦在
  // 菜单之外（`LinkMenuTest`：kind=NONE → 不出菜单）。
  await setKnobs(page, { probe: {} });
  await ask(page, "look at src/nope please");
  await expect(page.locator(".markdown .dir-link")).toHaveCount(0);
});

test("an internet path never becomes a file link", async ({ page }) => {
  await ask(page, "see https://example.com/a.tsx");
  await expect(page.locator(".markdown .file-link")).toHaveCount(0);
});

test("a backticked bare file name becomes a link and keeps its code styling", async ({ page }) => {
  await setKnobs(page, { probe: { "hello.py": "file" } });
  await ask(page, "show me `hello.py`");

  const link = page.locator(".markdown .file-link").first();
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute("href", /^pi-path:/);
  // `<code>` 挂不了 href，所以外层包 `<a>`：内层 code 必须还在。
  await expect(link.locator("code")).toHaveCount(1);
});

test("a composer @path chip carries its path in a pi-path href", async ({ page }) => {
  await page.getByTestId("composer-input").fill("@src");
  const chip = page.getByTestId("ref-token").first();
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute("href", /^pi-path:/);
  expect(await contextMenuPrevented(page, ".ref-token")).toBe(false);
});

test("a tool card path link carries its path in a pi-path href", async ({ page }) => {
  await page.getByTestId("composer-input").fill("edit something");
  await page.getByTestId("send-btn").click();
  const card = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) });
  await expect(card).toBeVisible({ timeout: 30_000 });

  const fileLink = card.getByTestId("tool-file-link");
  await expect(fileLink).toHaveAttribute("href", /^pi-path:/);
  // 右键不得被前端拦截（也不触发卡片折叠）。
  expect(await contextMenuPrevented(page, ".tool-card .tool-file-link")).toBe(false);
});

test("left click on a pi-path link never navigates", async ({ page }) => {
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");
  const before = page.url();
  await page.locator(".markdown .file-link").first().click();
  // `pi-path:` 不可导航：URL 不变，页面不白屏。
  expect(page.url()).toBe(before);
  await expect(page.locator(".markdown").first()).toBeVisible();
});

test("a file link the IDE refuses does nothing at all", async ({ page }) => {
  await gotoWithRunningPi(page, "/?openFile=fail&pistate=1");
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  const link = page.locator(".markdown .file-link").first();
  const before = await link.textContent();
  await link.click();
  // 用户口径：不能用 IDE 打开就完全不触发——不闪 ✗、不留痕迹。
  expect(await link.textContent()).toBe(before);
  await expect(page.getByTestId("link-context-menu")).toHaveCount(0);
});
