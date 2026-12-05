import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * 20261204-221808（原生菜单改造）：链接从 `<span>` / `<button>` 换成
 * `<a href="pi-path:…">` 之后，样式必须跟上。
 *
 * 为什么用 CSS 文本断言：仓库没有 DOM 测试环境（组件测试用
 * `renderToStaticMarkup`），而这三处回归都发生在**选择器与元素标签失配**上——
 * 元素换了标签、规则还挂在旧标签上，CSS 文本是唯一能钉住它的东西。
 *
 * 三处回归：
 * 1. `.ref-token` 从 `<span>` 变 `<a>` → 继承 UA 的 `text-decoration: underline`，
 *    chip 会多出一条下划线（`.ref-token` 从未声明 `text-decoration`）。
 * 2. `button.tool-file-link` 从 `<button>` 变 `<a>` → 规则整体失配，
 *    `padding: 0` / `text-align: left` 全部丢失。
 * 3. 目录候选从 `<span>` 变 `<a>` → `.dir-link` 的虚线下划线依赖
 *    `text-decoration` 先存在；`<a>` 自带 underline 反而掩盖不了问题，
 *    但 `.markdown a` 一旦有全局规则就会串味——这里钉住「没有全局 a 规则」。
 */
const css = readFileSync(fileURLToPath(new URL("../styles.css", import.meta.url)), "utf8");

/** 取某个选择器块的声明体（行首选择器 + 第一个 `{` 到配对的 `}`）。 */
function block(selector: string): string {
  // 必须锚定行首：`.tool-file-link` 是 `.tool-card-head .tool-file-link` 的子串，
  // 用 indexOf 会取到后者的块。
  const re = new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "m");
  const m = re.exec(css);
  if (!m) throw new Error(`selector not found: ${selector}`);
  const open = m.index + m[0].length - 1;
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

describe("link styles after the native-menu switch to <a href>", () => {
  it("the composer @path chip keeps no underline", () => {
    // `<a>` 的 UA 样式是 `text-decoration: underline`；chip 是纯色药丸，
    // 多一条下划线就是可见的视觉回归。
    expect(block(".ref-token")).toMatch(/text-decoration:\s*none/);
  });

  it("the tool card file path is styled as a link, not as a button", () => {
    // 元素已不是 `<button>`：`button.tool-file-link` 整条规则失配，
    // `padding: 0` / `text-align: left` 会静默丢失。
    expect(css).not.toMatch(/button\.tool-file-link/);
    const link = block(".tool-file-link");
    expect(link).toMatch(/text-decoration/);
    expect(link).toMatch(/cursor:\s*pointer/);
  });

  it("the tool card file path keeps the button reset it needs as a link", () => {
    // `<a>` 在 flex 行里默认不是块级：`.tool-args` 的 ellipsis 需要它不撑破布局。
    const link = block(".tool-file-link");
    expect(link).toMatch(/padding:\s*0/);
  });

  it("no global .markdown a rule leaks into the file links", () => {
    // 一旦有人加了 `.markdown a { … }`，正文里的文件链接会被一起改色。
    expect(css).not.toMatch(/\.markdown\s+a\s*\{/);
  });
});
