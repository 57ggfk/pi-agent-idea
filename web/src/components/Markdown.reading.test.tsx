// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import Markdown from "./Markdown";
import { initI18n } from "../i18n";
import { usePiStore } from "../store/store";

const RICH = [
  "Intro paragraph with **bold**.",
  "",
  "| Column A | Column B |",
  "| --- | --- |",
  "| one | two |",
  "",
  "```ts",
  "const x = 1;",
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
  "\\sum_{i=1}^n i",
  "$$",
].join("\n");

let copied: string[] = [];
const roots: Array<{ root: Root; container: HTMLElement }> = [];

async function waitFor(fn: () => void | Promise<void>, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      await fn();
      return;
    } catch {
      if (Date.now() - start > timeoutMs) throw new Error(`waitFor timed out after ${timeoutMs}ms`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

function mount(text: string): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(<Markdown text={text} />);
  roots.push({ root, container });
  return container;
}

async function ready(container: HTMLElement): Promise<void> {
  await waitFor(() => {
    expect(container.querySelectorAll(".md-block").length).toBeGreaterThan(0);
    expect(container.querySelector(".block-shell")).toBeTruthy();
    expect(container.querySelector(".latex-figure")).toBeTruthy();
    expect(container.querySelector(".svg-figure")).toBeTruthy();
  });
}

function blockByText(container: HTMLElement, text: string): HTMLElement {
  const block = Array.from(container.querySelectorAll<HTMLElement>(".md-block")).find((el) =>
    el.textContent?.includes(text),
  );
  expect(block, `missing .md-block containing ${text}`).toBeTruthy();
  return block!;
}

function blockBySelector(container: HTMLElement, selector: string): HTMLElement {
  const block = container.querySelector<HTMLElement>(selector);
  expect(block, `missing .md-block matching ${selector}`).toBeTruthy();
  return block!;
}

async function clickCopy(button: HTMLButtonElement): Promise<string> {
  copied = [];
  button.click();
  await waitFor(() => {
    const flash = button.classList.contains("copy-markdown-btn")
      ? button.getAttribute("data-label")
      : button.textContent;
    expect(flash).toBe("✓");
  });
  expect(copied).toHaveLength(1);
  return copied[0];
}

beforeAll(async () => {
  await initI18n("en", "en");
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: async (text: string) => {
        copied.push(text);
      },
    },
    configurable: true,
  });
});

beforeEach(() => {
  copied = [];
  usePiStore.setState({ readingPreview: null });
});

afterEach(() => {
  for (const { root, container } of roots.splice(0)) {
    root.unmount();
    container.remove();
  }
});

describe("block-level Copy Markdown", () => {
  it("copies the exact original source for paragraph, table, code fence, SVG, LaTeX and $$ blocks", async () => {
    const container = mount(RICH);
    await ready(container);

    const paragraph = blockByText(container, "Intro paragraph");
    expect(await clickCopy(paragraph.querySelector<HTMLButtonElement>(".copy-markdown-btn")!)).toBe(
      "Intro paragraph with **bold**.",
    );

    const table = blockBySelector(container, ".md-block:has(table)");
    expect(await clickCopy(table.querySelector<HTMLButtonElement>(".copy-markdown-btn")!)).toBe(
      "| Column A | Column B |\n| --- | --- |\n| one | two |",
    );

    const tsShell = container.querySelector<HTMLElement>(".block-shell:has(code.language-ts)")!;
    expect(await clickCopy(tsShell.querySelector<HTMLButtonElement>(".copy-markdown-btn")!)).toBe(
      "```ts\nconst x = 1;\n```",
    );

    const svgShell = container.querySelector<HTMLElement>(".block-shell:has(.svg-figure)")!;
    const svgMarkdown = await clickCopy(svgShell.querySelector<HTMLButtonElement>(".copy-markdown-btn")!);
    expect(svgMarkdown).toContain("```svg\n<svg");
    expect(svgMarkdown.endsWith("</svg>\n```")).toBe(true);
    const svgSource = await clickCopy(svgShell.querySelector<HTMLButtonElement>(".copy-source-btn")!);
    expect(svgSource).toContain("<svg");
    expect(svgSource).not.toContain("```svg");
    expect(svgSource).not.toBe(svgMarkdown);

    const latexShell = container.querySelector<HTMLElement>(".block-shell:has(.latex-figure)")!;
    const latexMarkdown = await clickCopy(latexShell.querySelector<HTMLButtonElement>(".copy-markdown-btn")!);
    expect(latexMarkdown).toBe("```latex\nE = mc^2\n```");
    const latexSource = await clickCopy(latexShell.querySelector<HTMLButtonElement>(".copy-source-btn")!);
    expect(latexSource).toBe("E = mc^2");
    expect(latexSource).not.toBe(latexMarkdown);

    const dollarBlock = blockBySelector(container, ".md-block:has(.copyable-frame .katex-display)");
    const dollarMarkdown = await clickCopy(dollarBlock.querySelector<HTMLButtonElement>(".copy-markdown-btn")!);
    expect(dollarMarkdown).toBe("$$\n\\sum_{i=1}^n i\n$$");
    const dollarSource = await clickCopy(dollarBlock.querySelector<HTMLButtonElement>(".copy-source-btn")!);
    expect(dollarSource).toBe("\\sum_{i=1}^n i");
    expect(dollarSource).not.toContain("$$");
  });
});

describe("zoom entries", () => {
  it("offers zoom on renderable Markdown blocks and whole rendered graphic blocks", async () => {
    const container = mount(RICH);
    await ready(container);
    expect(blockByText(container, "Intro paragraph").querySelector(".block-zoom-btn")).toBeTruthy();
    expect(blockBySelector(container, ".md-block:has(table)").querySelector(".block-zoom-btn")).toBeTruthy();
    expect(container.querySelector(".block-shell:has(.svg-figure) .block-zoom-btn")).toBeTruthy();
    expect(container.querySelector(".block-shell:has(.latex-figure) .block-zoom-btn")).toBeTruthy();
    expect(
      blockBySelector(container, ".md-block:has(.copyable-frame .katex-display)").querySelector(".block-zoom-btn"),
    ).toBeTruthy();
    // A normal code block is source mode: no zoom entry.
    expect(container.querySelector(".block-shell:has(code.language-ts) .block-zoom-btn")).toBeNull();
  });

  it("hides zoom in source mode and restores it after rendering again", async () => {
    const container = mount(RICH);
    await ready(container);
    const shell = container.querySelector<HTMLElement>(".block-shell:has(.latex-figure)")!;
    expect(shell.querySelector(".block-zoom-btn")).toBeTruthy();

    shell.querySelector<HTMLButtonElement>(".code-source-btn")!.click();
    await waitFor(() => expect(shell.querySelector(".latex-figure")).toBeNull());
    expect(shell.querySelector(".block-zoom-btn")).toBeNull();
    expect(shell.querySelector(".copy-markdown-btn")).toBeTruthy();

    shell.querySelector<HTMLButtonElement>(".code-source-btn")!.click();
    await waitFor(() => expect(shell.querySelector(".latex-figure")).toBeTruthy());
    expect(shell.querySelector(".block-zoom-btn")).toBeTruthy();
  });

  it("clicking a block zoom button opens a clean block preview", async () => {
    const container = mount(RICH);
    await ready(container);
    blockByText(container, "Intro paragraph").querySelector<HTMLButtonElement>(".block-zoom-btn")!.click();
    const preview = usePiStore.getState().readingPreview;
    expect(preview).not.toBeNull();
    expect(preview?.kind).toBe("block");
    expect(preview?.html).toContain("Intro paragraph with <strong>bold</strong>.");
    expect(preview?.html).not.toContain("block-actions");
  });
});

describe("streaming footnotes", () => {
  it("survives a footnote reference before its definition arrives", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push({ root, container });

    root.render(<Markdown text="Applied the change[^1]" />);
    await waitFor(() => expect(container.textContent).toContain("Applied the change"));

    root.render(
      <Markdown
        text={"Applied the change[^1] with a diff:\n\n```diff\n--- a/x\n+++ b/x\n```\n\n[^1]: The change record."}
      />,
    );
    await waitFor(() => {
      expect(container.querySelector(".footnotes")).toBeTruthy();
      expect(container.textContent).toContain("The change record.");
    });
  });
});
