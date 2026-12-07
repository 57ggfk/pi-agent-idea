import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { useT } from "../i18n/useT";
import Icon from "./Icon";
import { hasPlusSubmenu, plusMenuItemDomId, type PlusMenuItem } from "../lib/plusMenu";

/**
 * The composer plus menu — the top level only.
 *
 * Four entries: the two direct actions (add a file or image, reference a
 * project file) and the two submenu triggers (skills, commands). The two
 * lists live behind the triggers in their own popovers (PlusSubmenu), so
 * this layer stays short enough to read at a glance.
 *
 * The component owns no keyboard handling and no open state: the composer
 * owns both (FR-8 / FR-10).
 */

/**
 * How much of the window height the panel may take.
 *
 * A dropdown that fills the tool window is not a dropdown anymore — the
 * transcript behind it disappears and the menu reads as a page. Two thirds
 * leaves the window visible and keeps the list scrollable.
 */
const MENU_MAX_HEIGHT_SHARE = 0.62;

export interface PlusMenuProps {
  /** Whether the menu is open — the composer owns the single source of truth. */
  open: boolean;
  onOpenChange(open: boolean): void;
  /** The four top-level entries, in order. */
  items: PlusMenuItem[];
  /** Index of the highlighted item. */
  highlight: number;
  onHighlightChange(index: number): void;
  onSelect(item: PlusMenuItem): void;
  /** The user asked for the skill / command submenu. */
  onOpenSubmenu(kind: "skill" | "command"): void;
  /** The open submenu — rendered INSIDE the root so a click outside the
   *  whole plus menu closes it in ONE place (FR-2). */
  children?: ReactNode;
}

export default function PlusMenu({
  open,
  onOpenChange,
  items,
  highlight,
  onHighlightChange,
  onSelect,
  onOpenSubmenu,
  children,
}: PlusMenuProps) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // A click outside closes the menu. The trigger sits inside the root, so
  // clicking it does not close it here — the button click toggles.
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open, onOpenChange]);

  /**
   * Places the menu inside the tool window.
   *
   * The menu is measured against the window, never against a guessed width:
   * the tool window clips whatever hangs outside it. The anchor is the top
   * edge of the composer box — anchoring to the trigger button would park
   * the menu on top of the textarea.
   */
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const menu = menuRef.current;
      const root = rootRef.current;
      if (!menu || !root) return;
      const anchor = root.getBoundingClientRect();
      const host = document.querySelector(".app");
      const bounds = (host ?? document.documentElement).getBoundingClientRect();
      const margin = 8;
      const width = Math.max(0, Math.min(300, bounds.width - margin * 2));
      const minLeft = bounds.left + margin - anchor.left;
      const maxLeft = bounds.right - margin - width - anchor.left;
      const left = Math.min(Math.max(0, minLeft), Math.max(minLeft, maxLeft));
      menu.style.left = String(Math.round(left)) + "px";
      menu.style.right = "auto";
      menu.style.width = String(Math.round(width)) + "px";
      const inner = document.querySelector(".composer-inner");
      const innerTop = inner ? inner.getBoundingClientRect().top : anchor.top;
      const topEdge = Math.min(innerTop, anchor.top) - 6;
      menu.style.bottom = String(Math.round(anchor.bottom - topEdge)) + "px";
      const headroom = topEdge - bounds.top - margin;
      const cap = Math.round(window.innerHeight * MENU_MAX_HEIGHT_SHARE);
      menu.style.maxHeight = String(Math.max(0, Math.min(Math.round(headroom), cap))) + "px";
    };
    place();
    window.addEventListener("resize", place);
    const composer = document.querySelector(".composer-inner") ?? document.querySelector(".composer-box");
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (composer) ro?.observe(composer);
    if (rootRef.current) ro?.observe(rootRef.current);
    let frame = 0;
    let lastTop = Number.NaN;
    const track = () => {
      frame = requestAnimationFrame(() => {
        const box = document.querySelector(".composer-inner");
        const top = box ? box.getBoundingClientRect().top : Number.NaN;
        if (top !== lastTop) {
          lastTop = top;
          place();
        }
        track();
      });
    };
    track();
    return () => {
      window.removeEventListener("resize", place);
      cancelAnimationFrame(frame);
      ro?.disconnect();
    };
  }, [open, items]);

  return (
    <div className="plus-menu-root" ref={rootRef}>
      <button
        type="button"
        className="icon-btn"
        data-testid="plus-menu-btn"
        aria-label={t("plus.button.aria")}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? "plus-menu" : undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onOpenChange(!open)}
      >
        <Icon name="plus" />
      </button>
      {open ? (
        <div
          className="plus-menu"
          id="plus-menu"
          data-testid="plus-menu"
          role="listbox"
          aria-label={t("plus.button.aria")}
          ref={menuRef}
        >
          {items.map((item, index) => {
            const submenu = item.kind === "skill-submenu" || item.kind === "command-submenu";
            return (
              <div
                key={item.kind + "-" + item.id}
                id={plusMenuItemDomId(index)}
                className="plus-menu-item"
                role="option"
                data-testid="plus-menu-item"
                data-kind={item.kind}
                data-id={item.id}
                data-highlighted={index === highlight ? "true" : undefined}
                data-submenu={submenu ? item.kind : undefined}
                aria-selected={index === highlight}
                onMouseDown={(e) => {
                  // mousedown, not click: the textarea must not lose
                  // focus before the entry runs.
                  e.preventDefault();
                  if (submenu) {
                    onOpenSubmenu(item.kind === "skill-submenu" ? "skill" : "command");
                  } else {
                    onSelect(item);
                  }
                }}
                onMouseEnter={() => onHighlightChange(index)}
              >
                <Icon name={item.icon} className="plus-menu-item-icon" />
                <span className="plus-menu-item-label">{item.label}</span>
                <span className="plus-menu-item-desc">{item.description}</span>
                {/* The expand hint: only submenu triggers carry it, so a plain
                    entry never shows an arrow it cannot honour. The span owns
                    the test id — Icon renders the glyph only. */}
                {hasPlusSubmenu(item.kind) ? (
                  <span className="plus-menu-item-arrow" data-testid="plus-menu-item-arrow" aria-hidden="true">
                    <Icon name="chev-right" />
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      {/* The open submenu lives here: a click outside the root closes the
          whole plus menu in one place, and a click inside the submenu is
          a click inside the root (FR-2). */}
      {children}
    </div>
  );
}