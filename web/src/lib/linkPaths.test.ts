import { describe, expect, it } from "vitest";
import {
  classifyLink,
  parsePiPathHref,
  PI_PATH_SCHEME,
  piPathHref,
  stripLineSuffix,
} from "./linkPaths";

/**
 * spec 20261204-221808 §7.1 / §7.6：前端只做「分类」，不做归一化。
 * 归一化（分隔符 / `~` / 相对绝对 / bash 虚拟路径 / 存在性）一律在后端。
 */
describe("classifyLink — 互联网路径 vs 文件系统路径", () => {
  it("rejects every scheme, not just http(s)", () => {
    for (const url of [
      "https://example.com/a/b",
      "http://example.com",
      "ftp://host/x",
      "ws://host/x",
      "wss://host/x",
      "ssh://host/proj",
      "git://host/repo.git",
      "file:///C:/Users/x/a.txt",
      "mailto:someone@example.com",
    ]) {
      expect(classifyLink(url), url).toBe("not-a-path");
    }
  });

  it("rejects protocol-relative urls", () => {
    expect(classifyLink("//example.com/a/b")).toBe("not-a-path");
  });

  it("keeps a single-letter drive letter out of the scheme rule", () => {
    // `C:` 形似 scheme，但它是盘符——必须留下来。
    expect(classifyLink("C:\\src\\App.tsx")).toBe("fs-path");
    expect(classifyLink("c:/src/App.tsx")).toBe("fs-path");
  });

  it("treats multi-character schemes as urls", () => {
    expect(classifyLink("https:example.com")).toBe("not-a-path");
    expect(classifyLink("ab:/x")).toBe("not-a-path");
  });

  it("rejects bare domains and emails", () => {
    expect(classifyLink("example.com/a")).toBe("not-a-path");
    expect(classifyLink("user@example.com")).toBe("not-a-path");
  });

  it("rejects anything containing a space", () => {
    expect(classifyLink("src/my file.tsx")).toBe("not-a-path");
  });

  it("rejects tokens with no path shape at all", () => {
    for (const token of ["3.14", "e.g.", "v1.2", "node_modules", "README"]) {
      expect(classifyLink(token), token).toBe("not-a-path");
    }
  });

  it("keeps rejecting a bare filename — the linkified case is trusted, not classified", () => {
    // 真机验收（2026-12-05）发现：`hello.py` 这类**单个文件名**没有分隔符，会被
    // 分类器判成 not-a-path。但它一旦被渲染成 `.file-link`，就说明后端已经确认
    // 它在磁盘上存在——此时再过一次正文分类器是错的（右键会不出菜单）。
    // 修法不是放宽分类器（那会让 `README` / `v1.2` 变成候选），而是让
    // **已渲染的链接走 trusted 通道**（与 chip / 工具卡片同一口径）。
    expect(classifyLink("hello.py")).toBe("not-a-path");
    expect(classifyLink("README.md")).toBe("not-a-path");
  });

  it("keeps slash-bearing prose as a candidate for the backend probe", () => {
    // `and/or` 与 `src/components` 在前端**无法可靠区分**——两者都是「两段纯字母 +
    // 一个斜杠」。硬造启发式会误杀真目录，所以这里不做判断：目录候选一律交给
    // `ide.probePaths`，只有 `kind=dir` 才成链接（§7.3：前端不得凭正则猜）。
    // 这条断言钉死的是「不产生假链接」的责任在后端，而不是前端的分类。
    expect(classifyLink("and/or")).toBe("fs-path");
    expect(classifyLink("src/components")).toBe("fs-path");
  });

  it("accepts real filesystem paths", () => {
    for (const p of [
      "src/App.tsx",
      "src/components/",
      "src/components",
      "./src/App.tsx",
      "../sibling/x.ts",
      "~/notes/a.md",
      "C:\\src\\App.tsx",
      "C:/src/App.tsx",
      "/usr/local/bin",
      "/c/Users/x",
      "/cygdrive/c/Users/x",
      "/mnt/c/Users/x",
      "\\\\server\\share\\file.txt",
    ]) {
      expect(classifyLink(p), p).toBe("fs-path");
    }
  });

  it("does not expand environment variables but keeps them as literal paths", () => {
    // §6.1：不展开，但仍按字面路径交给后端判存在性。
    expect(classifyLink("$HOME/notes")).toBe("fs-path");
    expect(classifyLink("%USERPROFILE%\\notes")).toBe("fs-path");
  });

  it("rejects empty and whitespace-only input", () => {
    expect(classifyLink("")).toBe("not-a-path");
    expect(classifyLink("   ")).toBe("not-a-path");
  });
});

describe("stripLineSuffix", () => {
  it("strips a trailing line and column", () => {
    expect(stripLineSuffix("src/App.tsx:42")).toBe("src/App.tsx");
    expect(stripLineSuffix("src/App.tsx:42:7")).toBe("src/App.tsx");
  });

  it("never strips a drive letter", () => {
    expect(stripLineSuffix("C:\\src\\App.tsx")).toBe("C:\\src\\App.tsx");
    expect(stripLineSuffix("C:")).toBe("C:");
  });

  it("leaves paths without a suffix untouched", () => {
    expect(stripLineSuffix("src/App.tsx")).toBe("src/App.tsx");
    expect(stripLineSuffix("src/components/")).toBe("src/components/");
  });

  it("only strips a suffix at the very end", () => {
    expect(stripLineSuffix("a:1/b.tsx")).toBe("a:1/b.tsx");
  });
});

/**
 * 20261204-221808（原生菜单改造）：`href="pi-path:<encoded>"` 的往返。
 *
 * CEF 的 `CefContextMenuParams.linkUrl` 只对有 `href` 的目标有值；我们的链接是
 * `<span data-path>`，所以靠这个 scheme 把路径带进原生菜单。它不可导航
 * （Kotlin `linkHandler` 见到 `pi-path:` 一律取消）。
 */
describe("pi-path href", () => {
  it("round-trips every path shape", () => {
    for (const p of [
      "src/App.tsx",
      "hello.py",
      "C:\src\App.tsx",
      "C:/src/App.tsx",
      "src/components/",
      "~/notes/a.md",
      "\\server\share\a.txt",
      "/c/Users/x",
      "带 空格/中文.txt",
      "a&b?c#d.txt",
    ]) {
      expect(parsePiPathHref(piPathHref(p))).toBe(p);
    }
  });

  it("always carries the scheme so CEF can recognise it", () => {
    expect(piPathHref("hello.py").startsWith(PI_PATH_SCHEME)).toBe(true);
  });

  it("rejects anything that is not this scheme", () => {
    expect(parsePiPathHref("https://example.com/a")).toBeNull();
    expect(parsePiPathHref("file:///C:/x")).toBeNull();
    expect(parsePiPathHref("")).toBeNull();
    expect(parsePiPathHref(null)).toBeNull();
    expect(parsePiPathHref(undefined)).toBeNull();
  });

  it("rejects an empty path and a malformed escape", () => {
    expect(parsePiPathHref(PI_PATH_SCHEME)).toBeNull();
    expect(parsePiPathHref(`${PI_PATH_SCHEME}%E0%A4%A`)).toBeNull();
  });
});
