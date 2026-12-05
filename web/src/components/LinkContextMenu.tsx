import { useEffect, useRef } from "react";
import { i18n } from "../i18n";
import type { PathCapabilities } from "../bridge/types";

/**
 * spec 20261204-221808：文件 / 目录链接的右键菜单（前端自绘）。
 *
 * 三条硬约束：
 * 1. 菜单项随 `kind` + `capabilities` 分支；能力不足必须**显式降级**
 *    （标注 + 禁用），绝不「点了没反应」（FR-8b）。
 * 2. 几何必须夹取在窗口内（窄窗也要成立）。
 * 3. Esc / 外部点击 / 执行后关闭。
 */

export type MenuActionId = "reveal" | "openDir" | "openInIde" | "copyPath";

export interface MenuItem {
  id: MenuActionId;
  label: string;
  disabled: boolean;
}

const t = i18n.t.bind(i18n);

/** 按类型与能力生成菜单项。目录不能在编辑器打开（Q3），所以没有 openInIde。 */
export function menuItemsFor(kind: "file" | "dir", caps: PathCapabilities): MenuItem[] {
  if (kind === "dir") {
    return [
      {
        id: "openDir",
        label: caps.canOpenDirectory
          ? t("linkMenu.openDir")
          : `${t("linkMenu.openDir")}（${t("linkMenu.unsupported")}）`,
        disabled: !caps.canOpenDirectory,
      },
      { id: "copyPath", label: t("linkMenu.copyPath"), disabled: false },
    ];
  }
  return [
    {
      id: "reveal",
      label: caps.canRevealFile
        ? t("linkMenu.reveal")
        : `${t("linkMenu.reveal")}（${t("linkMenu.noSelect")}）`,
      disabled: !caps.canRevealFile,
    },
    { id: "openInIde", label: t("linkMenu.openInIde"), disabled: false },
    { id: "copyPath", label: t("linkMenu.copyPath"), disabled: false },
  ];
}

/** 把菜单夹进视口：四边都在窗口内，且坐标永不为负（窄于菜单时也不崩）。 */
export function clampMenuPosition(
  point: { x: number; y: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
): { x: number; y: number } {
  const maxX = Math.max(0, viewport.width - menu.width);
  const maxY = Math.max(0, viewport.height - menu.height);
  return {
    x: Math.min(Math.max(0, point.x), maxX),
    y: Math.min(Math.max(0, point.y), maxY),
  };
}

interface Props {
  x: number;
  y: number;
  kind: "file" | "dir";
  capabilities: PathCapabilities;
  onAction: (id: MenuActionId) => void;
  onClose: () => void;
  /** 动作失败时的提示；失败必须可见（FR-7），所以菜单留着并显示它。 */
  error?: string | null;
}

export default function LinkContextMenu({
  x,
  y,
  kind,
  capabilities,
  onAction,
  onClose,
  error,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const items = menuItemsFor(kind, capabilities);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointerDown, true);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="link-context-menu"
      data-testid="link-context-menu"
      role="menu"
      style={{ left: `${x}px`, top: `${y}px` }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          className="link-context-menu-item"
          data-testid={`link-menu-${item.id}`}
          aria-disabled={item.disabled || undefined}
          disabled={item.disabled}
          onClick={(e) => {
            e.stopPropagation();
            // 能力不足时点了也不该有反应——但菜单项必须可见且标注，
            // 所以这里直接不派发，而不是「看起来点了却什么都没发生」。
            if (item.disabled) return;
            // 关闭权在调用方：动作是异步的，只有成功才该关菜单，
            // 失败必须留着把原因显示出来（FR-7 失败可见）。
            onAction(item.id);
          }}
        >
          {item.label}
        </button>
      ))}
      {error ? (
        <div className="link-context-menu-error" data-testid="link-menu-error" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}
