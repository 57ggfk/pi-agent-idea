import { describe, expect, it } from "vitest";
import { isLatexFenceLang, latexSourceOf, renderLatexDisplay } from "./latexFence";

/**
 * 围栏公式块（```latex / ```math）的纯函数口径：
 *   - 语言判定（纳入 049 的 RENDERABLE_LANGS）；
 *   - 源码规整（marked 的补行换行 / 空白）；
 *   - KaTeX 展示级渲染与语法错误降级（null → 调用方回退源码）。
 */

describe("isLatexFenceLang", () => {
  it("accepts latex and math fences", () => {
    expect(isLatexFenceLang("latex")).toBe(true);
    expect(isLatexFenceLang("math")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isLatexFenceLang("LaTeX")).toBe(true);
    expect(isLatexFenceLang("MATH")).toBe(true);
  });

  it("keeps ordinary languages out of the formula path", () => {
    for (const lang of ["python", "mermaid", "svg", "csv", "tsv", "", "text"]) {
      expect(isLatexFenceLang(lang), lang).toBe(false);
    }
  });
});

describe("latexSourceOf", () => {
  it("drops the trailing newline marked adds and trims blanks", () => {
    expect(latexSourceOf("E=mc^2\n")).toBe("E=mc^2");
    expect(latexSourceOf("\n  \\sum_{i=1}^{n} i  \n")).toBe("\\sum_{i=1}^{n} i");
  });

  it("returns empty for blank fences", () => {
    expect(latexSourceOf("\n")).toBe("");
    expect(latexSourceOf("   ")).toBe("");
  });
});

describe("renderLatexDisplay", () => {
  it("renders a valid formula as display-mode KaTeX", () => {
    const html = renderLatexDisplay("E=mc^2");
    expect(html).toBeTruthy();
    expect(html).toContain('class="katex-display"');
    expect(html).toContain('class="katex"');
  });

  it("renders multi-line LaTeX the way models emit it", () => {
    const html = renderLatexDisplay("\\frac{a}{b}\n+c");
    expect(html).toContain('class="katex"');
  });

  it("stamps the normalized source so copy-source does not depend on stripped MathML", () => {
    const html = renderLatexDisplay("\n  E = mc^2  \n");
    expect(html).toContain('data-latex-source="E = mc^2"');
  });

  it("normalizes the source before rendering", () => {
    expect(renderLatexDisplay("\n  x^2  \n")).toBe(renderLatexDisplay("x^2"));
  });

  it("degrades invalid LaTeX to null (caller falls back to source)", () => {
    expect(renderLatexDisplay("\\frac{")).toBeNull();
    expect(renderLatexDisplay("\\unknowncommand{x")).toBeNull();
  });

  it("degrades blank fences to null", () => {
    expect(renderLatexDisplay("")).toBeNull();
    expect(renderLatexDisplay("\n\n")).toBeNull();
  });
});
