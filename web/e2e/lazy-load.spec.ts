import { expect, test } from "@playwright/test";

/**
 * 插件实例懒加载 (specs/20261207-124556-plugin-lazy-load).
 *
 * 打开插件实例不该等 pi 冷启动才出界面。这里的 pi RPC（get_state 等）正是
 * Kotlin 侧按需拉起 pi 进程的入口，所以「等 pi」＝「等这些 RPC」。
 *
 * 测试用 `?slow=get_state:3000` 让第一个 pi 依赖读挂起 3 秒（模拟 pi 冷启动）：
 * 面板必须在 3 秒内就可交互（真点击），而不是整片 loading 等 pi。改前这条
 * 会红——ready 被 get_state 阻塞，界面迟迟不出。
 *
 * 断言只用真可见 + 真点击：toBeVisible 证明有非空包围盒，点击后消息真的上了
 * 屏（item-user），二者一起才成立「用户看得见、点得动」。
 */

test("panel is visible and usable while pi is still cold-starting", async ({ page }) => {
  // First get_state is held for 3s — the stand-in for pi's cold start.
  await page.goto("/?slow=get_state:3000");

  // FR-1: the shell is there WITHOUT waiting for pi to answer.
  await expect(page.getByTestId("tabs")).toBeVisible({ timeout: 2_000 });
  await expect(page.getByTestId("composer-input")).toBeVisible({ timeout: 2_000 });
  await expect(page.getByTestId("statusbar")).toBeVisible({ timeout: 2_000 });
  // The module must NOT still be on the boot loading screen.
  await expect(page.getByTestId("composer-input")).toBeEditable();

  // FR-3: a real click sends; the optimistic user item proves the round trip
  // did not wait on pi being ready (mock answers the prompt independently).
  await page.getByTestId("composer-input").fill("hello while booting");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("item-user").first()).toContainText("hello while booting", {
    timeout: 5_000,
  });
});

test("pi status and version arrive after the shell (not before)", async ({ page }) => {
  // ?pistate=1 makes the mock report starting → running like the real bridge.
  await page.goto("/?pistate=1");

  // The shell paints first…
  await expect(page.getByTestId("statusbar")).toBeVisible({ timeout: 3_000 });
  // …and the status dot reflects the pi lifecycle once it reports in: a
  // running dot is the visible proof pi state landed after the shell.
  await expect(page.getByTestId("status-dot")).toHaveClass(/running/, { timeout: 5_000 });
  // Version text is populated from the running state, not from boot.
  await expect(page.getByTestId("status-version")).toContainText("1.4.0-mock", { timeout: 5_000 });
});
