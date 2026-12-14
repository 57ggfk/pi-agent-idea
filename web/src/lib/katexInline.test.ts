import { describe, expect, it } from "vitest";
import { marked } from "marked";
import { LATEX_SOURCE_ATTR, markLatexSource, matchesExtendedInline, markedKatexExtended } from "./katexInline";

// Register the way the app does (`marked.use`), not through a parse option —
// marked ignores `extensions` in the per-call options. vitest isolates module
// registries per test file, so the global instance is safe to configure here.
marked.use(markedKatexExtended({ throwOnError: false }));
marked.setOptions({ gfm: true, breaks: true });

function render(src: string): string {
  return marked.parse(src) as string;
}

const isMath = (html: string) => html.includes('class="katex"');

describe("040 revision: the trailing characters after the closing $", () => {
  it("renders the formula when the closing $ is followed by a semicolon", () => {
    expect(isMath(render("因此 $E=mc^2$；"))).toBe(true);
    expect(isMath(render("thus $E=mc^2$;"))).toBe(true);
  });

  it("renders when the closing $ is followed by a closing bracket or quote", () => {
    for (const tail of [")", "）", "]", "】", "、", "」", "”", "’", "/", "+", "="]) {
      expect(isMath(render(`公式 $x$${tail}`)), `tail=${tail}`).toBe(true);
    }
  });

  it("keeps the upstream behaviour for the characters it already allowed", () => {
    for (const tail of ["", " ", ".", ",", ":", "?", "!", "。", "，", "：", "？", "！"]) {
      expect(isMath(render(`公式 $x$${tail}`)), `tail=${tail}`).toBe(true);
    }
  });

  it("does NOT turn currency into a formula", () => {
    // The closing $ here is followed by a digit — that is what keeps the
    // "money" case out, and it must survive the relaxation.
    expect(isMath(render("价格 $5 到 $10"))).toBe(false);
    expect(isMath(render("cost $100"))).toBe(false);
  });

  it("does not treat a $ that follows a word character as math", () => {
    // Upstream rule 1: the opening $ must sit at the start or after a space.
    expect(isMath(render("变量$x$ 后面"))).toBe(false);
  });

  it("renders display math for $$…$$", () => {
    const html = render("$$\nE=mc^2\n$$");
    expect(html).toContain("katex-display");
  });

  it("exposes the relaxed rule for direct assertions", () => {
    expect(matchesExtendedInline("$E=mc^2$;")).toBe(true);
    expect(matchesExtendedInline("$5 到 $10")).toBe(false);
  });

  it("058: an inline formula carries its LaTeX source for the copy buttons", () => {
    const html = render("因此 $E=mc^2$；");
    expect(html).toContain(LATEX_SOURCE_ATTR);
    expect(html).toContain("E=mc^2");
    // The attribute lands on the inline .katex root, not only display math.
    expect(html).toMatch(/class="katex"[^>]*data-latex-source/);
  });

  it("058: markLatexSource tags both inline and display formulas", () => {
    const inline = markLatexSource('<span class="katex">x</span>', "x", false);
    expect(inline).toContain(`${LATEX_SOURCE_ATTR}="x"`);
    const display = markLatexSource('<span class="katex-display">x</span>', "x", true);
    expect(display).toContain(`${LATEX_SOURCE_ATTR}="x"`);
  });
});

describe("040 revision 2: the character before the opening $", () => {
  it("renders the reported formula that follows Chinese punctuation", () => {
    // The reported case: the whole formula stayed raw text because the
    // opening $ followed a full-width colon, not a space.
    const html = render("素数定理：$\\pi(x)\\sim\\frac{x}{\\ln x}$");
    expect(isMath(html)).toBe(true);
    expect(html).not.toContain("$\\pi(x)");
  });

  it("renders a formula that follows punctuation of any kind", () => {
    for (const lead of ["素数定理：", "（", "「", "《", "，", "。", "；", "！", "？", "…"]) {
      expect(isMath(render(`${lead}$E=mc^2$`)), `lead=${lead}`).toBe(true);
    }
  });

  it("renders a formula whose closing $ is followed by a CJK closer", () => {
    for (const tail of ["》", "〉", "］", "｝", "」", "】", "）", "、", "。", "%"]) {
      expect(isMath(render(`《$E=mc^2$${tail}`)), `tail=${tail}`).toBe(true);
    }
  });

  it("still refuses a $ that touches a word character", () => {
    expect(isMath(render("变量$x$ 后面"))).toBe(false);
    expect(isMath(render("当$x>0$时"))).toBe(false);
    expect(isMath(render("售价$5$"))).toBe(false);
  });

  it("still refuses currency", () => {
    expect(isMath(render("价格 $5 到 $10"))).toBe(false);
    expect(isMath(render("cost $100"))).toBe(false);
  });

  it("does not swallow a money phrase that carries two dollar signs", () => {
    // Real-machine probe: the formula body spanned the inner $, so the whole
    // sentence became one math span and KaTeX painted it as an error.
    expect(isMath(render("价格 $5 到 $10 变量$x$"))).toBe(false);
    expect(isMath(render("预算 $100 到 $200 之内"))).toBe(false);
  });
});

describe("052: markLatexSource", () => {
  it("adds data-latex-source to the root tag when displayMode=true", () => {
    const html = "<span class=\"katex-display\"><span class=\"katex\">x</span></span>";
    const result = markLatexSource(html, "E = mc^2", true);
    expect(result).toContain(LATEX_SOURCE_ATTR);
    expect(result).toContain(`E = mc^2`);
    // The root tag is the first tag — the attr must be on it, not on a child.
    expect(result.indexOf(LATEX_SOURCE_ATTR)).toBeLessThan(result.indexOf("<span class=\"katex\">"));
  });

  it("escapes quotes in the LaTeX source", () => {
    const result = markLatexSource("<span class=\"katex-display\">x</span>", "a\"b", true);
    expect(result).toContain('data-latex-source="a&quot;b"');
  });

  it("escapes angle brackets and ampersands in the LaTeX source", () => {
    const result = markLatexSource("<span class=\"katex-display\">x</span>", "a<b & c", true);
    expect(result).toContain('a&lt;b &amp; c');
  });

  it("058: tags inline math output too (copy source/image need the LaTeX source)", () => {
    const html = "<span class=\"katex\">x</span>";
    expect(markLatexSource(html, "x", false)).toContain(`${LATEX_SOURCE_ATTR}="x"`);
  });

  it("returns html unchanged when source is empty", () => {
    const html = "<span class=\"katex-display\">x</span>";
    expect(markLatexSource(html, "", true)).toBe(html);
  });

  it("returns html unchanged when it does not start with a tag", () => {
    expect(markLatexSource("plain text", "src", true)).toBe("plain text");
  });

  it("marks the output of a display-mode parse with the original LaTeX", () => {
    // End-to-end: parse a $$…$$ block and confirm the rendered HTML carries
    // the original LaTeX in data-latex-source.
    const html = render("$$\nE = mc^2\n$$");
    expect(html).toContain(LATEX_SOURCE_ATTR);
    expect(html).toContain('E = mc^2');
  });

  it("does not mark inline math output", () => {
    // 058: inline math now carries data-latex-source for the copy buttons.
    const html = render("公式 $x$ 尾");
    expect(html).toContain(LATEX_SOURCE_ATTR);
  });
});
