import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SendMode } from "../store/store";
import { useT } from "../i18n/useT";
import Icon from "./Icon";
import { useCloseOnComposerOverlay } from "../lib/composerOverlays";

/**
 * The caret always opens the settings for sending while a run is in progress.
 * Idle sends are direct prompts. While streaming, "Immediate" interrupts the
 * current run and sends a new prompt.
 */
export default function SendButton({
  mode,
  setMode,
  onMain,
  disabled,
  isStreaming,
  blockedHint,
}: {
  mode: SendMode;
  setMode: (m: SendMode) => void;
  onMain: () => void;
  disabled: boolean;
  isStreaming: boolean;
  /** 021 T304: why sending is blocked right now (e.g. `session.switching`),
   *  shown instead of the plain label so a disabled button is never a mystery. */
  blockedHint?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  useCloseOnComposerOverlay(menuOpen, setMenuOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const { t } = useT();

  useLayoutEffect(() => {
    const root = rootRef.current;
    const menu = menuRef.current;
    if (!menuOpen || !root || !menu) return;
    const host = root.closest(".app") ?? document.documentElement;
    const composer = root.closest(".composer-inner") ?? root;
    const place = () => {
      const bounds = host.getBoundingClientRect();
      const anchor = root.getBoundingClientRect();
      const top = composer.getBoundingClientRect().top - 6;
      const width = Math.min(320, Math.max(0, bounds.width - 16));
      const left = Math.max(bounds.left + 8, Math.min(anchor.right, bounds.right - 8) - width);
      menu.style.width = `${width}px`;
      menu.style.left = `${left - anchor.left}px`;
      menu.style.bottom = `${anchor.bottom - top}px`;
      menu.style.maxHeight = `${Math.max(0, top - bounds.top - 8)}px`;
    };
    place();
    menu.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(host);
    observer.observe(composer);
    return () => observer.disconnect();
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  const modes: Array<{ id: SendMode; label: string; hint: string }> = [
    { id: "immediate", label: t("send.mode.immediate"), hint: t("send.mode.immediateHint") },
    { id: "steer", label: t("send.mode.steer"), hint: t("send.mode.steerHint") },
    { id: "followUp", label: t("send.mode.followUp"), hint: t("send.mode.followUpHint") },
  ];

  const activeLabel = modes.find((m) => m.id === mode)?.label ?? t("send.mode.steer");
  const closeMenu = () => {
    setMenuOpen(false);
    triggerRef.current?.focus();
  };

  const handleMenuKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number;
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        return;
      case "Tab":
        // Let Tab continue from the trigger in the browser's normal tab order.
        closeMenu();
        return;
      case "ArrowDown":
        next = (index + 1) % modes.length;
        break;
      case "ArrowUp":
        next = (index + modes.length - 1) % modes.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = modes.length - 1;
        break;
      default:
        // Native buttons handle Enter and Space.
        return;
    }
    event.preventDefault();
    menuRef.current?.querySelectorAll("button")[next]?.focus();
  };

  return (
    <div className="split-btn" ref={rootRef}>
      <button
        className="send-btn split-main"
        data-testid="send-btn"
        aria-label={t("send.label")}
        onClick={onMain}
        disabled={disabled}
        title={blockedHint ?? (isStreaming ? `${t("send.label")} · ${activeLabel}` : t("send.label"))}
      >
        <Icon name="arrow-up" />
      </button>
      <button
        type="button"
        ref={triggerRef}
        className="send-btn split-caret"
        data-testid="send-mode-caret"
        aria-label={`${t("send.queueMode")} · ${activeLabel}`}
        aria-haspopup="menu"
        aria-controls={menuOpen ? menuId : undefined}
        aria-expanded={menuOpen}
        title={isStreaming ? t("send.queueMode") : t("send.queueModeHint")}
        onClick={() => setMenuOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setMenuOpen(true);
          }
        }}
      >
        <Icon name="chev-down" className="ic-sm" />
      </button>
      {menuOpen ? (
        <div
          id={menuId}
          ref={menuRef}
          className="send-mode-menu"
          data-testid="send-mode-menu"
          role="menu"
          aria-label={t("send.queueMode")}
          onBlur={(e) => {
            const target = e.relatedTarget;
            if (target && target !== triggerRef.current && !e.currentTarget.contains(target)) {
              setMenuOpen(false);
            }
          }}
        >
          {modes.map((m, index) => (
            <button
              key={m.id}
              type="button"
              role="menuitemradio"
              aria-checked={m.id === mode}
              tabIndex={-1}
              className="send-mode-item"
              data-testid={`send-mode-${m.id}`}
              onKeyDown={(event) => handleMenuKey(event, index)}
              onClick={() => {
                setMode(m.id);
                closeMenu();
              }}
            >
              <span className="send-mode-check">{m.id === mode && <Icon name="check" />}</span>
              <span className="send-mode-label">{m.label}</span>
              <span className="send-mode-hint">{m.hint}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
