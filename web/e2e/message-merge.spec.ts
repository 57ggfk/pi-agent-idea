import { test, expect, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * 同轮次 agent 消息合并（specs/20261207-124251-agent-message-merge）
 *
 * 合并口径：只合并同一次用户请求引发的、连续的 assistant 消息；出现用户
 * 消息即断开，不同轮次之间不合并。合并后只在开头显示一次 PI 主体
 * （data-testid="item-header-assistant"）。
 *
 * 两条用例：
 * 1. 走真实 UI：mock 一次 prompt 产生 user + 2 个 assistant（tool-call +
 *    summary），验证同轮合并——只有一个 header，单条消息锚点不丢。
 * 2. 注入跨轮次 items（绕开 mock 第二轮对 assistant 的原地替换怪癖）：
 *    验证 user 消息让合并断开——两个轮次各一个 header。
 *
 * store 注入路径用 __piStore（生产代码暴露的只读调试钩子），只对渲染层
 * 断言，不触碰 mock 的 RPC 状态机。
 */

const header = (page: Page) => page.getByTestId("item-header-assistant");

/** 直接把跨轮次 items 写进 store，测渲染层对数据结构的响应。 */
async function injectCrossRound(page: Page) {
  // The debug hook is set at module load; wait for it so setState never no-ops.
  await page.waitForFunction(
    () => (window as unknown as { __piStore?: unknown }).__piStore !== undefined,
  );
  await page.evaluate(() => {
    const store = (window as unknown as {
      __piStore?: { getState: () => unknown; setState: (s: { items: unknown[] }) => void };
    }).__piStore;
    const makeItem = (id: number, role: "user" | "assistant", text: string) => ({
      id,
      role,
      blocks: [{ kind: "text", text, done: true }],
      done: true,
    });
    store?.setState({
      items: [
        makeItem(100, "user", "question one"),
        makeItem(101, "assistant", "tool call reply"),
        makeItem(102, "assistant", "round one summary"),
        makeItem(103, "user", "question two"),
        makeItem(104, "assistant", "round two reply"),
      ],
    });
  });
}

test.beforeEach(async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toBeVisible();
});

test("same-round agent messages show the PI header once (real UI)", async ({ page }) => {
  await page.getByTestId("composer-input").fill("first prompt");
  await page.getByTestId("send-btn").click();

  await expect(page.getByTestId("item-user")).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator(".item-assistant")).toHaveCount(2, { timeout: 20_000 });

  // KEY (was RED, now GREEN): two assistant messages in one round → exactly one PI header.
  await expect(header(page)).toHaveCount(1);

  // Every message keeps its own DOM node + scroll anchor — merge must not delete messages.
  const anchors = await page.locator(".item-assistant[data-item-id]").count();
  expect(anchors).toBe(2);
});

test("a user message breaks the merge: each round shows its own header", async ({ page }) => {
  await injectCrossRound(page);

  // 3 assistants, but split across two rounds (u,a,a,u,a) → exactly 2 headers, not 1.
  await expect(page.locator(".item-assistant")).toHaveCount(3);
  await expect(header(page)).toHaveCount(2);

  // Every message keeps its own DOM node — merge hides the header only, never removes messages.
  const anchors = await page.locator(".item-assistant[data-item-id]").count();
  expect(anchors).toBe(3);
});
