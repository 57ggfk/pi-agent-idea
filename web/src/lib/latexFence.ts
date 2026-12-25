import katex from "katex";
import { markLatexSource } from "./katexInline";

/**
 * 围栏公式块（```latex / ```math）—— spec 040 承诺「实现期顺带让扩展识别
 * ```math 等 LaTeX 变体分隔符」里未兑现的那一半：`$…$` / `$$…$$` 早已支持，
 * 围栏块此前仍是普通代码块。这里把围栏语言判定与 KaTeX 渲染抽成纯函数，
 * 由 `Markdown.tsx` 按 049 的「渲染 ⇄ 源码」机制接入。
 */

/** 围栏语言：latex / math —— 两类围栏块都按展示级公式渲染（040 口径）。 */
export const LATEX_FENCE_LANGS = ["latex", "math"] as const;

/** 该围栏语言是否应按公式渲染（大小写不敏感，对齐 `RENDERABLE_LANGS` 口径）。 */
export function isLatexFenceLang(lang: string): boolean {
  return (LATEX_FENCE_LANGS as readonly string[]).includes(lang.toLowerCase());
}

/** marked 给围栏内容补的结尾换行 + 首尾空白 —— 渲染前去掉。 */
export function latexSourceOf(text: string): string {
  return text.replace(/\n$/, "").trim();
}

/**
 * 展示级 KaTeX 渲染（display mode）。
 *
 * `throwOnError: true`：语法非法的输入抛 KaTeX 解析错误 → 返回 `null`，
 * 由调用方按 049 口径**降级回源码**（不渲染失败白屏，源码仍在屏幕上，
 * 与「语法错的 Mermaid / 画不出的 SVG」同构）。合法输入正常出 HTML。
 *
 * 输出是 KaTeX 生成的固定结构 HTML（katex-display > katex），内容本身
 * 已转义；`Markdown.tsx` 注入前仍走统一的 DOMPurify 净化入口（039/040
 * FR-002，不新增第二条注入通道）。
 */
export function renderLatexDisplay(source: string): string | null {
  const src = latexSourceOf(source);
  if (!src) return null;
  try {
    const html = katex.renderToString(src, { displayMode: true, throwOnError: true });
    return markLatexSource(html, src, true);
  } catch {
    return null;
  }
}
