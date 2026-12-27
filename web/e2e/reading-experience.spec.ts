import { expect, test, type Locator, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * Issue #38 — reading experience:
 *   1. rendered-block and whole-message zoom;
 *   2. selection toolbar (Copy / Quote only);
 *   3. exact Markdown copy at message and block level.
 *
 * These tests use the mock `?md=reading` fixture for the assistant reply and
 * send the same rich Markdown as the user prompt, so every block assertion
 * runs for both roles. Geometry assertions are real rect checks — visibility
 * alone is never treated as proof that a control is usable.
 */

const RICH = [
  "Reading sample SELECT_ME.",
  "",
  "| A | B |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  "```ts",
  "const answer = 42;",
  "```",
  "",
  "```mermaid",
  "graph TD;",
  "  A --> B;",
  "```",
  "",
  "```svg",
  '<svg viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="8"></circle></svg>',
  "```",
  "",
  "```latex",
  "E = mc^2",
  "```",
  "",
  "$$",
  "\\sum_{i=1}^{2} i",
  "$$",
].join("\n");

const normalize = (value: string) => value.replace(/\r\n/g, "\n");

function richItem(page: Page, role: "user" | "assistant"): Locator {
    return page.locator(`.item-${role}`).filter({ hasText: "Reading sample SELECT_ME." }).first();
}

async function settle(page: Page) {
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/, { timeout: 20_000 });
  await expect(page.getByTestId("status-dot")).not.toHaveClass(/busy/, { timeout: 45_000 });
}

async function sendRich(page: Page) {
  await gotoWithRunningPi(page, "/?md=reading&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("composer-input").fill(RICH);
  await page.getByTestId("send-btn").click();
  await settle(page);
  for (const role of ["user", "assistant"] as const) {
    const root = richItem(page, role);
    await expect(root.locator(".md-block").first()).toBeVisible({ timeout: 30_000 });
    await expect(root.locator(".latex-figure").first()).toBeVisible({ timeout: 30_000 });
    await expect(root.locator(".svg-figure").first()).toBeVisible({ timeout: 30_000 });
    await expect(root.locator(".mermaid-figure svg").first()).toBeVisible({ timeout: 30_000 });
  }
}

async function readClipboard(page: Page): Promise<string> {
  return normalize(await page.evaluate(() => navigator.clipboard.readText()));
}

async function clickBlockAction(block: Locator, selector: string) {
  await block.scrollIntoViewIfNeeded();
  await block.hover();
  // Rendered formulas live inside a hover-only `.copyable-frame`; hovering
  // the outer `.md-block` can land beside the formula and never reveal it.
  const frame = block.locator(".copyable-frame").first();
  const inlineWrap = block.locator(".inline-math-wrap").first();
  const revealRoot = (await frame.count()) > 0 ? frame : inlineWrap;
  if ((await revealRoot.count()) > 0) {
    await revealRoot.hover();
    // The bar reveals after a short dwell (wireBlockActions) so an in-flight
    // click on a link never gets stolen; clicking before it is interactive
    // makes Playwright wait on pointer-events and time out. Wait for the
    // reveal class before clicking — and re-hover after any scroll, because
    // scrollIntoViewIfNeeded can move the frame out from under the pointer.
    await expect(revealRoot).toHaveClass(/is-actions-visible/, { timeout: 5_000 });
  }
  const button = block.locator(selector).first();
  await button.scrollIntoViewIfNeeded();
  if ((await revealRoot.count()) > 0) {
    await revealRoot.hover();
    await expect(revealRoot).toHaveClass(/is-actions-visible/, { timeout: 5_000 });
  }
  await expect(button).toBeVisible();
  await button.click();
  return button;
}

async function clickCopyAction(block: Locator, selector: string) {
  const button = await clickBlockAction(block, selector);
  const isMarkdownAction = selector === ".copy-markdown-btn";
  await expect
    .poll(async () =>
      isMarkdownAction
        ? button.getAttribute("data-label")
        : (await button.textContent())?.trim(),
    )
    .toMatch(/^[✓✗]$/);
  return button;
}

async function selectSubstring(page: Page, rootSelector: string, needle: string): Promise<string> {
  // Bring the target into the viewport before creating the selection. A
  // programmatic Range on off-screen text makes the browser scroll it into
  // view, and that scroll is indistinguishable from a user scroll to the
  // selection toolbar (which intentionally hides on scroll).
  await page.evaluate(
    ({ rootSelector, needle }) => {
      const root = document.querySelector(rootSelector);
      if (!root) throw new Error(`missing selection root: ${rootSelector}`);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      let full = "";
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text;
        nodes.push(text);
        full += text.data;
      }
      const at = full.indexOf(needle);
      if (at < 0) throw new Error(`missing text "${needle}" under ${rootSelector}`);
      let acc = 0;
      for (const node of nodes) {
        const len = node.data.length;
        if (at < acc + len) {
          (node.parentElement ?? root).scrollIntoView({ block: "center", inline: "nearest" });
          return;
        }
        acc += len;
      }
    },
    { rootSelector, needle },
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)));
      }),
  );
  return page.evaluate(
    ({ rootSelector, needle }) => {
      const root = document.querySelector(rootSelector);
      if (!root) throw new Error(`missing selection root: ${rootSelector}`);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      let full = "";
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text;
        nodes.push(text);
        full += text.data;
      }
      const at = full.indexOf(needle);
      if (at < 0) throw new Error(`missing text "${needle}" under ${rootSelector}`);
      const locateStart = (offset: number) => {
        let acc = 0;
        for (const node of nodes) {
          const len = node.data.length;
          if (offset < acc + len) return { node, offset: offset - acc };
          acc += len;
        }
        const last = nodes[nodes.length - 1];
        return { node: last, offset: last.data.length };
      };
      const locateEnd = (offset: number) => {
        let acc = 0;
        for (const node of nodes) {
          const len = node.data.length;
          if (offset <= acc + len) return { node, offset: offset - acc };
          acc += len;
        }
        const last = nodes[nodes.length - 1];
        return { node: last, offset: last.data.length };
      };
      const start = locateStart(at);
      const end = locateEnd(at + needle.length);
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      return selection.toString();
    },
    { rootSelector, needle },
  );
}

async function rect(page: Page, selector: string) {
  return page.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  });
}

test.beforeEach(async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
});

// ---------------------------------------------------------------------------
// Markdown copy
// ---------------------------------------------------------------------------

test("block-level Copy Markdown is retired; fenced Copy is the source and inline $$ keeps Copy Source", async ({
  page,
}) => {
  await sendRich(page);

  for (const role of ["user", "assistant"] as const) {
    const root = richItem(page, role);

    const paragraph = root.locator(".md-block").filter({ has: page.locator("p", { hasText: "Reading sample" }) }).first();
    await expect(paragraph.locator(".copy-markdown-btn")).toHaveCount(0);

    const table = root.locator(".md-block").filter({ has: page.locator("table") }).first();
    await expect(table.locator(".copy-markdown-btn")).toHaveCount(0);

    const ts = root.locator(".block-shell").filter({ has: page.locator("code.language-ts") }).first();
    await expect(ts.locator(".copy-markdown-btn")).toHaveCount(0);
    await expect(ts.locator(".block-zoom-btn")).toHaveCount(0);

    const mermaid = root.locator(".block-shell").filter({ has: page.locator(".mermaid-figure") }).first();
    await expect(mermaid.locator(".mermaid-figure svg")).toHaveCount(1);
    // Fenced blocks: the plain Copy button already copies the fenced source.
    await expect(mermaid.locator(".copy-markdown-btn")).toHaveCount(0);
    await expect(mermaid.locator(".copy-source-btn")).toHaveCount(0);
    await clickCopyAction(mermaid, ".code-copy-btn");
    await expect.poll(() => readClipboard(page)).toBe("graph TD;\n  A --> B;");

    const svg = root.locator(".block-shell").filter({ has: page.locator(".svg-figure") }).first();
    await expect(svg.locator(".svg-figure svg")).toHaveCount(1);
    await expect(svg.locator(".copy-markdown-btn")).toHaveCount(0);
    await expect(svg.locator(".copy-source-btn")).toHaveCount(0);
    await clickCopyAction(svg, ".code-copy-btn");
    const svgSource = await readClipboard(page);
    expect(svgSource).toContain("<svg");

    const latex = root.locator(".block-shell").filter({ has: page.locator(".latex-figure") }).first();
    await expect(latex.locator(".latex-figure .katex")).toHaveCount(1);
    await expect(latex.locator(".copy-markdown-btn")).toHaveCount(0);
    await expect(latex.locator(".copy-source-btn")).toHaveCount(0);
    await clickCopyAction(latex, ".code-copy-btn");
    await expect.poll(() => readClipboard(page)).toBe("E = mc^2");

    const dollar = root.locator(".md-block").filter({ has: page.locator(".copyable-frame .katex-display") }).first();
    await expect(dollar.locator(".copy-markdown-btn")).toHaveCount(0);
    await clickCopyAction(dollar, ".copy-source-btn");
    await expect.poll(() => readClipboard(page)).toBe("\\sum_{i=1}^{2} i");
  }
});

test("message toolbar labels copy as Copy Markdown and has no duplicate copy button", async ({ page }) => {
  await sendRich(page);
  for (const role of ["user", "assistant"] as const) {
    const item = richItem(page, role);
    await item.scrollIntoViewIfNeeded();
    await item.hover();
    const copy = item.getByTestId("act-copy");
    await expect(copy).toHaveAttribute("aria-label", "Copy Markdown");
    await expect(copy).toHaveAttribute("title", "Copy Markdown");
    // The rich fixture is the first assistant reply (a mid-round text item),
    // so it has copy / quote / zoom. Fork and regenerate belong to the final
    // reply of the round; this test only pins the single copy entry.
    await expect(item.getByTestId("msg-actions").locator("button")).toHaveCount(role === "user" ? 4 : 3);
    await expect(item.getByTestId("act-copy")).toHaveCount(1);
  }
});

test("inline rendered zoom buttons render their data-label visibly (R27)", async ({ page }) => {
  await sendRich(page);
  for (const role of ["user", "assistant"] as const) {
    const root = richItem(page, role);
    const dollar = root.locator(".md-block").filter({ has: page.locator(".copyable-frame .katex-display") }).first();
    await clickBlockAction(dollar, ".block-zoom-btn");
    const zoom = dollar.locator(".block-zoom-btn").first();
    const copySource = dollar.locator(".copy-source-btn").first();
    await expect(zoom).toHaveAttribute("data-label", "Zoom");
    expect(await zoom.evaluate((el) => getComputedStyle(el, "::before").content)).toContain("Zoom");
    expect((await zoom.textContent())?.trim()).toBe("");
    const zoomBox = await zoom.boundingBox();
    const copyBox = await copySource.boundingBox();
    expect(zoomBox!.width).toBeGreaterThan(24);
    expect(zoomBox!.height).toBeGreaterThan(16);
    expect(Math.abs(zoomBox!.height - copyBox!.height)).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reading-preview")).toHaveCount(0);
  }
});

test("block preview centers the actual content and fit-to-window fills the viewport (R28)", async ({ page }) => {
  await sendRich(page);
  const dollar = page.locator(".item-user .md-block").filter({ has: page.locator(".copyable-frame .katex-display") }).first();
  await clickBlockAction(dollar, ".block-zoom-btn");

  const dialog = page.getByTestId("reading-preview-dialog");
  await expect(dialog).toHaveAttribute("data-preview-kind", "block");
  const viewport = await rect(page, ".reading-preview-viewport");
  const content = page.getByTestId("reading-preview-content");
  const initial = await content.boundingBox();
  const initialScale = await page.getByTestId("reading-preview-scale").textContent();
  const initialPercent = Number.parseInt(initialScale ?? "0", 10);
  expect(initialPercent).toBeGreaterThan(100);
  expect(Math.max(initial!.width / viewport.width, initial!.height / viewport.height)).toBeGreaterThanOrEqual(0.85);
  expect(
    Math.abs((initial!.x - viewport.left) - (viewport.right - (initial!.x + initial!.width))),
  ).toBeLessThanOrEqual(3.5);
  expect(Math.abs((initial!.y - viewport.top) - (viewport.bottom - (initial!.y + initial!.height)))).toBeLessThanOrEqual(3.5);

  await page.getByTestId("reading-reset").click();
  await expect(page.getByTestId("reading-preview-scale")).toHaveText("100%");
  await page.getByTestId("reading-fit").click();
  await expect(page.getByTestId("reading-preview-scale")).toHaveText(initialScale ?? "");
  const fitted = await content.boundingBox();
  expect(Math.max(fitted!.width / viewport.width, fitted!.height / viewport.height)).toBeGreaterThanOrEqual(0.85);
  expect(
    Math.abs((fitted!.x - viewport.left) - (viewport.right - (fitted!.x + fitted!.width))),
  ).toBeLessThanOrEqual(3.5);
  expect(Math.abs((fitted!.y - viewport.top) - (viewport.bottom - (fitted!.y + fitted!.height)))).toBeLessThanOrEqual(3.5);

  await page.getByTestId("reading-fit").click();
  await expect(page.getByTestId("reading-preview-scale")).toHaveText(initialScale ?? "");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("reading-preview")).toHaveCount(0);

  await itemHoverZoom(page, "user");
  await expect(page.getByTestId("reading-preview-scale")).toHaveText("100%");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("reading-preview")).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// Zoom / fullscreen preview
// ---------------------------------------------------------------------------

test("all renderable blocks and whole messages open zoom; controls, mask, ESC and source-mode rules work", async ({
  page,
}) => {
  await sendRich(page);

  for (const role of ["user", "assistant"] as const) {
    const root = richItem(page, role);
    const paragraph = root.locator(".md-block").filter({ has: page.locator("p", { hasText: "Reading sample" }) }).first();
    const table = root.locator(".md-block").filter({ has: page.locator("table") }).first();
    const mermaid = root.locator(".block-shell").filter({ has: page.locator(".mermaid-figure") }).first();
    const svg = root.locator(".block-shell").filter({ has: page.locator(".svg-figure") }).first();
    const latex = root.locator(".block-shell").filter({ has: page.locator(".latex-figure") }).first();
    const dollar = root.locator(".md-block").filter({ has: page.locator(".copyable-frame .katex-display") }).first();
    const ts = root.locator(".block-shell").filter({ has: page.locator("code.language-ts") }).first();

    await expect(paragraph.locator(".block-zoom-btn")).toHaveCount(0);
    await expect(table.locator(".block-zoom-btn")).toHaveCount(0);
    await expect(mermaid.locator(".block-zoom-btn")).toHaveCount(1);
    await expect(svg.locator(".block-zoom-btn")).toHaveCount(1);
    await expect(latex.locator(".block-zoom-btn")).toHaveCount(1);
    await expect(dollar.locator(".block-zoom-btn")).toHaveCount(1);
    await expect(ts.locator(".block-zoom-btn")).toHaveCount(0);

    for (const [block, selector, marker] of [
      [mermaid, ".block-zoom-btn", ".mermaid-figure svg"],
      [svg, ".block-zoom-btn", ".svg-figure svg"],
      [latex, ".block-zoom-btn", ".latex-figure .katex"],
      [dollar, ".block-zoom-btn", ".katex-display"],
    ] as const) {
      await clickBlockAction(block, selector);
      const dialog = page.getByTestId("reading-preview-dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute("data-preview-kind", "block");
      if (marker.startsWith(".")) await expect(dialog.locator(marker)).toHaveCount(1);
      else await expect(dialog).toContainText(marker);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("reading-preview")).toHaveCount(0);
    }

    await itemHoverZoom(page, role);
    const messageDialog = page.getByTestId("reading-preview-dialog");
    await expect(messageDialog).toHaveAttribute("data-preview-kind", "message");
    await expect(messageDialog).toContainText("Reading sample");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reading-preview")).toHaveCount(0);
  }

  // Source mode has no zoom entry; returning to render restores it.
  // Locate by the persistent code element: toggling to source mode removes
  // `.latex-figure`, so a locator filtered on the figure would stop matching.
  const latex = page.locator(".item-user .block-shell").filter({ has: page.locator("code.language-latex") }).first();
  await latex.locator(".code-source-btn").click();
  await expect(latex.locator(".latex-figure")).toHaveCount(0);
  await expect(latex.locator(".block-zoom-btn")).toHaveCount(0);
  await expect(latex.locator(".copy-markdown-btn")).toHaveCount(0);
  await latex.locator(".code-source-btn").click();
  await expect(latex.locator(".latex-figure")).toHaveCount(1);
  await expect(latex.locator(".block-zoom-btn")).toHaveCount(1);

  // Zoom controls, reset, content-click, mask-close and text copy at 150%.
  const latexBlock = page.locator(".item-user .block-shell").filter({ has: page.locator(".latex-figure") }).first();
  await clickBlockAction(latexBlock, ".block-zoom-btn");
  const dialog = page.getByTestId("reading-preview-dialog");
  // R28: a block preview opens fit-to-window; reset establishes 100% before
  // exercising the +/- steps below.
  await page.getByTestId("reading-reset").click();
  await expect(page.getByTestId("reading-preview-scale")).toHaveText("100%");
  const content = page.getByTestId("reading-preview-content");
  const before = await content.boundingBox();
  await page.getByTestId("reading-zoom-in").click();
  await expect(page.getByTestId("reading-preview-scale")).toHaveText("125%");
  const zoomed = await content.boundingBox();
  expect(zoomed!.width).toBeGreaterThan(before!.width * 1.2);
  await page.getByTestId("reading-zoom-out").click();
  await expect(page.getByTestId("reading-preview-scale")).toHaveText("100%");
  await page.getByTestId("reading-zoom-in").click();
  await page.getByTestId("reading-zoom-in").click();
  await expect(page.getByTestId("reading-preview-scale")).toHaveText("150%");
  await page.getByTestId("reading-reset").click();
  await expect(page.getByTestId("reading-preview-scale")).toHaveText("100%");
  await content.click();
  await expect(dialog).toBeVisible();
  await page.locator(".reading-preview-scrim").click({ position: { x: 8, y: 8 } });
  await expect(page.getByTestId("reading-preview")).toHaveCount(0);

  await itemHoverZoom(page, "user");
  await page.getByTestId("reading-zoom-in").click();
  await page.getByTestId("reading-zoom-in").click();
  await expect(page.getByTestId("reading-preview-scale")).toHaveText("150%");
  const selected = await selectSubstring(page, ".reading-preview-content", "Reading sample");
  await expect(page.getByTestId("selection-toolbar")).toBeVisible();
  await page.getByTestId("selection-copy").click();
  await expect(page.getByTestId("selection-copy")).toHaveAttribute("data-state", "ok");
  await expect.poll(() => readClipboard(page)).toBe(selected);
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("Reading sample");
  await page.keyboard.press("Escape");
});

async function itemHoverZoom(page: Page, role: "user" | "assistant") {
  const item = richItem(page, role);
  await item.scrollIntoViewIfNeeded();
  await item.hover();
  await item.getByTestId("act-zoom").click();
}

// ---------------------------------------------------------------------------
// Selection toolbar
// ---------------------------------------------------------------------------

test("selection toolbar copies exactly and quotes into the composer without overwriting or sending", async ({
  page,
}) => {
  await sendRich(page);
  const userId = await richItem(page, "user").getAttribute("data-item-id");
  const assistantId = await richItem(page, "assistant").getAttribute("data-item-id");
  const userRoot = `.item-user[data-item-id="${userId}"] .item-body`;
  const assistantRoot = `.item-assistant[data-item-id="${assistantId}"] .item-body`;

  const selected = await selectSubstring(page, userRoot, "SELECT_ME");
  expect(selected).toBe("SELECT_ME");
  const toolbar = page.getByTestId("selection-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(toolbar.locator("button")).toHaveCount(2);
  await expect(page.getByTestId("selection-copy")).toHaveText("Copy");
  await expect(page.getByTestId("selection-quote")).toHaveText("Quote");

  const app = await rect(page, ".app");
  const bar = await rect(page, '[data-testid="selection-toolbar"]');
  expect(bar.left).toBeGreaterThanOrEqual(app.left - 0.5);
  expect(bar.right).toBeLessThanOrEqual(app.right + 0.5);
  expect(bar.top).toBeGreaterThanOrEqual(app.top - 0.5);
  expect(bar.bottom).toBeLessThanOrEqual(app.bottom + 0.5);

  await page.getByTestId("selection-copy").click();
  await expect(page.getByTestId("selection-copy")).toHaveAttribute("data-state", "ok");
  await expect.poll(() => readClipboard(page)).toBe("SELECT_ME");
  await expect(page.getByTestId("selection-copy")).toHaveAttribute("data-state", "ok");
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("SELECT_ME");

  const input = page.getByTestId("composer-input");
  await input.fill("existing draft");
  const userCount = await page.getByTestId("item-user").count();
  await selectSubstring(page, userRoot, "SELECT_ME");
  await expect(toolbar).toBeVisible();
  await page.getByTestId("selection-quote").click();
  await expect(input).toHaveValue(/^existing draft\n\n> SELECT_ME/);
  await expect(input).toBeFocused();
  await expect(page.getByTestId("item-user")).toHaveCount(userCount);
  await expect(page.getByTestId("status-dot")).not.toHaveClass(/busy/);

  // Agent message selection works too.
  await selectSubstring(page, assistantRoot, "Reading sample");
  await expect(toolbar).toBeVisible();
  await page.getByTestId("selection-copy").click();
  await expect(page.getByTestId("selection-copy")).toHaveAttribute("data-state", "ok");
  await expect.poll(() => readClipboard(page)).toBe("Reading sample");

  // Collapse / outside click / scroll close the toolbar.
  await selectSubstring(page, userRoot, "SELECT_ME");
  await expect(toolbar).toBeVisible();
  await page.locator(".tabs").click({ position: { x: 4, y: 4 } });
  await expect(toolbar).toHaveCount(0);

  await selectSubstring(page, userRoot, "SELECT_ME");
  await expect(toolbar).toBeVisible();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await expect(toolbar).toHaveCount(0);

  await selectSubstring(page, userRoot, "SELECT_ME");
  await expect(toolbar).toBeVisible();
  const beforeScroll = await page.locator(".message-list").evaluate((el) => {
    el.scrollTop = Math.max(0, el.scrollTop - 120);
    return el.scrollTop;
  });
  await page.locator(".message-list").hover();
  await page.mouse.wheel(0, 180);
  expect(await page.locator(".message-list").evaluate((el) => el.scrollTop)).not.toBe(beforeScroll);
  await expect(toolbar).toHaveCount(0);

  // Selecting in a code block leaves its existing actions clickable.
  const ts = page.locator(".item-assistant .block-shell").filter({ has: page.locator("code.language-ts") }).first();
  await ts.scrollIntoViewIfNeeded();
  await selectSubstring(page, assistantRoot, "const answer = 42;");
  await expect(toolbar).toBeVisible();
  // 2026-12-27: 块级「复制 Markdown」已退役；围栏块的「复制」就是复制源码。
  await clickCopyAction(ts, ".code-copy-btn");
  // 围栏「复制」复制的是代码源码（marked 补的结尾换行已去掉）。
  await expect.poll(() => readClipboard(page)).toBe("const answer = 42;");
  await expect(toolbar).toHaveCount(0);

  // Composer text selection never opens the message selection toolbar.
  await input.fill("select in composer");
  await input.selectText();
  await expect(toolbar).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// Narrow geometry
// ---------------------------------------------------------------------------

test("360px and 430px: preview, selection toolbar and page stay inside the window", async ({ page }) => {
  await sendRich(page);

  for (const width of [360, 430]) {
    await page.setViewportSize({ width, height: 760 });
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(0);

    const latexBlock = page.locator(".item-user .block-shell").filter({ has: page.locator(".latex-figure") }).first();
    await clickBlockAction(latexBlock, ".block-zoom-btn");
    const dialog = page.getByTestId("reading-preview-dialog");
    await expect(dialog).toBeVisible();
    const box = await rect(page, '[data-testid="reading-preview-dialog"]');
    expect(box.left).toBeGreaterThanOrEqual(-0.5);
    expect(box.top).toBeGreaterThanOrEqual(-0.5);
    expect(box.right).toBeLessThanOrEqual(width + 0.5);
    expect(box.bottom).toBeLessThanOrEqual(760 + 0.5);
    const barBox = await rect(page, ".reading-preview-bar");
    expect(barBox.left).toBeGreaterThanOrEqual(box.left - 0.5);
    expect(barBox.right).toBeLessThanOrEqual(box.right + 0.5);
    expect(barBox.height).toBeLessThan(110);
    const closeBox = await rect(page, '[data-testid="reading-preview-close"]');
    expect(closeBox.right).toBeLessThanOrEqual(box.right + 0.5);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reading-preview")).toHaveCount(0);

    await selectSubstring(page, ".item-user .item-body", "SELECT_ME");
    const toolbar = page.getByTestId("selection-toolbar");
    await expect(toolbar).toBeVisible();
    const app = await rect(page, ".app");
    const tb = await rect(page, '[data-testid="selection-toolbar"]');
    expect(tb.left).toBeGreaterThanOrEqual(app.left - 0.5);
    expect(tb.right).toBeLessThanOrEqual(app.right + 0.5);
    expect(tb.top).toBeGreaterThanOrEqual(app.top - 0.5);
    expect(tb.bottom).toBeLessThanOrEqual(app.bottom + 0.5);
    const copyBox = await rect(page, '[data-testid="selection-copy"]');
    const quoteBox = await rect(page, '[data-testid="selection-quote"]');
    expect(copyBox.left).toBeGreaterThanOrEqual(tb.left - 0.5);
    expect(quoteBox.right).toBeLessThanOrEqual(tb.right + 0.5);
    expect(copyBox.height).toBeGreaterThan(16);
    expect(quoteBox.height).toBeGreaterThan(16);
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await expect(toolbar).toHaveCount(0);
  }
});
