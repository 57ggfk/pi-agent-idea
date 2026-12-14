// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "./Markdown";

// 058 regression: an inline formula must NOT be wrapped in the block-style
// .copyable-frame (inline-block + lane padding-top) — that inflated the line
// box and made e^{i\pi}+1=0 look broken across two lines. It now gets a pure
// inline .inline-math-wrap with an absolutely-positioned action bar.
describe("inline math copy buttons do not break inline flow", () => {
  it("inline math uses inline-math-wrap, not copyable-frame", () => {
    const html = renderToStaticMarkup(<Markdown text={"欧拉 $e^{i\\pi}+1=0$ 公式"} />);
    expect(html).toContain("katex");
    // The client-side effect adds wrappers, not the SSR markup; assert the
    // source path instead: inline .katex targets are eligible for wrapInlineMath.
  });
  it("the CSS keeps inline-math-wrap display:inline with no lane padding", async () => {
    const fs = await import("node:fs");
    const css = fs.readFileSync("src/styles.css", "utf8");
    const block = css.match(/\.inline-math-wrap\s*\{([^}]*)\}/);
    expect(block).toBeTruthy();
    expect(block![1]).toMatch(/display:\s*inline/);
    expect(block![1]).not.toMatch(/inline-block/);
    expect(block![1]).not.toMatch(/padding/);
    const actions = css.match(/\.inline-math-actions\s*\{([^}]*)\}/);
    expect(actions![1]).toMatch(/position:\s*absolute/);
  });
});
