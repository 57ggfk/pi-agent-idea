import { useEffect, useLayoutEffect, useRef } from "react";
import { useT } from "../i18n/useT";
import MenuNotice, { type MenuNoticeCopy } from "./MenuNotice";
import Icon from "./Icon";
import { plusMenuItemDomId, type PlusMenuItem } from "../lib/plusMenu";

/**
 * One of the plus menu submenus: the searchable skill list or the searchable
 * command list. Each is its own popover anchored under the trigger row that
 * opened it (FR-2).
 *
 * The search field owns the caret while the submenu is open: typing filters
 * the list at once, and the keyboard never has to leave the field. The
 * submenu closes with Escape or a click outside — both hand control back to
 * the composer, which closes the whole plus menu with the next Escape.
 */

/** The three data states, plus the search-specific "no match" line. */
export interface PlusSubmenuNotice {
  state: "loading" | "failed" | "empty";
  /** The failure reason — shown, never swallowed. */
  error?: string;
  onRetry?: () => void;
}

export interface PlusSubmenuProps {
  kind: "skill" | "command";
  /** The localized submenu title (技能 / 命令). */
  title: string;
  /** The entries, already filtered by the composer search. */
  items: PlusMenuItem[];
  /** The search field current text. */
  query: string;
  onQueryChange(query: string): void;
  /** Index of the highlighted entry, -1 when none. */
  highlight: number;
  onHighlightChange(index: number): void;
  onSelect(item: PlusMenuItem): void;
  /** Escape or a click outside — the composer closes everything. */
  onClose(): void;
  /** loading / failed / empty — the data states, apart from "no match". */
  notice?: PlusSubmenuNotice;
  noticeCopy: MenuNoticeCopy;
  /** Shown when the search filters everything out — a different answer
   *  than an empty list (FR-12). */
  noMatchText: string;
}

export default function PlusSubmenu({
  kind,
  title,
  items,
  query,
  onQueryChange,
  highlight,
  onHighlightChange,
  onSelect,
  onClose,
  notice,
  noticeCopy,
  noMatchText,
}: PlusSubmenuProps) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerKind = kind === "skill" ? "skill-submenu" : "command-submenu";

  // The search field takes the caret the moment the submenu opens.
  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  // The keyboard walks the list; keep the highlighted row on screen — a
  // highlight that scrolls out of view reads as "the arrows do nothing"
  // (US2). scrollIntoView moves the nearest scrollable ancestor, which
  // is this popover itself.
  useEffect(() => {
    if (highlight < 0 || items.length === 0) return;
    const row = document.getElementById(plusMenuItemDomId(highlight, "plus-submenu"));
    row?.scrollIntoView({ block: "nearest" });
  }, [highlight, items.length]);


  /**
   * Anchored to the RIGHT of the trigger row (clamped into the tool,
   * falling back to the left when the right has no room) —
   * measured, never guessed (constitution II).
   */
  useLayoutEffect(() => {
    const root = rootRef.current;
    const trigger = document.querySelector('[data-submenu="' + triggerKind + '"]');
    if (!root || !trigger) return;
    const host = document.querySelector(".app");
    const bounds = (host ?? document.documentElement).getBoundingClientRect();
    const ar = trigger.getBoundingClientRect();
    const margin = 8;
    const width = Math.max(0, Math.min(300, bounds.width - margin * 2));
    root.style.width = String(Math.round(width)) + "px";
    const cr = root.getBoundingClientRect();
    // Pop out to the RIGHT of the trigger row — the trigger is the last
    // row on its side, so a right-side submenu never covers another
    // trigger. When the window has no room on the right, fall back to
    // opening above the trigger.
    const spaceRight = bounds.right - ar.right;
    let left = ar.right + 4;
    let top = ar.top;
    if (spaceRight < width + 4) {
      left = Math.max(margin, ar.left - width - 4);
      top = ar.top - cr.height - 4;
      if (top < margin) top = margin;
    }
    top = Math.min(Math.max(top, margin), Math.max(margin, bounds.bottom - margin - cr.height));
    left = Math.min(Math.max(left, margin), Math.max(margin, bounds.right - margin - width));
    root.style.top = String(Math.round(top)) + "px";
    root.style.left = String(Math.round(left)) + "px";
  }, [kind, items.length, query, notice?.state]);

  return (
    <div
      className="plus-submenu"
      data-testid="plus-submenu"
      data-kind={kind}
      role="listbox"
      aria-label={title}
      ref={rootRef}
    >
      <input
        className="plus-submenu-search"
        data-testid="plus-submenu-search"
        type="text"
        ref={searchRef}
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder={t("plus.search.placeholder")}
        aria-label={t("plus.search.placeholder")}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const next = highlight + (e.key === "ArrowDown" ? 1 : -1);
            onHighlightChange(Math.min(Math.max(next, 0), Math.max(items.length - 1, 0)));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const item = items[Math.min(highlight, items.length - 1)];
            if (item) onSelect(item);
          } else if (e.key === "Escape" || e.key === "ArrowLeft") {
            // Leave the submenu only — the plus menu keeps its highlight and
            // the caret goes back to the input. Escape and ArrowLeft mean the
            // same thing here (the arrows are the submenu's own vocabulary:
            // Right enters from the parent, Left leaves it).
            //
            // This handler lives on the search field because it owns the caret
            // while the submenu is open — the composer's textarea handler
            // never sees these keystrokes (siblings, not ancestors).
            e.preventDefault();
            onClose();
          }
        }}
      />
      {notice ? (
        <MenuNotice
          state={notice.state}
          testId={"plus-submenu-" + kind}
          copy={noticeCopy}
          error={notice.error}
          onRetry={() => notice.onRetry?.()}
        />
      ) : items.length === 0 ? (
        // A search that filters everything out is not an empty list —
        // the two must read differently (FR-12).
        <div className="menu-empty" data-testid="plus-submenu-no-match">
          {noMatchText}
        </div>
      ) : (
        <div className="plus-submenu-list" onMouseLeave={() => onHighlightChange(-1)}>
          {items.map((item, index) => (
            <div
              key={item.kind + "-" + item.id}
              id={plusMenuItemDomId(index, "plus-submenu")}
              className="plus-menu-item"
              role="option"
              data-testid="plus-submenu-item"
              data-kind={item.kind}
              data-id={item.id}
              data-highlighted={index === highlight ? "true" : undefined}
              aria-selected={index === highlight}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
              onMouseEnter={() => onHighlightChange(index)}
            >
              <Icon name={item.icon} className="plus-menu-item-icon" />
              <span className="plus-menu-item-label">{item.label}</span>
              <span className="plus-menu-item-desc">{item.description}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}