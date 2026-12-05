import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * spec 20261204-221808 T12c（真机验收发现）：**已渲染的链接**右键必须出菜单。
 *
 * 真机（PyCharm 2026.3）验收发现：`hello.py` 这类单个文件名没有分隔符，
 * `classifyLink` 判成 `not-a-path` → 右键不出菜单。但它已经被渲染成
 * `.file-link`（`Markdown.tsx:1311` 只在 `ide.probePaths` 确认存在后才加 class
 * 与 `data-path`），此时再过一次正文分类器是错的。
 *
 * 修法：已渲染的链接走 **trusted** 通道（与 chip / 工具卡片同一口径），
 * **不放宽分类器**（否则 `README` / `v1.2` 会变成候选，产生假链接）。
 *
 * 仓库没有 DOM 测试环境（组件测试用 `renderToStaticMarkup`），所以这里测的是
 * 抽出来的判定函数 `shouldInterceptContextMenu`，hook 本身复用它。
 */

vi.mock("../store/store", () => ({ usePiStore: () => undefined }));
vi.mock("./LinkContextMenu", () => ({
  default: () => null,
  clampMenuPosition: (p: unknown) => p,
}));
vi.mock("../lib/clipboard", () => ({ copyText: vi.fn() }));
vi.mock("../i18n", () => ({ i18n: { t: (k: string) => k } }));

const { shouldInterceptContextMenu } = await import("./useLinkContextMenu");

beforeEach(() => vi.clearAllMocks());

describe("shouldInterceptContextMenu", () => {
  it("intercepts an already-rendered link even when it has no separator", () => {
    // 真机缺陷的回归钉：`hello.py` 已被后端确认存在并渲染成 .file-link。
    for (const p of ["hello.py", "README.md", "Makefile", "server.py"]) {
      expect(shouldInterceptContextMenu(p, true), p).toBe(true);
    }
  });

  it("still refuses a bare filename on the untrusted (prose) channel", () => {
    // 正文自动识别保持严格：README / v1.2 这类词句不能变成候选。
    for (const token of ["hello.py", "README", "v1.2", "node_modules", "3.14"]) {
      expect(shouldInterceptContextMenu(token, false), token).toBe(false);
    }
  });

  it("still refuses urls, protocol-relative and spaced text on the untrusted channel", () => {
    for (const text of [
      "https://example.com/a",
      "ftp://host/x",
      "file:///C:/a.txt",
      "mailto:a@b.com",
      "//example.com/a",
      "src/my file.tsx",
      "user@example.com",
      "",
      "   ",
    ]) {
      expect(shouldInterceptContextMenu(text, false), text).toBe(false);
    }
  });

  it("keeps real filesystem paths working on the untrusted channel", () => {
    for (const p of [
      "src/App.tsx",
      "src/components",
      "C:\\src\\App.tsx",
      "/c/Users/x",
      "~/notes/a.md",
    ]) {
      expect(shouldInterceptContextMenu(p, false), p).toBe(true);
    }
  });

  it("intercepts anything on the trusted channel, including spaces and line suffixes", () => {
    // chip / 工具卡片的路径来自 IDE 或工具参数，是权威路径（可含空格）。
    for (const p of ["src/my file.tsx", "hello.py:42", "C:/Program Files/x"]) {
      expect(shouldInterceptContextMenu(p, true), p).toBe(true);
    }
  });
});
