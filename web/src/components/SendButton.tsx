import { useEffect, useRef, useState } from "react";
import type { SendMode } from "../store/store";
import { useT } from "../i18n/useT";
import Icon from "./Icon";
import { useCloseOnComposerOverlay } from "../lib/composerOverlays";

/**
 * Split Send button: idle sends are always direct prompts; the caret opens
 * the streaming-only mode dropdown (Immediate / Steer / Follow-up).
 * "Immediate" interrupts the current run and sends a new prompt; it does not
 * enqueue. The caret is grayed out (disabled) while idle.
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
  const { t } = useT();

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  const modes: Array<{ id: SendMode; label: string; hint: string; enabled: boolean }> = [
    { id: "immediate", label: t("send.mode.immediate"), hint: t("send.mode.immediateHint"), enabled: true },
    { id: "steer", label: t("send.mode.steer"), hint: t("send.mode.steerHint"), enabled: true },
    { id: "followUp", label: t("send.mode.followUp"), hint: t("send.mode.followUpHint"), enabled: true },
  ];

  const activeLabel = modes.find((m) => m.id === mode)?.label ?? t("send.mode.steer");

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
        className={`send-btn split-caret ${isStreaming ? "" : "split-caret-disabled"}`}
        data-testid="send-mode-caret"
        aria-label={t("send.queueMode")}
        disabled={!isStreaming}
        title={isStreaming ? t("send.queueMode") : t("send.queueModeHint")}
        onClick={() => setMenuOpen((o) => !o)}
      >
        <Icon name="chev-down" className="ic-sm" />
      </button>
      {menuOpen ? (
        <div className="send-mode-menu" data-testid="send-mode-menu">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`slash-item ${m.id === mode ? "slash-active" : ""} ${m.enabled ? "" : "mode-disabled"}`}
              data-testid={`send-mode-${m.id}`}
              aria-disabled={!m.enabled}
              disabled={!m.enabled}
              onClick={() => {
                if (!m.enabled) return;
                setMode(m.id);
                setMenuOpen(false);
              }}
            >
              <span className="slash-name">{m.label}</span>
              <span className="slash-desc">{m.hint}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
