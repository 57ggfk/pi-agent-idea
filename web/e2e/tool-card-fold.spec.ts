import { expect, test, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * 工具卡折叠的三条行为（真机内测反馈）：
 * 1. 点输出框（含文字下面的空白）不折叠 —— 输出框是用来读和选中的；
 * 2. 路径右侧的空白只折叠，不打开文件；点路径文字才打开文件；
 * 3. 展开时内容往下挤，卡片原地不动 —— 不能跳到底把自己推出视野。
 */

async function sendRound(page: Page, text: string) {
  await page.getByTestId("composer-input").fill(text);
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/, { timeout: 20_000 });
  await expect(page.getByTestId("status-dot")).not.toHaveClass(/busy/, { timeout: 30_000 });
}

test("clicking inside the tool output does not fold the card", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await sendRound(page, "fold probe");
  const card = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "bash" }) }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });

  const head = card.locator(".tool-card-head");
  await card.locator(".tool-name").click();
  await expect(head).toHaveAttribute("aria-expanded", "true");

  const out = card.locator(".tool-output");
  await expect(out).toBeVisible();
  // 点输出框（文字落在框里，框里还有文字下面的空白）——都不得折叠。
  await out.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
});

test("the blank next to the file path folds the card, the path text opens the file", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await sendRound(page, "fold probe");
  const card = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const head = card.locator(".tool-card-head");

  // 点路径文字 → 打开文件。
  await card.getByTestId("tool-file-link").click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("pi-mock-open-file")))
    .toBe("src/main.tsx");

  // 先展开卡片（点工具名），再点路径右侧的空白。
  await card.locator(".tool-name").click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await page.evaluate(() => sessionStorage.removeItem("pi-mock-open-file"));

  // 路径右侧的空白 → 不打开文件，只折叠。
  const pt = await page.evaluate(() => {
    const c = [...document.querySelectorAll(".tool-card")].find(
      (x) => (x.querySelector(".tool-name")?.textContent ?? "").trim() === "edit",
    );
    if (!c) return null;
    const btn = c.querySelector(".tool-file-link");
    const meta = c.querySelector(".tool-meta");
    if (!btn || !meta) return null;
    const br = btn.getBoundingClientRect();
    const mr = meta.getBoundingClientRect();
    return { x: Math.round((br.right + mr.left) / 2), y: Math.round(br.top + br.height / 2) };
  });
  expect(pt, "找不到路径右侧的空白").not.toBeNull();
  await page.mouse.click((pt as { x: number; y: number }).x, (pt as { x: number; y: number }).y);

  expect(await page.evaluate(() => sessionStorage.getItem("pi-mock-open-file"))).toBeNull();
  await expect(head).toHaveAttribute("aria-expanded", "false");
});

test("expanding a tool card pushes the content below down instead of jumping to the bottom", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  // 列表必须溢出，「往上跳」才是 pinned（贴底）状态下的行为；否则断言恒绿。
  let overflow = false;
  for (let i = 0; i < 4 && !overflow; i++) {
    await sendRound(page, "fold probe " + i);
    overflow = await page.evaluate(() => {
      const l = document.querySelector(".message-list") as HTMLElement;
      return l.scrollHeight > l.clientHeight + 1;
    });
  }
  expect(overflow, "列表始终没溢出，这条用例测不到跳底").toBe(true);

  // 停在底部（pinned）。
  await page.evaluate(() => {
    const l = document.querySelector(".message-list") as HTMLElement;
    l.scrollTop = l.scrollHeight;
  });
  await page.waitForTimeout(300);

  const last = page.locator(".tool-card").last();
  const head = last.locator(".tool-card-head");
  await expect(head).toBeVisible();
  const before = await head.boundingBox();

  await last.locator(".tool-name").click();
  await expect(head).toHaveAttribute("aria-expanded", "true");

  const after = await head.boundingBox();
  expect(
    Math.abs((after?.y ?? 0) - (before?.y ?? 0)),
    "展开时卡片自己往上跑了（列表跳底）",
  ).toBeLessThanOrEqual(1);
});

test("compact tool card geometry: real click still folds and output stays readable", async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await sendRound(page, "compact probe");
  const card = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "bash" }) }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const head = card.locator(".tool-card-head");

  // bash 无 diff，默认折叠：读真实渲染几何，不用 toBeVisible 敷衍。
  await expect(head).toHaveAttribute("aria-expanded", "false");
  const folded = await card.evaluate((c: HTMLElement) => {
    const h = c.querySelector(".tool-card-head") as HTMLElement;
    const ic = c.querySelector(".tool-icon") as HTMLElement;
    const hs = getComputedStyle(h);
    const is = getComputedStyle(ic);
    return {
      height: c.getBoundingClientRect().height,
      marginTop: getComputedStyle(c).marginTop,
      padTop: hs.paddingTop,
      padBottom: hs.paddingBottom,
      gap: hs.gap,
      iconW: is.width,
      iconH: is.height,
    };
  });
  expect(folded.height, "折叠态卡片应不高于 34px").toBeLessThanOrEqual(34);
  expect(folded.marginTop).toBe("6px");
  expect(folded.padTop).toBe("5px");
  expect(folded.padBottom).toBe("5px");
  expect(folded.gap).toBe("6px");
  expect(folded.iconW).toBe("20px");
  expect(folded.iconH).toBe("20px");

  // 真点击展开：输出区出现且留白收窄。
  await head.locator(".tool-name").click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  const out = card.locator(".tool-output");
  await expect(out).toBeVisible();
  const outGeo = await out.evaluate((o: HTMLElement) => {
    const s = getComputedStyle(o);
    return { padTop: s.paddingTop, padBottom: s.paddingBottom, maxH: s.maxHeight };
  });
  expect(outGeo.padTop).toBe("7px");
  expect(outGeo.padBottom).toBe("7px");
  expect(outGeo.maxH).toBe("200px");

  // 行为不变：真点击输出框（含文字下方空白）仍不折叠。
  await out.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
});
