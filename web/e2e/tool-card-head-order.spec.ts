import { expect, test, type Page } from "@playwright/test";

/**
 * edit/write 工具卡头部布局（spec 20261207-124311-edit-count-position）：
 * 1. 头部不再渲染时长（0.0s）——只对 write/edit；其它工具（bash）时长照旧；
 * 2. ±计数移到头部**最右侧**（.tool-meta 末位），贴右内边距，无元素比它更靠右；
 * 3. 计数右对齐在**收窄**头部（紧凑化 padding/gap）与当前头部下都稳；
 * 4. 长路径被 ellipsis 截断、绝不把 ±计数挤走（路径省略触发时机因少了时长而提前）；
 * 5. 点计数不折叠、不开文件；点工具名照旧折叠/展开（真点击）。
 *
 * 注：edit 折叠态下路径 <a> 是 flex:0 1 auto（shrink-to-fit），其右侧到 meta 之间
 * 的空白属于头部（点它折叠，既有设计），不是布局被拉散——meta 的 margin-left:auto
 * 负责吸收这段空白贴右，所以计数右对齐在几何层面是稳的。
 */

async function sendRound(page: Page, text: string) {
  await page.getByTestId("composer-input").fill(text);
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/, { timeout: 20_000 });
  await expect(page.getByTestId("status-dot")).not.toHaveClass(/busy/, { timeout: 30_000 });
}

async function editHeadGeom(page: Page) {
  return page.evaluate(() => {
    const card = [...document.querySelectorAll(".tool-card")].find(
      (c) => (c.querySelector(".tool-name")?.textContent ?? "").trim() === "edit",
    );
    if (!card) return null;
    const head = card.querySelector(".tool-card-head") as HTMLElement;
    const cs = getComputedStyle(head);
    const padRight = parseFloat(cs.paddingRight) || 0;
    const contentRight = head.getBoundingClientRect().right - padRight;
    const meta = head.querySelector(".tool-meta") as HTMLElement;
    const stat = head.querySelector(".tool-diff-stat") as HTMLElement;
    const args = head.querySelector(".tool-args") as HTMLElement;
    const sr = stat.getBoundingClientRect();
    let beyond = false;
    for (const el of Array.from(head.querySelectorAll("*"))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > sr.right + 0.5) beyond = true;
    }
    return {
      headPadding: cs.padding,
      headGap: cs.gap,
      statIsMetaLast: meta.lastElementChild === stat,
      statRight: Math.round(sr.right),
      contentRight: Math.round(contentRight),
      rightGap: Math.round(contentRight - sr.right),
      beyond,
      argsEllipsing: args.scrollWidth > args.clientWidth,
      // 路径是否已贴到 meta 左侧（说明 meta 之后的空白已被 margin-left:auto 吸收）
      argsRightVsMetaLeft: Math.round(meta.getBoundingClientRect().left - args.getBoundingClientRect().right),
    };
  });
}

test("edit head drops the duration while other tools keep theirs", async ({ page }) => {
  await page.goto("/");
  await sendRound(page, "head probe");
  const editCard = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) }).first();
  await expect(editCard).toBeVisible({ timeout: 30_000 });
  // FR-1：write/edit 头部不再有时长元素。
  await expect(editCard.locator(".tool-card-head .tool-duration")).toHaveCount(0);

  // FR-2：改动不外溢——bash 卡时长照旧。
  const bashCard = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "bash" }) }).first();
  await expect(bashCard).toBeVisible({ timeout: 30_000 });
  await expect(bashCard.locator(".tool-card-head .tool-duration")).toHaveCount(1);
});

test("diff count is the rightmost element, flush right, stable in the current head", async ({ page }) => {
  await page.goto("/");
  await sendRound(page, "head probe");
  await expect(
    page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) }).first(),
  ).toBeVisible({ timeout: 30_000 });

  const g = await editHeadGeom(page);
  expect(g, "找不到 edit 卡").not.toBeNull();
  // FR-3：计数是 meta 的最后子元素（meta 贴右 → 计数即最右端）。
  expect(g!.statIsMetaLast, "±计数不是 meta 的最后子元素").toBe(true);
  // FR-4：计数贴头部内容右边界（与原时长同一间距），容差 2px。
  expect(Math.abs(g!.rightGap), "计数未贴右内边距（间距应与原时长一致，实际差 " + g!.rightGap + "px）").toBeLessThanOrEqual(2);
  // 没有元素比计数更靠右。
  expect(g!.beyond, "有元素排在计数右侧").toBe(false);
});

test("a long path ellipses instead of pushing the diff count away", async ({ page }) => {
  // ?longPath=1：mock 给 edit 一条很长的路径 + 长文件名，验证 FR-5 的反向——
  // 少了时长后路径**更早**进入省略态，计数不被挤走、始终贴右。
  // **窄视口**：集成分支把内容列放宽到 1040px（chat-area-width）后，这条长路径在
  // 默认 1280 宽面板里整条放得下、不再省略。用例要考的正是「省略态下计数不被挤走」，
  // 所以固定到窄列让省略真的发生（实测 760 视口：argsEllipsing=true、rightGap=0、头 38px）。
  await page.setViewportSize({ width: 760, height: 800 });
  await page.goto("/?longPath=1");
  await sendRound(page, "long path probe");
  await expect(
    page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) }).first(),
  ).toBeVisible({ timeout: 30_000 });

  const g = await editHeadGeom(page);
  expect(g, "找不到 edit 卡").not.toBeNull();
  // 路径被 ellipsis 截断（不是撑开把计数挤走）。
  expect(g!.argsEllipsing, "长路径没有被 ellipsis 截断").toBe(true);
  // 计数仍贴右、无人更靠右（没被挤走）。
  expect(g!.statIsMetaLast, "长路径下计数不再是 meta 末位").toBe(true);
  expect(Math.abs(g!.rightGap), "长路径下计数未贴右内边距").toBeLessThanOrEqual(2);
  expect(g!.beyond, "长路径下有元素排在计数右侧").toBe(false);
});

test("clicking the diff count neither folds nor opens; the tool name still toggles", async ({ page }) => {
  await page.goto("/");
  await sendRound(page, "head probe");
  const card = page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const head = card.locator(".tool-card-head");

  // 默认折叠；点 ±计数（度量区，非空白开关）→ 不折叠、不打开文件。
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await card.locator(".tool-diff-stat").click();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  expect(await page.evaluate(() => sessionStorage.getItem("pi-mock-open-file"))).toBeNull();

  // 点工具名（空白区）→ 展开，开关语义未被移位破坏。
  await card.locator(".tool-name").click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(card.locator(".tool-diff")).toBeVisible();

  // 展开态点计数 → 仍展开（不切换）。
  await card.locator(".tool-diff-stat").click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => sessionStorage.getItem("pi-mock-open-file"))).toBeNull();
});

test("compact head (merging tool-call-box-compact): count still flush right, path still ellipses", async ({ page }) => {
  // 集成分支上「工具调用框紧凑化」已经真在 CSS 里（styles.css 2739 起 prototype 节：
  // head padding 5px 10px / gap 6px / icon 20px / output 7px 12px·200px），不再用
  // addStyleTag 模拟 —— 直接对真实合并后的头部断言。
  // **窄视口**：集成分支把内容列放宽到 1040px（chat-area-width），默认 1280 宽面板下
  // ?longPath=1 的长路径整条放得下、不省略。用例要考「紧凑头部里省略发生且计数不被挤走」，
  // 所以固定到窄列让省略真的发生。
  await page.setViewportSize({ width: 760, height: 800 });
  await page.goto("/?longPath=1");
  await sendRound(page, "compact head probe");
  await expect(
    page.locator(".tool-card", { has: page.locator(".tool-name", { hasText: "edit" }) }).first(),
  ).toBeVisible({ timeout: 30_000 });

  const g = await editHeadGeom(page);
  expect(g, "找不到 edit 卡").not.toBeNull();
  // 1) 紧凑头部里右对齐仍稳：meta 内末位计数、贴内容右边界（margin-left:auto
  //    那条规则仍生效，两套同名规则覆盖后不回归）。
  expect(g!.headPadding, "头部未按紧凑值收窄").toContain("10px");
  expect(g!.statIsMetaLast, "紧凑头部里计数不是 meta 末位").toBe(true);
  expect(Math.abs(g!.rightGap), "紧凑头部里计数未贴右内边距").toBeLessThanOrEqual(2);
  expect(g!.beyond, "紧凑头部里有元素排在计数右侧").toBe(false);
  // 2) 右侧视觉间距：padding-right 仍是 10px（10px 视觉间距，不紧贴、无空洞）。
  // 3) 长路径照旧 ellipsis，计数不被挤走。
  expect(g!.argsEllipsing, "紧凑头部下长路径没有省略").toBe(true);
});
