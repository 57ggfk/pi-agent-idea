// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Token } from "marked";
import {
  countTopLevelHtmlElements,
  sourceEntriesForTokens,
  sourceForToken,
  trimBlockSource,
} from "./markdownBlocks";

const token = (value: Record<string, unknown>) => value as unknown as Token;

describe("trimBlockSource", () => {
  it("drops only trailing line breaks so fences and hard-break spaces survive", () => {
    expect(trimBlockSource("```ts\nconst x = 1;\n```\n\n")).toBe("```ts\nconst x = 1;\n```");
    expect(trimBlockSource("line one  \n")).toBe("line one  ");
    expect(trimBlockSource("| A | B |\n| - | - |\n| 1 | 2 |\n\n")).toBe("| A | B |\n| - | - |\n| 1 | 2 |");
  });
});

describe("sourceForToken", () => {
  it("keeps the original fenced code block verbatim, including language and fence style", () => {
    const raw = "~~~typescript\nconst x = 1;\n~~~";
    expect(sourceForToken(token({ type: "code", raw }))).toBe(raw);
  });

  it("keeps the original GFM table source", () => {
    const raw = "| A | B |\n| :-- | --: |\n| one | two |\n\n";
    expect(sourceForToken(token({ type: "table", raw }))).toBe("| A | B |\n| :-- | --: |\n| one | two |");
  });

  it("keeps Mermaid/SVG fences and LaTeX formula delimiters", () => {
    const mermaid = "```mermaid\ngraph TD;\n  A --> B;\n```";
    const svg = "```svg\n<svg viewBox=\"0 0 20 20\"></svg>\n```";
    const latexFence = "```latex\nE = mc^2\n```";
    const dollarBlock = "$$\n\\sum_{i=1}^{n} i\n$$";
    expect(sourceForToken(token({ type: "code", raw: mermaid }))).toBe(mermaid);
    expect(sourceForToken(token({ type: "code", raw: svg }))).toBe(svg);
    expect(sourceForToken(token({ type: "code", raw: latexFence }))).toBe(latexFence);
    expect(sourceForToken(token({ type: "blockKatex", raw: dollarBlock }))).toBe(dollarBlock);
  });

  it("keeps inline $$ delimiters inside a paragraph's raw source", () => {
    const raw = "Energy:\n\n$$\\sum_{i=1}^{n} x_i$$\n";
    expect(sourceForToken(token({ type: "paragraph", raw }))).toBe("Energy:\n\n$$\\sum_{i=1}^{n} x_i$$");
  });

  it("reconstructs a footnotes section from the footnote definitions", () => {
    const definitions = [
      token({ type: "footnote", raw: "[^1]: First note.\n\n" }),
      token({ type: "footnote", raw: "[^2]: Second note.\n\n" }),
    ];
    expect(sourceForToken(token({ type: "footnotes", raw: "Footnotes" }), definitions)).toBe(
      "[^1]: First note.\n\n[^2]: Second note.",
    );
    expect(sourceForToken(token({ type: "footnotes", raw: "Footnotes" }), [])).toBeNull();
  });

  it("returns null for tokens that produce no independently copyable block", () => {
    expect(sourceForToken(token({ type: "space", raw: "\n\n" }))).toBeNull();
    expect(sourceForToken(token({ type: "def", raw: "[x]: https://example.com\n" }))).toBeNull();
    expect(sourceForToken(token({ type: "footnote", raw: "[^1]: note\n" }))).toBeNull();
  });
});

describe("countTopLevelHtmlElements", () => {
  it("counts every top-level element produced by a raw HTML block", () => {
    expect(countTopLevelHtmlElements("<div>one</div><div>two</div>")).toBe(2);
    expect(countTopLevelHtmlElements("<svg viewBox=\"0 0 10 10\"></svg>")).toBe(1);
    expect(countTopLevelHtmlElements("   ")).toBe(0);
  });
});

describe("sourceEntriesForTokens", () => {
  it("skips the empty footnotes token emitted when a document has no definitions", () => {
    const entries = sourceEntriesForTokens(
      [token({ type: "footnotes", raw: "Footnotes" }), token({ type: "paragraph", raw: "Intro\n\n" })],
      () => "",
    );
    expect(entries).toEqual([{ source: "Intro", count: 1 }]);
  });

  it("keeps DOM order and skips tokens that render no top-level element", () => {
    const tokens = [
      token({ type: "footnotes", raw: "Footnotes" }),
      token({ type: "paragraph", raw: "Intro\n\n" }),
      token({ type: "space", raw: "\n\n" }),
      token({ type: "footnote", raw: "[^1]: note\n\n" }),
      token({ type: "html", raw: "<div>a</div><div>b</div>\n\n" }),
      token({ type: "code", raw: "```ts\nx()\n```\n\n" }),
      token({ type: "hr", raw: "---\n" }),
    ];
    const entries = sourceEntriesForTokens(tokens, () => "<div>a</div><div>b</div>");
    expect(entries).toEqual([
      { source: "[^1]: note", count: 1 },
      { source: "Intro", count: 1 },
      { source: "<div>a</div><div>b</div>", count: 2 },
      { source: "```ts\nx()\n```", count: 1 },
      { source: "---", count: 1 },
    ]);
  });

  it("drops a raw HTML token whose sanitized output renders nothing", () => {
    const entries = sourceEntriesForTokens(
      [token({ type: "html", raw: "<script>alert(1)</script>" }), token({ type: "paragraph", raw: "safe" })],
      () => "",
    );
    expect(entries).toEqual([{ source: "safe", count: 1 }]);
  });
});
