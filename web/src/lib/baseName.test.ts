import { describe, expect, it } from "vitest";
import { baseName } from "./baseName";

describe("baseName", () => {
  it("returns the file name from a unix path", () => {
    expect(baseName("src/lib/util.ts")).toBe("util.ts");
  });

  it("returns the file name from a windows path", () => {
    expect(baseName("C:\\Users\\dev\\notes\\a.md")).toBe("a.md");
  });

  it("handles a bare file name", () => {
    expect(baseName("README.md")).toBe("README.md");
  });

  it("trims trailing separators and yields the last segment", () => {
    expect(baseName("src/lib/")).toBe("lib");
    expect(baseName("C:\\dir\\sub\\")).toBe("sub");
  });

  it("handles the root", () => {
    expect(baseName("/")).toBe("");
    expect(baseName("C:\\")).toBe("C:");
  });
});
