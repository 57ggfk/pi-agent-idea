import { describe, expect, it } from "vitest";
import { displayPath } from "./displayPath";

describe("displayPath", () => {
  it("returns a relative path for a file inside a unix workspace", () => {
    expect(displayPath("/home/dev/proj/src/lib/util.ts", "/home/dev/proj")).toBe("src/lib/util.ts");
  });

  it("returns a relative path for a file inside a windows workspace (backslashes)", () => {
    expect(displayPath("C:\\work\\proj\\src\\main.ts", "C:\\work\\proj")).toBe("src/main.ts");
  });

  it("matches the base case-insensitively and across separators", () => {
    expect(displayPath("c:/work/proj/src/a.ts", "C:\\Work\\Proj")).toBe("src/a.ts");
  });

  it("ignores a trailing slash on the base", () => {
    expect(displayPath("/w/proj/a/b.ts", "/w/proj/")).toBe("a/b.ts");
  });

  it("returns the absolute path unchanged for a file outside the workspace", () => {
    expect(displayPath("/other/place/x.ts", "/home/dev/proj")).toBe("/other/place/x.ts");
    expect(displayPath("D:\\elsewhere\\y.ts", "C:\\work\\proj")).toBe("D:\\elsewhere\\y.ts");
  });

  it("does not treat a sibling dir sharing the prefix as inside", () => {
    expect(displayPath("/home/dev/project2/a.ts", "/home/dev/proj")).toBe("/home/dev/project2/a.ts");
  });

  it("returns the path unchanged when no base is known", () => {
    expect(displayPath("/x/y.ts", undefined)).toBe("/x/y.ts");
    expect(displayPath("/x/y.ts", "")).toBe("/x/y.ts");
  });

  it("returns empty for the base itself", () => {
    expect(displayPath("/home/dev/proj", "/home/dev/proj")).toBe("");
  });
});
