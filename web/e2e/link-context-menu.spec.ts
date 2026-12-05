import { expect, test, type Page } from "@playwright/test";

/**
 * spec 20261204-221808 §7.6：文件 / 目录链接右键菜单的 e2e。
 *
 * 覆盖：三处位置都出菜单、菜单项按类型与能力分支、**几何断言**（四边在窗口内，
 * 不用 `toBeVisible`——它会放过出界元素）、Esc / 外部点击关闭、非链接处右键不受
 * 影响、互联网路径不出本菜单。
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

async function pushIde(page: Page, data: Record<string, unknown>) {
  await page.evaluate((d) => window.__piMockIde?.(d), data);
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

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toBeVisible();
});

test("a file link in a message opens a menu with reveal / open in IDE / copy", async ({ page }) => {
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  const link = page.locator(".markdown .file-link").first();
  await expect(link).toHaveCount(1);
  await link.click({ button: "right" });

  const menu = page.getByTestId("link-context-menu");
  await expect(menu).toHaveCount(1);
  await expect(page.getByTestId("link-menu-reveal")).toHaveCount(1);
  await expect(page.getByTestId("link-menu-openInIde")).toHaveCount(1);
  await expect(page.getByTestId("link-menu-copyPath")).toHaveCount(1);
});

test("the menu stays inside the viewport on all four edges", async ({ page }) => {
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  const link = page.locator(".markdown .file-link").first();
  await expect(link).toHaveCount(1);
  // 右键落在链接上，但坐标贴近视口右下角：菜单必须被夹回窗口内。
  const viewport = page.viewportSize()!;
  await link.dispatchEvent("contextmenu", {
    clientX: viewport.width - 2,
    clientY: viewport.height - 2,
    bubbles: true,
  });

  const menu = page.getByTestId("link-context-menu");
  await expect(menu).toHaveCount(1);
  const rect = await menu.boundingBox();
  expect(rect).not.toBeNull();
  expect(rect!.x).toBeGreaterThanOrEqual(0);
  expect(rect!.y).toBeGreaterThanOrEqual(0);
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(viewport.width);
  expect(rect!.y + rect!.height).toBeLessThanOrEqual(viewport.height);
});

test("a directory candidate becomes a link only when the backend says it is a dir", async ({ page }) => {
  await setKnobs(page, { probe: { "src/components": "dir" } });
  await ask(page, "look at src/components please");

  const dirLink = page.locator(".markdown .dir-link").first();
  await expect(dirLink).toHaveCount(1);
  await dirLink.click({ button: "right" });

  const menu = page.getByTestId("link-context-menu");
  await expect(menu).toHaveCount(1);
  // 目录不能在编辑器打开（Q3）。
  await expect(page.getByTestId("link-menu-openDir")).toHaveCount(1);
  await expect(page.getByTestId("link-menu-openInIde")).toHaveCount(0);
  await expect(page.getByTestId("link-menu-copyPath")).toHaveCount(1);
});

test("a missing path is never linkified", async ({ page }) => {
  await setKnobs(page, { probe: {} });
  await ask(page, "look at src/nope please");
  await expect(page.locator(".markdown .dir-link")).toHaveCount(0);
});

test("capability loss is shown explicitly instead of silently doing nothing", async ({ page }) => {
  await setKnobs(page, {
    probe: { "src/App.tsx": "file" },
    capabilities: { canRevealFile: false, canOpenDirectory: true },
  });
  await ask(page, "show me src/App.tsx");

  await page.locator(".markdown .file-link").first().click({ button: "right" });
  const reveal = page.getByTestId("link-menu-reveal");
  await expect(reveal).toHaveCount(1);
  await expect(reveal).toBeDisabled();
});

test("Escape closes the menu", async ({ page }) => {
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  await page.locator(".markdown .file-link").first().click({ button: "right" });
  await expect(page.getByTestId("link-context-menu")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("link-context-menu")).toHaveCount(0);
});

test("an outside click closes the menu", async ({ page }) => {
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  await page.locator(".markdown .file-link").first().click({ button: "right" });
  await expect(page.getByTestId("link-context-menu")).toHaveCount(1);
  await page.mouse.click(5, 5);
  await expect(page.getByTestId("link-context-menu")).toHaveCount(0);
});

test("right-clicking away from a link is not intercepted", async ({ page }) => {
  await ask(page, "hello there");
  // 非链接处：不得出现本菜单（FR-11）。
  await page.locator(".markdown").first().click({ button: "right", position: { x: 2, y: 2 } });
  await expect(page.getByTestId("link-context-menu")).toHaveCount(0);
});

test("an internet path never gets this menu", async ({ page }) => {
  await ask(page, "see https://example.com/a/b for details");
  const links = page.locator(".markdown .file-link");
  await expect(links).toHaveCount(0);
});

test("a composer @path chip opens the menu", async ({ page }) => {
  await setKnobs(page, { probe: { src: "dir" } });
  await pushIde(page, { kind: "refs", files: [{ path: "src", dir: true }] });

  const token = page.getByTestId("ref-token").first();
  await expect(token).toHaveCount(1);
  await token.click({ button: "right" });
  await expect(page.getByTestId("link-context-menu")).toHaveCount(1);
  await expect(page.getByTestId("link-menu-openDir")).toHaveCount(1);
});

test("a tool card path button opens the menu without folding the card", async ({ page }) => {
  await setKnobs(page, { probe: { "src/main.tsx": "file" } });
  await ask(page, "fold probe");

  const card = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const head = card.locator(".tool-card-head");
  // 等卡片状态稳定后再取基线（首次挂载时 aria-expanded 可能还是 null）。
  await expect(head).toHaveAttribute("aria-expanded", /true|false/);
  const before = await head.getAttribute("aria-expanded");

  await card.getByTestId("tool-file-link").click({ button: "right" });
  await expect(page.getByTestId("link-context-menu")).toHaveCount(1);
  await expect(page.getByTestId("link-menu-reveal")).toHaveCount(1);
  // 右键不得触发折叠（FR-12）。
  expect(await head.getAttribute("aria-expanded")).toBe(before);
});

test("reveal hands the path to the bridge", async ({ page }) => {
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  await page.locator(".markdown .file-link").first().click({ button: "right" });
  await page.getByTestId("link-menu-reveal").click();
  // 成功后菜单关闭，且路径确实到了桥接层。
  await expect(page.getByTestId("link-context-menu")).toHaveCount(0);
  const echoed = await page.evaluate(() => sessionStorage.getItem("pi-mock-reveal-path"));
  expect(echoed).toBe("src/App.tsx");
});

test("a refused reveal keeps the menu open and shows why", async ({ page }) => {
  await setKnobs(page, { probe: { "src/App.tsx": "file" }, remote: true });
  await ask(page, "show me src/App.tsx");

  await page.locator(".markdown .file-link").first().click({ button: "right" });
  await page.getByTestId("link-menu-reveal").click();
  // 失败必须可见：菜单留着并显示原因，不能关掉假装成功。
  await expect(page.getByTestId("link-context-menu")).toHaveCount(1);
  await expect(page.getByTestId("link-menu-error")).toHaveCount(1);
});

test("copying the path closes the menu, like every other action", async ({ page }) => {
  // 用户反馈：点了「复制路径」菜单还留在原地，这不符合使用习惯——任何
  // 成功的菜单动作都该让菜单消失（失败才留着显示原因）。
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  await page.locator(".markdown .file-link").first().click({ button: "right" });
  await expect(page.getByTestId("link-context-menu")).toHaveCount(1);
  await page.getByTestId("link-menu-copyPath").click();

  await expect(page.getByTestId("link-context-menu")).toHaveCount(0);
  // 复制的是探测给出的绝对路径，不是链接原文。
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain("src/App.tsx");
});

test("copying uses the path resolved when the menu opened, never a second probe", async ({ page }) => {
  // 复制必须用**开菜单时**已解析的绝对路径。菜单打开后再探一次会多一次桥接
  // 往返：JCEF 下 clipboard 走 execCommand 回退，那一下已经不在点击的激活窗口
  // 里，复制会失败 → 菜单留在原地，正是用户反馈的那个现象。
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  await page.locator(".markdown .file-link").first().click({ button: "right" });
  await expect(page.getByTestId("link-context-menu")).toHaveCount(1);

  // 菜单打开后路径不再可探测（文件被删 / 桥接变慢）：复制仍要拿到开菜单时
  // 的绝对路径，而不是退回链接原文。
  await setKnobs(page, { probe: { "src/App.tsx": "none" } });
  await page.getByTestId("link-menu-copyPath").click();

  await expect(page.getByTestId("link-context-menu")).toHaveCount(0);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toBe("/tmp/mock-project/src/App.tsx");
});

test("a directory link's left click does nothing — the IDE cannot open a directory", async ({ page }) => {
  // 用户口径：页面上直接点击，能用 IDE 打开就触发；不能用 IDE 打开就**不要触发**。
  // 目录不能在编辑器里打开，所以左键既不打开系统目录、也不闪 ✗。
  await setKnobs(page, { probe: { "src/components": "dir" } });
  await ask(page, "look at src/components please");

  const dirLink = page.locator(".markdown .dir-link").first();
  await expect(dirLink).toHaveCount(1);
  const before = await dirLink.textContent();
  await dirLink.click();

  // 没有交给桥接层（不打开系统目录），也没有失败标记。
  expect(await page.evaluate(() => sessionStorage.getItem("pi-mock-reveal-path"))).toBeNull();
  expect(await page.evaluate(() => sessionStorage.getItem("pi-mock-open-file"))).toBeNull();
  expect(await dirLink.textContent()).toBe(before);
});

test("a file link the IDE refuses does not flash a failure marker", async ({ page }) => {
  // 同一条口径：IDE 打不开就不触发——不要用 ✗ 把「点了没反应」变成另一种反馈。
  await page.goto("/?openFile=fail");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await setKnobs(page, { probe: { "src/App.tsx": "file" } });
  await ask(page, "show me src/App.tsx");

  const link = page.locator(".markdown .file-link").first();
  await expect(link).toHaveCount(1);
  const before = await link.textContent();
  await link.click();

  expect(await link.textContent()).toBe(before);
  expect(await page.evaluate(() => sessionStorage.getItem("pi-mock-open-file"))).toBeNull();
});

test("an http link opens through the OS browser, never through this menu", async ({ page }) => {
  // 用户口径：URL 超链接以操作系统打开。Kotlin 的 popupHandler / linkHandler 把
  // target=_blank 交给 BrowserUtil.browse；前端不得拦截，也不得把它当路径。
  await ask(page, "see https://example.com/a/b for details");

  const anchor = page.locator(".markdown a[href^='https://']").first();
  await expect(anchor).toHaveCount(1);
  await expect(anchor).toHaveAttribute("target", "_blank");
  // 右键不是文件系统路径 → 不出本菜单（CEF 默认菜单照旧）。
  await anchor.click({ button: "right" });
  await expect(page.getByTestId("link-context-menu")).toHaveCount(0);
});
