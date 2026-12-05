import { useCallback, useEffect, useState } from "react";
import LinkContextMenu, { clampMenuPosition, type MenuActionId } from "./LinkContextMenu";
import { copyText } from "../lib/clipboard";
import { classifyLink, stripLineSuffix } from "../lib/linkPaths";
import { i18n } from "../i18n";
import { usePiStore } from "../store/store";
import type { PathCapabilities, ProbeResult } from "../bridge/types";

/**
 * spec 20261204-221808：三处链接（消息正文 / 工具卡片 / Composer chip）共用的
 * 右键菜单状态机。
 *
 * 流程固定：**先探测、后出菜单**。右键时对目标路径做一次 `ide.probePaths`，
 * 拿不到权威的 `kind` 就**不出菜单**（§7.3：前端不得凭后缀猜；§7.4：判不出来
 * 就不出菜单项）。菜单项再按 `pathCapabilities` 分支，能力不足显式降级。
 *
 * 失败一律可见（FR-7）：动作失败时把原因显示在菜单里，而不是关掉菜单假装成功。
 */

const t = i18n.t.bind(i18n);

const MENU_SIZE = { width: 220, height: 120 };

/**
 * 右键该不该被本菜单接管（返回 true 才 `preventDefault`）。
 *
 * `trusted=true`：**已经渲染成链接**的目标——`.file-link` / `.dir-link` 只在
 * `ide.probePaths` 确认磁盘存在后才会被加上 class 与 `data-path`
 * （`Markdown.tsx:1311`），chip / 工具卡片的路径则来自 IDE 或工具参数。这些是
 * **权威路径**，不该再过一次正文分类器：真机验收（2026-12-05）发现 `hello.py`
 * 这类单个文件名没有分隔符，会被 `classifyLink` 判成 `not-a-path`，右键因此
 * 不出菜单。
 *
 * `trusted=false`：正文里的**自动识别**候选。这里保持严格——`README` / `v1.2`
 * 这类词句不能变成候选，否则满屏假链接。
 */
export function shouldInterceptContextMenu(rawPath: string, trusted: boolean): boolean {
  if (trusted) return true;
  return classifyLink(stripLineSuffix(rawPath.trim())) === "fs-path";
}

const NO_CAPS: PathCapabilities = {
  canRevealFile: false,
  canOpenDirectory: false,
  fileManagerName: "",
};

/** revealPath 的 reason → 用户可读的提示。 */
function reasonCopy(reason?: string): string {
  switch (reason) {
    case "not-found":
    case "notFound":
      return t("linkMenu.failed.notFound");
    case "invalid":
      return t("linkMenu.failed.invalid");
    case "no-project-root":
      return t("linkMenu.failed.noProjectRoot");
    case "select-unsupported":
      return t("linkMenu.failed.selectUnsupported");
    case "open-unsupported":
      return t("linkMenu.failed.openUnsupported");
    case "remote":
      return t("linkMenu.failed.remote");
    default:
      return t("linkMenu.failed.generic");
  }
}

interface MenuState {
  x: number;
  y: number;
  path: string;
  kind: "file" | "dir";
  caps: PathCapabilities;
  /** 开菜单时探测给出的绝对路径；复制直接用它，不再探第二次。 */
  absPath?: string;
  /** 动作失败时的提示；null 表示没有失败。 */
  error: string | null;
}

export function useLinkContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const probePaths = usePiStore((s) => s.probePaths);
  const pathCapabilities = usePiStore((s) => s.pathCapabilities);
  const revealPath = usePiStore((s) => s.revealPath);
  const openFile = usePiStore((s) => s.openFile);

  const close = useCallback(() => setMenu(null), []);

  /**
   * 右键入口。返回 true 表示已接管（调用方据此 `preventDefault`）；
   * 返回 false 表示这不是文件系统路径，**不拦截**默认菜单（FR-11）。
   *
   * [trusted] 用于 chip / 工具卡片：那里的路径由 IDE 或工具参数给出，是**权威
   * 路径**（可以含空格、可以是无分隔符的单词），不适用正文自动识别的分类规则
   * （§7.1：带空格的路径靠 `@` 引用 / 工具卡片进入）。仍然必须过探测。
   */
  const open = useCallback(
    async (
      e: { clientX: number; clientY: number; preventDefault(): void },
      rawPath: string,
      trusted = false,
    ) => {
      const text = stripLineSuffix(rawPath.trim());
      if (!shouldInterceptContextMenu(rawPath, trusted)) return false;
      e.preventDefault();

      const [probe] = await probePaths([text]);
      const kind = probe?.kind;
      // 判不出来（不存在 / 不合法 / 项目根未知）→ 不出菜单，不猜。
      if (kind !== "file" && kind !== "dir") return true;

      const caps = await pathCapabilities();
      const pos = clampMenuPosition(
        { x: e.clientX, y: e.clientY },
        MENU_SIZE,
        { width: window.innerWidth, height: window.innerHeight },
      );
      setMenu({ x: pos.x, y: pos.y, path: text, kind, caps, absPath: probe?.absPath, error: null });
      return true;
    },
    [probePaths, pathCapabilities],
  );

  const run = useCallback(
    async (id: MenuActionId) => {
      if (!menu) return;
      if (id === "copyPath") {
        // D9: 复制探测给出的绝对路径（剥掉行号后缀），失败可见。
        // **不再探第二次**：开菜单时已经解析过，多一次桥接往返会把复制推到
        // 点击的激活窗口之外（JCEF 走 execCommand 回退），失败就等于菜单留原地。
        const ok = await copyText(menu.absPath ?? menu.path);
        // 成功就关菜单：菜单动作一律「做完即消失」，留在原地不符合使用习惯。
        // 只有失败才留着——关掉就等于假装成功。
        if (ok) close();
        else setMenu((m) => (m ? { ...m, error: t("linkMenu.copyFailed") } : m));
        return;
      }
      if (id === "openInIde") {
        const ok = await openFile(menu.path, 0);
        if (ok) close();
        else setMenu((m) => (m ? { ...m, error: t("linkMenu.failed.notFound") } : m));
        return;
      }
      const res = await revealPath(menu.path, menu.kind);
      if (res.ok) {
        close();
        return;
      }
      // 菜单留着并显示原因——关掉就等于假装成功。
      setMenu((m) => (m ? { ...m, error: reasonCopy(res.reason) } : m));
    },
    [menu, openFile, revealPath, close],
  );

  // 探测/能力是异步的：组件卸载时不要留下悬挂的 setState。
  useEffect(() => () => setMenu(null), []);

  const node = menu ? (
    <LinkContextMenu
      x={menu.x}
      y={menu.y}
      kind={menu.kind}
      capabilities={menu.caps ?? NO_CAPS}
      onAction={(id) => void run(id)}
      onClose={close}
      error={menu.error}
    />
  ) : null;

  return { open, close, node };
}

/** 供调用方在需要时读取探测结果（例如目录链接左键口径）。 */
export type { ProbeResult };
