import { useEffect } from "react";

/**
 * The composer has several popovers with independent open state (model,
 * thinking, options, send mode). A typed `+` opens the plus menu from inside
 * the textarea — no mousedown happens, so their outside-click listeners never
 * see it. This one event asks every other composer overlay to close, keeping
 * the menu layer mutually exclusive without a new store or bridge field.
 */
export const COMPOSER_OVERLAY_CLOSE_EVENT = "pi:close-composer-overlays";

export function closeComposerOverlays(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(COMPOSER_OVERLAY_CLOSE_EVENT));
}

export function useCloseOnComposerOverlay(
  open: boolean,
  setOpen: (open: boolean) => void,
): void {
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener(COMPOSER_OVERLAY_CLOSE_EVENT, close);
    return () => window.removeEventListener(COMPOSER_OVERLAY_CLOSE_EVENT, close);
  }, [open, setOpen]);
}
