/**
 * 真机验收（spec 20261204-221808 T12c）：在**真实 PyCharm** 里驱动真实插件。
 *
 * 与 web/e2e 的区别：这里没有 mock 桥接——`ide.probePaths` / `ide.revealPath` /
 * `ide.pathCapabilities` 全部走真实 Kotlin 与真实文件系统，菜单项是否可用由
 * 平台能力真实决定。
 *
 * 前置：PyCharm 打开 test/e2e-project（已信任），`-Dide.browser.jcef.debug.port=9223`
 * 且 `PI_AGENT_EXECUTABLE` 指向 mock-pi.mjs（回复确定、不需要真实模型凭据）。
 *
 * 用法：node scripts/verify-link-menu-real.mjs [--cdp http://127.0.0.1:9223]
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

// playwright 装在 web/node_modules；本脚本在 scripts/ 下，必须显式解析。
const require = createRequire(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "package.json"),
);
const { chromium } = require("playwright");

const cdpArg = process.argv.indexOf("--cdp");
const CDP = cdpArg > -1 ? process.argv[cdpArg + 1] : "http://127.0.0.1:9223";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.connectOverCDP(CDP, { noDefaults: true });
const page = browser
  .contexts()
  .flatMap((c) => c.pages())
  .find((p) => p.url().startsWith("http://127.0.0.1"));

if (!page) {
  console.error("REAL-VERIFY FAIL: Pi Agent page not found on CDP targets (工具窗没开？)");
  process.exit(1);
}
console.log(`attached to ${page.url()}\n`);

try {
  await page.waitForSelector('[data-testid="composer-input"]', { timeout: 60_000 });
  check("插件已加载且工具窗可用（composer 可见）", true);

  const st = await page.evaluate(() => {
    const s = window.__piStore?.getState?.() ?? {};
    return { projectPath: s.projectPath, bridgeKind: s.bridgeKind, piVersion: s.piVersion };
  });
  check(
    "桥接是真实 JCEF（非 mock）且项目根正确",
    st.bridgeKind === "jcef" && !!st.projectPath,
    `bridge=${st.bridgeKind} root=${st.projectPath} pi=${st.piVersion}`,
  );

  /** 发一条 prompt，等回复落地。 */
  async function ask(text) {
    const before = await page.locator('[data-testid="item-assistant"]').count();
    await page.fill('[data-testid="composer-input"]', text);
    await page.press('[data-testid="composer-input"]', "Enter");
    await page.waitForFunction(
      (n) => document.querySelectorAll('[data-testid="item-assistant"]').length > n,
      before,
      { timeout: 30_000 },
    );
    await page.waitForTimeout(800);
  }

  /** 在最新一条回复里找链接（file 或 dir）。 */
  async function findLink(sel) {
    const items = page.locator('[data-testid="item-assistant"]');
    const n = await items.count();
    for (let i = n - 1; i >= 0; i--) {
      const loc = items.nth(i).locator(sel);
      if ((await loc.count()) > 0) return loc.first();
    }
    return null;
  }

  /** 右键并等菜单；返回菜单项快照。 */
  async function openMenu(link) {
    await link.scrollIntoViewIfNeeded();
    await link.click({ button: "right" });
    await page.waitForSelector('[data-testid="link-context-menu"]', { timeout: 10_000 });
    return page.evaluate(() => {
      const menu = document.querySelector('[data-testid="link-context-menu"]');
      if (!menu) return null;
      const r = menu.getBoundingClientRect();
      return {
        items: [...menu.querySelectorAll('[role="menuitem"]')].map((b) => ({
          id: b.getAttribute("data-testid"),
          label: (b.textContent ?? "").trim(),
          disabled: b.hasAttribute("disabled") || b.getAttribute("aria-disabled") === "true",
        })),
        rect: { x: r.x, y: r.y, w: r.width, h: r.height },
        viewport: { w: window.innerWidth, h: window.innerHeight },
      };
    });
  }

  const menuCount = () => page.locator('[data-testid="link-context-menu"]').count();

  // mock-pi 会回显 prompt。正文识别要求路径带分隔符或反引号，所以 prompt 里
  // 用反引号包住路径（pi 实际输出也常这样）。
  // ── 1. 文件链接：真实存在的 hello.py ────────────────────────────────────
  await ask("check `hello.py` and `README.md`");
  const fileLink = await findLink(".markdown .file-link");
  if (!fileLink) {
    const texts = await page.evaluate(() =>
      [...document.querySelectorAll(".markdown code, .markdown .file-link")].map((e) => e.textContent),
    );
    check("文件链接被识别（真实磁盘存在）", false, `未找到 .file-link；code/links=${JSON.stringify(texts.slice(-8))}`);
  } else {
    const p = await fileLink.getAttribute("data-path");
    check("文件链接被识别（真实磁盘存在）", true, `data-path=${p}`);
    const snap = await openMenu(fileLink);
    const ids = (snap?.items ?? []).map((i) => i.id);
    check(
      "文件菜单三项：打开所在目录 / 在 IDE 中打开 / 复制路径",
      ids.includes("link-menu-reveal") &&
        ids.includes("link-menu-openInIde") &&
        ids.includes("link-menu-copyPath"),
      ids.join(", "),
    );
    const reveal = snap?.items.find((i) => i.id === "link-menu-reveal");
    check(
      "Windows 上「打开所在目录」可用（真实平台能力，非 mock）",
      !!reveal && !reveal.disabled,
      reveal ? `label="${reveal.label}" disabled=${reveal.disabled}` : "缺失",
    );
    check(
      "菜单四边在视口内",
      !!snap &&
        snap.rect.x >= 0 &&
        snap.rect.y >= 0 &&
        snap.rect.x + snap.rect.w <= snap.viewport.w &&
        snap.rect.y + snap.rect.h <= snap.viewport.h,
      snap ? JSON.stringify(snap.rect) : "",
    );
    // 真实动作：点「打开所在目录」，菜单必须关闭（成功即关）。
    await page.click('[data-testid="link-menu-reveal"]');
    await page.waitForTimeout(1500);
    check("点「打开所在目录」后菜单关闭（成功即消失）", (await menuCount()) === 0);
    check("动作未报错（无失败提示残留）", (await page.locator('[data-testid="link-menu-error"]').count()) === 0);
  }

  // ── 2. 目录链接：真实存在的 .idea ───────────────────────────────────────
  // 目录候选只在**纯文本节点**里圈（`collectDirCandidates` 明确排除 `code`），
  // 所以这里不能用反引号。
  await ask("look at .idea/ please");
  const dirLink = await findLink(".markdown .dir-link");
  if (!dirLink) {
    check("目录链接 .idea 被识别（真实磁盘存在）", false, "未找到 .dir-link");
  } else {
    check("目录链接 .idea 被识别（真实磁盘存在）", true);
    const snap = await openMenu(dirLink);
    const ids = (snap?.items ?? []).map((i) => i.id);
    check(
      "目录菜单：打开目录 + 复制路径，且没有「在 IDE 中打开」",
      ids.includes("link-menu-openDir") &&
        ids.includes("link-menu-copyPath") &&
        !ids.includes("link-menu-openInIde"),
      ids.join(", "),
    );
    const openDir = snap?.items.find((i) => i.id === "link-menu-openDir");
    check(
      "「打开目录」可用（真实平台能力）",
      !!openDir && !openDir.disabled,
      openDir ? `label="${openDir.label}"` : "缺失",
    );
    await page.click('[data-testid="link-menu-openDir"]');
    await page.waitForTimeout(1500);
    check("点「打开目录」后菜单关闭", (await menuCount()) === 0);
  }

  // ── 3. 目录链接左键：不做任何事（不留痕迹） ────────────────────────────
  const dirLink2 = await findLink(".markdown .dir-link");
  if (dirLink2) {
    const before = await page.locator(".open-failed, [data-testid='open-failed']").count();
    await dirLink2.click();
    await page.waitForTimeout(800);
    const after = await page.locator(".open-failed, [data-testid='open-failed']").count();
    check("目录链接左键不做任何事（无 ✗ 闪烁）", after === before);
  }

  // ── 4. 不存在的路径：不成链接 ───────────────────────────────────────────
  await ask("look at `definitely-not-here-xyz.py` please");
  await page.waitForTimeout(1500);
  const ghostCount = await page
    .locator('[data-testid="item-assistant"]')
    .last()
    .locator('.file-link[data-path*="definitely-not-here-xyz"], .dir-link[data-path*="definitely-not-here-xyz"]')
    .count();
  check("不存在的路径不会变成链接（真实存在性判定）", ghostCount === 0, `ghost=${ghostCount}`);

  // ── 5. 复制路径：成功即关菜单 ───────────────────────────────────────────
  // 必须挑一条**真实存在**的文件链接（`hello.py`），不能用最后一条消息里的
  // ——那是不存在路径的提问，没有链接。
  const fileLink2 = page.locator('.markdown .file-link[data-path="hello.py"]').first();
  if ((await fileLink2.count()) > 0) {
    await openMenu(fileLink2);
    await page.click('[data-testid="link-menu-copyPath"]');
    await page.waitForTimeout(1200);
    const still = await menuCount();
    const errShown = await page.locator('[data-testid="link-menu-error"]').count();
    check(
      "点「复制路径」后菜单关闭（成功即消失）",
      still === 0,
      still > 0 ? `菜单仍在，错误提示=${errShown}` : "",
    );
  } else {
    check("复制路径用例能找到 hello.py 链接", false);
  }

  // ── 6. 非链接处右键：不受影响（不拦截默认菜单） ────────────────────────
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const body = page.locator('[data-testid="item-assistant"]').last();
  await body.click({ button: "right", position: { x: 5, y: 5 } });
  await page.waitForTimeout(600);
  check("非链接处右键不出本菜单（不拦截）", (await menuCount()) === 0);

  // ── 7. 真实平台能力值（记录用） ─────────────────────────────────────────
  const caps = await page.evaluate(async () => {
    const s = window.__piStore?.getState?.() ?? {};
    if (typeof s.pathCapabilities !== "function") return null;
    return await s.pathCapabilities();
  });
  check("真实平台能力可读（记录）", caps !== null, JSON.stringify(caps));
} catch (err) {
  check("驱动过程未抛异常", false, String(err?.message ?? err).slice(0, 300));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log("\nFAILED:");
  for (const f of failed) console.log(`  - ${f.name}${f.detail ? ` — ${f.detail}` : ""}`);
  process.exit(1);
}
