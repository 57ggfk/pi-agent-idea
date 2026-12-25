import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copyText } from "../lib/clipboard";
import { usePiStore } from "../store/store";
import { useT } from "../i18n/useT";

const SELECTION_ROOTS = ".item-user .item-body, .item-assistant .item-body, .reading-preview-content";
const BLOCKED_TARGETS =
  "button, input, textarea, select, .block-actions, .block-header, .code-gutter, .msg-actions, .inline-math-actions";

interface SelectionSnapshot {
  text: string;
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  inCode: boolean;
  inPreview: boolean;
}

type CopyState = "idle" | "ok" | "fail";

function elementOf(node: Node | null): Element | null {
  if (!node) return null;
  return node instanceof Element ? node : node.parentElement;
}

function allowedRootFor(node: Node | null): HTMLElement | null {
  const element = elementOf(node);
  if (!element || element.closest(BLOCKED_TARGETS)) return null;
  return element.closest<HTMLElement>(SELECTION_ROOTS);
}

function sameRect(a: SelectionSnapshot["rect"], b: SelectionSnapshot["rect"]): boolean {
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

/**
 * Selection toolbar (Issue #38).
 *
 * A single portal listens to native selection changes and only offers Copy /
 * Quote. It never calls preventDefault on document pointer or wheel events;
 * the one exception is mousedown on its own buttons, which preserves the
 * selection long enough for the click to read it.
 */
export default function SelectionToolbar() {
  const { t } = useT();
  const quoteSelectionToComposer = usePiStore((s) => s.quoteSelectionToComposer);
  const readingPreview = usePiStore((s) => s.readingPreview);
  const [selection, setSelection] = useState<SelectionSnapshot | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const barRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<SelectionSnapshot | null>(null);
  const pointerDownRef = useRef(false);
  const selectionChangedDuringPointerRef = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    selectionRef.current = null;
    setSelection(null);
    setPosition(null);
    setCopyState("idle");
  }, []);

  const syncSelection = useCallback(() => {
    const browserSelection = window.getSelection();
    if (!browserSelection || browserSelection.rangeCount === 0 || browserSelection.isCollapsed) {
      hide();
      return;
    }
    const text = browserSelection.toString();
    if (text.trim().length === 0) {
      hide();
      return;
    }
    const anchorRoot = allowedRootFor(browserSelection.anchorNode);
    const focusRoot = allowedRootFor(browserSelection.focusNode);
    if (!anchorRoot || anchorRoot !== focusRoot) {
      hide();
      return;
    }
    const range = browserSelection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      hide();
      return;
    }
    const startElement = elementOf(range.startContainer);
    const next: SelectionSnapshot = {
      text,
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
      inCode: Boolean(startElement?.closest(".block-shell, pre")),
      inPreview: Boolean(anchorRoot.closest(".reading-preview-content")),
    };
    const previous = selectionRef.current;
    if (
      previous &&
      previous.text === next.text &&
      previous.inCode === next.inCode &&
      previous.inPreview === next.inPreview &&
      sameRect(previous.rect, next.rect)
    ) {
      return;
    }
    selectionRef.current = next;
    setSelection(next);
    setPosition(null);
  }, [hide]);

  useEffect(() => {
    hide();
  }, [readingPreview, hide]);

  useEffect(() => {
    const onSelectionChange = () => {
      if (pointerDownRef.current) {
        selectionChangedDuringPointerRef.current = true;
        hide();
        return;
      }
      syncSelection();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && barRef.current?.contains(target)) return;
      pointerDownRef.current = true;
      selectionChangedDuringPointerRef.current = false;
      hide();
    };
    const onPointerUp = () => {
      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      if (selectionChangedDuringPointerRef.current) {
        selectionChangedDuringPointerRef.current = false;
        syncSelection();
      }
    };
    const onKeyUp = () => {
      if (!pointerDownRef.current) syncSelection();
    };
    const onScroll = () => hide();
    const onResize = () => hide();
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("keyup", onKeyUp, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("keyup", onKeyUp, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [hide, syncSelection]);

  useEffect(() => {
    setCopyState("idle");
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [selection?.text]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  useLayoutEffect(() => {
    if (!selection || !barRef.current) return;
    const bar = barRef.current.getBoundingClientRect();
    const appElement = document.querySelector<HTMLElement>(".app");
    const app = appElement
      ? appElement.getBoundingClientRect()
      : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const composer = selection.inPreview ? null : document.querySelector<HTMLElement>(".composer")?.getBoundingClientRect();
    const margin = 4;
    const gap = 8;
    const minLeft = app.left + margin;
    const maxLeft = Math.max(minLeft, app.right - bar.width - margin);
    const minTop = app.top + margin;
    const bottomLimit = composer && composer.top > app.top ? Math.min(app.bottom, composer.top) : app.bottom;
    const maxTop = Math.max(minTop, bottomLimit - bar.height - margin);
    const { rect } = selection;

    let left = rect.left + rect.width / 2 - bar.width / 2;
    left = Math.min(maxLeft, Math.max(minLeft, left));

    const above = rect.top - bar.height - gap;
    const below = rect.bottom + gap;
    let top: number;
    if (selection.inCode) {
      top = below <= maxTop ? below : above;
    } else {
      top = above >= minTop ? above : below;
    }
    top = Math.min(maxTop, Math.max(minTop, top));
    setPosition({ left, top });
  }, [selection]);

  if (!selection) return null;

  const onCopy = async () => {
    const text = selection.text;
    const ok = await copyText(text);
    if (selectionRef.current?.text !== text) return;
    setCopyState(ok ? "ok" : "fail");
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopyState("idle"), 1200);
  };

  const onQuote = () => {
    quoteSelectionToComposer(selection.text);
    hide();
  };

  const copyLabel =
    copyState === "ok" ? t("selection.copied") : copyState === "fail" ? t("selection.copyFailed") : t("selection.copyTitle");

  return createPortal(
    <div
      className="selection-toolbar"
      data-testid="selection-toolbar"
      role="toolbar"
      aria-label={t("selection.group")}
      ref={barRef}
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        visibility: position ? "visible" : "hidden",
      }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        type="button"
        className="selection-toolbar-btn"
        data-testid="selection-copy"
        data-state={copyState}
        aria-label={copyLabel}
        title={copyLabel}
        onClick={() => void onCopy()}
      >
        {t("selection.copy")}
      </button>
      <button
        type="button"
        className="selection-toolbar-btn"
        data-testid="selection-quote"
        aria-label={t("selection.quoteTitle")}
        title={t("selection.quoteTitle")}
        onClick={onQuote}
      >
        {t("selection.quote")}
      </button>
    </div>,
    document.body,
  );
}
