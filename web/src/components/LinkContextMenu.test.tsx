import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import LinkContextMenu, { clampMenuPosition, menuItemsFor } from "./LinkContextMenu";
import { i18n, initI18n } from "../i18n";
import type { PathCapabilities } from "../bridge/types";

/**
 * spec 20261204-221808 §7.6：菜单项必须随 `kind` + `capabilities` 分支，
 * 能力不足必须**显式降级**（不得「点了没反应」），几何必须夹取在窗口内。
 *
 * 仓库没有 DOM 测试环境，组件用 `renderToStaticMarkup` 渲染成静态 HTML；
 * 几何夹取是纯函数，直接断言数值。
 */

const t = i18n.t.bind(i18n);

beforeAll(async () => {
  await initI18n("en", "en");
});

const FULL: PathCapabilities = {
  canRevealFile: true,
  canOpenDirectory: true,
  fileManagerName: "Explorer",
};
const NO_SELECT: PathCapabilities = {
  canRevealFile: false,
  canOpenDirectory: true,
  fileManagerName: "Files",
};
const NOTHING: PathCapabilities = {
  canRevealFile: false,
  canOpenDirectory: false,
  fileManagerName: "",
};

describe("menuItemsFor", () => {
  it("offers reveal / open in IDE / copy for a file", () => {
    const items = menuItemsFor("file", FULL);
    expect(items.map((i) => i.id)).toEqual(["reveal", "openInIde", "copyPath"]);
    expect(items.every((i) => !i.disabled)).toBe(true);
  });

  it("offers open directory / copy for a directory, and never open-in-IDE", () => {
    // 目录不能在编辑器里打开（Q3 默认不展示）。
    const items = menuItemsFor("dir", FULL);
    expect(items.map((i) => i.id)).toEqual(["openDir", "copyPath"]);
  });

  it("degrades explicitly when selection is unsupported", () => {
    // Linux 常见：能开目录、不能选中 → 必须标注，不能静默降级。
    const items = menuItemsFor("file", NO_SELECT);
    const reveal = items.find((i) => i.id === "reveal");
    expect(reveal).toBeDefined();
    expect(reveal?.disabled).toBe(true);
    expect(reveal?.label).toContain(t("linkMenu.noSelect"));
  });

  it("keeps a disabled entry visible rather than dropping it silently", () => {
    // 「点了没反应」是最坏的失败模式，所以能力不足也要出现在菜单里。
    const items = menuItemsFor("file", NOTHING);
    expect(items.some((i) => i.id === "reveal" && i.disabled)).toBe(true);
  });

  it("disables open-in-IDE for a file when nothing is supported but still shows it", () => {
    const items = menuItemsFor("dir", NOTHING);
    const open = items.find((i) => i.id === "openDir");
    expect(open?.disabled).toBe(true);
    expect(open?.label).toContain(t("linkMenu.unsupported"));
  });

  it("always offers copy path", () => {
    for (const kind of ["file", "dir"] as const) {
      for (const caps of [FULL, NO_SELECT, NOTHING]) {
        expect(menuItemsFor(kind, caps).some((i) => i.id === "copyPath")).toBe(true);
      }
    }
  });
});

describe("clampMenuPosition", () => {
  it("keeps all four edges inside the viewport", () => {
    const pos = clampMenuPosition({ x: 900, y: 500 }, { width: 200, height: 120 }, { width: 800, height: 600 });
    expect(pos.x + 200).toBeLessThanOrEqual(800);
    expect(pos.y + 120).toBeLessThanOrEqual(600);
    expect(pos.x).toBeGreaterThanOrEqual(0);
    expect(pos.y).toBeGreaterThanOrEqual(0);
  });

  it("does not push the menu off the top or left edge", () => {
    const pos = clampMenuPosition({ x: -50, y: -20 }, { width: 200, height: 120 }, { width: 800, height: 600 });
    expect(pos.x).toBe(0);
    expect(pos.y).toBe(0);
  });

  it("survives a window narrower than the menu", () => {
    // 200px 窄窗：不能算出负坐标。
    const pos = clampMenuPosition({ x: 150, y: 300 }, { width: 200, height: 120 }, { width: 200, height: 320 });
    expect(pos.x).toBeGreaterThanOrEqual(0);
    expect(pos.y).toBeGreaterThanOrEqual(0);
    expect(pos.x).toBeLessThanOrEqual(200);
  });
});

describe("LinkContextMenu markup", () => {
  it("renders every item with a stable test id", () => {    const html = renderToStaticMarkup(
      <LinkContextMenu
        x={10}
        y={10}
        kind="file"
        capabilities={FULL}
        onAction={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain('data-testid="link-context-menu"');
    expect(html).toContain('data-testid="link-menu-reveal"');
    expect(html).toContain('data-testid="link-menu-openInIde"');
    expect(html).toContain('data-testid="link-menu-copyPath"');
  });

  it("marks a disabled item so it cannot look actionable", () => {
    const html = renderToStaticMarkup(
      <LinkContextMenu
        x={10}
        y={10}
        kind="file"
        capabilities={NO_SELECT}
        onAction={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain("aria-disabled");
  });

  it("shows a failure reason inside the menu instead of closing", () => {
    // FR-7：失败必须可见。关闭权在 hook（只有成功才关）。
    const html = renderToStaticMarkup(
      <LinkContextMenu
        x={10}
        y={10}
        kind="file"
        capabilities={FULL}
        onAction={() => {}}
        onClose={() => {}}
        error="That path no longer exists"
      />,
    );
    expect(html).toContain('data-testid="link-menu-error"');
    expect(html).toContain("That path no longer exists");
  });
});

describe("menu item ids are stable for every branch", () => {
  it("never offers open-in-IDE for a directory", () => {
    // 目录不能在编辑器打开：菜单项里根本不该出现它（Q3）。
    for (const caps of [FULL, NO_SELECT, NOTHING]) {
      expect(menuItemsFor("dir", caps).some((i) => i.id === "openInIde")).toBe(false);
    }
  });
});

/**
 * 右键菜单必须与全站其它浮层（.plus-menu / .model-popover / .options-popover）
 * 用同一套设计 token，否则暗色主题下会出现一块颜色不对的板子。
 * 这里钉死「不许引用不存在的变量」——上一版写了 `--panel-bg` / `--hover-bg`，
 * styles.css 里根本没有这两个变量，全靠 fallback 兜住。
 */
describe("the menu reuses the app's popover tokens", () => {
  const css = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
  const block = css.slice(css.indexOf(".link-context-menu {"), css.indexOf(".markdown code {"));

  it("declares the menu block", () => {
    expect(block).toContain(".link-context-menu");
  });

  it("uses the same surface tokens as the other popovers", () => {
    expect(block).toContain("var(--bg-elevated)");
    expect(block).toContain("var(--border)");
    expect(block).toContain("var(--shadow-pop)");
    expect(block).toContain("var(--accent-soft)");
  });

  it("never references a variable the stylesheet does not define", () => {
    const used = new Set(Array.from(block.matchAll(/var\((--[a-z0-9-]+)/g), (m) => m[1]));
    const defined = new Set(Array.from(css.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm), (m) => m[1]));
    const missing = [...used].filter((name) => !defined.has(name));
    expect(missing, `样式引用了未定义的变量：${missing.join(", ")}`).toEqual([]);
  });
});
