// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildReadingPreviewPayload, stripPreviewControls } from "./readingPreview";

describe("buildReadingPreviewPayload", () => {
  it("clones rendered content without action bars, headers, gutters or controls", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <div class="item-body">
        <div class="md-block">
          <div class="block-actions md-block-actions"><button>Copy Markdown</button><button>Zoom</button></div>
          <p>Readable paragraph</p>
        </div>
        <div class="block-shell">
          <div class="block-header"><span class="block-lang">Mermaid</span><div class="block-actions"><button>Copy</button></div></div>
          <div class="code-gutter"><span class="code-line-no">1</span></div>
          <pre><code>graph TD;</code></pre>
          <div class="mermaid-figure"><svg viewBox="0 0 10 10"><rect width="10" height="10"></rect></svg></div>
        </div>
        <button class="tool-btn">Tool action</button>
      </div>`;
    const payload = buildReadingPreviewPayload(host.firstElementChild!, "message", "Message");
    expect(payload.kind).toBe("message");
    expect(payload.label).toBe("Message");
    expect(payload.html).toContain("Readable paragraph");
    expect(payload.html).toContain("mermaid-figure");
    expect(payload.html).not.toContain("block-actions");
    expect(payload.html).not.toContain("block-header");
    expect(payload.html).not.toContain("code-gutter");
    expect(payload.html).not.toContain("Tool action");
    expect(payload.html).not.toContain("<button");
  });

  it("does not mutate the live DOM", () => {
    const source = document.createElement("div");
    source.innerHTML = `<div class="block-actions"><button>Copy</button></div><p>Live text</p>`;
    stripPreviewControls(source.cloneNode(true) as Element);
    buildReadingPreviewPayload(source, "block", "Block");
    expect(source.querySelector("button")).not.toBeNull();
    expect(source.querySelector(".block-actions")).not.toBeNull();
    expect(source.textContent).toContain("Copy");
  });

  it("returns block payloads with the kind and label intact", () => {
    const source = document.createElement("p");
    source.textContent = "Block text";
    const payload = buildReadingPreviewPayload(source, "block", "Paragraph");
    expect(payload).toEqual({ kind: "block", label: "Paragraph", html: "<p>Block text</p>" });
  });
});
