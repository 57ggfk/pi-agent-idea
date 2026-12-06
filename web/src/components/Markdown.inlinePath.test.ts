import { describe, expect, it } from "vitest";
import { inlineCodePath } from "../lib/linkPaths";

/**
 * spec 20261204-221808 T12c（真机验收发现）：**反引号里的单文件名必须能成链接**。
 *
 * 真机（PyCharm 2026.3）验收发现：`` `hello.py` `` 已被 `INLINE_FILE_RE` 严格锚定
 * （`^...$` + 必须带扩展名），但随后又过了一次 `classifyLink`——那个分类器要求
 * 路径里有分隔符/盘符/`~`，于是 `hello.py` 被判成 `not-a-path`，链接不生成。
 * 后端探测其实完全正确（`hello.py` → `kind=file`），是前端多此一举把它挡掉了。
 *
 * 修法：反引号 token 已由 `INLINE_FILE_RE` 锚定，**不再叠加要求分隔符的分类器**；
 * 但仍必须排除互联网路径（scheme / 协议相对 / 带路径的裸域名 / 邮箱）——
 * `https://example.com/a.ts` 也带扩展名，不能因为在反引号里就变成文件链接。
 *
 * 口径校准（按既有 `INLINE_FILE_RE` 的真实行为，不改既有语义）：
 * - `3.14` / `v1.2` 形状上就是「名字.扩展名」，既有正则一直匹配；它们此前靠
 *   `classifyLink` 挡掉，现在改由**后端探测**决定（不存在就不成链接）。
 *   这不是回归：反引号是显式引用，且 §7.3 要求「前端不得凭正则猜」。
 * - `:行:列` 双段后缀既有就不支持，本函数保持一致。
 */
describe("inlineCodePath — 反引号 token", () => {
  it("accepts a bare filename with an extension", () => {
    // 真机缺陷的回归钉：这些是项目根下真实存在的文件。
    for (const p of ["hello.py", "README.md", "server.ts", "package.json"]) {
      expect(inlineCodePath(p), p).not.toBeNull();
    }
  });

  it("accepts paths with separators, drive letters and tilde", () => {
    for (const p of [
      "src/App.tsx",
      "src/components/Button.tsx",
      "C:\\src\\App.tsx",
      "c:/src/App.tsx",
      "~/notes/a.md",
      "./src/App.tsx",
      "\\\\server\\share\\file.txt",
    ]) {
      expect(inlineCodePath(p), p).not.toBeNull();
    }
  });

  it("does not treat a directory or extension-less token as a file token", () => {
    // 目录走 `DIR_CANDIDATE_RE` + 后端探测，不走反引号文件通道。
    for (const p of ["src/components/", "src/components", ".idea", "Makefile", "README"]) {
      expect(inlineCodePath(p), p).toBeNull();
    }
  });

  it("keeps the line suffix out of the path", () => {
    expect(inlineCodePath("src/App.tsx:42")).toEqual({ path: "src/App.tsx", line: "42" });
    expect(inlineCodePath("hello.py:12")).toEqual({ path: "hello.py", line: "12" });
  });

  it("still rejects internet paths even when they carry an extension", () => {
    for (const p of [
      "https://example.com/a.ts",
      "http://example.com/x.py",
      "ftp://host/x.js",
      "ws://host/x.ts",
      "file:///C:/Users/x/a.txt",
      "mailto:someone@example.com",
      "//example.com/a/b.ts",
      "example.com/a/b.ts",
      "www.example.com/x.py",
    ]) {
      expect(inlineCodePath(p), p).toBeNull();
    }
  });

  it("rejects tokens with spaces or empty input", () => {
    for (const p of ["hello world.py", "src/my file.tsx", "", "   "]) {
      expect(inlineCodePath(p), p).toBeNull();
    }
  });

  it("leaves shape-only matches to the backend probe (no frontend guessing)", () => {
    // `3.14` / `v1.2` 形状上是「名字.扩展名」，既有正则一直匹配。它们是否成链接
    // 由 `ide.probePaths` 决定——磁盘上真有 `3.14` 这个文件才成链接（§7.3）。
    for (const p of ["3.14", "v1.2"]) {
      expect(inlineCodePath(p), p).not.toBeNull();
    }
  });
});
