import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePiStore } from "../store/store";
import { clampScale, scaleByWheel, ZOOM_MAX, ZOOM_MIN } from "../lib/imagePreview";
import { useT } from "../i18n/useT";
import Icon from "./Icon";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Reading preview (Issue #38): a full-screen portal over rendered Markdown.
 *
 * Unlike ImagePreview this deliberately has no drag-pan: the content is real
 * DOM text, so pointer dragging must stay native text selection. Zoom is a
 * CSS transform on a fixed-width column; the canvas dimensions are scaled in
 * lockstep so the viewport's native scrollbars reach the enlarged content.
 */
export default function ReadingPreview() {
  const payload = usePiStore((s) => s.readingPreview);
  const close = usePiStore((s) => s.closeReadingPreview);
  const { t } = useT();
  const [scale, setScale] = useState(1);
  const scrimRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const autoFitRef = useRef(false);

  const computeFitScale = useCallback(() => {
    const content = contentRef.current;
    const viewport = viewportRef.current;
    if (!content || !viewport) return null;
    const style = getComputedStyle(viewport);
    const vw = viewport.clientWidth - parseFloat(style.borderLeftWidth || "0") - parseFloat(style.borderRightWidth || "0") - 6;
    const vh = viewport.clientHeight - parseFloat(style.borderTopWidth || "0") - parseFloat(style.borderBottomWidth || "0") - 6;
    const baseWidth = Math.max(content.offsetWidth, content.scrollWidth, 1);
    const baseHeight = Math.max(content.offsetHeight, content.scrollHeight, 1);
    if (vw <= 0 || vh <= 0 || baseWidth <= 0 || baseHeight <= 0) return null;
    return clampScale(Math.min(vw / baseWidth, vh / baseHeight));
  }, []);

  useEffect(() => {
    if (!payload) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      previousFocusRef.current?.focus?.();
      previousFocusRef.current = null;
    };
  }, [payload]);

  useLayoutEffect(() => {
    if (!payload) return;
    dialogRef.current?.focus();
  }, [payload]);

  // R28: rendered-block previews open fit-to-window (centered by the canvas
  // margin:auto), while whole-message previews stay at 100% for reading.
  useLayoutEffect(() => {
    if (!payload) return;
    autoFitRef.current = payload.kind === "block";
    setScale(autoFitRef.current ? computeFitScale() ?? 1 : 1);
  }, [payload, computeFitScale]);

  const syncCanvas = useCallback(() => {
    const content = contentRef.current;
    const canvas = canvasRef.current;
    if (!content || !canvas) return;
    const baseWidth = Math.max(content.offsetWidth, content.scrollWidth, 1);
    const baseHeight = Math.max(content.offsetHeight, content.scrollHeight, 1);
    content.style.transform = `scale(${scale})`;
    canvas.style.width = `${baseWidth * scale}px`;
    canvas.style.height = `${baseHeight * scale}px`;
  }, [scale]);

  useLayoutEffect(() => {
    syncCanvas();
  }, [payload, scale, syncCanvas]);

  const fitToWindow = useCallback(() => {
    autoFitRef.current = true;
    const fit = computeFitScale();
    if (fit !== null) setScale(fit);
  }, [computeFitScale]);

  useEffect(() => {
    if (!payload) return;
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (autoFitRef.current) {
        const fit = computeFitScale();
        if (fit !== null) setScale(fit);
      }
      syncCanvas();
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [payload, syncCanvas, computeFitScale]);

  useEffect(() => {
    if (!payload) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const targets = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (targets.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = targets[0];
      const last = targets[targets.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [payload, close]);

  useEffect(() => {
    if (!payload) return;
    const scrim = scrimRef.current;
    if (!scrim) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        autoFitRef.current = false;
        setScale((current) => scaleByWheel(current, event.deltaY));
        return;
      }
      const viewport = viewportRef.current;
      const target = event.target;
      if (!viewport || !(target instanceof Node) || !viewport.contains(target)) {
        event.preventDefault();
      }
    };
    scrim.addEventListener("wheel", onWheel, { passive: false });
    return () => scrim.removeEventListener("wheel", onWheel);
  }, [payload]);

  if (!payload) return null;

  const zoomStep = (delta: number) => {
    autoFitRef.current = false;
    setScale((current) => clampScale(current + delta));
  };

  return createPortal(
    <div
      className="reading-preview-scrim"
      data-testid="reading-preview"
      ref={scrimRef}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="reading-preview-dialog"
        data-testid="reading-preview-dialog"
        data-preview-kind={payload.kind}
        role="dialog"
        aria-modal="true"
        aria-label={t("reading.aria", { label: payload.label })}
        ref={dialogRef}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="reading-preview-bar">
          <span className="reading-preview-title">{payload.label}</span>
          <button
            type="button"
            className="icon-btn"
            data-testid="reading-zoom-out"
            aria-label={t("reading.zoomOut")}
            title={t("reading.zoomOut")}
            disabled={scale <= ZOOM_MIN}
            onClick={() => zoomStep(-0.25)}
          >
            <Icon name="zoom-out" className="ic-sm" />
          </button>
          <span className="reading-preview-scale mono" data-testid="reading-preview-scale">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            className="icon-btn"
            data-testid="reading-zoom-in"
            aria-label={t("reading.zoomIn")}
            title={t("reading.zoomIn")}
            disabled={scale >= ZOOM_MAX}
            onClick={() => zoomStep(0.25)}
          >
            <Icon name="zoom-in" className="ic-sm" />
          </button>
          <button
            type="button"
            className="icon-btn"
            data-testid="reading-fit"
            aria-label={t("reading.fit")}
            title={t("reading.fit")}
            onClick={fitToWindow}
          >
            <Icon name="fit" className="ic-sm" />
          </button>
          <button
            type="button"
            className="icon-btn"
            data-testid="reading-reset"
            aria-label={t("reading.reset")}
            title={t("reading.reset")}
            onClick={() => {
              autoFitRef.current = false;
              setScale(1);
            }}
          >
            <Icon name="refresh" className="ic-sm" />
          </button>
          <button
            type="button"
            className="icon-btn"
            data-testid="reading-preview-close"
            aria-label={t("reading.close")}
            title={t("reading.close")}
            onClick={close}
          >
            <Icon name="x" className="ic-sm" />
          </button>
        </div>
        <div className="reading-preview-viewport" ref={viewportRef}>
          <div className="reading-preview-canvas" ref={canvasRef}>
            <div
              className="markdown reading-preview-content"
              data-testid="reading-preview-content"
              ref={contentRef}
              dangerouslySetInnerHTML={{ __html: payload.html }}
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
