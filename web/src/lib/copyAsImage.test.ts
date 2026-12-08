import { describe, expect, it } from "vitest";
import { buildHtmlWrapper, pngCanvasSize } from "./copyAsImage";

/**
 * 047: the pure parts of the rasterizer. The canvas/Image paths are
 * browser-only — their fidelity is pinned by the real-machine probe
 * (probe-047-copy.mjs) and the run-report's real-machine click-through.
 */
describe("pngCanvasSize", () => {
  it("scales 2x for small blocks", () => {
    expect(pngCanvasSize(200, 80)).toEqual({ w: 400, h: 160 });
  });

  it("caps the longest side at 2000 and keeps aspect", () => {
    expect(pngCanvasSize(3000, 1500)).toEqual({ w: 2000, h: 1000 });
    expect(pngCanvasSize(4000, 100)).toEqual({ w: 2000, h: 50 });
  });

  it("never returns a zero side", () => {
    expect(pngCanvasSize(0, 0)).toEqual({ w: 1, h: 1 });
  });
});

describe("buildHtmlWrapper", () => {
  it("wraps the block in a foreignObject svg with a white backdrop", () => {
    const svg = buildHtmlWrapper("<span class=\"katex\">x</span>", "", 320, 80);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain("foreignObject");
    expect(svg).toContain("background:#ffffff");
    expect(svg).toContain('width="320" height="80"');
    expect(svg).toContain('<span class="katex">x</span>');
  });

  it("strips markup tags from the inlined css text", () => {
    const svg = buildHtmlWrapper("x", "@font-face { src: url(a.woff2); } <style>bad</style>", 10, 10);
    expect(svg).not.toContain("<style>bad</style>");
    expect(svg).toContain("src: url(a.woff2);");
  });

  // 052（真机两缺陷：导出底部被截断 + 与相邻文字重叠）：wrapper 必须
  // `box-sizing:border-box`（负 margin 溢出的字形仍落在 padding 盒里，canvas
  // 裁不到）、上下 32 / 左右 24 的呼吸、`overflow:visible`（不吞溢出）。
  it("gives the inner div border-box + asymmetric padding so overflow is not clipped", () => {
    const svg = buildHtmlWrapper("<span class=\"katex-display\">x</span>", "", 320, 80);
    expect(svg).toContain("box-sizing:border-box");
    expect(svg).toContain("padding:32px 24px");
    expect(svg).toContain("overflow:visible");
  });

  it("does NOT use the old tight 8px padding that clipped the bottom", () => {
    const svg = buildHtmlWrapper("x", "", 320, 80);
    expect(svg).not.toContain("padding:8px");
  });

  it("zeroes .katex-display margin only in the export copy", () => {
    // 屏幕上那份的 KaTeX CSS 一个字没动：这条覆盖只在 wrapper 的 <style> 里。
    const svg = buildHtmlWrapper("<span class=\"katex-display\">x</span>", "", 320, 80);
    expect(svg).toContain(".katex-display{margin:0 !important}");
  });
});
