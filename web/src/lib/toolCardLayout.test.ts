import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * 20261207-124150 工具卡紧凑化：几何真源是 styles.css 的 prototype 一节。
 * 713 起那套同名规则被覆盖，断言只认生效的这一节，避免改错地方仍然通过。
 */
const css = readFileSync(fileURLToPath(new URL("../styles.css", import.meta.url)), "utf8");
const start = css.indexOf("/* Tool card - prototype style */");
const end = css.indexOf("/* Composer - prototype style */", start);
if (start < 0 || end < 0) throw new Error("prototype tool card section not found");
const section = css.slice(start, end);

function blockIn(source: string, selector: string): string {
  const i = source.indexOf(selector + " {");
  if (i < 0) throw new Error("selector not found: " + selector);
  const open = source.indexOf("{", i);
  const close = source.indexOf("}", open);
  return source.slice(open + 1, close);
}
const block = (selector: string) => blockIn(section, selector);

describe("tool card compact geometry (20261207-124150)", () => {
  it("card margin is 6px 0", () => {
    expect(block(".tool-card")).toContain("margin: 6px 0");
  });

  it("head padding is 5px and gap is 6px", () => {
    const head = block(".tool-card-head");
    expect(head).toContain("padding: 5px 10px");
    expect(head).toContain("gap: 6px");
  });

  it("icon shrinks to 20px", () => {
    const icon = block(".tool-icon");
    expect(icon).toContain("width: 20px");
    expect(icon).toContain("height: 20px");
  });

  it("output area is 7px padding and 200px max height", () => {
    const out = block(".tool-output");
    expect(out).toContain("padding: 7px 12px");
    expect(out).toContain("max-height: 200px");
  });

  it("diff fold styles stay untouched", () => {
    expect(blockIn(css, ".tool-diff")).toContain("border-top: 1px solid var(--border)");
    expect(blockIn(css, ".diff-show-all")).toContain("margin: 6px 10px");
  });
});