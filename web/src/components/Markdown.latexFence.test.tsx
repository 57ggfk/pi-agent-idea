// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import Markdown from "./Markdown";
import { initI18n } from "../i18n";

/**
 * 040（补兑现）：```latex / ```math 围栏公式块。
 *
 * 覆盖三条路径（接入点 = 049 的「渲染 ⇄ 源码」机制）：
 *   1. 渲染：围栏块默认渲染成 KaTeX 展示公式，源码隐藏，标题栏带语言标签；
 *   2. 源码切换：源码头 ⇄ 渲染（049 的 mode 开关，键按块存）；
 *   3. 复制为图片：渲染成功后标题栏出现复用的「复制为图片」入口（047）。
 *
 * 与既有约定不同：仓库此前无 DOM 测试环境（jsdom 未装），本文件是第一个
 * 组件级 DOM 单测，因此 web/package.json 新增 jsdom devDependency。
 */

const MATH_SRC = "E = mc^2 \\\\quad (c = 299792458 \\\\, m/s)";
const INVALID_SRC = "\\frac{";

function mount(text: string): { container: HTMLElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(<Markdown text={text} />);
  return { container, root };
}

/**
 * React 18 的 createRoot 在 jsdom 里按调度器异步 flush effect（冷启动时一条
 * `setTimeout(20)` 不够 —— 首轮三个用例实测偶发 figures=0）。轮询等到断言
 * 成立或超时，比定长 sleep 确定性高。
 */
async function waitFor(fn: () => void | Promise<void>, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      await fn();
      return;
    } catch {
      if (Date.now() - start > timeoutMs) throw new Error(`waitFor timed out after ${timeoutMs}ms`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

async function rendered(container: HTMLElement): Promise<void> {
  await waitFor(() => expect(container.querySelector(".latex-figure")).toBeTruthy());
}

beforeAll(async () => {
  await initI18n("en", "en");
  // jsdom 没实现 navigator.clipboard（copyText 会走 execCommand 回退，那里也
  // 返回 false）。052 复制源码按钮的反馈走 copyText 的 ✓/✗ 分支，stub 一个
  // 立即 resolve 的 writeText 让 ✓ 分支可达（只影响本文件，vitest 每文件隔离
  // 模块注册表 + 独立 jsdom）。
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async () => undefined },
    configurable: true,
  });
});

describe("围栏公式块渲染（```latex / ```math）", () => {
  it("renders both fence languages as display KaTeX and hides the source", async () => {
    const { container } = mount(`# demo\n\n\`\`\`latex\n${MATH_SRC}\n\`\`\`\n\n\`\`\`math\n\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}\n\`\`\``);
    await rendered(container);
    const figures = Array.from(container.querySelectorAll(".latex-figure"));
    expect(figures.length).toBe(2);
    for (const fig of figures) {
      expect(fig.querySelector(".katex-display")).toBeTruthy();
      expect(fig.querySelector(".katex")).toBeTruthy();
      const code = fig.parentElement?.querySelector("code") as HTMLElement | null;
      expect(code).toBeTruthy();
      // 源码隐藏但仍在 DOM（复制 / 在 IDE 打开照旧可用，与 svg 围栏同构）。
      expect(code?.style.display).toBe("none");
    }
    // 两块互不串干扰：第一块含 mc 的上标结构，第二块是求和公式。
    // 注：KaTeX 渲染后 textContent 不再含字面源码（变成排版结构），故这里只
    // 断言两块各自渲染出了独立公式，且都与各自围栏的源对应（源码在 DOM 里）。
    expect(figures[0].querySelector(".katex")).toBeTruthy();
    expect(figures[1].querySelector(".katex")).toBeTruthy();
  });

  it("keeps the block header language label (LaTeX / Math)", async () => {
    const { container } = mount(`\`\`\`latex\n${MATH_SRC}\n\`\`\``);
    await rendered(container);
    const langs = Array.from(container.querySelectorAll(".block-lang")).map((el) => el.textContent);
    expect(langs).toContain("LaTeX");
  });

  it("shows Math for the math fence language", async () => {
    const { container } = mount(`\`\`\`math\nx^2 + y^2 = z^2\n\`\`\``);
    await rendered(container);
    expect(container.querySelector(".block-lang")?.textContent).toBe("Math");
    expect(container.querySelector(".latex-figure")).toBeTruthy();
  });

  it("degrades an invalid LaTeX fence back to source (049 口径)", async () => {
    const { container } = mount(`\`\`\`latex\n${INVALID_SRC}\n\`\`\``);
    await waitFor(() => expect(container.querySelector(".block-shell")).toBeTruthy());
    expect(container.querySelector(".latex-figure")).toBeNull();
    const code = container.querySelector("pre code") as HTMLElement | null;
    expect(code?.style.display).not.toBe("none");
    expect(code?.textContent).toContain(INVALID_SRC);
  });
});

describe("源码切换（049）", () => {
  it("toggles between formula render and source", async () => {
    const { container } = mount(`\`\`\`latex\n${MATH_SRC}\n\`\`\``);
    await waitFor(() => expect(container.querySelector(".code-source-btn")).toBeTruthy());

    const btn = container.querySelector<HTMLButtonElement>(".code-source-btn");
    expect(btn).toBeTruthy(); // 可渲染块才有模式开关

    // 先切到源码：图形收起、源码显示、按钮高亮。
    btn!.click();
    await waitFor(() => expect(container.querySelector(".latex-figure")).toBeNull());
    expect(container.querySelector(".latex-figure")).toBeNull();
    const code = container.querySelector("pre code") as HTMLElement | null;
    expect(code?.style.display).not.toBe("none");
    expect(btn!.getAttribute("aria-pressed")).toBe("true");

    // 再切回渲染：图形回来、源码再隐藏。
    btn!.click();
    await waitFor(() => expect(container.querySelector(".latex-figure")).toBeTruthy());
    expect(container.querySelector(".latex-figure")?.querySelector(".katex-display")).toBeTruthy();
    expect(code?.style.display).toBe("none");
    expect(btn!.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("复制为图片（047 复用）", () => {
  it("offers the copy-as-image entry once the formula rendered", async () => {
    const { container } = mount(`\`\`\`latex\n${MATH_SRC}\n\`\`\``);
    await rendered(container);
    const actions = container.querySelector(".block-actions");
    const copyBtn = actions?.querySelector<HTMLButtonElement>(".copy-image-btn");
    expect(copyBtn).toBeTruthy(); // 渲染成功 → 入口就位（最左，复用 047）
    expect(copyBtn?.textContent).toBeTruthy();
  });

  it("hides the copy-as-image entry in source mode", async () => {
    const { container } = mount(`\`\`\`math\n\\int_0^1 x \\, dx\n\`\`\``);
    await waitFor(() => expect(container.querySelector(".code-source-btn")).toBeTruthy());
    container.querySelector<HTMLButtonElement>(".code-source-btn")!.click();
    await waitFor(() => expect(container.querySelector(".latex-figure")).toBeNull());
    const actions = container.querySelector(".block-actions");
    expect(actions?.querySelector(".copy-image-btn")).toBeNull();
  });
});

describe("复制源码（052 修订）", () => {
  it("fenced LaTeX block offers no separate copy-source; the plain Copy is the source", async () => {
    const { container } = mount(`\`\`\`latex\n${MATH_SRC}\n\`\`\``);
    await rendered(container);
    const actions = container.querySelector(".block-actions");
    // 2026-12-27：围栏块的「复制」本身就复制源码，不再单挂「复制源码」。
    expect(actions?.querySelector(".copy-source-btn")).toBeNull();
    expect(actions?.querySelector(".copy-image-btn")).toBeTruthy();
    expect(actions?.querySelector(".code-copy-btn")).toBeTruthy();
  });

  it("clicking the fenced plain Copy flashes the source-copy feedback", async () => {
    const { container } = mount(`\`\`\`latex\nE = mc^2\n\`\`\``);
    await rendered(container);
    const btn = container.querySelector<HTMLButtonElement>(".code-copy-btn");
    expect(btn).toBeTruthy();
    btn!.click();
    await waitFor(() => expect(btn!.textContent).toBe("✓"));
  });

  it("bare inline $$…$$ display block still gets the copy-source entry", async () => {
    const { container } = mount(`$$\nE = mc^2\n$$`);
    await waitFor(() => expect(container.querySelector(".katex-display")).toBeTruthy());
    const frame = container.querySelector(".copyable-frame");
    expect(frame).toBeTruthy();
    expect(frame?.querySelector(".copy-source-btn")).toBeTruthy();
    expect(frame?.querySelector(".copy-image-btn")).toBeTruthy();
  });

  it("source mode removes zoom and copy-image but keeps the plain Copy", async () => {
    const { container } = mount(`\`\`\`latex\n${MATH_SRC}\n\`\`\``);
    await rendered(container);
    const shell = container.querySelector(".block-shell");
    expect(shell?.querySelector(".block-zoom-btn")).toBeTruthy();
    expect(shell?.querySelector(".copy-image-btn")).toBeTruthy();
    container.querySelector<HTMLButtonElement>(".code-source-btn")!.click();
    await waitFor(() => expect(container.querySelector(".latex-figure")).toBeNull());
    expect(shell?.querySelector(".block-zoom-btn")).toBeNull();
    expect(shell?.querySelector(".copy-image-btn")).toBeNull();
    expect(shell?.querySelector(".code-copy-btn")).toBeTruthy();
  });
});
