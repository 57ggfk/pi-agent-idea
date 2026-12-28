import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePiStore, type SendMode } from "../store/store";
import { getBridge } from "../bridge";
import { needsRefresh } from "../store/sources";
import { autosize, autosizeAndReveal, clampComposerHeight, resetComposerHeight } from "../lib/autosize";
import { collectPathRefs, parseUriList, pathLikeTextRef, type PathRef } from "../lib/clipboardRefs";
import { findTokens, removeRange, tokenBackspaceAt } from "../lib/inlineChips";
import { injectionTrailing, trailingFor } from "../lib/injectionTrailing";
import {
  countLines,
  detectPasteKind,
  expandPastes,
  pasteToken,
  replaceToken,
  scanPasteTokens,
  shouldAutoSaveAsFile,
  shouldCollapse,
  type PasteKind,
  type PasteTokenWords,
} from "../lib/pasteCollapse";
import { findTempRefPaths } from "../lib/tempRefs";
import { resolvePlusTrigger } from "../lib/composerPlusTrigger";
import { closeComposerOverlays } from "../lib/composerOverlays";
import { ComposerUndoStack, isComposerUndoShortcut } from "../lib/composerUndo";
import { BUILTIN_COMMANDS, type BuiltinCommand, type SlashBuiltinDescKey } from "../lib/builtinCommands";
import { useT } from "../i18n/useT";
import type { TFunction } from "i18next";
import type { CommandInfo } from "../store/types";
import { formatContextBlocks } from "../store/types";
import ModelPicker from "./ModelPicker";
import SendButton from "./SendButton";
import ThinkingPicker from "./ThinkingPicker";
import OptionsPopover from "./OptionsPopover";
import MenuNotice, { composerNoticeCopy, plusNoticeCopy, type MenuState } from "./MenuNotice";
import PlusMenu from "./PlusMenu";
import {
  buildAllCommandItems,
  buildSkillItems,
  buildTopLevelEntries,
  commandHoverInfo,
  hasPlusSubmenu,
  judgeImageFile,
  matchesSearchKeywords,
  plusMenuItemDomId,
  skillHoverInfo,
  splitSearchKeywords,
  type PlusHoverInfo,
  type PlusMenuItem,
  type PlusMenuText,
} from "../lib/plusMenu";
import PlusSubmenu from "./PlusSubmenu";
import HoverInfoCard from "./HoverInfoCard";
import { tip } from "./Tooltip";
import Icon from "./Icon";
import { piPathHref } from "../lib/linkPaths";

// Retain ordering across remounts and page reloads, even when focus and blur
// happen within the same browser clock tick.
let lastFocusStamp = 0;

function trackComposerFocus(input: HTMLTextAreaElement) {
  const view = new URLSearchParams(location.search).get("view");
  if (!view) return;
  const publish = (focused: boolean) => {
    const stamp = Math.max(lastFocusStamp + 1, Math.trunc((performance.timeOrigin + performance.now()) * 1000));
    lastFocusStamp = stamp;
    void getBridge()
      .then((bridge) => bridge.request("ide.composerFocus", { view, stamp, focused }))
      .catch(() => undefined);
  };
  const focus = () => publish(true);
  const blur = () => publish(false);
  input.addEventListener("focus", focus);
  input.addEventListener("blur", blur);
  publish(document.activeElement === input && document.hasFocus());
  return () => {
    input.removeEventListener("focus", focus);
    input.removeEventListener("blur", blur);
    blur();
  };
}

/**
 * Which of the composer's menus owns the screen.
 *
 * "none" means no composer menu is open. The three menus are mutually
 * exclusive by construction: the layer decides who is painted and who
 * answers the keyboard (FR-10).
 */
type MenuLayer =
  | "none"
  | "plus"
  /** A submenu of the plus menu owns the screen (FR-10). */
  | "plus-skill"
  | "plus-command"
  | "at"
  | "slash";

interface PendingImage {
  data: string; // base64 without data: prefix
  mimeType: string;
  name: string;
}

/** The three states of a plus-menu submenu list (FR-12a/FR-12b). */
interface PlusMenuNotice {
  state: "loading" | "failed" | "empty";
  error?: string;
  onRetry?: () => void;
}

/** One slash-menu row: a pi-side command (sent as text, expanded core-side) or a plugin-executed built-in. */
type SlashEntry = CommandInfo & { builtin?: BuiltinCommand };

const FILE_MENU_MAX = 20;

/** Human-readable byte estimate from a base64 payload (no size field exists). */
function estimateSize(base64: string): string {
  const bytes = Math.round((base64.length * 3) / 4);
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${bytes} B`;
}

/**
 * True when a drag carries files or file URIs — drives the drop hint only.
 * A plain-text drag (dragged code) shows no hint and is inserted as text.
 */
function dragCarriesFiles(dt: DataTransfer | null): boolean {
  const types = Array.from(dt?.types ?? []);
  return types.includes("Files") || types.includes("text/uri-list");
}

/**
 * Bottom-bar Fork is hidden in 0.5.2 (spec 007 US2): the capability moved to
 * the per-message toolbar, and two entry points made it unclear which one to
 * use. The code is kept — flip this to `true` to bring the button back. It must
 * stay a render-level switch (not CSS `display:none`), because `measureDensity`
 * walks the rendered children and would still count a hidden button's width.
 */
const SHOW_COMPOSER_FORK = false;

// Control-row density. Dropping a label always beats wrapping the row onto a
// second line, and how much room the row needs depends on the model name, the
// streaming abort button and the action-button labels — not on width alone.
//   0 = everything labelled
//   1 = action buttons icon-only
//   2 = pickers icon-only too (values stay in tooltip / aria-label)
type Density = 0 | 1 | 2;
// The @-token being typed: "@" at the start of the text or after any character
// that cannot end a word (whitespace, CJK, punctuation), then the query (no
// whitespace) up to the end of the input. `[^\w@]` instead of `\s` so typing
// `看@src` works — requiring a space broke the menu for CJK input — while
// `user@example.com` still reads as an email, not as a file token.
const AT_QUERY_RE = /(?:^|[^\w@])@([^\s@]*)$/;

/** Hover preview body cap (FR-005): enough to judge, small enough to read. */
const PASTE_PREVIEW_MAX = 400;

/** Localized kind name for chip labels (FR-003): Markdown/JSON are universal. */
function pasteKindLabel(t: TFunction, kind: PasteKind): string {
  switch (kind) {
    case "code":
      return t("composer.pasteKind.code");
    case "log":
      return t("composer.pasteKind.log");
    case "text":
      return t("composer.pasteKind.text");
    default:
      return kind;
  }
}

/** Every kind the detector can return — the order of the label table. */
const PASTE_KINDS: PasteKind[] = ["Markdown", "JSON", "code", "log", "text"];

/** What the composer keeps per folded paste (issue #11). */
interface PasteEntry {
  /** The full original text — restored before sending. */
  content: string;
  /** The detected kind — the chip label reads it from here, not from the token. */
  kind: PasteKind;
  /** The line count the token carries. */
  lines: number;
}

export default function Composer() {
  const { t } = useT();
  const [text, setText] = useState("");
  const mode = usePiStore((s) => s.sendMode);
  const setMode = usePiStore((s) => s.setSendMode);
  const [images, setImages] = useState<PendingImage[]>([]);
  // 044: folded pastes — the textarea carries the token, this map holds the
  // full original per token id (plus the kind and the line count, so the
  // chip label does not have to be parsed back out of the token text —
  // issue #11), and doSend expands it (FR-007). `expandedPaste` is the last
  // chip the user expanded and has not edited since: while the content is
  // still intact in the box, a collapse affordance can fold it back (US2 再折回).
  const [pastes, setPastes] = useState<Map<number, PasteEntry>>(new Map());
  /**
   * The wording of the paste token (issue #11).
   *
   * The token's machine core is language-neutral; the words around it are
   * not — the Chinese UI must show a Chinese placeholder. The token is
   * written ONCE, when the paste happens: a token already in the draft keeps
   * the wording it was created with (rewriting it would move the caret and
   * could lose characters).
   */
  const tokenWords = useMemo<PasteTokenWords>(
    () => ({
      pasted: t("composer.pasteToken.pasted"),
      lines: t("composer.pasteToken.lines"),
      kinds: Object.fromEntries(PASTE_KINDS.map((k) => [k, pasteKindLabel(t, k)])) as Record<
        PasteKind,
        string
      >,
    }),
    [t],
  );
  const [expandedPaste, setExpandedPaste] = useState<
    { id: number; content: string; kind: PasteKind; lines: number; start: number; end: number } | null
  >(null);
  // Hover preview for a paste chip (FR-005): read-only, never changes the box.
  const [pastePreview, setPastePreview] = useState<{ id: number; content: string; kind: PasteKind; lines: number } | null>(null);
  // 044 #1/#3: closing the hover preview is deferred ~200ms so the pointer can
  // cross from the chip into the overlay (and its buttons) without the gap
  // snapping it shut; entering the overlay cancels the timer.
  const previewCloseTimer = useRef<number | null>(null);
  // 044 #2b: mirrors the latest draft for callbacks that must read "current
  // text" after their own applyText (auto-save replaces the token).
  const textRef = useRef(text);
  textRef.current = text;
  // 044 #2b region tracking: expand/collapse's own applyText writes exact
  // bounds; this flag tells the tracking effect to skip those transitions.
  const selfChangeRef = useRef(false);
  const prevDraftRef = useRef(text);

  /** 044 #1/#3: the preview must survive the chip→overlay pointer trip, so
   *  leaving the chip only schedules a close (~200ms) and entering the
   *  overlay cancels it. */
  const cancelPreviewClose = useCallback(() => {
    if (previewCloseTimer.current !== null) {
      window.clearTimeout(previewCloseTimer.current);
      previewCloseTimer.current = null;
    }
  }, []);
  const schedulePreviewClose = useCallback(() => {
    cancelPreviewClose();
    previewCloseTimer.current = window.setTimeout(() => {
      previewCloseTimer.current = null;
      setPastePreview(null);
    }, 200);
  }, [cancelPreviewClose]);
  // FR-011: pastes beyond the file threshold are offered a save-as-file route.
  const [bigPasteHint, setBigPasteHint] = useState<{ id: number; content: string; kind: PasteKind; lines: number } | null>(null);
  /**
   * A file the plugin could not place.
   *
   * Since 031 turned "not an image" into "a reference", only two cases
   * remain: a pasted file that is not an image and whose path could not be
   * found, and an image too big to be carried as an attachment. Both are
   * told to the user — a file that vanishes without a word reads as a
   * broken plugin (FR-4 / FR-15).
   */
  const [fileNotice, setFileNotice] = useState<{ reason: "unsupported" | "tooLarge"; files: string[] } | null>(null);
  // 044 FR-014: temp paste files referenced by the draft but already cleaned.
  const [tempRefWarning, setTempRefWarning] = useState<string[] | null>(null);
  const nextPasteIdRef = useRef(1);
  // FR-006: ClipboardEvent carries no modifier state in Chromium/JCEF, so the
  // Shift gesture is tracked at the window level and read at paste time.
  const shiftDownRef = useRef(false);
  const [dropActive, setDropActive] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  // Menus dismissed with Escape stay closed until the text changes.
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [fileDismissed, setFileDismissed] = useState(false);
  const [fileHighlight, setFileHighlight] = useState(0);
  // The "+" menu's own state. Phase 3b moves the visibility into the shared
  // menu-layer state machine; until then the menu owns its open flag here.
  const [plusHighlight, setPlusHighlight] = useState(0);
  const send = usePiStore((s) => s.sendImages);
  const abort = usePiStore((s) => s.abort);
  const forkSession = usePiStore((s) => s.forkSession);
  const isStreaming = usePiStore((s) => s.isStreaming);
  // 021 T304: a session switch owns the composer until the target lands —
  // typing stays allowed (Q2), sending does not.
  const pendingSwitch = usePiStore((s) => s.pendingSwitch);
  const commands = usePiStore((s) => s.commands);
  const skills = usePiStore((s) => s.skills);
  const skillsStatus = usePiStore((s) => s.skillsStatus);
  const skillsError = usePiStore((s) => s.skillsError);
  const loadSkills = usePiStore((s) => s.loadSkills);
  const runBuiltinCommand = usePiStore((s) => s.runBuiltinCommand);
  const files = usePiStore((s) => s.files);
  const filesSource = usePiStore((s) => s.sources.files);
  const commandsSource = usePiStore((s) => s.sources.commands);
  const loadFiles = usePiStore((s) => s.loadFiles);
  const retrySource = usePiStore((s) => s.retrySource);
  const compact = usePiStore((s) => s.compact);
  const pendingPrompt = usePiStore((s) => s.pendingPrompt);
  const composerResetSeq = usePiStore((s) => s.composerResetSeq);
  const composerSuggestion = usePiStore((s) => s.composerSuggestion);
  const hideSuggestion = usePiStore((s) => s.hideSuggestion);
  const contextBlocks = usePiStore((s) => s.contextBlocks);
  const removeContextBlock = usePiStore((s) => s.removeContextBlock);
  const clearPendingPrompt = usePiStore((s) => s.clearPendingPrompt);
  const resolveRefs = usePiStore((s) => s.resolveRefs);
  const savePasteToTempFile = usePiStore((s) => s.savePasteToTempFile);
  const checkTempRefs = usePiStore((s) => s.checkTempRefs);
  const takeDroppedRefs = usePiStore((s) => s.takeDroppedRefs);
  const pickFiles = usePiStore((s) => s.pickFiles);
  const takeClipboardFiles = usePiStore((s) => s.takeClipboardFiles);
  const openComposerPreview = usePiStore((s) => s.openComposerPreview);
  const editing = usePiStore((s) => s.editing);
  const cancelEditMessage = usePiStore((s) => s.cancelEditMessage);
  const sendEdited = usePiStore((s) => s.sendEdited);
  const taRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (taRef.current) return trackComposerFocus(taRef.current);
  }, []);
  /** Caret to restore after a typed `+` consumed a selection. Restored in a
   *  layout effect so the controlled textarea has already committed the new
   *  value and cannot jump the caret to the end. */
  const pendingCaretRef = useRef<number | null>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  // 025 FR-003/004: the injection measured before the layout existed (hidden
  // tool window, tab not yet painted) and clamped to the 34px floor. Holds the
  // pendingPrompt id of the most recent suspect injection; the `.app`
  // ResizeObserver consumes it exactly once, when the app has a real height.
  const revealPendingRef = useRef<number | null>(null);
  // 025: the length the injected draft SHOULD have once React commits — the
  // rAF below can fire before that commit and would size the box from the
  // stale value (the "sometimes it works" flake this spec fixes).
  const expectedLenRef = useRef<number | null>(null);
  /** Queue take-back is applied synchronously from the mirror AND reconciled
   *  from the RPC with the SAME prompt id; remember the id once applied so a
   *  second set with that id cannot re-apply the restore and clobber the
   *  user's typing. */
  const appliedRestorePromptRef = useRef<number | null>(null);
  // IME composition (spec 010 FR-009): while the user is mid-composition the
  // browser mutates the textarea freely; measuring in between makes the box
  // bounce under the candidate window. Resizing resumes on compositionend.
  const composingRef = useRef(false);
  /** The `+` that opened the menu stays visible in the draft until an item is
   *  executed (Escape / outside click keep it). JCEF can deliver the same
   *  `+` twice — once as the keydown we act on, once as a trailing
   *  `beforeinput`/`input` — so the character layer drops only that exact
   *  duplicate insertion at the trigger's caret. */
  const plusCharGuardRef = useRef<{ caret: number; expectedText: string } | null>(null);
  /** Position of the `+` that opened the current menu, so a menu item can
   *  remove it before inserting its own content. */
  const plusTriggerPosRef = useRef<number | null>(null);
  /** Issue #34: undo entries for React-controlled writes (folded pastes,
   *  IME commits, injected drafts) that bypass Chromium's native undo stack. */
  const undoStackRef = useRef(new ComposerUndoStack());
  const undoFlagRef = useRef(false);
  const skipUndoRecordRef = useRef(false);
  // Chromium keeps an IME composition's undo entry pending until compositionend
  // finishes; a Ctrl+Z arriving in that same window must go to our stack.
  const imeUndoWindowRef = useRef(false);
  /** Every controlled write invalidates Chromium's native undo entries. Once
   *  a native undo runs again, our stack must be cleared so the two histories
   *  cannot desynchronise. */
  const nativeUndoPendingRef = useRef(false);
  /** Token ids whose paste payloads were removed (e.g. auto-saved to a temp
   *  file); restoring a draft containing such a token restores its payload. */
  const removedPastesRef = useRef(new Map<number, PasteEntry>());
  const [density, setDensity] = useState<Density>(0);

  /** Snapshots the current value before a controlled write so Ctrl+Z can
   *  restore it. Cleared on send/reset (a fresh draft starts a fresh history). */
  const recordUndo = useCallback((ta: HTMLTextAreaElement | null, currentText: string) => {
    if (skipUndoRecordRef.current || composingRef.current || imeUndoWindowRef.current) return;
    if (nativeUndoPendingRef.current) {
      nativeUndoPendingRef.current = false;
      undoStackRef.current.clear();
    }
    const start = ta?.selectionStart ?? currentText.length;
    const end = ta?.selectionEnd ?? start;
    undoStackRef.current.push({ text: currentText, selectionStart: start, selectionEnd: end });
  }, []);

  /** The single growth entry point: every path that puts text into the box —
   *  typing, IDE injection, quote, queue take-back, `@` completion — ends
   *  here so the height is recomputed after React commits the new value. */
  const applyText = useCallback((next: string) => {
    if (undoFlagRef.current) {
      undoFlagRef.current = false;
    } else if (!imeUndoWindowRef.current) {
      recordUndo(taRef.current, textRef.current);
    }
    nativeUndoPendingRef.current = true;
    setText(next);
    // 044 #2b: keep the mirror ref in sync synchronously — callbacks fired in
    // the same tick (auto-save after a fold) must read the applied draft, not
    // the pre-render one.
    textRef.current = next;
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (ta && !composingRef.current) autosize(ta, ta.closest(".app") as HTMLElement | null);
    });
  }, [recordUndo]);

  useLayoutEffect(() => {
    const caret = pendingCaretRef.current;
    if (caret === null) return;
    pendingCaretRef.current = null;
    const ta = taRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(caret, caret);
  }, [text]);

  /** Shrinks the box back to one line once the draft is gone (FR-008).
   *  Deliberately deferred: `setText("")` only takes effect after React
   *  commits, so measuring in the same tick still reads the old scrollHeight
   *  and leaves the box at its previous height. */
  const collapseComposer = useCallback(() => {
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (ta) resetComposerHeight(ta, ta.closest(".app") as HTMLElement | null);
    });
  }, []);

  // Spec 018 US1: the text is the single source of truth — a reference is the
  // `@path` text itself, and the mirror overlay paints a pill over each token.
  const tokens = useMemo(() => findTokens(text), [text]);

  /** The full content of the paste a chip stands for — used for expand and preview. */
  const pasteContent = useCallback(
    (id: number) => {
      const direct = pastes.get(id);
      if (direct !== undefined) return direct.content;
      // An expanded chip's entry is gone from the map; the content lives in
      // expandedPaste until edited.
      return expandedPaste?.id === id ? expandedPaste.content : undefined;
    },
    [pastes, expandedPaste],
  );

  /** Click on a chip: the token becomes the full original text, selected so
   *  it is immediately editable/copyable; the collapse affordance appears
   *  while it stays untouched (FR-004). Declared before the mirror memo —
   *  the memo's chip pills call it during render. */
  const expandPaste = useCallback(
    (id: number, kind: PasteKind, lines: number, start: number, end: number) => {
      const entry = pastes.get(id);
      const content = entry?.content;
      if (content === undefined) return;
      const ta = taRef.current;
      // Snapshot the selection before expanding: the deferred select-all below
      // must not fire if the caret moved on in the meantime (044 #2b e2e find:
      // a late rAF re-selected the box and the next keystroke ate the text
      // the user had just typed).
      const selBefore = ta ? [ta.selectionStart, ta.selectionEnd] : null;
      const next = text.slice(0, start) + content + text.slice(end);
      selfChangeRef.current = true;
    recordUndo(ta, text);
      applyText(next);
      setPastes((prev) => {
        const m = new Map(prev);
        m.delete(id);
        removedPastesRef.current.delete(id);
        return m;
      });
      cancelPreviewClose();
      setPastePreview(null);
      setExpandedPaste({ id, content, kind, lines, start, end: start + content.length });
      requestAnimationFrame(() => {
        if (ta && selBefore && ta.selectionStart === selBefore[0] && ta.selectionEnd === selBefore[1]) {
          ta.focus();
          ta.setSelectionRange(start, start + content.length);
        }
      });
    },
    [applyText, pastes, recordUndo, text],
  );

  /** The mirror's children: the full text (identical flow → identical
   *  wrapping), with each token span styled as a pill whose padding is
   *  cancelled by negative margins so line-break decisions stay byte-equal
   *  to the textarea's. A trailing newline gets a visible extra line.
   *  044: paste tokens paint the same-byte chip pill (click = expand, hover =
   *  preview); 044 tokens carry no `@`, so the two scanners never collide. */
  const mirrorContent = useMemo(() => {
    const parts: ReactNode[] = [];
    let pos = 0;
    const events: Array<{
      start: number;
      end: number;
      render: (key: string) => ReactNode;
    }> = [];
    for (const tok of tokens) {
      events.push({
        start: tok.start,
        end: tok.end,
        render: (key) => (
          <a
            key={key}
            className="ref-token"
            data-testid="ref-token"
            data-path={tok.path}
            // 20261204-221808（原生菜单改造）：`href` 让 CEF 的原生右键菜单
            // 拿得到路径（`CefContextMenuParams.linkUrl`）。`pi-path:` 不可导航。
            href={piPathHref(tok.path)}
            // The pill paints over the textarea's own text, so its content is
            // byte-identical to the token — a shorter label would shift the
            // mirror's line breaks. The full path therefore lives in the
            // tooltip (真机审查 P1-1: the reference had no ellipsis/tooltip).
            title={tok.path}
            // Click selects the whole token (then Backspace/typing replaces it).
            onMouseDown={(e) => {
              e.preventDefault();
              const ta = taRef.current;
              if (ta) {
                ta.focus();
                ta.setSelectionRange(tok.start, tok.end);
              }
            }}
            onClick={(e) => {
              // `pi-path:` 不可导航：拦掉默认行为（选区已由 onMouseDown 处理）。
              e.preventDefault();
            }}
          >
            {`@${tok.path}`}
          </a>
        ),
      });
    }
    // Issue #11: the ONE scanner (pasteCollapse owns the token grammar) — the
    // chip layer and the textarea can never disagree about where a token is.
    for (const match of scanPasteTokens(text)) {
      const { id, lines, start, end } = match;
      // The kind comes from the paste map, not from the token text: the token
      // wording is localized, the map is not.
      const entry = pastes.get(id);
      // Only a REAL paste gets a chip. Prose that looks like a token
      // ("[see #3 +42 lines]") must stay the user's own text — painting a
      // chip over it would make it expand into an old paste on send.
      const known =
        entry !== undefined
          ? entry.lines === lines
          : expandedPaste?.id === id && expandedPaste.lines === lines;
      if (!known) continue;
      const kind = entry?.kind ?? expandedPaste?.kind ?? "text";
      events.push({
        start,
        end,
        render: (key) => (
          <span
            key={key}
            className="paste-chip"
            data-testid="paste-chip"
            data-paste-id={id}
            role="button"
            aria-label={t("composer.pasteChip", { kind: pasteKindLabel(t, kind), count: lines })}
            onMouseDown={(e) => {
              e.preventDefault();
              expandPaste(id, kind, lines, start, end);
            }}
            onMouseEnter={() => {
              cancelPreviewClose();
              const content = pasteContent(id);
              if (content !== undefined) setPastePreview({ id, content, kind, lines });
            }}
            onMouseLeave={schedulePreviewClose}
          >
            {match.text}
          </span>
        ),
      });
    }
    events.sort((a, b) => a.start - b.start);
    for (const ev of events) {
      if (ev.start > pos) parts.push(text.slice(pos, ev.start));
      parts.push(ev.render(`ev-${ev.start}`));
      pos = ev.end;
    }
    parts.push(text.slice(pos));
    if (text.endsWith("\n")) parts.push("\n");
    return parts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, tokens, pastes, expandedPaste, pasteContent]);

  /** Keeps the mirror aligned when the capped textarea scrolls internally. */
  const syncMirrorScroll = useCallback(() => {
    const ta = taRef.current;
    const mirror = mirrorRef.current;
    if (ta && mirror) {
      mirror.scrollTop = ta.scrollTop;
      mirror.scrollLeft = ta.scrollLeft;
    }
  }, []);

  /** FR-006: track Shift at the window level (ClipboardEvent has no modifiers
   *  in Chromium/JCEF); paste reads this instead of the event. */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "Shift") shiftDownRef.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "Shift") shiftDownRef.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  /** 044 #1/#3: explicit close paths beyond the hover timer — Esc and any
   *  scroll (capture phase, the whole window) dismiss the preview so it can
   *  never linger. */
  useEffect(() => {
    if (!pastePreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        cancelPreviewClose();
        setPastePreview(null);
      }
    };
    const onScroll = () => {
      cancelPreviewClose();
      setPastePreview(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [pastePreview, cancelPreviewClose]);

  /** 044 #2b: while a paste is expanded, edits inside its range grow/shrink
   *  the region so 「折回」 always folds the CURRENT text — the old "one edit
   *  and the affordance is gone" behavior is retired. expand/collapse's own
   *  applyText already wrote exact bounds and is skipped via selfChangeRef. */
  useEffect(() => {
    const prev = prevDraftRef.current;
    prevDraftRef.current = text;
    if (selfChangeRef.current) {
      selfChangeRef.current = false;
      return;
    }
    if (!expandedPaste || prev === text) return;
    let p = 0;
    const minLen = Math.min(prev.length, text.length);
    while (p < minLen && prev[p] === text[p]) p++;
    let s = 0;
    while (s < minLen - p && prev[prev.length - 1 - s] === text[text.length - 1 - s]) s++;
    const oldChangeEnd = prev.length - s;
    const delta = text.length - prev.length;
    setExpandedPaste((ep) => {
      if (!ep) return ep;
      let { start, end } = ep;
      if (p < end && oldChangeEnd >= start) {
        // The change touches the region (an insertion exactly at the region's
        // start counts: the caret sat on the content head — excluding it made
        // every keystroke shift the window and lose the edit).
        if (p < start) start = p;
        if (end <= oldChangeEnd) {
          // The change swallows the region tail (replace across the end): the
          // region now ends where the inserted run ends.
          end = p + (text.length - p - (prev.length - oldChangeEnd));
        } else {
          end += delta;
        }
      } else if (oldChangeEnd < start) {
        // Change entirely before the region: shift both bounds.
        start += delta;
        end += delta;
      }
      if (end <= start) return null;
      return start === ep.start && end === ep.end ? ep : { ...ep, start, end };
    });
  }, [text, expandedPaste]);

  /** Folds the expanded content back into its chip (044 #2b): the CURRENT
   *  edited text is stored as the paste content (edits survive the round
   *  trip). If the edited content no longer exceeds the fold thresholds the
   *  affordance just retires — it degrades to plain text. */
  const collapseExpanded = useCallback(() => {
    if (!expandedPaste) return;
    const { id, start, end } = expandedPaste;
    const current = text.slice(start, end);
    setExpandedPaste(null);
    if (!shouldCollapse(current)) {
      // Degenerate: what remains is short prose — keep it as plain text and
      // drop the map entry (no token references it any more).
      setPastes((prev) => {
        const m = new Map(prev);
        m.delete(id);
        return m;
      });
      return;
    }
    const kind = detectPasteKind(current);
    const lines = countLines(current.replace(/\r\n/g, "\n"));
    const token = pasteToken(id, kind, lines, tokenWords);
    selfChangeRef.current = true;
    recordUndo(taRef.current, text);
    applyText(text.slice(0, start) + token + text.slice(end));
    setPastes((prev) => new Map(prev).set(id, { content: current, kind, lines }));
  }, [applyText, expandedPaste, recordUndo, text, tokenWords]);

  /** Folds a paste in at the current selection (FR-001/FR-002). 044 #4: pastes
   *  beyond the file threshold auto-save to a temp file reference — no prompt
   *  bar any more; the folded chip is the fallback if the write fails.
   *  045: the token is followed by the unified trailing (multi-line paste →
   *  newline, single-line → two spaces) so the caret lands on a visible spot
   *  past the chip (044 #2a). */
  const foldPastedText = useCallback(
    (plain: string) => {
      const ta = taRef.current;
      const id = nextPasteIdRef.current++;
      const kind = detectPasteKind(plain);
      const lines = countLines(plain.replace(/\r\n/g, "\n"));
      const token = pasteToken(id, kind, lines, tokenWords);
      const trailing = trailingFor(plain);
      const start = ta?.selectionStart ?? text.length;
      const end = ta?.selectionEnd ?? text.length;
      const next = text.slice(0, start) + token + trailing + text.slice(end);
      recordUndo(ta, text);
      applyText(next);
      setPastes((prev) => new Map(prev).set(id, { content: plain, kind, lines }));
      if (shouldAutoSaveAsFile(lines)) {
        void savePasteAsFile({ id, content: plain, kind, lines });
      }
      requestAnimationFrame(() => {
        // The caret must not be stolen from someone who is already typing:
        // the fold's own rAF can land a frame later, and moving the caret
        // then would drop their keystrokes INSIDE the chip token (the token
        // stops matching the paste regex → the transcript keeps the literal
        // "[Pasted …]" text). Only move it when the draft is still exactly
        // what this fold produced (真机/回归 P1：粘贴后立刻打字会错位).
        if (!ta || textRef.current !== next) return;
        ta.focus();
        const caret = start + token.length + trailing.length;
        ta.setSelectionRange(caret, caret);
      });
    },
    // savePasteAsFile intentionally omitted: it reads the draft through
    // textRef, so the stale closure below cannot affect it (same-tick call).
    // tokenWords IS a dependency: a language switch must change the wording
    // of the NEXT token (issue #11).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyText, recordUndo, text, tokenWords],
  );

  /** FR-011/FR-012: swap a folded chip for an `@path` reference to a temp
   * file holding the full content. Write failure keeps the chip intact
   * (FR-013) and surfaces a dismissible notice — never a silent no-op. The
   * draft is read through textRef so the token replacement always lands on
   * the latest text (044 #4: the auto path runs in the same tick as the
   * fold that created the token). */
  const savePasteAsFile = useCallback(
    async (info: { id: number; content: string; kind: PasteKind; lines: number }) => {
      setBigPasteHint(null);
      const res = await savePasteToTempFile(info.content);
      if (!res.ok || !res.path) {
        // Folded chip stays; the failure is perceivable (003) without a
        // second toast system.
        setPastePreview(null);
        setBigPasteHint({ id: info.id, content: info.content, kind: info.kind, lines: info.lines });
        return;
      }
      const r = replaceToken(textRef.current, info.id, `@${res.path}`);
      if (r) {
        cancelPreviewClose();
        setPastePreview(null);
        // 045: the fold's own trailing sits right after the token — consume it
        // and give the reference one canonical trailing (multi-line paste →
        // newline, single-line → two spaces).
        const head = r.text.slice(0, r.start + `@${res.path}`.length);
        const consume = /^(?:\n| {1,2})/.exec(r.text.slice(head.length))?.[0].length ?? 0;
        applyText(head + trailingFor(info.content) + r.text.slice(head.length + consume));
        setPastes((prev) => {
          const m = new Map(prev);
          m.delete(info.id);
          removedPastesRef.current.delete(info.id);
          return m;
        });
        setExpandedPaste(null);
      }
    },
    [applyText, savePasteToTempFile],
  );

  /** Picks the densest level that still fits on one line — measured, so a long
   *  model name collapses the pickers instead of pushing the row to wrap. */
  const measureDensity = useCallback(() => {
    const el = controlsRef.current;
    if (!el) return;
    const prev = el.dataset.density ?? "0";
    // Measure at natural widths: children must not shrink into an ellipsis
    // first, otherwise "does it fit" would always answer yes.
    el.setAttribute("data-measuring", "");
    const gap = parseFloat(getComputedStyle(el).columnGap || "0") || 0;
    const natural = (level: Density) => {
      el.dataset.density = String(level);
      const kids = Array.from(el.children) as HTMLElement[];
      const used = kids.reduce((sum, k) => sum + k.getBoundingClientRect().width, 0);
      return used + gap * Math.max(0, kids.length - 1);
    };
    const avail = el.clientWidth;
    // Demand half a pixel of slack: fractional text widths otherwise land
    // exactly on the edge and the browser wraps where the sum said "fits".
    const limit = avail - 0.5;
    let next: Density = 0;
    if (natural(0) > limit) next = natural(1) > limit ? 2 : 1;
    el.removeAttribute("data-measuring");
    el.dataset.density = prev;
    setDensity((cur) => (cur === next ? cur : next));
  }, []);

  useLayoutEffect(() => {
    measureDensity();
  }, [measureDensity, density]);

  // Window resizes (ResizeObserver) and label changes — a new model, the abort
  // button appearing while streaming (MutationObserver) — both move the need.
  useEffect(() => {
    const el = controlsRef.current;
    if (!el) return;
    const remeasure = () => measureDensity();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(remeasure);
    ro?.observe(el);
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(remeasure);
    mo?.observe(el, { childList: true, subtree: true, characterData: true });
    void document.fonts?.ready.then(remeasure).catch(() => {});
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [measureDensity]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  // Keep the cap and the CSS variable current: the textarea's cap is
  // `min(320, 45% × app height)` (FR-007), so a tool-window resize re-derives
  // both. Fonts finishing loading changes metrics, so re-measure once then.
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const app = ta.closest(".app") as HTMLElement | null;
    const remeasure = () => {
      if (composingRef.current) return;
      // 025 FR-003: a suspect injection waits for exactly this moment — the
      // app regaining a real height. Re-measure WITH the reveal (the injected
      // tail becomes visible), then drop the flag so later resizes never
      // scroll (FR-004/FR-005).
      if (revealPendingRef.current !== null && app && app.clientHeight > 0) {
        revealPendingRef.current = null;
        autosizeAndReveal(ta, app);
        return;
      }
      autosize(ta, app);
    };
    remeasure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(remeasure);
    if (app) ro?.observe(app);
    void document.fonts?.ready.then(remeasure).catch(() => {});
    return () => {
      ro?.disconnect();
    };
  }, []);

  // Editor actions ("Explain with Pi" etc.) push a pre-filled prompt through
  // the ide event; quote / edit reuse the same channel with a different mode.
  //   replace — overwrite the draft (the original behaviour)
  //   quote   — append after the draft, never overwriting typing (FR-006)
  //   edit    — overwrite, and the store's `editing` flag marks the mode
  useLayoutEffect(() => {
    if (!pendingPrompt) return;
    const value = pendingPrompt.text;
    const promptMode = pendingPrompt.mode ?? "replace";
    recordUndo(taRef.current, textRef.current);
    setSlashDismissed(false);
    setFileDismissed(false);
    // The IDE handed the composer a new draft — the "+" menu belongs to the
    // old one and closes with it.
    setPlusOpen(false);
    // 045: the unified trailing rule applied ONCE here — multi-line content
    // ends with one newline, single-line content with two spaces (Markdown
    // hard break); equivalent existing trailing is never stacked. restore/edit
    // stay verbatim — the user is getting their own draft back.
    const withTrailing = (s: string) => injectionTrailing(s);
    // Every updater reports the length the value will have once committed, so
    // the rAF below can tell a stale frame from the real result. React may
    // run the updater *after* the first rAF (concurrent rendering defers the
    // render pass), so the effect body plants the -1 sentinel meaning "an
    // updater is queued but has not reported yet".
    let textUpdateQueued = false;
    const note = (next: string) => {
      expectedLenRef.current = next.length;
      return next;
    };
    if (promptMode === "quote") {
      textUpdateQueued = true;
      setText((prev) =>
        note(
          prev.trim().length > 0 ? `${prev.replace(/\s+$/, "")}\n\n${withTrailing(value)}` : withTrailing(value),
        ),
      );
    } else if (promptMode === "restore") {
      // Queue take-back (spec 005 US3): the user's own draft comes back
      // verbatim — spacing matches quote, but no blockquote prefix. The store
      // applies this synchronously from the mirror and may reconcile the same
      // prompt id from the RPC; apply once, never append twice.
      if (appliedRestorePromptRef.current === pendingPrompt.id) {
        textUpdateQueued = false;
      } else {
        textUpdateQueued = true;
        appliedRestorePromptRef.current = pendingPrompt.id;
        setText((prev) => note(prev.trim().length > 0 ? `${prev.replace(/\s+$/, "")}\n\n${value}` : value));
      }
    } else if (promptMode === "edit") {
      textUpdateQueued = true;
      setText(note(value));
    } else if (value.length > 0) {
      // replace — but a refs-only push (spec 015) arrives with an empty text
      // and must not wipe a draft the user is typing.
      textUpdateQueued = true;
      setText(note(withTrailing(value)));
    }
    if (pendingPrompt.images && pendingPrompt.images.length > 0) {
      setImages(
        pendingPrompt.images.map((img, i) => ({
          data: img.data,
          mimeType: img.mimeType,
          name: `image-${i + 1}`,
        })),
      );
    }
    if (pendingPrompt.refs && pendingPrompt.refs.length > 0) {
      // Spec 018 US1: injected references become tokens at the tail of
      // whatever the modes above produced (no caret semantics on injection).
      // 045: each token carries the unified trailing (two spaces — a single-
      // line injection) so a finished token never re-opens the @ menu
      // (AT_QUERY_RE only matches a query at the very end); a draft not
      // ending in whitespace gets a separator space, since a `word@src` glue
      // would not even read as a token.
      const toks = pendingPrompt.refs.map((r) => `@${r.path}  `).join("");
      textUpdateQueued = true;
      setText((prev) => {
        const next = prev.length === 0 ? toks : /\s$/.test(prev) ? `${prev}${toks}` : `${prev} ${toks}`;
        return note(next);
      });
    }
    // No text updater queued (images-only push): no expectation to wait for.
    if (!textUpdateQueued) expectedLenRef.current = null;
    else if (expectedLenRef.current === null) expectedLenRef.current = -1;
    clearPendingPrompt();
    // The caret has to land at the end of the *new* value, which is only
    // readable from the DOM after React commits it.
    const promptId = pendingPrompt.id;
    // 025: the rAF can fire before React commits the setState calls above —
    // sizing the box from the stale value is exactly the "sometimes it
    // works" flake (reproduced: a deferred updater left the box at 38px with
    // 168 committed chars). Wait (bounded by frames, no timers) until the
    // committed value matches the expected length, then grow + reveal.
    let frames = 0;
    const settle = () => {
      const ta = taRef.current;
      if (!ta) return;
      const expected = expectedLenRef.current;
      const stale = expected === -1 || (expected !== null && ta.value.length !== expected);
      if (stale && frames++ < 60) {
        requestAnimationFrame(settle);
        return;
      }
      // The length the injection was supposed to commit. Null means there was
      // no text expectation at all (an images-only push), so the box counts as
      // untouched by definition.
      const settledLen = expected === null || expected === -1 ? ta.value.length : expected;
      expectedLenRef.current = null;
      const app = ta.closest(".app") as HTMLElement | null;
      // Issue #8 (R10): the deferred caret placement must not steal an edit the
      // user has already started. A selection, or a value that is no longer the
      // injected one, means the box is theirs now — moving the caret to the end
      // would turn their next keystroke into an APPEND to the restored text
      // instead of a replace (the "edit meedited version" of the issue). Focus
      // still lands on the box; only the caret is left alone.
      const untouched = ta.selectionStart === ta.selectionEnd && ta.value.length === settledLen;
      ta.focus();
      if (untouched) {
        const end = ta.value.length;
        ta.setSelectionRange(end, end);
      }
      // 025: grow AND reveal — the caret alone never scrolls (FR-002).
      autosizeAndReveal(ta, app);
      // FR-003: did this measurement happen before the layout existed? The
      // policy says the box must be clamp(scrollHeight, appHeight) — a box
      // smaller than that (0-height app, stale 38px from a lost race) is
      // wrong until something re-measures; flag the prompt id so the app
      // ResizeObserver redoes it (with the reveal) exactly once. A healthy
      // measurement clears any stale flag — an older injection must not
      // scroll over the user's later manual adjustments (FR-004).
      const should = clampComposerHeight(ta.scrollHeight, app?.clientHeight ?? 0);
      const suspect = !app || app.clientHeight === 0 || parseFloat(ta.style.height) < should - 1;
      revealPendingRef.current = suspect ? promptId : null;
    };
    requestAnimationFrame(settle);
  }, [pendingPrompt, clearPendingPrompt, recordUndo]);

  // 007 FR-013: a branch (fork / new session) must not carry the old draft or
  // its images into the new conversation. Those live in local state, so the
  // store bumps a counter instead of reaching into the component.
  useEffect(() => {
    if (composerResetSeq === 0) return;
    undoStackRef.current.clear();
    setText("");
    removedPastesRef.current.clear();
    setImages([]);
    // The "+" menu belongs to the draft it was opened for. A reset means a
    // new draft, so the menu closes with it.
    setPlusOpen(false);
    setSlashDismissed(false);
    setFileDismissed(false);
    if (taRef.current) {
      resetComposerHeight(taRef.current, taRef.current.closest(".app") as HTMLElement | null);
    }
  }, [composerResetSeq]);

  /**
   * Whether the "+" menu is open.
   *
   * The layer below is DERIVED, not stored: the draft says which of the two
   * text menus it asks for, and the "+" menu outranks both of them. Deriving
   * it during the render keeps it in step with the keystroke — a stored layer
   * would lag one frame behind, and the Enter that follows the last character
   * would arrive before the menu knew it was open.
   */
  const [plusOpen, setPlusOpen] = useState(false);

  const slashQuery = /^\//.test(text) && !text.includes(" ") ? text.slice(1).toLowerCase() : null;
  // The menus no longer require matches to show up: a query with no result used
  // to close the menu silently, which is indistinguishable from "broken".
  // The text-derived values below are CANDIDATES: they say which menu the
  // draft asks for. Whether a menu is actually painted is decided by
  // activeMenu alone, so two menus can never be open at the same time.
  const slashCandidate = slashQuery !== null && !slashDismissed;
  // pi's TUI-layer built-ins (lib/builtinCommands.ts) lead the menu, like the
  // pi TUI itself does. They execute on plugin surfaces and never reach the
  // prompt path — sending "/model" verbatim would feed it to the LLM.
  /** Localized copy for the plus menu — one object, rebuilt with the locale. */
  const plusText = useMemo<PlusMenuText>(
    () => ({
      attach: { label: t("plus.item.attach.label"), description: t("plus.item.attach.desc") },
      fileRef: { label: t("plus.item.fileRef.label"), description: t("plus.item.fileRef.desc") },
      skill: { label: t("plus.item.skill.label"), description: t("plus.item.skill.desc") },
      command: { label: t("plus.item.command.label"), description: t("plus.item.command.desc") },
      builtin: Object.fromEntries(
        BUILTIN_COMMANDS.map((c) => [c.descKey, t(c.descKey)]),
      ) as Record<SlashBuiltinDescKey, string>,
    }),
    [t],
  );

  /** The four top-level entries — the skills and commands live behind the
   *  two triggers, so the top level stays short (FR-1). */
  const plusEntries = useMemo(() => buildTopLevelEntries(plusText), [plusText]);

  /** The project base the server reported — the path rule (FR-5) shortens
   *  project skills against it. */
  const skillsProjectBasePath = usePiStore((s) => s.skillsProjectBasePath);

  /** The two searchable lists (project-relative paths included, FR-5). */
  const skillItems = useMemo(
    () => buildSkillItems(skills, plusText, skillsProjectBasePath),
    [skills, plusText, skillsProjectBasePath],
  );
  const commandItems = useMemo(
    () => buildAllCommandItems(commands, plusText),
    [commands, plusText],
  );

  /** Which submenu is open — none, skills, or commands (FR-2). */
  const [plusSubmenu, setPlusSubmenu] = useState<"none" | "skill" | "command">("none");
  /** The submenu search field text. */
  const [plusSearch, setPlusSearch] = useState("");
  /** The highlighted entry inside the open submenu, -1 when none. */
  const [plusSubmenuHighlight, setPlusSubmenuHighlight] = useState(-1);

  /** The submenu entries, filtered by the search — AND over name and path
   *  (FR-2/FR-4). */
  const plusSubmenuItems = useMemo(
    () =>
      (plusSubmenu === "skill" ? skillItems : commandItems).filter((item) =>
        matchesSearchKeywords(item, splitSearchKeywords(plusSearch)),
      ),
    [plusSubmenu, skillItems, commandItems, plusSearch],
  );

  /** The notice of the open skill submenu — loading / failed / empty (FR-12a). */
  const plusSubmenuNotice = useMemo<PlusMenuNotice | undefined>(() => {
    if (plusSubmenu !== "skill") return undefined;
    if (skillsStatus === "loading") return { state: "loading" };
    if (skillsStatus === "failed") {
      return { state: "failed", error: skillsError, onRetry: () => void loadSkills() };
    }
    return skills.length === 0 ? { state: "empty" } : undefined;
  }, [plusSubmenu, skillsStatus, skillsError, skills.length, loadSkills]);

  /** One for the command submenu — built-ins keep it non-empty, so "empty"
   *  is the pi list being truly empty (FR-12b). */
  const plusCommandNotice = useMemo<PlusMenuNotice | undefined>(() => {
    if (commandsSource.status === "loading") return { state: "loading" };
    if (commandsSource.status === "failed") {
      return { state: "failed", error: commandsSource.error, onRetry: () => void retrySource("commands") };
    }
    return commandItems.length === 0 ? { state: "empty" } : undefined;
  }, [commandsSource.status, commandsSource.error, commandItems.length, retrySource]);


  /** Every top-level entry — the keyboard walks this list. */
  const plusHighlightItems = plusEntries;

  const builtinEntries: SlashEntry[] = useMemo(
    () =>
      BUILTIN_COMMANDS.map((c) => ({
        name: c.name,
        description: t(c.descKey),
        source: "builtin",
        builtin: c,
      })),
    [t],
  );
  const slashMatches = slashCandidate
    ? [...builtinEntries, ...commands]
        .filter((c) => c.name.toLowerCase().includes(slashQuery))
        .slice(0, 8)
    : [];

  const atMatch = AT_QUERY_RE.exec(text);
  const atQuery = atMatch ? atMatch[1] : null;
  const atCandidate = atQuery !== null && !fileDismissed;
  const fileMatches = atCandidate
    ? files.filter((f) => f.toLowerCase().includes(atQuery.toLowerCase())).slice(0, FILE_MENU_MAX)
    : [];

  /**
   * Which menu owns the screen.
   *
   * One layer decides who is visible and who answers the keyboard (FR-10).
   * The "+" menu outranks the two text menus, and the file menu outranks the
   * slash menu — so "/@foo" shows exactly one menu, not two.
   */
  const activeMenu: MenuLayer = plusOpen
    ? plusSubmenu === "skill"
      ? "plus-skill"
      : plusSubmenu === "command"
        ? "plus-command"
        : "plus"
    : atCandidate
      ? "at"
      : slashCandidate
        ? "slash"
        : "none";

  /** The plus menu family owns the screen — the submenu counts. */
  const plusActive = activeMenu === "plus" || activeMenu === "plus-skill" || activeMenu === "plus-command";
  /** Issue #42: whether the inline next-step suggestion owns the empty first
   *  line. One flag drives BOTH the suggestion layer and the textarea
   *  placeholder — the two are affordances of the same empty state and must
   *  never be painted on top of each other. */
  const suggestionVisible =
    composerSuggestion !== null && text === "" && images.length === 0 && activeMenu === "none";
  const menuPopupId =
    activeMenu === "plus" ? "plus-menu" : plusActive ? "plus-submenu" : undefined;
  const menuSelectedId = (() => {
    if (activeMenu === "plus") {
      return plusHighlightItems[plusHighlight] ? plusMenuItemDomId(plusHighlight) : undefined;
    }
    if (plusActive) {
      const item = plusSubmenuItems[Math.min(plusSubmenuHighlight, plusSubmenuItems.length - 1)];
      return item ? plusMenuItemDomId(plusSubmenuHighlight, "plus-submenu") : undefined;
    }
    return undefined;
  })();

  /** The hover card content — driven by the highlighted submenu entry, so the
   *  keyboard reviews an entry the pointer never touched (FR-6). */
  const hoverInfo = useMemo<PlusHoverInfo | null>(() => {
    if (!plusActive) return null;
    const item = plusSubmenuItems[Math.min(plusSubmenuHighlight, plusSubmenuItems.length - 1)];
    if (!item) return null;
    if (item.kind === "skill") {
      const skill = skills.find((s) => s.name === item.id);
      return skill ? skillHoverInfo(skill, skillsProjectBasePath) : null;
    }
    // The card speaks from the entry itself: pi-side commands carry their own
    // source; built-ins are not in the pi list, so the entry carries
    // "builtin" in place of a path and keeps its assembled description.
    const source = item.searchPath === "builtin" ? "builtin" : undefined;
    const cmd: Pick<CommandInfo, "name" | "description" | "source"> = {
      name: item.id,
      description: item.description,
      source: "",
    };
    return commandHoverInfo(cmd, source);
  }, [plusActive, plusSubmenuItems, plusSubmenuHighlight, skills, commands, skillsProjectBasePath]);

  /** The row the card anchors to — the highlighted submenu entry. */
  const hoverAnchorSelector = useMemo(() => {
    if (!plusActive) return "";
    const i = Math.min(plusSubmenuHighlight, plusSubmenuItems.length - 1);
    return i >= 0 ? `#plus-submenu-item-${i}` : "";
  }, [plusActive, plusSubmenuItems.length, plusSubmenuHighlight]);

  // "No matching files" is only the truth once the list has actually loaded.
  // Before, an empty menu meant one of four things and looked identical in all
  // of them (spec 003 US1).
  const fileMenuState: MenuState =
    fileMatches.length > 0
      ? "list"
      : filesSource.status === "failed"
        ? "failed"
        : filesSource.status === "ready"
          ? "empty"
          : "loading";
  // The pi command list can fail while the menu still has the seven
  // built-in commands, which never come from pi. Deriving the state from the
  // MATCHES made the failure invisible: the list was never empty, so the
  // notice could never show and a broken pi looked like a working one
  // (spec 003 FR-002). The failure is now read from the source it belongs
  // to, and the built-ins stay usable below the notice.
  const slashRemoteFailed = commandsSource.status === "failed";
  const slashMenuState: MenuState = slashRemoteFailed
    ? "failed"
    : slashMatches.length > 0
      ? "list"
      : commandsSource.status === "ready"
        ? "empty"
        : "loading";
  // A bridge that does not implement the call at all gets no menu: showing a
  // permanent "failed" badge for a feature that cannot exist is noise.
  //
  // The layer decides who is painted. The candidates above only say what the
  // draft asks for; without this arbitration "/@foo" would paint both the
  // file menu and the slash menu.
  const fileMenuShown = activeMenu === "at" && filesSource.status !== "unsupported";
  const slashMenuShown = activeMenu === "slash" && commandsSource.status !== "unsupported";

  // Opening `@` re-reads the file list once it is stale (FR-006). Keyed on
  // *opening* the menu, not on every keystroke: the old code fired a request
  // per character and had to back off to survive it.
  useEffect(() => {
    if (!atCandidate) return;
    if (needsRefresh(usePiStore.getState().sources.files)) void loadFiles();
  }, [atCandidate, loadFiles]);

  const doSend = async () => {
    hideSuggestion();
    // 021: the send path is gated on the switch, not just the button (a
    // keyboard shortcut must not slip through a disabled button).
    if (pendingSwitch != null) return;
    // 044 FR-014: a temp paste file may have been cleaned while a draft or a
    // restored edit still references it — never submit a stale @path silently.
    const tempPaths = findTempRefPaths(text);
    if (tempPaths.length > 0) {
      const exists = await checkTempRefs(tempPaths);
      const missing = tempPaths.filter((p) => !exists[p]);
      if (missing.length > 0) {
        setTempRefWarning(missing);
        return;
      }
    }
    setTempRefWarning(null);
    // 044 FR-007: pi receives the full original content, never the chip
    // tokens — the transcript stays fully viewable and copyable.
    const body = expandPastes(
      text,
      new Map([...pastes].map(([id, entry]) => [id, { content: entry.content, lines: entry.lines }])),
    ).trim();
    // Issue #40: collected context blocks ride along with this message.
    const contextSuffix = formatContextBlocks(contextBlocks);
    const bodyWithContext = body.length > 0 ? `${body}${contextSuffix}` : contextSuffix;
    // Tokens live inline in the text (018 US1) — a message of only references
    // is non-empty text, so "text or images" is the whole sendability rule.
    if (!bodyWithContext && images.length === 0) return;
    // Read the mode before clearing: an edit owns the composer, and sending it
    // must branch the old version off rather than append to it.
    const isEditing = editing != null;
    undoStackRef.current.clear();
    setText("");
    setPastes(new Map());
    removedPastesRef.current.clear();
    setExpandedPaste(null);
    setPastePreview(null);
    setBigPasteHint(null);
    setImages([]);
    setHighlightIndex(0);
    setFileHighlight(0);
    // Back to a single line immediately (FR-008) — not a slow collapse, no
    // leftover blank space. Measured after the empty value lands.
    collapseComposer();
    if (isEditing) {
      void sendEdited(bodyWithContext);
      return;
    }
    void send(bodyWithContext, images.map((img) => ({ data: img.data, mimeType: img.mimeType })), mode);
  };

  /** Drops the edit target and the draft it filled in — no RPC, no history change. */
  const cancelEdit = () => {
    cancelEditMessage();
    undoStackRef.current.clear();
    setText("");
    removedPastesRef.current.clear();
    collapseComposer();
  };

  /**
   * Opens the "+" menu and loads the skill list.
   *
   * The list is fetched on open, not at startup: it can be long, and nobody
   * needs it before they ask for it (plan.md §2.7).
   */
  const openPlusMenu = () => {
    // A typed `+` opens the menu without a mousedown, so the other composer
    // popovers would otherwise stay open behind it.
    closeComposerOverlays();
    hideSuggestion();
    setPlusOpen(true);
    setPlusHighlight(0);
    setPlusSubmenu("none");
    setPlusSearch("");
    setPlusSubmenuHighlight(-1);
    void loadSkills();
  };

  /** Returns the draft with the trigger `+` removed, without committing yet. */
  const withoutPlusTrigger = (): string => {
    const pos = plusTriggerPosRef.current;
    plusTriggerPosRef.current = null;
    const current = textRef.current;
    if (pos === null || current[pos] !== "+") return current;
    return current.slice(0, pos) + current.slice(pos + 1);
  };

  /**
   * Runs a "+" menu entry.
   *
   * Every kind reuses the channel the typed path uses — a picture goes
   * through the file input, a file reference through the "@" completion, a
   * skill through the text pi parses, a command through the command path.
   * "Added from the menu" and "typed" must not be two different things
   * (spec US2).
   */
  const runPlusItem = (item: PlusMenuItem) => {
    setPlusOpen(false);
    setPlusHighlight(0);
    const base = withoutPlusTrigger();
    // Whatever the entry does next (command, skill, @ query, IDE file
    // chooser), the + that opened the menu must not survive in the draft.
    if (base !== textRef.current) applyText(base);
    plusCharGuardRef.current = null;
    if (item.kind === "attach") {
      // The IDE's own file chooser — see attachFromIde. The browser's file
      // input cannot serve this entry: Chromium hides the path of every
      // picked file, and a reference needs that path (031 FR-4).
      void attachFromIde();
      return;
    }
    if (item.kind === "file-ref") {
      // The "@" completion menu is the only way to pick a project file in
      // this version — there is no IDE file chooser (that would need a new
      // bridge method, and the feature adds none).
      insertAtQuery("@", base);
      return;
    }
    if (item.kind === "skill") {
      insertSkill(item.label, base);
      return;
    }
    // A command: pi's built-ins run on the plugin's own surfaces, the rest
    // are inserted as text — the same split the slash menu makes.
    const builtin = BUILTIN_COMMANDS.find((c) => c.name === item.id);
    if (builtin) {
      applyText(base);
      setSlashDismissed(false);
      runBuiltinCommand(builtin.action);
      return;
    }
    applyText(`${base}/${item.id} `);
    taRef.current?.focus();
  };

  /**
   * Opens a submenu of the "+" menu — the skills or the commands (FR-2).
   * The search field clears so the first query starts from nothing.
   */
  const openPlusSubmenu = (kind: "skill" | "command") => {
    setPlusSubmenu(kind);
    setPlusSearch("");
    setPlusSubmenuHighlight(0);
  };

  /** Closes the submenu and hands the caret back to the textarea. The focus moves
   *  synchronously — a deferred focus would leave the next Escape aimed at the
   *  search field that just unmounted (the flake this guards). */
  const closePlusSubmenu = () => {
    setPlusSubmenu("none");
    setPlusSearch("");
    setPlusSubmenuHighlight(-1);
    taRef.current?.focus();
  };

  /**
   * Runs an entry of an open submenu — the same channels the typed paths use
   * (spec US4), so the menu path and the typed path never diverge.
   */
  const runPlusSubmenuItem = (item: PlusMenuItem) => {
    setPlusOpen(false);
    setPlusSubmenu("none");
    setPlusSearch("");
    setPlusSubmenuHighlight(-1);
    const base = withoutPlusTrigger();
    applyText(base);
    plusCharGuardRef.current = null;
    if (item.kind === "skill") {
      insertSkill(item.label, base);
      return;
    }
    const builtin = BUILTIN_COMMANDS.find((c) => c.name === item.id);
    if (builtin) {
      applyText(base);
      setSlashDismissed(false);
      runBuiltinCommand(builtin.action);
      return;
    }
    applyText(`${base}/${item.id} `);
    taRef.current?.focus();
  };

  const applySlashCommand = (entry: SlashEntry) => {
    if (entry.builtin) {
      // Built-ins execute locally — the typed "/name" must not go out as a
      // message (the RPC prompt path would feed it verbatim to the LLM).
      applyText("");
      setSlashDismissed(false);
      runBuiltinCommand(entry.builtin.action);
      return;
    }
    applyText(`/${entry.name} `);
    taRef.current?.focus();
  };

  /** Replaces the trailing "@query" token with "@path  " and moves the caret. */
  const insertFile = (path: string) => {
    const m = AT_QUERY_RE.exec(text);
    if (!m) return;
    const atIdx = m.index + m[0].indexOf("@");
    // 045: a reference token carries the unified two-space trailing, so the
    // token does not re-open the "@" menu and the two paths that create one
    // (this and insertRefTokens) produce the same text (FR-5a).
    const next = text.slice(0, atIdx) + `@${path}  `;
    applyText(next);
    setFileHighlight(0);
    const caret = next.length;
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(caret, caret);
      }
    });
  };

  /**
   * Puts a query at the end of the draft so the "@" menu takes over.
   *
   * The "@" has to be the LAST thing in the draft and preceded by a
   * character that cannot end a word (AT_QUERY_RE) — so a separator goes
   * BEFORE it, never after: a trailing space would put the caret outside the
   * query and the menu would not open at all.
   */
  const insertAtQuery = (query: string, base: string = text) => {
    // A draft that already ends in an @-query keeps it: the user asked for
    // the file menu, and their query is the filter they want it filtered by.
    // Appending a second "@" would leave the old query behind as stray text
    // in the message.
    const existing = AT_QUERY_RE.exec(base);
    let next: string;
    if (existing) {
      next = base;
    } else {
      const needsSeparator = base.length > 0 && !/\s$/.test(base);
      next = base + (needsSeparator ? " " : "") + query;
      applyText(next);
    }
    setFileHighlight(0);
    // The @ menu was dismissed with Escape at some point; that flag is only
    // cleared by a real keystroke, and this is not one — without clearing it
    // the menu would stay shut and the click would do nothing.
    setFileDismissed(false);
    const caret = next.length;
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(caret, caret);
      }
    });
  };

  /**
   * Inserts a skill invocation.
   *
   * pi parses "/skill:name " both at the head of a message and in the middle
   * of it — but only the head form works when the draft starts with another
   * slash command or with a local execution prefix ("!" / "$ "), because
   * those switch pi off the mid-prompt form. So the token goes to the end
   * normally, and to the front when the draft starts with one of those.
   */
  const insertSkill = (name: string, base: string = text) => {
    const token = `/skill:${name} `;
    const startsWithCommand = /^(\/|!|\$)/.test(base.trimStart());
    const next = startsWithCommand ? token + base : base + token;
    applyText(next);
    const caret = next.length;
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(caret, caret);
      }
    });
  };

  /**
   * Attaches browser files as image chips.
   *
   * Only images land here: a file that is not an image is a REFERENCE, and
   * the reference channel needs a path the browser never hands out (031
   * FR-4/FR-15) — that path comes from the IDE side, see
   * `referenceByClipboard`.
   */
  const attachImages = async (fileList: FileList | File[]) => {
    const added: PendingImage[] = [];
    for (const file of Array.from(fileList)) {
      if (!judgeImageFile(file).isImage) continue;
      try {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = String(reader.result);
            resolve(result.slice(result.indexOf(",") + 1));
          };
          reader.onerror = () => reject(reader.error ?? new Error(`failed to read ${file.name}`));
          reader.readAsDataURL(file);
        });
        added.push({ data, mimeType: file.type, name: file.name });
      } catch (e) {
        // A single unreadable file must not reject the whole batch.
        console.warn("skipping unreadable image", file.name, e);
      }
    }
    if (added.length) setImages((prev) => [...prev, ...added]);
  };

  /** Synchronous sweep of a DataTransfer's file items — the object is
   *  neutered once the handler yields, so this must run before any await.
   *  Classification (images out, single-segment `fullPath` degradation) lives
   *  in the pure `clipboardRefs` helpers (018 US3). */
  const sweepFiles = (dt: DataTransfer) =>
    Array.from(dt.items ?? [])
      .filter((item) => item.kind === "file")
      .map((item) => {
        const file = item.getAsFile?.();
        const entry = item.webkitGetAsEntry?.();
        return {
          name: file?.name ?? entry?.name ?? "",
          fullPath: entry?.fullPath ?? null,
          isDirectory: entry?.isDirectory === true,
          isImage: !!file && file.type.startsWith("image/"),
        };
      });

  /** Inserts `@path  ` tokens at the caret (at the end when unfocused) and
   *  leaves the caret after the last one. 045: each token carries the unified
   *  two-space trailing (single-line injection) — it also keeps a finished
   *  token from re-opening the @ menu (AT_QUERY_RE needs the query at the
   *  very end of the text). Uses the functional update so a resolve that
   *  resolved after more typing cannot clobber the newer draft. */
  const insertRefTokens = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      const toks = paths.map((p) => `@${p}  `).join("");
      const ta = taRef.current;
      const focused = !!ta && document.activeElement === ta;
      let caretTo = -1;
      setText((prev) => {
        const at = focused ? Math.min(ta?.selectionStart ?? prev.length, prev.length) : prev.length;
        const end = focused ? Math.min(ta?.selectionEnd ?? at, prev.length) : prev.length;
        caretTo = at + toks.length;
        return prev.slice(0, at) + toks + prev.slice(end);
      });
      requestAnimationFrame(() => {
        const el = taRef.current;
        if (!el) return;
        el.focus();
        if (caretTo >= 0) el.setSelectionRange(caretTo, caretTo);
        if (!composingRef.current) autosize(el, el.closest(".app") as HTMLElement | null);
      });
    },
    [],
  );

  /** Drop/paste file items → tokens: the bridge converts absolute paths to
   *  project-relative ones; a bridge without the RPC (older IDE side) still
   *  yields usable absolute paths. Resolve failure must not eat the drop. */
  const resolveAndInsert = useCallback(
    async (raw: PathRef[]) => {
      if (raw.length === 0) return;
      let paths: string[];
      try {
        paths = (await resolveRefs(raw)).map((r) => r.path);
      } catch {
        paths = raw.map((r) => r.path);
      }
      insertRefTokens(paths);
    },
    [insertRefTokens, resolveRefs],
  );

  /**
   * The "+" menu's 「添加文件/图片」: the IDE's own file chooser.
   *
   * The webview cannot open a file picker for this entry: Chromium hides the
   * path of every picked file, and a reference points at a path on disk
   * (031 FR-4). So the chooser runs on the IDE side and reports what the
   * user picked.
   *
   * An image becomes an attachment (pi's image block); anything else becomes
   * an `@path` reference — the very same thing dragging that file in would
   * do, so the two ways of adding a file agree.
   */
  const attachFromIde = useCallback(async () => {
    const picked = await pickFiles();
    if (picked.length === 0) return;
    const attached: PendingImage[] = [];
    const refs: PathRef[] = [];
    const oversized: string[] = [];
    for (const file of picked) {
      if (!file.image) {
        // Not an image: a reference to the file itself.
        refs.push({ path: file.path, dir: false });
        continue;
      }
      if (file.data) {
        attached.push({
          data: file.data,
          mimeType: file.mimeType || "image/png",
          name: file.name,
        });
      } else {
        // Too big to be carried along (the IDE side caps the inline size).
        // Told to the user instead of vanishing (031 FR-4).
        oversized.push(file.name);
      }
    }
    if (attached.length > 0) setImages((prev) => [...prev, ...attached]);
    if (refs.length > 0) await resolveAndInsert(refs);
    // Every pick replaces the notice: a good one must not leave the previous
    // complaint on screen next to a chip that was just attached.
    setFileNotice(oversized.length > 0 ? { reason: "tooLarge", files: oversized } : null);
  }, [pickFiles, resolveAndInsert]);

  /**
   * A pasted file that is not an image becomes a REFERENCE (031 FR-4/FR-15).
   *
   * The browser knows the file's name but not where it lives; the IDE side
   * can look the name up on the system clipboard, which is where a file the
   * user copied in the file manager still is. A name that is not on the
   * clipboard cannot be placed — the user is told which file it was.
   */
  const referenceByClipboard = useCallback(
    async (names: string[]) => {
      const matches = await takeClipboardFiles(names);
      const placed = new Set(matches.map((m) => m.name.toLowerCase()));
      const lost = names.filter((n) => !placed.has(n.toLowerCase()));
      if (matches.length > 0) {
        await resolveAndInsert(matches.map((m) => ({ path: m.path, dir: false })));
      }
      setFileNotice(lost.length > 0 ? { reason: "unsupported", files: lost } : null);
    },
    [takeClipboardFiles, resolveAndInsert],
  );

  /**
   * Drop → inline reference tokens (spec 015 + 016, 018 US1). Channel order
   * is deliberate:
   *
   * 1. The IDE side (`files.takeDrop`) — CEF's drag handler and an AWT
   *    DropTarget listener are the only places a native or project-tree drag
   *    exposes real absolute paths; the page only ever sees bare file names.
   *    Asked unconditionally (spec 016 real-machine fix): an IDEA project-tree
   *    drag may carry no `Files` flavour at all. This is what makes a token say
   *    `src/store/store.ts` instead of `store.ts`.
   * 2. The DataTransfer itself — uri-list / whole-payload text rules
   *    (`collectPathRefs`) when the IDE had nothing (older IDE side, or a
   *    drag from another browser window).
   *
   * Images keep their image chips and never become references. A drag that
   * carries no files at all is text: it is inserted at the caret like the
   * browser would have done, because `preventDefault()` on dragover claimed it.
   */
  const handleDrop = (dt: DataTransfer) => {
    // Everything read from `dt` must be read synchronously — the object is
    // neutered as soon as the handler yields.
    const files = Array.from(dt.files ?? []);
    const imageFiles = files.filter((f) => judgeImageFile(f).isImage);
    const hasNonImages = files.some((f) => !judgeImageFile(f).isImage);
    const plain = dt.getData("text/plain") ?? "";
    const dropped = collectPathRefs(sweepFiles(dt), dt.getData("text/uri-list") ?? "", plain);
    // 真机诊断：这一行会由 JCEF 的 console handler 写进 idea.log，用来判断
    // 页面到底有没有收到 HTML5 drop、以及它看到的 flavour 是什么。
    console.log(
      `[pi-agent] drop: types=${Array.from(dt.types ?? []).join(",")} files=${files.length} plain=${plain.length}`,
    );

    if (imageFiles.length > 0) void attachImages(imageFiles);
    void (async () => {
      // 无条件先问 IDE（spec 016 真机修复）：CEF 与 AWT 两条通道任一记下真路径
      // 都算数。IDEA 项目树拖拽常常只带 text/uri-list 或纯文本、没有 Files，
      // 旧实现只在 dt.files 非空时才问，真路径通道就被整条跳过了。
      const fromIde = await takeDroppedRefs();
      if (fromIde.length > 0) {
        insertRefTokens(fromIde.map((r) => r.path));
        return;
      }
      // IDE 已经兜底推送过这批文件：再解析 DataTransfer 只会插出第二个
      // （往往只有文件名的）chip。
      if (Date.now() - usePiStore.getState().lastIdeDropAt < 1500) return;
      if (hasNonImages || dropped.length > 0) {
        await resolveAndInsert(dropped);
        return;
      }
      if (imageFiles.length === 0) insertDroppedText(plain);
    })();
  };

  /** Inserts dragged text where the caret is (the drop default we suppressed).
   *  045: dragged text is an injection — it gets the unified trailing. */
  const insertDroppedText = (insert: string) => {
    if (!insert) return;
    const ta = taRef.current;
    const start = ta?.selectionStart ?? text.length;
    const end = ta?.selectionEnd ?? start;
    const withTrailing = injectionTrailing(insert);
    applyText(text.slice(0, start) + withTrailing + text.slice(end));
    const caret = start + withTrailing.length;
    requestAnimationFrame(() => {
      ta?.focus();
      ta?.setSelectionRange(caret, caret);
    });
  };

  return (
    <div
      className="composer"
      data-testid="composer"
      data-drop-active={dropActive ? "true" : "false"}
      onDragOver={(e) => {
        // Claim every drag: dropping files from the OS / the Project View must
        // reach onDrop, and a text drag is inserted by handleDrop itself.
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      }}
      onDragEnter={(e) => {
        if (dragCarriesFiles(e.dataTransfer)) setDropActive(true);
      }}
      onDragLeave={(e) => {
        // dragleave also fires when moving between children — only clear when
        // the pointer really leaves the composer.
        const next = e.relatedTarget as Node | null;
        if (!next || !e.currentTarget.contains(next)) setDropActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDropActive(false);
        // The DataTransfer must be read synchronously — handleDrop does the
        // sweep before its first await.
        handleDrop(e.dataTransfer);
      }}
    >
      <div className="composer-inner">
      {fileMenuShown ? (
        <div className="file-menu" data-testid="file-menu" data-state={fileMenuState}>
          {fileMenuState === "list" ? (
            fileMatches.map((f, i) => (
              <div
                key={f}
                className={`file-item ${i === fileHighlight ? "file-active" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertFile(f);
                }}
              >
                @{f}
              </div>
            ))
          ) : (
            <MenuNotice
              state={fileMenuState}
              testId="file-menu"
              copy={composerNoticeCopy(t, "files")}
              error={filesSource.error}
              busy={filesSource.inflight}
              onRetry={() => void retrySource("files")}
            />
          )}
          {/* FR-006 does not require waiting for the TTL: a file created a
              minute ago should be findable now. */}
          <div className="menu-footer">
            <span className="menu-footer-hint">{t("composer.menu.footerHint")}</span>
            <button
              type="button"
              className="menu-action"
              data-testid="file-menu-refresh"
              aria-label={t("composer.menu.refreshAria")}
              disabled={filesSource.inflight}
              onMouseDown={(e) => {
                e.preventDefault();
                void loadFiles();
              }}
            >
              {t("composer.menu.refresh")}
            </button>
          </div>
        </div>
      ) : null}
      {slashMenuShown ? (
        <div className="slash-menu" data-testid="slash-menu" data-state={slashMenuState}>
          {slashMenuState === "list" ? null : (
            <MenuNotice
              state={slashMenuState}
              testId="slash-menu"
              copy={composerNoticeCopy(t, "commands")}
              error={commandsSource.error}
              busy={commandsSource.inflight}
              onRetry={() => void retrySource("commands")}
            />
          )}
          {slashMenuState === "list" || slashRemoteFailed
            ? slashMatches.map((c, i) => (
                <div
                  key={c.name}
                  className={`slash-item ${i === highlightIndex ? "slash-active" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySlashCommand(c);
                  }}
                >
                  <span className="slash-name">/{c.name}</span>
                  <span className="slash-desc">{c.description ?? c.source}</span>
                </div>
              ))
            : null}
        </div>
      ) : null}
      {/* Reference chips moved inline (018 US1): tokens are rendered by the
          mirror overlay inside the textarea wrap below, so nothing occupies a
          separate row above the box anymore. */}
      {/* The old "N queued messages" note is replaced by QueueBar (spec 005 US1):
          it shows what is queued, not just how many. */}
      {editing ? (
        <div className="edit-mode-note" data-testid="edit-mode-note">
          <Icon name="pencil" className="ic-sm" />
          <span>{t("composer.editNote")}</span>
          <button
            type="button"
            className="edit-mode-cancel"
            data-testid="edit-mode-cancel"
            aria-label={t("composer.editCancel")}
            onClick={cancelEdit}
          >
            Esc
          </button>
        </div>
      ) : null}
      {/* 044 FR-014: the draft references a temp paste file that the
          session-level cleanup has already removed — sending is blocked until
          the reference is removed or edited. */}
      {tempRefWarning ? (
        <div className="paste-big-hint" data-testid="temp-ref-warning">
          <span>
            {t("composer.tempRefGone", { paths: tempRefWarning.join("、") })}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="temp-ref-warning-dismiss"
            onClick={() => setTempRefWarning(null)}
          >
            {t("common.dismiss")}
          </button>
        </div>
      ) : null}
      {/* A file the plugin could not place — the user is told which one
          and why (031 FR-4 / FR-15). */}
      {fileNotice ? (
        <div
          className="paste-big-hint"
          data-testid={
            fileNotice.reason === "tooLarge" ? "plus-image-too-large" : "plus-unsupported-type"
          }
        >
          <span>
            {t(
              fileNotice.reason === "tooLarge"
                ? "plus.error.imageTooLarge"
                : "plus.error.unsupportedType",
              { file: fileNotice.files.join("、") },
            )}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            data-testid={
              fileNotice.reason === "tooLarge"
                ? "plus-image-too-large-dismiss"
                : "plus-unsupported-type-dismiss"
            }
            onClick={() => setFileNotice(null)}
          >
            {t("common.dismiss")}
          </button>
        </div>
      ) : null}
      {/* 044 #4: auto-saving a huge paste to a temp file failed — the folded
          chip kept the content; this is the perceivable failure notice. */}
      {bigPasteHint ? (
        <div className="paste-big-hint" data-testid="paste-save-failed">
          <span>
            {t("composer.pasteSaveFailed", {
              count: bigPasteHint.lines,
              kind: pasteKindLabel(t, bigPasteHint.kind),
            })}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="paste-save-failed-dismiss"
            onClick={() => setBigPasteHint(null)}
          >
            {t("common.dismiss")}
          </button>
        </div>
      ) : null}
      <div className="composer-box">
      {contextBlocks.length > 0 ? (
        <div className="context-blocks-bar" data-testid="context-blocks-bar">
          {contextBlocks.map((block) => (
            <span
              key={block.id}
              className="context-block"
              data-testid="context-block"
              title={block.note ?? block.source}
            >
              <span className="context-block-kind">{block.kind === "terminal" ? t("context.terminal") : t("context.problems")}</span>
              <span className="context-block-source">{block.source}</span>
              {block.truncated && block.note ? (
                <span className="context-block-note">{block.note}</span>
              ) : null}
              <button
                type="button"
                className="chip-remove"
                data-testid="context-block-remove"
                aria-label={t("context.removeAria", { source: block.source })}
                onClick={() => removeContextBlock(block.id)}
              >
                <Icon name="x" className="ic-sm" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {images.length > 0 ? (
        <div className="image-chips" data-testid="image-chips">
          {images.map((img, i) => {
            const label = img.name || t("composer.image.fallback");
            const src = `data:${img.mimeType};base64,${img.data}`;
            const size = estimateSize(img.data);
            return (
              <span key={i} className="image-card" data-testid="image-card">
                {/* 018 US2: the thumbnail opens the shared preview modal; the
                    list is handed over with the click (composer images never
                    enter the transcript). */}
                <img
                  className="image-card-thumb"
                  src={src}
                  alt={label}
                  title={size ? `${label} · ${size}` : label}
                  onClick={() =>
                    openComposerPreview(
                      images.map((im) => ({
                        src: `data:${im.mimeType};base64,${im.data}`,
                        label: im.name || t("composer.image.fallback"),
                      })),
                      i,
                    )
                  }
                />
                <span className="image-card-name">{label}</span>
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={t("composer.image.remove", { name: label })}
                  onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                >
                  <Icon name="x" className="ic-sm" />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
        <div className="composer-input-wrap">
          {/* Mirror overlay (018 US1): paints the token pills over the raw
              text. It is non-interactive except the pills themselves; the
              textarea below owns the caret, selection and IME. */}
          <div className="composer-mirror" data-testid="composer-mirror" aria-hidden="true" ref={mirrorRef}>
            {mirrorContent}
          </div>
          {/* Issue #42: inline next-step suggestion, shown ONLY when the draft
              is empty and no menu owns the screen. It is an absolute layer and
              never enters the textarea or the mirror measurement. */}
          {suggestionVisible ? (
            <div className="composer-suggestion" data-testid="composer-suggestion">
              <span className="composer-suggestion-text" data-testid="composer-suggestion-text">
                {composerSuggestion.text}
              </span>
              <button
                type="button"
                className="composer-suggestion-badge"
                data-testid="composer-suggestion-badge"
                {...tip(t("composer.suggestion.accept"))}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const current = usePiStore.getState().composerSuggestion;
                  if (!current || textRef.current !== "") return;
                  applyText(current.text);
                  hideSuggestion();
                  taRef.current?.focus();
                }}
              >
                Tab
              </button>
            </div>
          ) : null}
          {/* 044 FR-004 + #2b: the collapse affordance — lives while the paste
              is expanded; folding captures the edited current text. */}
          {expandedPaste ? (
            <button
              type="button"
              className="paste-collapse-btn"
              data-testid="paste-collapse"
              onMouseDown={(e) => e.preventDefault()}
              onClick={collapseExpanded}
            >
              {t("composer.pasteCollapse")}
            </button>
          ) : null}
          {/* 044 FR-005: read-only hover preview for a paste chip. The "save
              as file" affordance lives here too (FR-011): the chip pill itself
              must stay byte-equal to the textarea, so its interactive extras
              surface in the preview. */}
          {pastePreview ? (
            <div
              className="paste-preview"
              data-testid="paste-preview"
              onMouseEnter={cancelPreviewClose}
              onMouseLeave={schedulePreviewClose}
            >
              <div className="paste-preview-head">
                {t("composer.pasteChip", {
                  kind: pasteKindLabel(t, pastePreview.kind),
                  count: pastePreview.lines,
                })}
                {pastePreview.content.length > PASTE_PREVIEW_MAX ? t("composer.pastePreviewMore") : ""}
              </div>
              <pre className="paste-preview-body">{pastePreview.content.slice(0, PASTE_PREVIEW_MAX)}</pre>
              <div className="paste-preview-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="paste-preview-save"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void savePasteAsFile(pastePreview)}
                >
                  {t("composer.pasteSaveFile")}
                </button>
              </div>
            </div>
          ) : null}
          <textarea
          ref={taRef}
          data-testid="composer-input"
          className="composer-input"
          // The suggestion occupies the same first line as the placeholder, and
          // both are affordances of an EMPTY draft — showing both reads as one
          // garbled line. The suggestion wins while it is on screen.
          placeholder={suggestionVisible ? "" : t("composer.placeholder")}
          rows={1}
          value={text}
          // Which menu owns the screen — the single source of truth (FR-10).
          // It is on the DOM so the e2e can assert the exclusivity without
          // reaching into the component.
          data-menu={activeMenu}
          // The focus never leaves the textarea while a menu is open, so the
          // highlight is announced from here (FR-8).
          //
          // aria-owns makes the popup a logical child of the textarea: without
          // it the activedescendant would point across the DOM tree, which
          // assistive technology is not required to follow.
          aria-owns={menuPopupId}
          aria-controls={menuPopupId}
          aria-expanded={plusActive}
          aria-activedescendant={plusActive ? menuSelectedId : undefined}
          onScroll={syncMirrorScroll}
          onBeforeInput={(e) => {
            const guard = plusCharGuardRef.current;
            if (
              guard &&
              e.nativeEvent.inputType === "insertText" &&
              e.nativeEvent.data === "+" &&
              e.currentTarget.selectionStart === guard.caret
            ) {
              e.preventDefault();
              plusCharGuardRef.current = null;
            }
          }}
          onChange={(e) => {
            const guard = plusCharGuardRef.current;
            if (guard && e.target.value === guard.expectedText) {
              plusCharGuardRef.current = null;
              return;
            }
            plusCharGuardRef.current = null;
            setText(e.target.value);
            if (e.target.value !== "") hideSuggestion();
            setHighlightIndex(0);
            setSlashDismissed(false);
            setFileDismissed(false);
            // Typing closes the "+" menu — the keystroke belongs to the
            // textarea, and the menu must not swallow it (spec US4).
            setPlusOpen(false);
            if (!composingRef.current) autosize(e.target, e.target.closest(".app") as HTMLElement | null);
          }}
          onCompositionStart={() => {
            imeUndoWindowRef.current = false;
            recordUndo(taRef.current, textRef.current);
            composingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            composingRef.current = false;
            imeUndoWindowRef.current = true;
            nativeUndoPendingRef.current = true;
            window.setTimeout(() => {
              imeUndoWindowRef.current = false;
            }, 0);
            // One final resize now that the composition is committed.
            autosize(e.currentTarget, e.currentTarget.closest(".app") as HTMLElement | null);
          }}
          onPaste={(e) => {
            const cb = e.clipboardData;
            const pastedFiles = Array.from(cb.files);
            const pasted = pastedFiles.filter((f) => judgeImageFile(f).isImage);
            // A pasted file that is not an image is no longer a refused
            // attachment but a REFERENCE (031 FR-4/FR-15): the IDE side finds
            // where it lives, the browser only ever knew its name.
            const otherFiles = pastedFiles.filter((f) => !judgeImageFile(f).isImage);
            // A copied file / project-tree node still pastes as a reference
            // (015), but 018 US3 tightened the text flavour: only a whole
            // payload of one whitespace-free path counts. Multi-line markdown
            // pastes are text now — the default browser insertion runs.
            const plain = cb.getData("text/plain") ?? "";
            const entries = sweepFiles(cb);
            // A file item that names a REAL path (more than one segment) is a
            // project file the user copied — a reference, and a reference is
            // not a failure (015 / 016 / 018). A file item that carries only a
            // NAME is not a path (016): the plugin cannot attach it, so it
            // gets the notice instead (FR-15).
            const projectFiles = entries.filter(
              (entry) => !entry.isImage && (entry.fullPath ?? "").split("/").filter(Boolean).length > 1,
            );
            // The references, in the order the flavours are trusted: a file
            // item with a real path, then a file:// uri-list, then a whole
            // payload that is one path (015 / 016 / 018). A file item that
            // carries only a NAME is not one of them — it is a file the
            // plugin cannot take (016), and it gets the notice (FR-15).
            const uriRefs = parseUriList(cb.getData("text/uri-list") ?? "");
            const textRef = pathLikeTextRef(plain);
            const dropped: PathRef[] =
              projectFiles.length > 0
                ? projectFiles.map((entry) => ({ path: entry.fullPath!, dir: entry.isDirectory }))
                : uriRefs.length > 0
                  ? uriRefs
                  : textRef
                    ? [textRef]
                    : [];
            if (pasted.length > 0) {
              e.preventDefault();
              // The images go in; a file that is not an image rides along as
              // a reference instead of vanishing (031 FR-4/FR-15).
              void attachImages(pasted);
              if (otherFiles.length > 0) {
                void referenceByClipboard(otherFiles.map((f) => f.name));
              }
              return;
            }
            if (dropped.length > 0) {
              e.preventDefault();
              // A pasted file that names a project path is a REFERENCE, not a
              // failed attachment (015 / 016 / 018) — it must not be turned
              // into an error by the notice below.
              void resolveAndInsert(dropped);
              return;
            }
            if (otherFiles.length > 0) {
              // Neither an image nor a path the page can see: the IDE side
              // looks the name up on the system clipboard, and a name that is
              // not there is told to the user (031 FR-4/FR-15).
              e.preventDefault();
              void referenceByClipboard(otherFiles.map((f) => f.name));
              return;
            }
            // 044 FR-001: a large plain-text paste folds into a chip (the full
            // content stays in the paste map, restored at send). Shift+paste
            // (FR-006) and short pastes (US6) take the default insertion.
            if (plain && !shiftDownRef.current && shouldCollapse(plain)) {
              e.preventDefault();
              foldPastedText(plain);
            }
          }}
          onKeyDown={(e) => {
            plusTriggerPosRef.current = null;
            // Issue #34: the Composer owns Ctrl+Z only while its textarea has
            // focus. Native typing/paste undo stays with Chromium; controlled
            // writes (folded paste, IME commit, injected drafts) are restored
            // from undoStackRef. Everything else — including IDE undo when
            // focus is elsewhere — is left untouched.
            if (isComposerUndoShortcut(e)) {
              const entry = composingRef.current ? null : undoStackRef.current.pop();
              if (entry && entry.value !== textRef.current && e.cancelable) {
                e.preventDefault();
                e.stopPropagation();
                undoFlagRef.current = true;
                imeUndoWindowRef.current = false;
                nativeUndoPendingRef.current = false;
                setText(entry.value);
                textRef.current = entry.value;
                // Restore the paste payloads that belong to tokens present in
                // the restored draft (chips must still expand), while dropping
                // payloads for tokens that no longer exist.
                setPastes((prev) => {
                  const restored = new Map<number, PasteEntry>();
                  const ids = new Set<number>();
                  for (const match of entry.value.matchAll(/\[[^\]]*#(\d+)\s+\+\d+/g)) {
                    ids.add(Number(match[1]));
                  }
                  for (const id of ids) {
                    const entryPaste = removedPastesRef.current.get(id) ?? prev.get(id);
                    if (entryPaste) restored.set(id, entryPaste);
                  }
                  return restored;
                });
                setExpandedPaste(null);
                setPastePreview(null);
                setPlusOpen(false);
                setSlashDismissed(false);
                setFileDismissed(false);
                const ta = taRef.current;
                if (ta) {
                  const start = Math.min(entry.selectionStart, entry.value.length);
                  const end = Math.min(entry.selectionEnd, entry.value.length);
                  ta.setSelectionRange(start, end);
                }
                requestAnimationFrame(() => {
                  const el = taRef.current;
                  if (el) {
                    const start = Math.min(entry.selectionStart, entry.value.length);
                    const end = Math.min(entry.selectionEnd, entry.value.length);
                    el.setSelectionRange(start, end);
                    autosize(el, el.closest(".app") as HTMLElement | null);
                  }
                  undoFlagRef.current = false;
                });
                return;
              }
              if (!composingRef.current) undoStackRef.current.clear();
            }
            // The "+" menu answers the keyboard first — it is the topmost
            // layer. Everything about it lives HERE and nowhere else: a
            // document-level listener would see the same Enter (the textarea
            // handler preventDefaults it but does not stopPropagation) and
            // would run the item AND send the message (FR-8).
            if (activeMenu === "plus-skill" || activeMenu === "plus-command") {
              // The search field owns the caret while a submenu is open; the
              // arrows review the list inside it (FR-8).
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const n = plusSubmenuItems.length;
                if (n > 0) {
                  setPlusSubmenuHighlight((i) =>
                    Math.min(Math.max(i + (e.key === "ArrowDown" ? 1 : -1), 0), n - 1),
                  );
                }
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                const item = plusSubmenuItems[Math.min(plusSubmenuHighlight, plusSubmenuItems.length - 1)];
                if (item) runPlusSubmenuItem(item);
                return;
              }
              if (e.key === "Escape" || e.key === "ArrowLeft") {
                // Escape and ArrowLeft both leave the submenu — the plus
                // menu keeps its highlight and the caret goes back to the
                // input (closePlusSubmenu focuses it synchronously).
                e.preventDefault();
                closePlusSubmenu();
                return;
              }
            }
            if (activeMenu === "plus") {
              const items = plusHighlightItems;
              if (items.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setPlusHighlight((i) => Math.min(i + 1, items.length - 1));
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setPlusHighlight((i) => Math.max(i - 1, 0));
                  return;
                }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  const item = items[Math.min(plusHighlight, items.length - 1)];
                  if (!item) return;
                  // A submenu trigger opens its submenu instead of "running"
                  // — runPlusItem has no branch for the trigger kinds and
                  // used to swallow the Enter silently.
                  if (hasPlusSubmenu(item.kind)) {
                    openPlusSubmenu(item.kind === "skill-submenu" ? "skill" : "command");
                    return;
                  }
                  runPlusItem(item);
                  return;
                }
                if (e.key === "ArrowRight") {
                  const item = items[Math.min(plusHighlight, items.length - 1)];
                  if (item && hasPlusSubmenu(item.kind)) {
                    e.preventDefault();
                    openPlusSubmenu(item.kind === "skill-submenu" ? "skill" : "command");
                  }
                  return;
                }
              }
              if (e.key === "Escape") {
                // Close the topmost layer only — the text stays and the
                // caret stays in the textarea.
                e.preventDefault();
                setPlusOpen(false);
                setPlusHighlight(0);
                return;
              }
            }
            if (activeMenu === "at") {
              if (fileMatches.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setFileHighlight((i) => Math.min(i + 1, fileMatches.length - 1));
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setFileHighlight((i) => Math.max(i - 1, 0));
                  return;
                }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  insertFile(fileMatches[Math.min(fileHighlight, fileMatches.length - 1)]);
                  return;
                }
              }
              if (e.key === "Escape") {
                // Close the menu (empty or not) — the typed text stays.
                e.preventDefault();
                setFileDismissed(true);
                return;
              }
            }
            if (activeMenu === "slash") {
              if (slashMatches.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHighlightIndex((i) => Math.min(i + 1, slashMatches.length - 1));
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHighlightIndex((i) => Math.max(i - 1, 0));
                  return;
                }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  applySlashCommand(slashMatches[highlightIndex]);
                  return;
                }
              }
              if (e.key === "Escape") {
                // Close the menu only — the typed text stays.
                e.preventDefault();
                setSlashDismissed(true);
                return;
              }
            }
            // Typing `+` at a line start / after whitespace opens the plus
            // menu, mirroring `/`. Placed after the menu key handlers so an
            // already-open menu still owns its keys; plusActive keeps a `+`
            // typed into an open plus menu literal (and closes it via
            // onChange).
            const plusTrigger = resolvePlusTrigger({
              text,
              selectionStart: e.currentTarget.selectionStart ?? text.length,
              selectionEnd: e.currentTarget.selectionEnd ?? text.length,
              // A real IME on Shift+= does not always report `key === "+"`;
              // accept the `=` + Shift pairing too. Composition is still
              // excluded here — a mid-composition keystroke must not open the
              // menu.
              key: e.key === "+" || (e.key === "=" && e.shiftKey) ? "+" : e.key,
              composing: composingRef.current || e.nativeEvent.isComposing,
              ctrlKey: e.ctrlKey,
              metaKey: e.metaKey,
              altKey: e.altKey,
              repeat: e.repeat,
              plusActive,
            });
            if (plusTrigger && !plusActive) {
              e.preventDefault();
              // The `+` stays visible in the draft until a menu item runs;
              // cancel / outside click leaves it for the user to edit.
              const base = plusTrigger.text;
              const caret = plusTrigger.caret;
              const withPlus = base.slice(0, caret) + "+" + base.slice(caret);
              plusTriggerPosRef.current = caret;
              if (withPlus !== textRef.current) {
                pendingCaretRef.current = caret + 1;
                applyText(withPlus);
              }
              plusCharGuardRef.current = {
                caret: caret + 1,
                expectedText: withPlus,
              };
              openPlusMenu();
              return;
            }
            // One Backspace at a pill's right edge removes the whole token
            // (018 US1, separator space included). Skipped while the @ menu
            // is open: the trailing token is then a query being typed, which
            // must edit character-wise.
            if (e.key === "Backspace" && activeMenu === "none") {
              const ta = taRef.current;
              if (ta && ta.selectionStart === ta.selectionEnd) {
                const span = tokenBackspaceAt(tokens, text, ta.selectionStart);
                if (span) {
                  e.preventDefault();
                  applyText(removeRange(text, span.start, span.end));
                  requestAnimationFrame(() => {
                    const el = taRef.current;
                    if (el) {
                      el.focus();
                      el.setSelectionRange(span.start, span.start);
                    }
                  });
                  return;
                }
              }
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              doSend();
            }
            if (editing && e.key === "Escape") {
              // Esc leaves edit mode without touching the transcript. The
              // menus above consume Escape first: closing a menu is the
              // smaller, more expected action.
              e.preventDefault();
              cancelEdit();
            }
            // Issue #42: suggestion Tab/Esc sit BELOW every menu branch so
            // @ / / / + completion keeps the key. Without a suggestion, Tab
            // is untouched and keeps the browser's focus cycle.
            if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
              const current = usePiStore.getState().composerSuggestion;
              if (current && textRef.current === "" && activeMenu === "none") {
                e.preventDefault();
                applyText(current.text);
                hideSuggestion();
                return;
              }
            }
            if (e.key === "Escape" && usePiStore.getState().composerSuggestion) {
              e.preventDefault();
              hideSuggestion();
              return;
            }
          }}
        />
        </div>
        <div
          className="composer-controls"
          data-testid="composer-controls"
          data-density={density}
          ref={controlsRef}
        >
          <div className="tools-left">
            <PlusMenu
              open={plusOpen}
              onOpenChange={(open) => {
                // The layer owns the visibility; the button only asks for it.
                if (open) openPlusMenu();
                else {
                  setPlusOpen(false);
                  setPlusHighlight(0);
                  // The submenu belongs to the open menu — closing the menu
                  // closes it with one closer (FR-2).
                  setPlusSubmenu("none");
                  setPlusSearch("");
                  setPlusSubmenuHighlight(-1);
                }
              }}
              items={plusEntries}
              highlight={plusHighlight}
              onHighlightChange={setPlusHighlight}
              onSelect={runPlusItem}
              onOpenSubmenu={openPlusSubmenu}
            >
              {/* The open submenu — its own popover with a search field (FR-2). */}
              {plusOpen && plusSubmenu !== "none" ? (
                <PlusSubmenu
                  kind={plusSubmenu}
                  title={t(plusSubmenu === "skill" ? "plus.section.skill" : "plus.section.command")}
                  items={plusSubmenuItems}
                  query={plusSearch}
                  onQueryChange={setPlusSearch}
                  highlight={plusSubmenuHighlight}
                  onHighlightChange={setPlusSubmenuHighlight}
                  onSelect={runPlusSubmenuItem}
                  onClose={() => closePlusSubmenu()}
                  notice={plusSubmenu === "skill" ? plusSubmenuNotice : plusCommandNotice}
                  noticeCopy={plusNoticeCopy(
                    t,
                    t(plusSubmenu === "skill" ? "plus.state.noSkills" : "plus.state.noCommands"),
                  )}
                  noMatchText={t("plus.search.noMatch")}
                />
              ) : null}
            </PlusMenu>
            {/* The hover card of the highlighted submenu entry (FR-6). */}
            <HoverInfoCard info={hoverInfo} anchorSelector={hoverAnchorSelector} />
            <span className="divider" aria-hidden="true" />
            <ModelPicker />
            <ThinkingPicker />
            <OptionsPopover />
          </div>
          <div className="spacer" />
          <div className="tools-right">
            {isStreaming ? (
              <button
                type="button"
                className="icon-btn icon-btn-danger"
                data-testid="abort-btn"
                aria-label={t("composer.stopAria")}
                {...tip(t("composer.stop"))}
                onClick={() => void abort()}
              >
                <Icon name="stop" />
              </button>
            ) : null}
            <button
              className="btn btn-tool btn-ghost"
              data-testid="compact-btn"
              onClick={() => void compact()}
              disabled={isStreaming}
              {...tip(t("composer.compact"))}
            >
              <Icon name="compact" className="ic-sm" />
              <span className="btn-lbl">{t("composer.compactLabel")}</span>
            </button>
            {SHOW_COMPOSER_FORK ? (
              <button
                className="btn btn-tool btn-ghost"
                data-testid="fork-btn"
                onClick={() => void forkSession()}
                disabled={isStreaming}
                {...tip(t("composer.forkTitle"))}
              >
                <Icon name="fork" className="ic-sm" />
                <span className="btn-lbl">{t("composer.forkLabel")}</span>
              </button>
            ) : null}
            <SendButton
              mode={mode}
              setMode={(m: SendMode) => setMode(m)}
              onMain={doSend}
              disabled={(!text.trim() && images.length === 0) || pendingSwitch != null}
              isStreaming={isStreaming}
              blockedHint={pendingSwitch != null ? t("session.switching") : undefined}
            />
          </div>
        </div>
      </div>
      </div>
      {dropActive ? (
        <div className="composer-drop" data-testid="composer-drop">
          <Icon name="file" className="ic-sm" />
          <span>{t("composer.dropHint")}</span>
        </div>
      ) : null}
    </div>
  );
}
