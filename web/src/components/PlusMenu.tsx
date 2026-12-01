import { useEffect, useLayoutEffect, useRef } from "react";
import { useT } from "../i18n/useT";
import { tip } from "./Tooltip";
import Icon from "./Icon";
import MenuNotice, { type MenuNoticeCopy } from "./MenuNotice";
import {
  flattenPlusMenuItems,
  plusMenuItemDomId,
  type PlusMenuItem,
  type PlusMenuSection,
} from "../lib/plusMenu";

/**
 * The composer's "+" menu.
 *
 * One popover collects the four things a user can add to a message — an image,
 * a project file, a skill, a command — so they no longer have to be
 * remembered as typing prefixes (@, /, /skill:).
 *
 * The component owns no keyboard handling and no open state: the composer owns
 * both (FR-8 / FR-10). The keyboard lives in the textarea's keydown handler,
 * because a document-level listener would also see the Enter that runs a menu
 * item and would send the message on top of it.
 */

/**
 * How much of the window height the panel may take.
 *
 * A dropdown that fills the tool window is not a dropdown anymore — the
 * transcript behind it disappears and the menu reads as a page. Two thirds
 * leaves the window visible and keeps the list scrollable.
 */
const MENU_MAX_HEIGHT_SHARE = 0.62;

/** The three states a section can be in besides "has entries". */
export interface PlusMenuNotice {
  state: "loading" | "failed" | "empty";
  /** The failure reason — shown, never swallowed. */
  error?: string;
  onRetry?: () => void;
}

export interface PlusMenuProps {
  /** Whether the menu is open — the composer owns the single source of truth. */
  open: boolean;
  onOpenChange(open: boolean): void;
  /** The sections to render, in order. */
  sections: PlusMenuSection[];
  /** The three-state notice per section, keyed by the section's titleKey. */
  notices?: Partial<Record<string, PlusMenuNotice>>;
  /** Index of the highlighted item in the flattened item list. */
  highlight: number;
  onHighlightChange(index: number): void;
  onSelect(item: PlusMenuItem): void;
  /** The notice copy — the component knows no dictionary of its own. */
  noticeCopy: MenuNoticeCopy;
}

export default function PlusMenu({
  open,
  onOpenChange,
  sections,
  notices,
  highlight,
  onHighlightChange,
  onSelect,
  noticeCopy,
}: PlusMenuProps) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // The flattened list is what the keyboard walks: ArrowDown has to cross a
  // section border, so the highlight is an index into every item.
  const items = flattenPlusMenuItems(sections);
  // The index of each item in that flat list — the item object itself is not a
  // safe key here, because two sections may carry the same id.
  const indexOf = new Map<PlusMenuItem, number>();
  items.forEach((item, i) => indexOf.set(item, i));

  // The notices whose section is not on screen: a list that is still loading
  // has no entries, so its section has no heading either — its line goes to
  // the bottom of the menu instead (FR-13a).
  const orphanNotices = Object.entries(notices ?? {}).filter(
    (entry): entry is [string, PlusMenuNotice] =>
      !sections.some((section) => section.titleKey === entry[0]),
  );

  // A click outside closes the menu. The trigger sits inside the root, so
  // clicking it does not close it here — the button's own click toggles.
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
   * the tool window clips whatever hangs outside it, so a menu painted past
   * the edge is a menu nobody can use (docs/UI_ISSUES.md). The anchor is the
   * top edge of the composer box — anchoring to the trigger button would park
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
      // No lower bound: a floor of 160px would overflow a window narrower
      // than 176px, which is exactly the case that used to break.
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
      // The list can be long (a real pi install brings dozens of extension
      // commands), and a panel that fills the whole window reads as "the tool
      // window turned into a menu". It may take at most this share of the
      // height; the rest of the list is reached by scrolling inside it.
      const cap = Math.round(window.innerHeight * MENU_MAX_HEIGHT_SHARE);
      menu.style.maxHeight =
        String(Math.max(0, Math.min(Math.round(headroom), cap))) + "px";
    };
    place();
    window.addEventListener("resize", place);
    // The composer box is the anchor, and it MOVES: the textarea autosizes
    // while the user types, which lifts the box's top edge and used to leave
    // the menu lying on top of the textarea (FR-9).
    const composer = document.querySelector(".composer-inner") ?? document.querySelector(".composer-box");
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (composer) ro?.observe(composer);
    if (rootRef.current) ro?.observe(rootRef.current);
    // A box can also move without resizing (the transcript above it grows),
    // and a ResizeObserver stays silent then. The anchor's position is
    // therefore watched frame by frame — but only while it actually moves.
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
  }, [open, sections]);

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
        {...tip(t("plus.button.aria"))}
        // mousedown prevents the default focus move, so the textarea keeps the
        // caret while the menu opens; the toggle stays on click, where the
        // keyboard reaches it too.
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
          {sections.map((section) => {
            const notice = notices?.[section.titleKey];
            // A loading section shows the notice alone: a heading with
            // nothing under it reads like a broken group (FR-13a).
            const loading = notice?.state === "loading";
            return (
              <div
                className="plus-menu-section"
                key={section.titleKey}
                role="group"
                aria-label={section.ariaLabel}
                data-section={section.titleKey}
              >
                {loading ? null : (
                  <div
                    className="plus-menu-section-title"
                    data-testid="plus-menu-section-title"
                    data-section={section.titleKey}
                  >
                    {t(section.titleKey)}
                  </div>
                )}
                {loading || !section.description ? null : (
                  <div className="plus-menu-section-desc">{section.description}</div>
                )}
                {notice ? (
                  <MenuNotice
                    state={notice.state}
                    testId={"plus-menu-" + section.titleKey}
                    copy={noticeCopy}
                    error={notice.error}
                    onRetry={() => notice.onRetry?.()}
                  />
                ) : (
                  section.items.map((item) => {
                    const index = indexOf.get(item) ?? 0;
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
                        aria-selected={index === highlight}
                        onMouseDown={(e) => {
                          // mousedown, not click: the textarea must not lose
                          // focus before the item runs.
                          e.preventDefault();
                          onSelect(item);
                        }}
                        onMouseEnter={() => onHighlightChange(index)}
                      >
                        <Icon name={item.icon} className="plus-menu-item-icon" />
                        <span className="plus-menu-item-label">{item.label}</span>
                        <span className="plus-menu-item-desc">{item.description}</span>
                      </div>
                    );
                  })
                )}
              </div>
            );
          })}
          {/*
           * A notice for a section that is not on screen — the skill list is
           * still loading, so the section has no entries yet and no heading
           * either. Its line belongs at the bottom of the menu (FR-13a).
           */}
          {orphanNotices.map(([key, notice]) => (
            <MenuNotice
              key={key}
              state={notice.state}
              testId={"plus-menu-" + key}
              copy={noticeCopy}
              error={notice.error}
              onRetry={() => notice.onRetry?.()}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
