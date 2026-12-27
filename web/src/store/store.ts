import { create } from "zustand";
import type {
  AppTheme,
  Bridge,
  PathCapabilities,
  ProbeResult,
  RevealResult,
  ThemePreference,
} from "../bridge/types";
import type { FontEventData } from "../bridge/types";
import {
  DEFAULT_CHAT_WIDTH,
  DEFAULT_FONT_SIZE,
  fontSizeVariables,
  isChatWidthPreference,
  isFontSizePreference,
  resolveChatWidthMax,
  type ChatWidthPreference,
  type FontSizePreference,
} from "../lib/fontSizeWidth";
import { rpc } from "../bridge/types";
import { getBridge } from "../bridge";
import { displaySkillText, parseSkillBlock } from "../lib/skillDisplay";
import type { BuiltinAction } from "../lib/builtinCommands";
import {
  clipTitleInput,
  deriveSessionTitle,
  sanitizeLlmTitle,
  validateSessionTitle,
} from "../lib/sessionTitle";
import {
  manageApi,
  type AuthLoginEventData,
  type AuthLoginEvent,
  type AuthLoginPrompt,
  type EnvDetectResult,
  type SkillInfo,
} from "../manage";
import { FLASH_CLASS, prefersReducedMotion } from "../lib/scrollToItem";
import { localSuggestion, type SuggestionContext } from "../lib/composerSuggestions";
import { buildStatusSnapshot } from "./statusSnapshot";

/**
 * Panel-side mirror of one pi OAuth login. `events` is capped: providers emit
 * a handful (auth_url → progress), but a chatty one must not grow unbounded.
 */
export interface AuthLoginState {
  phase: "idle" | "running" | "done";
  provider: string | null;
  events: AuthLoginEvent[];
  browserOpened: boolean;
  prompt: { id: number; p: AuthLoginPrompt } | null;
  done: { ok: boolean; cancelled?: boolean; error?: string } | null;
}

const AUTH_LOGIN_EVENT_CAP = 10;
import {
  applyEvent,
  approvalFromEvent,
  emptyItem,
  formatTokens,
  itemToMarkdownSource,
  itemsFromMessages,
  parseSubagentAsyncWidget,
  quoteMarkdownSource,
  subagentRunsFromEvent,
  subagentRunsFromMessages,
  SUBAGENT_ASYNC_WIDGET_KEY,
  toClipboardMatches,
  toPickedFiles,
  toContextBlocks,
  upsertExtensionStatus,
  type AsyncStatusSnapshot,
  type ChatItem,
  type ClipboardMatch,
  type CommandInfo,
  type ContextBlock,
  type ConfirmRequest,
  type ExtensionStatus,
  type ModelInfo,
  type PendingApproval,
  type PickedFile,
  type PiNotice,
  type QueueImage,
  type QueueMode,
  type QueueState,
  type QueueStateEvent,
  type SubagentRun,
  type SessionStats,
} from "./types";
import {
  beginLoad,
  emptySources,
  errorText,
  failedForAutoRetry,
  maskSecrets,
  rejectLoad,
  resolveLoad,
  truncate,
  type SourceId,
  type Sources,
} from "./sources";
import { hitsFromItems, type SearchHit } from "../lib/search";
import { requestRepaint } from "../lib/repaint";
import { perfMark } from "../lib/perf";
import { withTimeout } from "../lib/timeout";
import { copyText } from "../lib/clipboard";
import { i18n, initI18n, isRegistered } from "../i18n";
import type { ReadingPreviewPayload } from "../lib/readingPreview";

/** Shorthand for store-side (non-React) copy; English falls out of the base bundle. */
const t = i18n.t.bind(i18n);

/**
 * 021 D1: the single "a session switch is in flight" fact. The placeholder,
 * the send gate, the row highlight and the double-click guards all read this
 * one object instead of keeping their own booleans in sync.
 */
export interface PendingSwitch {
  kind: "new" | "history";
  /** Target session file for `kind: "history"`. */
  file?: string;
  /** `performance.now()` at the click — drives `switch.*` marks and the
   *  "still switching" copy after 10s. */
  startedAt: number;
}

/**
 * 024: a transient notice on the session list. Chat-side error items are
 * invisible while the sessions tab is open (the 026 lesson), so copy/fork
 * feedback gets this small banner instead of the transcript.
 */
export interface SessionsNotice {
  text: string;
  kind: "info" | "error";
}

/** 021 D8 / T308: after this long the copy softens; nothing rolls back — a
 *  slow pi is not a failed one. */
export const SWITCH_LONG_MS = 10_000;

/**
 * 026: the switch flow bounds every pi round-trip locally (spec plan §0) — the
 * bridge's 360s default stays for installs; a switch that outlives these is a
 * failure with a retry, never an infinite placeholder. abort is 3s so the
 * sequential worst case (abort + switch) stays inside the 8s US1 budget.
 */
export const SWITCH_RPC_TIMEOUT_MS = 5_000;
export const SWITCH_ABORT_TIMEOUT_MS = 3_000;
export const SWITCH_READ_TIMEOUT_MS = 3_000;

/**
 * 030: at most one `switch_session` on the wire.
 *
 * The list disables its rows while a switch is pending (021 T309), but the other
 * entry points do not — a search hit, a fork's "go to", a message link — and a
 * stuttering IDE can also deliver two taps before React repaints the disabled
 * state. Every one of those taps used to call pi for real, and pi answers in
 * strict arrival order: measured on a real machine, seven overlapping taps
 * queued seven commands, and `switch.failed reason=timeout` at 5012ms was the
 * *last* one burning its deadline behind the other six — while the switch it was
 * waiting for would have succeeded.
 *
 * Only the newest target is ever displayed (the seq check drops the rest), so
 * the extra queue entries are pure waste. This gate runs one switch and keeps
 * just the last target asked for meanwhile; the runner relays there when it
 * finishes. N taps now cost at most 2 RPCs, not N.
 *
 * Module-level rather than inside the store closure: both fields describe the
 * *in-flight* attempt, which a store reset cannot resurrect or cancel.
 */
type QueuedSwitch = { file: string; settle: (ok: boolean) => void };

let switchBusy = false;
let switchQueued: QueuedSwitch | null = null;

/**
 * D2 (FR-011): the subagent-async widget feed merges through a trailing timer
 * of this length — pi-subagents events burst (extension-api.md:151), so the
 * latest frame wins when the timer fires.
 */
export const SUBAGENT_FLUSH_MS = 250;

/**
 * Module-level on purpose (same reasoning as the switch gate above): a store
 * reset must not resurrect an armed timer, and a pending frame belonging to
 * the session we just left must not flush into the new one.
 */
let subagentFlushTimer: ReturnType<typeof setTimeout> | undefined;
/** undefined = nothing pending; null = an explicit clear frame; snapshot = apply it. */
let subagentPending: { apply: AsyncStatusSnapshot | null } | undefined;

/** Tests only: drops the armed flush timer and any pending frame. */
export function resetSubagentThrottle(): void {
  if (subagentFlushTimer !== undefined) {
    clearTimeout(subagentFlushTimer);
    subagentFlushTimer = undefined;
  }
  subagentPending = undefined;
}

/**
 * 030: clears the relay gate. A store reset wipes state but not this, and a test
 * that parks a switch on a never-resolving gate would otherwise leave `busy`
 * set for every test after it — every later `switchSession` would return early.
 * A queued tap is settled with `false` so its caller never hangs on a switch
 * that will not happen.
 */
export function resetSwitchGate(): void {
  switchBusy = false;
  switchQueued?.settle(false);
  switchQueued = null;
}

/**
 * 026 FR-007: the `reason=` value for `switch.failed`. `withTimeout` rejections
 * carry "<label> timeout"; the abort hop is named so its signature is distinct
 * from a hung `switch_session` (the real-machine attribution question spec §0
 * leaves open).
 */
function switchFailReason(e: unknown): "timeout" | "rpc" | "abort_timeout" {
  const msg = (e as Error | undefined)?.message ?? "";
  if (msg.includes("abort timeout")) return "abort_timeout";
  if (msg.includes("timeout")) return "timeout";
  return "rpc";
}

export function isSwitchLong(startedAt: number, now: number): boolean {
  return now - startedAt >= SWITCH_LONG_MS;
}

/**
 * Prefix reserved for commands registered by the plugin's own pi extensions
 * (approval, model reload). They are plumbing, not user-facing slash commands.
 */
const INTERNAL_COMMAND_PREFIX = "pi-agent-";

export type SendMode = "immediate" | "steer" | "followUp";

/**
 * Issue #39: send mode exists ONLY for streaming sends. Idle sends are always
 * direct prompts. `immediate` interrupts the run before sending; `steer`
 * (the default) and `followUp` enqueue into the running session.
 */
export const DEFAULT_SEND_MODE: SendMode = "steer";

export function isSendMode(value: unknown): value is SendMode {
  return value === "immediate" || value === "steer" || value === "followUp";
}

const SEND_MODE_STORAGE_KEY = "pi-agent.send-mode";

function readLocalSendMode(): SendMode {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(SEND_MODE_STORAGE_KEY);
    return isSendMode(raw) ? raw : DEFAULT_SEND_MODE;
  } catch {
    return DEFAULT_SEND_MODE;
  }
}

function writeLocalSendMode(mode: SendMode) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(SEND_MODE_STORAGE_KEY, mode);
  } catch {
    // Non-fatal: PiUserPrefs is authoritative inside the IDE.
  }
}

/** Issue #39: wait for pi to settle after abort before sending the new prompt. */
const IMMEDIATE_IDLE_TIMEOUT_MS = 15_000;
let immediateSeq = 0;
export type Tab = "chat" | "sessions" | "manage";

/**
 * How the composer should consume a pending prompt:
 *  - replace: overwrite the draft (IDE "Explain with Pi" and friends)
 *  - quote:   append it after the draft, never overwriting typing (FR-006)
 *  - edit:    overwrite and switch the composer into edit-and-resend mode
 *  - restore: queue take-back (spec 005 US3) — verbatim text, never a
 *             blockquote: the user is getting their own draft back
 */
export type PromptMode = "replace" | "quote" | "edit" | "restore";

/**
 * A file/directory reference waiting to become a composer chip (spec 015):
 * `path` is project-relative when the IDE could compute it, absolute otherwise
 * (desktop drags land outside the project too). pi resolves `@path` refs at
 * send time, so only the path travels — no listings, no file contents.
 */
export interface PendingRef {
  path: string;
  dir: boolean;
}

/** Normalizes the `files` payload of an `ide` event into pending refs. */
function toPendingRefs(files: unknown): PendingRef[] {
  if (!Array.isArray(files)) return [];
  const out: PendingRef[] = [];
  for (const f of files) {
    const o = (f ?? {}) as { path?: unknown; dir?: unknown };
    if (typeof o.path === "string" && o.path.length > 0) {
      out.push({ path: o.path, dir: o.dir === true });
    }
  }
  return out;
}

/**
 * The failure text of a skill load, shaped like every other error the UI
 * shows: masked (a credential must never ride along) and cut to the length a
 * menu can display. A missing reason still says something — a silent failure
 * is the bug this whole feature exists to avoid.
 */
function skillErrorText(error: unknown): string {
  const text = errorText(error).trim();
  // errorText() stringifies whatever it does not recognise, so a missing
  // reason arrives as the literal "undefined" — that must never reach the
  // menu's detail line. Plain English on purpose: the skill path keeps its
  // status local, and the feature's key list (FR-12) has no key for it.
  const reason = text.length > 0 && text !== "undefined" ? text : "the skill list could not be loaded";
  return truncate(maskSecrets(reason));
}

export interface PendingPrompt {
  text: string;
  id: number;
  mode: PromptMode;
  /** Images to drop into the composer chips (queue restore). */
  images?: Array<{ data: string; mimeType: string }>;
  /** File/directory references to drop into the composer chips (spec 015). */
  refs?: PendingRef[];
}

/** The user message an edit-and-resend will branch from. */
export interface EditTarget {
  entryId: string;
  /** Original text, kept so cancelling can restore without another RPC. */
  text: string;
}

// ---------------------------------------------------------------------------
// Branch point resolution (spec 007 US1)
// ---------------------------------------------------------------------------
//
// Measured against pi 1.5.0 (specs/007-message-fork/fork-semantics.json):
// `fork {entryId}` branches *before* that user entry, and `get_fork_messages`
// lists user entries only. So a reply that is followed by another question
// branches at the *next* question, and the last reply — which has no successor
// — is duplicated with `clone`.

export type BranchTarget = { kind: "entry"; index: number } | { kind: "clone" };

/**
 * 023 D3 — the last pi reply of the round that `index` belongs to.
 *
 * `fork {entryId}` only cuts at user entries, so every reply inside one round
 * lands on the same branch point. Normalising the click to the round's end
 * gives the UI one entry point and makes "triggered from the middle" behave
 * exactly like "triggered from the end" — no half-round session can be created
 * even if a future entry point forgets the `isRoundEnd` guard.
 *
 * Returns -1 when `index` is not an assistant item (caller reports
 * `error.fork.notReply`, as before).
 */
export function roundEndIndex(items: ChatItem[], index: number): number {
  if (index < 0 || index >= items.length) return -1;
  if (items[index].role !== "assistant") return -1;
  let end = index;
  for (let i = index + 1; i < items.length; i++) {
    if (items[i].role === "user") break;
    if (items[i].role === "assistant") end = i;
  }
  return end;
}

/** How many user messages sit at or above `index` in the transcript. */
export function userCountUpTo(items: ChatItem[], index: number): number {
  let count = 0;
  for (let i = 0; i <= index && i < items.length; i++) {
    if (items[i].role === "user") count++;
  }
  return count;
}

/**
 * Which forkable entry a Fork on this reply should branch at.
 *
 * @param userCount     user messages up to and including the target reply
 * @param forkableCount user entries pi reports for this session
 */
export function branchTargetFor(userCount: number, forkableCount: number): BranchTarget {
  if (userCount < 0 || forkableCount <= 0) return { kind: "clone" };
  return userCount < forkableCount ? { kind: "entry", index: userCount } : { kind: "clone" };
}

// Dev / Vite fallback. Inside the IDE the preference is persisted through
// PiUserPrefs (config.getPrefs), because the loopback port — and therefore
// the origin holding localStorage — changes between IDE sessions.
const THEME_STORAGE_KEY = "pi-agent.theme-preference";

function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

function isAppTheme(value: unknown): value is AppTheme {
  return value === "light" || value === "dark";
}

export function resolveTheme(preference: ThemePreference, ideTheme: AppTheme): AppTheme {
  return preference === "system" ? ideTheme : preference;
}

function readLocalThemePreference(): ThemePreference {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(THEME_STORAGE_KEY);
    if (isThemePreference(raw)) return raw;
  } catch {
    // Storage can be unavailable (privacy settings); default is fine.
  }
  return "system";
}

function writeLocalThemePreference(preference: ThemePreference) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(THEME_STORAGE_KEY, preference);
    }
  } catch {
    // Non-fatal: the IDE preference is the authoritative store.
  }
}

// Issue #37: same two-layer scheme as theme/language. Inside the IDE,
// PiUserPrefs wins; the localStorage copy covers standalone/mock runs.
const FONT_SIZE_STORAGE_KEY = "pi-agent.font-size-preference";
const CHAT_WIDTH_STORAGE_KEY = "pi-agent.chat-width-preference";

function readLocalFontSizePreference(): FontSizePreference {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    return isFontSizePreference(raw) ? raw : DEFAULT_FONT_SIZE;
  } catch {
    return DEFAULT_FONT_SIZE;
  }
}

function writeLocalFontSizePreference(preference: FontSizePreference) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(FONT_SIZE_STORAGE_KEY, preference);
  } catch {
    // Non-fatal: the IDE preference is the authoritative store.
  }
}

function readLocalChatWidthPreference(): ChatWidthPreference {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(CHAT_WIDTH_STORAGE_KEY);
    return isChatWidthPreference(raw) ? raw : DEFAULT_CHAT_WIDTH;
  } catch {
    return DEFAULT_CHAT_WIDTH;
  }
}

function writeLocalChatWidthPreference(preference: ChatWidthPreference) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, preference);
  } catch {
    // Non-fatal: the IDE preference is the authoritative store.
  }
}

const initialFontSizePreference = readLocalFontSizePreference();
const initialChatWidthPreference = readLocalChatWidthPreference();

function applyDocumentFont(
  preference: FontSizePreference,
  sizes: Partial<FontEventData>,
) {
  if (typeof document === "undefined") return;
  const vars = fontSizeVariables(preference, sizes);
  const root = document.documentElement;
  root.style.setProperty("--fs-ui", vars["--fs-ui"]);
  root.style.setProperty("--fs-editor", vars["--fs-editor"]);
}

function applyDocumentChatWidth(preference: ChatWidthPreference) {
  if (typeof document === "undefined") return;
  document.documentElement.style.setProperty("--content-max", resolveChatWidthMax(preference));
}

if (typeof document !== "undefined") {
  applyDocumentFont(initialFontSizePreference, {});
  applyDocumentChatWidth(initialChatWidthPreference);
}
applyDocumentChatWidth(initialChatWidthPreference);

// Language preference (spec 008): same two-layer scheme as the theme. Inside
// the IDE the PiUserPrefs value wins; the localStorage copy only matters in
// standalone/mock runs where the loopback port changes between sessions.
const LANGUAGE_STORAGE_KEY = "pi-agent.language-preference";

function readLocalLanguagePreference(): string | null {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return typeof raw === "string" && (raw === "system" || isRegistered(raw)) ? raw : null;
  } catch {
    return null;
  }
}

function writeLocalLanguagePreference(pref: string) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, pref);
    }
  } catch {
    // Non-fatal: the IDE preference is the authoritative store.
  }
}

// 051: the stale-model fallback the user dismissed. A banner the user closed
// must not re-surface on every pi restart that reports the *same* fallback —
// that is the "常驻 / 每次都弹" the user complained about. Keyed to the notice
// (provider + model) so a genuinely different fallback still surfaces. Kept in
// localStorage (not PiUserPrefs) because it is browser-local UI state, like the
// theme fallback above: the authoritative notice comes from the pi-state event.
const DISMISSED_NOTICE_STORAGE_KEY = "pi-agent.stale-model-notice-dismissed";

function readDismissedNotice(): PiNotice | null {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(DISMISSED_NOTICE_STORAGE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as { provider?: unknown; model?: unknown };
    if (typeof o?.provider === "string" && typeof o?.model === "string") {
      return { kind: "staleModel", provider: o.provider, model: o.model };
    }
  } catch {
    // A corrupt record is just "not dismissed"; the banner shows again.
  }
  return null;
}

function writeDismissedNotice(notice: PiNotice | null) {
  try {
    if (typeof localStorage === "undefined") return;
    if (notice) localStorage.setItem(DISMISSED_NOTICE_STORAGE_KEY, JSON.stringify(notice));
    else localStorage.removeItem(DISMISSED_NOTICE_STORAGE_KEY);
  } catch {
    // Non-fatal: an in-memory dismissal still covers this browser session.
  }
}

function applyDocumentTheme(theme: AppTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.setProperty("color-scheme", theme);
}

const initialPreference = readLocalThemePreference();
const initialTheme: AppTheme = resolveTheme(initialPreference, "light");
applyDocumentTheme(initialTheme);

export interface SessionInfo {
  file: string;
  id: string;
  timestamp: string;
  name: string;
  preview: string;
  modifiedAt: number;
  messageCount?: number;
}

// -- Full-session search (spec 006 US3) --------------------------------------

export interface SessionSearchHit {
  role: string;
  snippet: string;
  /** Ordinal of this hit within the session (the jump target, US3). */
  hitIndex: number;
}

export interface SessionSearchMatch {
  file: string;
  id: string;
  name: string;
  modifiedAt: number;
  hitCount: number;
  hits: SessionSearchHit[];
}

export interface SessionSearchResponse {
  results: SessionSearchMatch[];
  scanned: number;
  truncated: boolean;
}

interface PiStore {
  ready: boolean;
  bridgeKind: "jcef" | "mock" | "connecting";
  /** Resolved theme currently applied to the document. */
  theme: AppTheme;
  /** "system" follows the IDE; "light"/"dark" are explicit user overrides. */
  themePreference: ThemePreference;
  /** Issue #37: "small" / "medium" / "large" / "ide". */
  fontSizePreference: FontSizePreference;
  /** Issue #37: "medium" / "narrow" / "wide". */
  chatWidthPreference: ChatWidthPreference;
  /** Last theme reported by the IDE (light/dark). */
  ideTheme: AppTheme;
  /** Last IDE logical editor/UI font sizes received via env or a font event. */
  fontSizes: Partial<FontEventData>;
  tab: Tab;

  piStatus: "notStarted" | "starting" | "running" | "exited";
  /** The version of the pi process the plugin is running. */
  piVersion: string;
  /**
   * The version of pi installed on the machine right now.
   *
   * Differs from [piVersion] when the user upgraded pi outside the IDE — the
   * running process keeps the old code until it is restarted (issue #6).
   */
  piDiskVersion: string;
  exitMessage: string;
  exitStderr: string;
  /**
   * 051: 插件替用户改了启动参数时的告知（provider 没了 → 改用默认模型）。
   * null 表示没什么要说的。
   */
  piNotice: PiNotice | null;
  /**
   * 051: the [piNotice] the user dismissed, if any. The banner is visible
   * while there is a notice that is not the dismissed one. Keying the dismiss
   * to the notice (not a bare flag) is what makes it a *temporary* notice that
   * still survives a pi restart reporting the same fallback — the provider is
   * still gone, so re-surfacing the identical notice would be the
   * "常驻 / 每次都弹" the user complained about — while a genuinely different
   * fallback (a different provider fell back) still surfaces.
   */
  dismissedNotice: PiNotice | null;
  /** Clears the stale-model banner for the current notice (051 dismiss). */
  dismissPiNotice(): void;
  /**
   * 051: after a stale-model fallback, make the session's model reflect the
   * default pi actually started on (instead of a silent override that only
   * the process knows about).
   */
  reconcileFallbackModel(): Promise<void>;

  items: ChatItem[];
  isStreaming: boolean;
  aborted: boolean;
  /** 021: non-null from the click until the target session's content is on
   *  screen (or the switch failed and rolled back). */
  pendingSwitch: PendingSwitch | null;
  /** 026 FR-005: the session file a failed switch was aiming at, so the
   *  retry bar can re-fire it without the user re-finding the row. Cleared on
   *  any successful switch/new session and by the bar's dismiss button. */
  retrySwitch: string | null;
  /** 024: transient copy/fork feedback on the session list (auto-clears). */
  sessionsNotice: SessionsNotice | null;
  /** 024 FR-007: the row a list-level fork is running for (single-flight). */
  forkingFile: string | null;
  retryInfo: { attempt: number; maxAttempts: number; delayMs: number; errorMessage: string } | null;
  /**
   * Mirror of pi's queue (spec 005), pushed as full snapshots by the Kotlin
   * queue service on the "queue" event. pi is the source of truth; the items
   * add ids and images that pi's wire format lacks.
   */
  queue: QueueState;
  /** The drift banner was dismissed; stays down until drift resets. */
  driftAck: boolean;
  /** Set when a session change would discard queued entries (FR-012). */
  queueDiscardConfirm: { count: number; kind: "new" | "switch"; file?: string } | null;
  /**
   * Live state of the browser-OAuth login (spec 014), fed by `auth` bridge
   * events. Survives tab switches (US4) until the next start or a reset.
   */
  authLogin: AuthLoginState;
  applyAuthEvent(data: AuthLoginEventData): void;
  resetAuthLogin(): void;
  /** Editor-initiated prompt ("ide" event) waiting for the Composer to pick up. */
  pendingPrompt: PendingPrompt | null;
  /**
   * Removable context blocks (Issue #40) collected from the terminal / run
   * console and the Problems view. Never auto-sent, never overwrite the draft;
   * the Composer attaches them to a message at send time.
   */
  contextBlocks: ContextBlock[];
  /** Appends IDE-pushed context blocks (no draft overwrite, no auto-send). */
  addContextBlocks(blocks: ContextBlock[]): void;
  /** Removes one context block by id. */
  removeContextBlock(id: string): void;
  /** Clears all context blocks (session switch / send success). */
  clearContextBlocks(): void;
  /**
   * spec 016 兜底：页面没收到 HTML5 drop 时由 IDE 主动推送引用（ide 事件带
   * fromDrop）。记下时间，Composer 在随后的一次 drop 里据此跳过 DataTransfer
   * 兜底，避免同一批文件插出两个 chip。
   */
  lastIdeDropAt: number;
  /**
   * Edit-and-resend target while the composer owns it. Null when idle; the
   * action matrix hides regenerate/edit whenever this is set (FR-010).
   */
  editing: EditTarget | null;

  /**
   * The one confirmation dialog the App renders (spec 007 US3). Every entry
   * point that switches away from or destroys the current view goes through
   * here instead of `window.confirm`.
   */
  confirm: ConfirmRequest | null;
  askConfirm(request: ConfirmRequest): void;
  closeConfirm(): void;
  /**
   * Bumped whenever a branch invalidates the composer's *local* state (draft
   * images live in Composer state, not the store). The Composer clears itself
   * on change (007 FR-013).
   */
  composerResetSeq: number;
  /**
   * Issue #42: one inline follow-up suggestion for the empty composer.
   * `seq` ties an async model replacement to the trigger that produced it,
   * so a late answer can never overwrite a newer state or a user draft.
   */
  composerSuggestion: { text: string; source: "local" | "model"; seq: number } | null;
  hideSuggestion(): void;

  // -- session outline & search (spec 006) -----------------------------------

  /** The user-message outline popover (US1). Hidden for empty sessions. */
  outlineOpen: boolean;
  toggleOutline(open?: boolean): void;

  // -- built-in slash commands (0.5.12 first pass) ----------------------------

  /**
   * One-shot signal telling a picker popover to open (slash `/model`
   * `/thinking`). nonce bumps per request so two identical requests in a row
   * still retrigger; pickers react to the nonce, not object identity.
   */
  pickerSignal: { target: "model" | "thinking"; nonce: number } | null;
  /**
   * Executes a pi TUI built-in slash command on the plugin surface it maps to
   * (see lib/builtinCommands.ts). Built-ins never go through the prompt path:
   * the RPC layer would feed "/model" verbatim to the LLM.
   */
  runBuiltinCommand(action: BuiltinAction): void;
  /**
   * Consumed by the picker that opened for the signal: must be cleared on use,
   * or a Composer remount (tab round-trip) re-fires the stale signal and the
   * picker pops open on its own — found on the PyCharm real machine.
   */
  clearPickerSignal(): void;

  // -- status panel (specs/20261128-092912-status-panel) -----------------------

  /**
   * The status panel popover (FR-001). Mutually exclusive with the outline and
   * the search bar (U2: opening any of the three closes the status panel and
   * vice versa — the outline/search pair itself keeps coexisting). NOT reset
   * by session switches: run status and background jobs still mean something
   * across a switch, so a forced close would only lose the user's place.
   */
  statusPanelOpen: boolean;
  toggleStatusPanel(open?: boolean): void;
  /**
   * D6 (FR-004): a pending entry's click — switch to the chat tab, bring the
   * queue-head approval card into view and flash it. Only the head card
   * exists (pi asks one question at a time); with nothing pending this still
   * performs the tab switch so the click never dead-ends.
   */
  goToApproval(): Promise<void>;

  // -- language (spec 008) ----------------------------------------------------

  /** Effective UI language (a registered code), resolved at init (FR-004). */
  language: string;
  /** The user's choice: "system" follows the IDE, or a registered code. */
  languagePref: "system" | string;
  /** IDE locale as reported by `env` — the "system" input. */
  envLocale: string;
  /** Workspace (IDE project base) path as reported by `env`; empty when unknown.
   *  Used to render the status panel's output rows as project-relative paths. */
  projectPath: string;
  /** Applies the choice, persists it, and swaps the dictionary at runtime. */
  setLanguagePreference(pref: "system" | string): Promise<void>;

  /**
   * In-session search (US2). `hits` are derived from the transcript on demand
   * (pure `hitsFromItems`); the store owns query + current index so Enter /
   * Shift+Enter navigation survives re-renders and streaming updates.
   */
  search: { open: boolean; query: string; index: number };
  /** Set when a Sessions search result wants the composer search to open. */
  pendingSearchJump: { query: string; hitIndex: number } | null;
  openSearch(): void;
  closeSearch(): void;
  /**
   * Toolbar button semantics: opens the bar when it is closed and closes it
   * (clearing the query, like the × button) when it is already open. Ctrl/Cmd+F
   * keeps calling [openSearch] — it must focus an open bar, never close it.
   */
  toggleSearch(): void;
  setSearchQuery(query: string): void;
  /** Moves the current hit by `delta` with wrap-around; no-op without hits. */
  searchGo(delta: number): void;
  /** Directly selects a hit (Sessions-result landing, US3). */
  setSearchIndex(index: number): void;
  searchHits(): SearchHit[];
  /** Sessions result click: switch session, then land on this hit (US3). */
  requestSearchJump(query: string, hitIndex: number): void;
  clearSearchJump(): void;
  /**
   * Full-session body search (US3). Race-guarded: only the latest call's
   * response is stored, so a stale answer can never overwrite a newer one.
   */
  sessionSearch: SessionSearchResponse | null;
  searchAllSessions(query: string): Promise<void>;
  clearSessionSearch(): void;

  model?: ModelInfo;
  models: ModelInfo[];
  thinkingLevel: string;
  thinkingLevels: string[];
  commands: CommandInfo[];
  /** Project files for `@` completion; owned here so `sources.files` can describe them. */
  files: string[];
  stats?: SessionStats;
  sessionName?: string;
  sessionId?: string;
  sessions: SessionInfo[];
  /** The current session's title was set by hand — pi name events never
   *  overwrite it (012 T106). Cleared on switch/new session. */
  manualTitle: boolean;
  /** Auto-titling already ran for this session: exactly one attempt (T109). */
  autoTitled: boolean;
  /** B stage (LLM refinement) already attempted for this session: one call,
   *  fired after the first assistant reply; A's title stays on any failure. */
  llmTitled: boolean;
  /** Inline title editor (T107/T108) — one instance at a time. The value is
   *  the session FILE under edit; "current" is the live session when its
   *  file is not (yet) in the list; null means no editor is open. */
  editingSessionTitle: string | null;
  /**
   * First-run setup gate (012 US4, T121): the ONE place that knows whether pi
   * is missing. `state==="ready" && needsSetup` makes the tool window
   * exclusive (App renders only the guide); `state==="error"` never locks the
   * UI — the main view shows with a visible error and a retry instead.
   */
  setupGate: {
    needsSetup: boolean;
    state: "loading" | "ready" | "error";
    error?: string;
    env?: EnvDetectResult;
  };
  /** Post-install provider-config step (012 US5, T130): offered once after a
   *  successful install, skippable; the skip persists in prefs (Q8). */
  providerStep: "hidden" | "offered";
  /** Open image preview request (012 US7, T139): which block to show. */
  imagePreview: { itemId: number; blockIndex: number } | null;
  /** Rendered block / whole-message reading preview (Issue #38). */
  readingPreview: ReadingPreviewPayload | null;
  /** Composer-side preview request (018 US2): the images live in the
   *  composer's local state, so a click hands the modal the list itself. */
  composerPreview: { images: Array<{ src: string; label: string }>; index: number } | null;
  /** Manage sub-tab, persisted across ManageView mounts (0.5.4 real-machine
   *  UX: leaving Manage and returning no longer resets to MCP). */
  manageTab: "packages" | "skills" | "mcp" | "prompts" | "agents" | "auth" | "settings" | "diagnostics";

  /**
   * Per-data-source status (spec 003). "Empty" and "failed" must be
   * distinguishable everywhere, so every async read reports through here.
   */
  sources: Sources;
  /**
   * Single entry point for those reads: dedupes in-flight requests, records the
   * outcome, and hands the value back. Returns undefined on failure — the error
   * lives in `sources[id]`.
   */
  loadSource<T>(id: SourceId, fetcher: () => Promise<T>): Promise<T | undefined>;
  /** Re-runs the last fetcher registered for `id`; no-op when nothing was loaded yet. */
  retrySource(id: SourceId): Promise<void>;
  /** FR-005: one more chance for everything that failed (pi just became ready). */
  retryFailedSources(): void;
  /** Project files, re-read when the `@` menu opens on stale data (FR-006). */
  loadFiles(): Promise<void>;
  /**
   * Skills as `manage.skillsList` reports them — the "+" menu's skill
   * section. The type is the one the manage panel already uses
   * (`web/src/manage.ts`); no second skill shape exists.
   */
  skills: SkillInfo[];
  /**
   * Load state of the skill list.
   *
   * Local on purpose: the shared `sources` machine is keyed by `SourceId`,
   * and a new id there would force a new diagnostics label — a key the
   * feature's i18n list does not allow. The menu needs three states, not a
   * diagnostics row.
   */
  skillsStatus: "idle" | "loading" | "ready" | "failed";
  /** Why the last skill load failed — the menu shows it as a detail line. */
  skillsError?: string;
  /** The project base the server reported — the plus menu shortens project
  skill paths against it (FR-5). */
  skillsProjectBasePath?: string;
  /**
   * Reads the skill list. Called when the "+" menu opens and never before:
   * a project can carry hundreds of skills, and preloading them would slow
   * every startup down for a menu nobody opened yet.
   */
  loadSkills(): Promise<void>;

  /** Pending tool-approval dialogs forwarded by the pi-approve extension. */
  approvals: PendingApproval[];

  /**
   * D1 (FR-003): mirror of the pi process's extension setStatus entries.
   * Belongs to the pi PROCESS — cleared wholesale when piStatus leaves
   * running (exited / a new process starting); session switches inside one
   * process do not clear it (the panel only mirrors; whether entries change
   * is the extension's own setStatus business).
   */
  extensionStatuses: ExtensionStatus[];

  /**
   * D2 (FR-011): channel-A mirror of pi-subagents' async job view.
   * `seen` flips on ANY setWidget(subagent-async) frame — including the empty
   * registration frame — and survives session switches (installed-ness is a
   * machine-level fact). `snapshot` is the latest parsed snapshot (null =
   * installed, no jobs) and resets to null on session switch/new: a job
   * snapshot must never leak across sessions. Frames merge through a ~250ms
   * trailing timer (SUBAGENT_FLUSH_MS), snapshots replace wholesale.
   */
  subagentAsync: { seen: boolean; snapshot: AsyncStatusSnapshot | null; updatedAt: number };

  /**
   * FR-011 channel D: the sub-agent runs recovered from the transcript
   * (pi-subagents extension-api.md:157). Channel A only knows the jobs that
   * are live right now; this is what makes the panel show work that ran
   * before the plugin attached, or in an earlier turn of this session.
   * Resets on session switch — a run belongs to the session that spawned it.
   */
  subagentRuns: SubagentRun[];
  /** Approval policy of the bundled extension: "yolo" (default) or "ask". */
  approvalMode: "ask" | "yolo";
  /** pi-managed toggles; null until get_state / config.getPrefs answered. */
  autoCompaction: boolean | null;
  autoRetry: boolean | null;
  /** Streaming-only send mode (issue #39); "steer" by default, remembered across sessions. */
  sendMode: SendMode;
  /** Incremented on session/reconnect boundaries to cancel a waiting immediate send. */
  sessionEpoch: number;
  /**
   * Last failure of an options-menu switch. A switch that silently reverts
   * reads as a broken app, so the popover shows this next to it instead of
   * dropping the failure into the transcript.
   */
  settingsError: string | null;

  setTab(tab: Tab): void;
  setThemePreference(preference: ThemePreference): void;
  setFontSizePreference(preference: FontSizePreference): void;
  setChatWidthPreference(preference: ChatWidthPreference): void;
  setSendMode(mode: SendMode): void;
  /** Cancels any immediate send waiting for the previous run to settle. */
  cancelPendingImmediate(): void;
  init(): Promise<void>;
  send(text: string, mode: SendMode): Promise<void>;
  sendImages(text: string, images: Array<{ data: string; mimeType: string }>, mode: SendMode): Promise<void>;
  /** Resolves dropped/copied paths to project-relative references (spec 015). */
  resolveRefs(inputs: Array<{ path: string; dir: boolean }>): Promise<PendingRef[]>;
  /**
   * 044 FR-012: writes large paste text to a temp file (instance-scoped,
   * cleaned up when the tool-window instance closes) and returns an absolute
   * path to insert as an `@path` reference. ok=false carries the error; the
   * caller keeps the folded chip (nothing is lost).
   */
  savePasteToTempFile(text: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  /** 041 FR-002: opens a code-block snippet in a read-only in-memory IDE tab. */
  openSnippet(language: string, text: string): Promise<boolean>;
  /**
   * 044 FR-014: existence check for a batch of paths (session temp files can
   * be cleaned while a historical @path reference still mentions them).
   * Returns a map path → exists; unreachable transport maps everything to
   * true (fail-open: a broken checker must not block sending).
   */
  checkTempRefs(paths: string[]): Promise<Record<string, boolean>>;
  /**
   * Takes the paths of the file/folder drag that just entered the panel from
   * the IDE side (spec 016) — the only place the real absolute paths exist.
   * Empty when the drag carried no files or the bridge is too old.
   */
  takeDroppedRefs(): Promise<PendingRef[]>;
  /**
   * Opens the IDE's own file chooser and reports what the user picked.
   *
   * The webview's file input cannot be used here: Chromium does not give
   * the renderer the path of a picked file, and a file *reference* needs
   * that path. So the chooser runs on the IDE side.
   */
  pickFiles(): Promise<PickedFile[]>;
  /**
   * Matches the names of pasted files against the system clipboard.
   *
   * The webview never sees the path of a pasted file (Chromium hides it),
   * so a pasted file that is not an image can only become a reference when
   * the IDE side looks the path up. Empty when the clipboard holds no such
   * file — the composer tells the user which file could not be placed.
   */
  takeClipboardFiles(names: string[]): Promise<ClipboardMatch[]>;
  abort(): Promise<void>;
  // -- message queue (spec 005) ---------------------------------------------
  /** Pulls the current queue snapshot (webview reload restore, FR-001). */
  refreshQueue(): Promise<void>;
  queueMove(id: string, delta: number): Promise<void>;
  queueRemove(id: string): Promise<void>;
  /** Takes an entry back into the composer (text + images, draft kept). */
  queueRestore(id: string): Promise<boolean>;
  queuePromote(id: string): Promise<void>;
  queueResume(): Promise<void>;
  queueClear(): Promise<void>;
  queueDismissDrift(): void;
  confirmQueueDiscard(proceed: boolean): Promise<void>;
  newSession(): Promise<void>;
  setModel(provider: string, modelId: string): Promise<void>;
  setThinkingLevel(level: string): Promise<void>;
  compact(): Promise<void>;
  restartPi(): Promise<void>;
  /**
   * spec 017: re-read the model catalog after a credential or models.json
   * change. pi refreshes auth.json by itself; models.json goes through the
   * bundled pi-models extension, triggered by the bridge. Returns false when
   * the in-process refresh was unavailable (list is still re-read).
   */
  reloadModels(): Promise<boolean>;
  refreshStats(): Promise<void>;
  /** Retries `get_commands` — init() races the pi process and used to leave
   *  the slash menu permanently empty. */
  refreshCommands(): Promise<void>;
  refreshSessions(): Promise<void>;
  /**
   * 030: resolves `true` only when this exact file became the visible session.
   * A tap that got superseded by a newer one resolves `false` — callers that do
   * something *to* the transcript afterwards (the search-hit jump) must not act
   * on a session they no longer own.
   */
  switchSession(file: string): Promise<boolean>;
  /** 026 FR-005: re-fires the failed switch's target (no-op when none kept). */
  retryLastSwitch(): Promise<void>;
  /** 026: the retry bar's dismiss — forget the failed target. */
  clearRetrySwitch(): void;
  /** 024 US1: copies `${title}\n${id}` for one list row into the clipboard. */
  copySessionInfo(file: string): Promise<void>;
  /** 024 US2/US3: list-level full-copy fork (replaces cloneSession). */
  forkSessionFromList(file: string): Promise<void>;
  /** Renames the current session; [manual] = user-typed (beats pi name
   *  events). Returns false when the RPC failed (error already surfaced). */
  renameSession(name: string, manual?: boolean): Promise<boolean>;
  /** Single setup detection: init() calls it once; SetupCard consumes the
   *  result instead of detecting on its own. force re-runs after install. */
  detectSetup(force?: boolean): Promise<void>;
  /** Called after a successful install: offer the provider config step. */
  offerProviderStep(): void;
  /** Dismisses the provider step; [skip] persists (Q8 default). */
  dismissProviderStep(skip: boolean): Promise<void>;
  /** Manage sub-tab selection (survives ManageView unmounts). */
  setManageTab(tab: "mcp" | "packages" | "skills" | "prompts" | "agents" | "auth" | "settings" | "diagnostics"): void;
  /** Image preview (012 US7). */
  openImagePreview(itemId: number, blockIndex: number): void;
  closeImagePreview(): void;
  /** Reading preview (Issue #38): rendered block or whole message. */
  openReadingPreview(payload: ReadingPreviewPayload): void;
  closeReadingPreview(): void;
  /** Composer image preview (018 US2). */
  openComposerPreview(images: Array<{ src: string; label: string }>, index: number): void;
  closeComposerPreview(): void;
  /** Inline title editing shared by the status bar and session list (T107/T108).
   *  Without a file the editor targets the current session; with one, that row. */
  beginEditSessionTitle(file?: string): void;
  cancelEditSessionTitle(): void;
  submitSessionTitle(name: string): Promise<"ok" | "empty" | "long" | "failed">;
  /** Renames a session that is not the live one (bridge sessions.rename). */
  renameSessionFile(file: string, name: string): Promise<boolean>;
  deleteSession(file: string): Promise<void>;
  forkSession(): Promise<void>;
  /** Copies the whole session at the current position (pi's `clone` RPC). */
  cloneSession(): Promise<void>;
  /** Branches the session at a specific pi reply (spec 007 US1). */
  forkAtItem(itemId: number): Promise<void>;
  exportSession(file: string): Promise<void>;
  replayMessages(): Promise<void>;
  clearPendingPrompt(): void;
  /** Puts the message into the composer as a blockquote, after the draft. */
  quoteToComposer(item: ChatItem): void;
  /** Appends a selected snippet as a blockquote, after the draft. */
  quoteSelectionToComposer(text: string): void;
  /** Branches at the last user message and re-answers it (FR-008). */
  regenerate(): Promise<void>;
  /** Opens edit-and-resend for a message without touching the transcript yet. */
  beginEditMessage(item: ChatItem): Promise<void>;
  cancelEditMessage(): void;
  /** Sends the edited text, branching the old version off first (FR-009). */
  sendEdited(text: string): Promise<void>;
  openFile(path: string, line: number): Promise<boolean>;
  /**
   * 20261204-221808: batch existence + type probe. Existence and type are
   * decided by the backend (spec §7.3) — the frontend never guesses from a
   * suffix. Deduped, capped at 64, and a failure degrades to `none`.
   */
  probePaths(paths: string[]): Promise<ProbeResult[]>;
  /** 20261204-221808: the two abilities are NOT equivalent (Linux: open yes, select no). */
  pathCapabilities(): Promise<PathCapabilities>;
  /** 20261204-221808: reveal a file / open a directory; failures are returned, never swallowed. */
  revealPath(path: string, kind: "file" | "dir"): Promise<RevealResult>;
  /** Resolves whether the diff actually opened (D5's openOutput needs the outcome to fall back). */
  showFileDiff(path: string): Promise<boolean>;
  /**
   * D5 (FR-006): the output section's click. Tries the IDE's native diff
   * viewer first and falls back to opening the file when the diff was
   * refused (showFileDiff used to swallow its outcome — it now reports it).
   */
  openOutput(path: string): Promise<boolean>;
  /**
   * Answers a pending extension_ui_request: `confirm` takes a boolean,
   * `select`/`input`/`editor` take the chosen string, `null` cancels (pi
   * receives `undefined`/`false`).
   */
  respondApproval(id: string, answer: boolean | string | null): Promise<void>;
  setApprovalMode(mode: "ask" | "yolo"): Promise<void>;
  setAutoCompaction(enabled: boolean): Promise<void>;
  setAutoRetry(enabled: boolean): Promise<void>;
}

export const usePiStore = create<PiStore>((set, get) => {
  let bridge: Bridge | null = null;
  let initStarted = false;
  let lastPublishedStatus = "";
  let promptSeq = 0;
  /** 20261204-221808: platform abilities never change mid-session, so one query is enough. */
  let capabilitiesCache: PathCapabilities | null = null;
  /** Sequence guard for sessions.search responses (US3 race rule). */
  let sessionSearchSeq = 0;
  let suggestionSeq = 0;

  /** Applies a preference and, in system mode, the current IDE theme. */
  const applyThemePreference = (preference: ThemePreference, persist: boolean) => {
    const theme = resolveTheme(preference, get().ideTheme);
    set({ themePreference: preference, theme });
    applyDocumentTheme(theme);
    writeLocalThemePreference(preference);
    if (persist && bridge) {
      // PiUserPrefs is per project and survives port/token changes.
      void bridge.request("config.setPrefs", { theme: preference }).catch(() => undefined);
    }
  };

  /** IDE reported a theme change; overrides only matter in system mode. */
  const applyIdeTheme = (ideTheme: AppTheme) => {
    const theme = resolveTheme(get().themePreference, ideTheme);
    set({ ideTheme, theme });
    applyDocumentTheme(theme);
  }

  /**
   * `id` → the last fetcher used for it, so "Retry" can replay a request
   * without every caller having to re-supply its own closure.
   */
  const sourceLoaders = new Map<SourceId, () => Promise<unknown>>();

  /**
   * The request on the wire per source (issue #10).
   *
   * The source machine refuses a second read while one is inflight. That is
   * right for the menus (they would spam the bridge) but wrong for a
   * deliberate refresh: a caller that needs a fresh answer must be able to
   * wait for the running one and then read again — otherwise "refresh twice"
   * silently refreshes once.
   */
  const inflightSources = new Map<SourceId, Promise<unknown>>();

  /**
   * Serializes the catalog refreshes (issue #10).
   *
   * Saving a provider refreshes the model catalog and the thinking levels;
   * two saves in a row must both land, and a second refresh must not be
   * refused by the source machine's in-flight guard.
   */
  let modelsReloadChain: Promise<unknown> = Promise.resolve();

  /**
   * 021 D8: every `switchSession` / `runNewSession` bumps this. A response
   * that comes back after a newer request owns the screen is dropped instead
   * of painting the wrong transcript.
   */
  let switchSeq = 0;

  /**
   * 026 FR-003: a switch that leaves scope (early return on a newer seq, a
   * late catch, success) clears only the pendingSwitch it *owns* — ownership
   * is the `startedAt` captured at click time. Clearing unconditionally would
   * either erase a newer switch's placeholder or resurrect nothing; before
   * this guard the newest switch's own failure left the screen stuck.
   */
  const clearOwnPending = (startedAt: number) => {
    if (get().pendingSwitch?.startedAt === startedAt) set({ pendingSwitch: null });
  };

  /**
   * 024: transient session-list feedback. The transcript's error items are
   * invisible while the sessions tab is open, so copy/fork outcomes surface
   * here and self-clear — long enough to read, short enough to not stack up.
   */
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const showSessionsNotice = (text: string, kind: SessionsNotice["kind"]) => {
    clearTimeout(noticeTimer);
    set({ sessionsNotice: { text, kind } });
    noticeTimer = setTimeout(() => set({ sessionsNotice: null }), 4_000);
  };

  /**
   * D2 (FR-011, channel A): a `setWidget(subagent-async)` frame arrived.
   * `seen` flips immediately — the extension is installed, even for the empty
   * registration frame (probe-036 §4). The parsed snapshot lands through a
   * trailing timer armed for SUBAGENT_FLUSH_MS: frames arriving inside the
   * window overwrite the pending one, the timer flushes the latest exactly
   * once (merge, extension-api.md:151). Invalid frames drop without touching
   * state; the pending frame itself is dropped by the session resets below so
   * it can never flush into a session it does not belong to.
   */
  const noteSubagentAsyncWidget = (widgetLines: unknown) => {
    set({ subagentAsync: { ...get().subagentAsync, seen: true } });
    const parsed = parseSubagentAsyncWidget(widgetLines);
    if (parsed === undefined) return; // invalid frame — previous state stands
    subagentPending = { apply: parsed };
    if (subagentFlushTimer !== undefined) return;
    subagentFlushTimer = setTimeout(() => {
      subagentFlushTimer = undefined;
      if (subagentPending === undefined) return; // a session reset dropped it
      const apply = subagentPending.apply;
      subagentPending = undefined;
      set({ subagentAsync: { seen: true, snapshot: apply, updatedAt: Date.now() } });
    }, SUBAGENT_FLUSH_MS);
  };

  /**
   * Runs a source read through the state machine (spec 003).
   *
   * In-flight dedupe lives here rather than in each caller: the composer's
   * menus used to fire a request per keystroke, and a retry button that can be
   * pressed twice must not double the load.
   */
  const runSource = async <T,>(id: SourceId, fetcher: () => Promise<T>): Promise<T | undefined> => {
    sourceLoaders.set(id, fetcher);
    if (get().sources[id].inflight) return undefined;
    set({ sources: beginLoad(get().sources, id) });
    const pending = (async () => {
      try {
        const value = await fetcher();
        set({ sources: resolveLoad(get().sources, id) });
        return value;
      } catch (e) {
        set({ sources: rejectLoad(get().sources, id, e) });
        return undefined;
      }
    })();
    // The request on the wire, so a caller that needs a FRESH read can wait
    // for it instead of being refused by the dedupe guard above (issue #10:
    // two reloads in a row must both refresh, not "sometimes" refresh).
    inflightSources.set(id, pending);
    try {
      return (await pending) as T | undefined;
    } finally {
      if (inflightSources.get(id) === pending) inflightSources.delete(id);
    }
  };

  /** Waits out a read that is still on the wire ("" when there is none). */
  const waitSourceIdle = async (id: SourceId): Promise<void> => {
    const pending = inflightSources.get(id);
    if (!pending) return;
    await pending.catch(() => undefined);
  };

  /**
   * Re-fetches whatever init() asked for while the pi process might still have
   * been starting. A silently empty command/model list makes the composer's
   * menus look broken, so this retries once pi reports itself running.
   *
   * Two categories qualify: sources that *failed*, and metadata sources that
   * answered "ready" with nothing in them — pi returns an empty model list
   * before its provider config is loaded, which is not a failure but is just
   * as useless to show.
   */
  const refreshMeta = () => {
    if (!bridge) return;
    // FR-005: whatever failed while pi was starting gets one more chance.
    get().retryFailedSources();
    const s = get();
    const empty: SourceId[] = [];
    if (s.sources.commands.status === "ready" && s.commands.length === 0) empty.push("commands");
    if (s.sources.models.status === "ready" && s.models.length === 0) empty.push("models");
    if (s.sources.thinkingLevels.status === "ready" && s.thinkingLevels.length === 0) {
      empty.push("thinkingLevels");
    }
    for (const id of empty) void get().retrySource(id);
  };

  /** Appends a visible error item (spec 003: failures must never be silent). */
  const appendError = (text: string) => {
    const item = emptyItem("system", [{ kind: "text", text, done: true }]);
    item.done = true;
    item.isError = true;
    set({ items: [...get().items, item] });
  };

  /**
   * pi 1.4.0's `fork` / `clone` switch the session *inside* the pi process and
   * answer without `sessionPath` / `sessionId`. The UI therefore cannot follow
   * the response — it has to rebuild from the authoritative session state,
   * which is also why the old flow silently did nothing on a real pi.
   */
  const syncAfterBranch = async () => {
    if (!bridge) return;
    const b = bridge;
    set({ tab: "chat", isStreaming: false, aborted: false, stats: undefined });
    await get().replayMessages();
    try {
      const state = await rpc<{
        sessionId?: string;
        sessionName?: string;
        model?: ModelInfo;
        thinkingLevel?: string;
      }>(b, { type: "get_state" });
      set({
        sessionId: state.sessionId,
        sessionName: state.sessionName,
        thinkingLevel: state.thinkingLevel ?? get().thinkingLevel,
        ...(state.model ? { model: state.model } : {}),
      });
    } catch {
      // Best effort: the transcript is already restored by the replay above.
    }
    await get().refreshSessions();
    await get().refreshStats();
  };

  /**
   * The forkable user entries, oldest first. `get_fork_messages` answers a bare
   * array in pi 1.4.0; the wrapper shape is accepted too so a protocol tweak
   * cannot silently break the Fork button.
   */
  const forkEntries = async (b: Bridge): Promise<Array<{ entryId: string; text: string }>> => {
    const resp = await rpc<
      Array<{ entryId: string; text: string }> | { messages?: Array<{ entryId: string; text: string }> }
    >(b, { type: "get_fork_messages" });
    const list = Array.isArray(resp) ? resp : (resp?.messages ?? []);
    return list.filter((e) => e && typeof e.entryId === "string" && e.entryId.length > 0);
  };

  /**
   * Branches the conversation at `entryId` and rebuilds the UI from the
   * authoritative state. Returns false when an extension cancelled the branch
   * (pi reports that in-band, not as an RPC error).
   */
  const branchTo = async (b: Bridge, entryId: string): Promise<boolean> => {
    const result = await rpc<{ text?: string; cancelled?: boolean }>(b, { type: "fork", entryId });
    if (result?.cancelled) return false;
    await syncAfterBranch();
    return true;
  };

  /** Hands a pre-filled prompt to the Composer; `mode` decides how it lands. */
  const pushPendingPrompt = (text: string, mode: PromptMode) => {
    set({ pendingPrompt: { text, id: ++promptSeq, mode } });
  };

  /**
   * Drops everything that belonged to the session we just branched away from
   * (007 FR-013). pi's own queue does not follow a fork — measured in
   * fork-semantics.json, the new session starts with an empty queue — so the
   * mirror is reset rather than cleared over RPC.
   */
  const resetConversationLocalState = () => {
    // D2: the old session's job snapshot must not leak into the new one, and
    // a frame still pending from it must not flush after the switch. `seen`
    // stays — installed-ness is a machine-level fact, not session state.
    subagentPending = undefined;
    set({
      pendingPrompt: null,
      // Issue #40: a new conversation must not inherit the old session's
      // collected terminal / Problems context blocks.
      contextBlocks: [],
      editing: null,
      readingPreview: null,
      queue: { items: [], paused: false, pauseReason: null, drift: false },
      composerResetSeq: get().composerResetSeq + 1,
      // 006 FR-015: a new conversation must not inherit the old outline or
      // search state (stale hits would highlight the wrong transcript).
      outlineOpen: false,
      search: { open: false, query: "", index: 0 },
      pendingSearchJump: null,
      subagentAsync: { seen: get().subagentAsync.seen, snapshot: null, updatedAt: Date.now() },
      // FR-011 channel D: the new conversation starts with no sub-agent runs.
      subagentRuns: [],
    });
  };

  /**
   * Creates the empty session (021 US2). The screen clears *before* the RPC:
   * waiting for pi to answer kept the old transcript visible for a second or
   * more with zero feedback. A failure restores the snapshot (D2).
   */
  const runNewSession = async () => {
    immediateSeq += 1;
    set((state) => ({ sessionEpoch: state.sessionEpoch + 1 }));
    if (!bridge) return;
    // 026 FR-004: a pending switch must never silently block a new session.
    // kind:"new" → the identical action is already in flight; firing another
    // new_session would leave an orphan empty session in pi, and the visible
    // switching placeholder is the "in progress" feedback (D8 dedupe stays).
    // kind:"history" → take over: the seq bump below invalidates the older
    // switch, whose early return cleans up its own pending by identity.
    if (get().pendingSwitch?.kind === "new") return;
    // FR-012 (spec 005): a non-empty queue would be silently dropped.
    if (get().queue.items.length > 0) {
      set({ queueDiscardConfirm: { count: get().queue.items.length, kind: "new" } });
      return;
    }
    const b = bridge;
    const startedAt = performance.now();
    const seq = ++switchSeq;
    const previousItems = get().items;

    set({
      pendingSwitch: { kind: "new", startedAt },
      items: [],
      stats: undefined,
      aborted: false,
      isStreaming: false,
      sessionName: undefined,
      editing: null,
      manualTitle: false,
      autoTitled: false,
      llmTitled: false,
      editingSessionTitle: null,
    });
    resetConversationLocalState();
    requestRepaint();
    perfMark("switch.pending", startedAt, { kind: "new" });

    try {
      await withTimeout(rpc(b, { type: "new_session" }), SWITCH_RPC_TIMEOUT_MS, "new_session");
      if (seq !== switchSeq) {
        clearOwnPending(startedAt); // 026 FR-003
        return;
      }
      set({ pendingSwitch: null, retrySwitch: null });
      perfMark("switch.content", startedAt, { kind: "new" });
      // D2: neither the stats read nor the session-list rescan belongs on the
      // critical path; one tick later so they cannot race pi's first answer.
      setTimeout(() => {
        void get().refreshStats();
        void get().refreshSessions();
      }, 0);
      perfMark("switch.ready", startedAt, { kind: "new" });
    } catch (e) {
      if (seq !== switchSeq) {
        clearOwnPending(startedAt); // 026 FR-003
        return;
      }
      // 026 FR-007: a visible failure mark — "pending without ready" stops
      // being the only stuck signature in idea.log.
      perfMark("switch.failed", startedAt, { reason: switchFailReason(e) });
      set({ pendingSwitch: null, items: previousItems, retrySwitch: null });
      appendError(t("error.newSession.failed", { msg: (e as Error).message }));
    }
  };

  /**
   * 018 US7: a fork clones the parent's title, so the list would show two
   * indistinguishable rows. Append the localized suffix once — forking a
   * fork must not stack suffixes, and an unnamed parent stays unnamed (the
   * auto-titler owns that case). `renameSession(name, false)` keeps the
   * manual flag off, so neither auto-title path fires over the suffix; if pi
   * renames the session itself later, pi's name wins (documented boundary).
   */
  const applyForkSuffix = async () => {
    const name = get().sessionName;
    const suffix = t("session.forkSuffix");
    if (!name || name.endsWith(suffix)) return;
    await get().renameSession(`${name}${suffix}`, false);
  };

  /** Branches at one pi reply; the caller has already confirmed. */
  const runForkAtItem = async (itemId: number) => {
    if (!bridge) return;
    const b = bridge;
    if (get().isStreaming) {
      appendError(t("error.fork.busy"));
      return;
    }
    if (get().editing) {
      appendError(t("error.fork.editing"));
      return;
    }
    const items = get().items;
    const clicked = items.findIndex((item) => item.id === itemId);
    // 023 D3: normalise to the round's last reply before computing the branch
    // point, so a click on a tool-call reply cannot cut the round in half.
    const index = roundEndIndex(items, clicked);
    if (index < 0) {
      appendError(t("error.fork.notReply"));
      return;
    }
    try {
      const entries = await forkEntries(b);
      if (entries.length === 0) {
        appendError(t("error.fork.noUser"));
        return;
      }
      const target = branchTargetFor(userCountUpTo(items, index), entries.length);
      let cancelled: boolean;
      if (target.kind === "entry") {
        const entry = entries[target.index];
        if (!entry) {
          appendError(t("error.fork.noBranch"));
          return;
        }
        const result = await rpc<{ text?: string; cancelled?: boolean }>(b, {
          type: "fork",
          entryId: entry.entryId,
        });
        cancelled = Boolean(result?.cancelled);
      } else {
        // Last reply: "fork" there would drop the answer itself, so duplicate
        // the whole branch instead (007 FR-004).
        const result = await rpc<{ cancelled?: boolean }>(b, { type: "clone" });
        cancelled = Boolean(result?.cancelled);
      }
      // FR-012: the view must stay exactly as it was when pi says no.
      if (cancelled) {
        appendError(t("error.fork.cancelled"));
        return;
      }
      await syncAfterBranch();
      resetConversationLocalState();
      await applyForkSuffix();
    } catch (e) {
      appendError(t("error.fork.failed", { msg: (e as Error).message }));
    }
  };

  /** Bottom-bar Fork capability (UI hidden in 0.5.2, kept for later). */
  const runForkSession = async () => {
    if (!bridge) return;
    try {
      const entries = await forkEntries(bridge);
      const last = entries[entries.length - 1];
      if (!last) {
        appendError(t("error.fork.noUser"));
        return;
      }
      const result = await rpc<{ text?: string; cancelled?: boolean }>(bridge, {
        type: "fork",
        entryId: last.entryId,
      });
      if (result?.cancelled) {
        appendError(t("error.fork.cancelled"));
        return;
      }
      await syncAfterBranch();
      resetConversationLocalState();
      await applyForkSuffix();
    } catch (e) {
      appendError(t("error.fork.failed", { msg: (e as Error).message }));
    }
  };

  /**
   * Copies the whole session at the current position (pi's `clone` RPC).
   * Unlike `runForkSession` (which branches at the last user entry and drops
   * everything after it), this keeps the full transcript.
   */
  const runCloneSession = async () => {
    if (!bridge) return;
    try {
      const result = await rpc<{ cancelled?: boolean }>(bridge, { type: "clone" });
      if (result?.cancelled) {
        appendError(t("error.fork.cancelled"));
        return;
      }
      await syncAfterBranch();
      resetConversationLocalState();
      await applyForkSuffix();
    } catch (e) {
      appendError(t("error.fork.failed", { msg: (e as Error).message }));
    }
  };

  const runDeleteSession = async (file: string) => {
    if (!bridge) return;
    try {
      // Deleting the current session leaves the pi process without a session —
      // start a fresh one so the UI never points at a dead file.
      const target = get().sessions.find((s) => s.file === file);
      const wasCurrent = Boolean(target?.id && target.id === get().sessionId);
      await bridge.request("sessions.delete", { file });
      await get().refreshSessions();
      if (wasCurrent) await runNewSession();
    } catch (e) {
      appendError(t("error.delete.failed", { msg: (e as Error).message }));
    }
  };

  /**
   * The texts of the steers the frontend withdrew itself — took back into the
   * composer or deleted from the queue (issue #8).
   *
   * A steer leaves the queue mirror for three different reasons:
   *   1. pi consumed it  → it is in pi's context now ("injected"),
   *   2. the user deleted it from the queue,
   *   3. the user took it back to edit it.
   * The mirror alone cannot tell them apart — only the frontend knows which of
   * the three it caused itself. So it records its own withdrawals here, and a
   * text that vanished from the mirror counts as "injected" only when the
   * frontend did not touch it.
   */
  const withdrawnSteerTexts = new Set<string>();

  /** The text of a steer item in the transcript ("" when it carries none). */
  const steerItemText = (item: ChatItem): string => {
    const block = item.blocks.find((b) => b.kind === "text");
    return block && block.kind === "text" ? block.text : "";
  };

  /** Is this the transcript copy of a steer that is still waiting in the queue? */
  const isQueuedSteerWithText = (item: ChatItem, text: string): boolean =>
    Boolean(item.steer) && item.steerState === "queued" && steerItemText(item) === text;

  /** The text of a queue entry in the mirror ("" when the id is unknown). */
  const queueItemText = (id: string): string =>
    get().queue.items.find((item) => item.id === id)?.text ?? "";

  /**
   * Drops ONE transcript copy of a queued steer, not all of them.
   *
   * Two steers can carry the SAME text ("stop" twice), and the transcript
   * copies of those are indistinguishable to the user — but only one of them
   * went back to the composer. Removing every copy with that text would take
   * the other steer's transcript entry with it: it would vanish from the
   * transcript while still sitting in the queue, which is the very ambiguity
   * issue #8 is about.
   */
  const dropOneSteerCopy = (items: ChatItem[], text: string): ChatItem[] => {
    const at = items.findIndex((item) => isQueuedSteerWithText(item, text));
    if (at < 0) return items;
    return [...items.slice(0, at), ...items.slice(at + 1)];
  };

  /** Full-snapshot update from the Kotlin queue service (spec 005). */
  const applyQueueState = (data: QueueStateEvent | QueueState) => {
    const mirrorItems = Array.isArray(data.items) ? data.items : [];
    // Issue #8 FR-003: the transcript copy of a steer says whether it is
    // still queued or already injected. The mirror is the truth about the
    // queue — but only for the texts the frontend did not withdraw itself.
    // Matching is by text: the mirror regenerates its ids when it rebuilds.
    const mirrorTexts = new Set(mirrorItems.map((item) => item.text));
    const current = get().items;
    const updated = current.map((item) => {
      if (!item.steer || item.steerState !== "queued") return item;
      const text = steerItemText(item);
      if (!text) return item;
      // Still in the mirror → still queued (a mode change does not count).
      if (mirrorTexts.has(text)) return item;
      // The frontend took this one back / deleted it: it was never injected.
      if (withdrawnSteerTexts.has(text)) return item;
      // pi consumed it → it is in pi's context now.
      return { ...item, steerState: "injected" as const };
    });
    const changed = updated.length !== current.length || updated.some((item, i) => item !== current[i]);

    set({
      queue: {
        items: mirrorItems,
        paused: Boolean(data.paused),
        pauseReason: data.pauseReason ?? null,
        drift: Boolean(data.drift),
      },
      // A snapshot without drift clears the dismissed banner too.
      driftAck: !data.drift,
      // Only a real transition rewrites the transcript — an unchanged array
      // would re-render (and re-scroll) the whole message list.
      ...(changed ? { items: updated } : {}),
    });
    if (data.paused) maybeSuggest();
  };

  /**
   * Reduces one `auth` bridge event (spec 014). Events arrive strictly
   * ordered from the single login session; `started` resets any previous
   * run's tail so the panel never mixes two attempts.
   */
  const applyAuthEvent = (data: AuthLoginEventData) => {
    const current = get().authLogin;
    switch (data.kind) {
      case "started":
        set({
          authLogin: {
            phase: "running",
            provider: data.provider ?? null,
            events: [],
            browserOpened: false,
            prompt: null,
            done: null,
          },
        });
        return;
      case "event": {
        if (!data.ev) return;
        const events = [...current.events, data.ev].slice(-AUTH_LOGIN_EVENT_CAP);
        set({
          authLogin: {
            ...current,
            events,
            browserOpened: current.browserOpened || Boolean(data.browserOpened),
          },
        });
        return;
      }
      case "prompt":
        if (data.id === undefined || !data.p) return;
        set({ authLogin: { ...current, prompt: { id: data.id, p: data.p } } });
        return;
      case "done":
        set({
          authLogin: {
            ...current,
            phase: "done",
            prompt: null,
            done: { ok: Boolean(data.ok), cancelled: data.cancelled, error: data.error },
          },
        });
        return;
    }
  };

  const handlePiEvent = (event: Record<string, unknown>) => {
    const type = event["type"];
    const state = get();
    if (type === "agent_start") {
      set({ isStreaming: true, aborted: false });
      suggestionSeq++;
      if (get().composerSuggestion !== null) set({ composerSuggestion: null });
      return;
    }
    if (type === "agent_settled") {
      // Pending approval dialogs belong to the finished run — drop them so a
      // stale card never blocks the composer.
      set({ isStreaming: false, aborted: Boolean(event["aborted"]), approvals: [] });
      if (event["aborted"] === true) void get().refreshQueue();
      // The native abort handler parks the queue AFTER `agent_settled` is
      // emitted; refresh once more on the next tick so the paused banner
      // always reflects the final state.
      if (event["aborted"] === true) setTimeout(() => void get().refreshQueue(), 0);
      void get().refreshStats();
      maybeSuggest();
      return;
    }
    if (type === "auto_retry_start") {
      set({
        retryInfo: {
          attempt: Number(event["attempt"] ?? 1),
          maxAttempts: Number(event["maxAttempts"] ?? 3),
          delayMs: Number(event["delayMs"] ?? 0),
          errorMessage: String(event["errorMessage"] ?? ""),
        },
      });
      return;
    }
    if (type === "auto_retry_end") {
      set({ retryInfo: null });
      return;
    }
    if (type === "queue_update") {
      // spec 005: the raw pi event is the Kotlin queue service's input, not
      // the UI's. The UI learns queue state only from `queue` events, which
      // carry the aligned mirror (ids + images + paused/drift flags).
      return;
    }
    if (type === "session_info_changed") {
      const name = (event["name"] as string) ?? undefined;
      // A hand-set title wins for this session (012 T106): pi events may not
      // rename it back. Cleared on switch/new session, so a future event
      // reaches the list again.
      if (get().manualTitle) return;
      const sid = get().sessionId;
      set({
        sessionName: name,
        // Keep the list row in sync optimistically — no refreshSessions
        // round-trip (012 T105: at most one request per title change).
        sessions:
          name && sid
            ? get().sessions.map((s) => (s.file === sid || s.id === sid ? { ...s, name } : s))
            : get().sessions,
      });
      return;
    }
    if (type === "extension_ui_request") {
      // FR-003: dialog kinds (confirm/select/input/editor) queue as approval
      // cards. setStatus mirrors into extensionStatuses (D1). The
      // subagent-async widget is FR-011's channel-A data feed (D2),
      // intercepted before the generic drop below. Every other fire-and-
      // forget method — notify, and any other setWidget (D-4, incl. the
      // channel-B "subagent-inspect" frame) — stays dropped.
      const method = String(event["method"] ?? "");
      if (method === "setWidget" && event["widgetKey"] === SUBAGENT_ASYNC_WIDGET_KEY) {
        noteSubagentAsyncWidget(event["widgetLines"]);
        return;
      }
      if (method === "setStatus") {
        const statusKey = event["statusKey"];
        if (typeof statusKey === "string" && statusKey) {
          set({
            extensionStatuses: upsertExtensionStatus(get().extensionStatuses, statusKey, event["statusText"]),
          });
        }
        return;
      }
      const request = approvalFromEvent(event);
      if (request) {
        set({ approvals: [...get().approvals, request] });
        maybeSuggest();
      }
      return;
    }
    if (type === "thinking_level_changed") {
      set({ thinkingLevel: String(event["level"] ?? state.thinkingLevel) });
      return;
    }
    set({ items: applyEvent(state.items, event) });
    if (
      (type === "message_update" &&
        (event["assistantMessageEvent"] as Record<string, unknown> | undefined)?.["type"] === "error") ||
      (type === "message_end" &&
        (event["message"] as Record<string, unknown> | undefined)?.["errorMessage"])
    ) {
      maybeSuggest();
    }
    // FR-011 channel D, LIVE path: a sub-agent record arrives as an event
    // while the session runs — a `message_end` carrying the
    // `subagent-notify` custom message (background), or the `subagent`
    // tool's `tool_execution_end` (foreground). Without this the panel
    // would only learn about sub-agents after a full replay.
    const liveRuns = subagentRunsFromEvent(event);
    if (liveRuns.length > 0) {
      const known = new Set(
        get().subagentRuns.map((r) => r.runId || `${r.origin}:${r.agent}:${r.status}`),
      );
      const merged = [...get().subagentRuns];
      for (const run of liveRuns) {
        const key = run.runId || `${run.origin}:${run.agent}:${run.status}`;
        if (known.has(key)) continue;
        known.add(key);
        merged.push(run);
      }
      if (merged.length !== get().subagentRuns.length) set({ subagentRuns: merged });
    }
    // 012 T109: pi never names sessions on its own (T101 evidence) — the first
    // real user message becomes the title, written back via set_session_name.
    // Stage B then refines it once the first assistant reply is in.
    // 缺陷 2: 只有 pi 在跑才有资格命名。一个已退出（实例已删）的进程发出的
    // message_end 是残留/重放，绝不能据此把标题写进会话——那会造成「已退出
    // 却还能生成并保存标题」的矛盾。running 之外的任何状态（notStarted /
    // starting / exited）都不产生标题动作。
    if (type === "message_end" && get().piStatus === "running") {
      const message = event["message"] as Record<string, unknown> | undefined;
      if (message && message["role"] === "user") maybeAutoTitle();
      else if (message && message["role"] === "assistant") maybeLlmTitle();
    }
  };

  /** Names the session once from the first user message; never re-fires and
   *  never issues any prompt/model call — just the set_session_name RPC. */
  const maybeAutoTitle = () => {
    const s = get();
    if (s.autoTitled || s.manualTitle || s.sessionName) return;
    set({ autoTitled: true });
    const first = s.items.find((i) => i.role === "user");
    const text = first?.blocks.find((b) => b.kind === "text")?.text ?? "";
    const title = deriveSessionTitle(text);
    if (title) void get().renameSession(title, false);
  };

  /**
   * B on top of A: once the first assistant reply lands, a one-shot pi
   * process (bridge title.generate) turns the exchange into a proper title
   * that overwrites A's truncation. A's result is the durable fallback — the
   * call is best-effort and any failure simply keeps it. Fires only with real
   * text on both sides (an aborted or errored first exchange retries on the
   * next reply instead of burning the one attempt on nothing).
   */
  const maybeLlmTitle = () => {
    const s = get();
    if (s.llmTitled || s.manualTitle) return;
    const userText = s.items.find((i) => i.role === "user")?.blocks.find((b) => b.kind === "text")?.text ?? "";
    const assistantText =
      [...s.items].reverse().find((i) => i.role === "assistant")?.blocks.find((b) => b.kind === "text")?.text ?? "";
    if (!userText.trim() || !assistantText.trim()) return;
    set({ llmTitled: true });
    void generateLlmTitle(
      s.sessionId,
      userText,
      assistantText,
      s.sessions.find((x) => x.id === s.sessionId)?.name,
    );
  };

  /**
   * B write-back, routed by the session the attempt was made for: the still-
   * live session renames through pi (its process owns file and in-memory
   * name); a session the user already left goes through the file append. A
   * hand rename landing mid-flight wins in both routes.
   */
  const generateLlmTitle = async (
    sid: string | undefined,
    userText: string,
    assistantText: string,
    nameAtDispatch: string | undefined,
  ) => {
    const b = bridge;
    if (!b || !sid) return;
    const model = get().model;
    try {
      // A skill-expanded message would burn the excerpt's budget on SKILL.md
      // boilerplate — the question after the block is what titles the session.
      const skill = parseSkillBlock(userText);
      // 45s: the one-shot itself caps at 30s; without this the web request
      // would ride the 6-minute default deadline before the fallback fires.
      const r = (await b.request("title.generate", {
        user: clipTitleInput(skill?.userMessage || userText, 800),
        assistant: clipTitleInput(assistantText, 400),
        provider: model?.provider,
        modelId: model?.id,
      }, 45_000)) as Record<string, unknown>;
      const title = sanitizeLlmTitle(String(r["title"] ?? ""));
      const isCurrent = get().sessionId === sid;
      // 缺陷 2: 标题生成期间 pi 可能已退出（实例被删）——此时写回是给一个
      // 已死的进程/已悬空的会话写标题，必须放弃（A 的启发式标题仍是兜底）。
      if (!title || get().piStatus !== "running" || (isCurrent && get().manualTitle)) return;
      const row = get().sessions.find((x) => x.id === sid);
      if (row && !isCurrent) {
        // Renamed while we were generating (a row rename never switches
        // sessions); A's own title landing in between is expected, not a
        // user rename.
        const aTitle = deriveSessionTitle(userText);
        if (row.name && row.name !== nameAtDispatch && row.name !== aTitle) return;
        await get().renameSessionFile(row.file, title);
      } else if (isCurrent) {
        await get().renameSession(title, false);
      }
      // Switched away and unlisted: no safe target — A's title stays on disk.
    } catch {
      // B is best-effort by design; A's heuristic title is already durable.
    }
  };

  /**
   * Direct prompt send: shared by idle sends and the post-abort hop of
   * `immediate`. A cancelled/superseded request must never append an
   * optimistic item or issue a prompt.
   */
  const sendPromptDirect = async (
    activeBridge: Bridge,
    text: string,
    images: Array<{ data: string; mimeType: string }>,
    activeEpoch: number,
    seq: number | null,
    isCurrent: (() => boolean) | null,
  ) => {
    const valid = () => isCurrent == null || isCurrent();
    if (!valid() || (seq !== null && seq !== immediateSeq) || activeEpoch !== get().sessionEpoch) return;
    const item = emptyItem("user", [
      { kind: "text", text, done: true },
      ...images.map((img) => ({ kind: "image" as const, data: img.data, mimeType: img.mimeType })),
    ]);
    item.done = true;
    // Keep the image data on the optimistic item so sent images render back.
    set({ items: [...get().items, item] });
    const command: Record<string, unknown> = { type: "prompt", message: text };
    if (images.length > 0) {
      command["images"] = images.map((img) => ({
        type: "image",
        data: img.data,
        mimeType: img.mimeType,
      }));
    }
    try {
      await rpc(activeBridge, command);
      // Issue #40: the context blocks rode along with this message; clear
      // them so a later message does not re-attach stale terminal/Problems.
      if (valid()) get().clearContextBlocks();
    } catch (e) {
      if (valid()) {
        const errorItem = emptyItem("system", [
          { kind: "text", text: t("notice.send.failed", { msg: (e as Error).message }), done: true },
        ]);
        errorItem.done = true;
        errorItem.isError = true;
        set({ items: [...get().items, errorItem] });
      }
    }
  };

  /** Snapshot of the evidence the offline rules and the one-shot prompt read. */
  const suggestionContext = (state: PiStore, localeOverride?: string): SuggestionContext => {
    const tail = [...state.items].reverse();
    const lastErrorText = tail
      .filter((i) => i.isError)
      .flatMap((i) => i.blocks.filter((b) => b.kind === "text").map((b) => ("text" in b ? b.text : "")))
      .join(" ")
      .slice(0, 400);
    const lastAssistantText = tail
      .find((i) => i.role === "assistant")
      ?.blocks.filter((b) => b.kind === "text")
      .map((b) => ("text" in b ? b.text : ""))
      .join(" ") ?? "";
    return {
      piStatus: state.piStatus,
      isStreaming: state.isStreaming,
      aborted: state.aborted,
      paused: state.queue.paused,
      pauseReason: state.queue.pauseReason ?? null,
      approvalCount: state.approvals.length,
      retryInfo: state.retryInfo,
      lastErrorText,
      lastAssistantText,
      locale: localeOverride ?? state.language,
    };
  };

  /** True only when the composer is idle (or waiting on the user) and safe to suggest. */
  const canSuggest = (s: PiStore): boolean =>
    s.piStatus === "running" &&
    s.pendingSwitch == null &&
    s.editing == null &&
    // 2026-12-27 user feedback: a brand-new session has nothing to continue
    // from, so an inline suggestion is noise. Only an existing transcript
    // (or a live approval / paused / error state with content) earns one.
    s.items.length > 0 &&
    (!s.isStreaming || s.approvals.length > 0);

  /**
   * Issue #42: local rule first (synchronous, zero token), then one optional
   * one-shot `pi -p` generation. Any failure or timeout silently leaves the
   * local rule visible; `seq` invalidates a late answer after hide/new trigger.
   */
  const maybeSuggest = () => {
    const s = get();
    if (!canSuggest(s)) {
      hideSuggestion();
      return;
    }
    const seq = ++suggestionSeq;
    const context = suggestionContext(s);
    const local = localSuggestion(context);
    if (!local) {
      if (get().composerSuggestion !== null) set({ composerSuggestion: null });
      return;
    }
    set({ composerSuggestion: { text: local, source: "local", seq } });
    const b = bridge;
    if (!b) return;
    const lastUserText = [...s.items].reverse().find((i) => i.role === "user")
      ?.blocks.filter((block) => block.kind === "text")
      .map((block) => ("text" in block ? block.text : ""))
      .join(" ") ?? "";
    const status = context.approvalCount > 0 ? "waiting for user approval"
      : context.paused ? `queue paused: ${context.pauseReason ?? "manual"}`
      : context.aborted ? "run aborted"
      : context.lastErrorText ? `error: ${context.lastErrorText}`
      : "idle after a completed turn";
    void b.request<{ suggestion?: string; error?: string }>("suggestion.generate", {
      user: lastUserText.slice(0, 600),
      assistant: context.lastAssistantText.slice(0, 400),
      status: status.slice(0, 200),
      provider: s.model?.provider,
      modelId: s.model?.id,
    }, 25_000).then((r) => {
      const text = typeof r?.suggestion === "string" ? r.suggestion.trim() : "";
      const now = get();
      if (!text || seq !== suggestionSeq || now.composerSuggestion?.seq !== seq) return;
      if (!canSuggest(now)) return;
      set({ composerSuggestion: { text, source: "model", seq } });
    }).catch(() => undefined);
  };

  const hideSuggestion = () => {
    suggestionSeq++;
    if (get().composerSuggestion !== null) set({ composerSuggestion: null });
  };

  return {
    ready: false,
    bridgeKind: "connecting",
    theme: initialTheme,
    themePreference: initialPreference,
    fontSizePreference: initialFontSizePreference,
    chatWidthPreference: initialChatWidthPreference,
    ideTheme: "light",
    fontSizes: {},
    tab: "chat",
    pickerSignal: null,

    piStatus: "notStarted",
    piVersion: "",
    piDiskVersion: "",
    exitMessage: "",
    exitStderr: "",
    piNotice: null,
    dismissedNotice: readDismissedNotice(),

    items: [],
    isStreaming: false,
    aborted: false,
    pendingSwitch: null,
    retrySwitch: null,
    sessionsNotice: null,
    forkingFile: null,
    retryInfo: null,
    queue: { items: [], paused: false, pauseReason: null, drift: false },
    driftAck: false,
    queueDiscardConfirm: null,
    authLogin: { phase: "idle", provider: null, events: [], browserOpened: false, prompt: null, done: null },
    pendingPrompt: null,
    contextBlocks: [],
    lastIdeDropAt: 0,
    editing: null,
    confirm: null,
    composerResetSeq: 0,
    composerSuggestion: null,

    outlineOpen: false,
    statusPanelOpen: false,
    search: { open: false, query: "", index: 0 },
    pendingSearchJump: null,
    sessionSearch: null,

    language: "en",
    languagePref: "system",
    envLocale: "",
    projectPath: "",

    approvals: [],
    extensionStatuses: [],
    subagentAsync: { seen: false, snapshot: null, updatedAt: 0 },
    // FR-011 channel D: sub-agent runs recovered from the transcript.
    subagentRuns: [],
    // Auto-approve by default; "ask" is opt-in from the options menu.
    approvalMode: "yolo",
    autoCompaction: null,
    autoRetry: null,
    sendMode: readLocalSendMode(),
    sessionEpoch: 0,
    settingsError: null,

    models: [],
    thinkingLevel: "medium",
    thinkingLevels: [],
    commands: [],
    files: [],
    skills: [],
    skillsStatus: "idle",
    skillsProjectBasePath: undefined,
    sessions: [],
    manualTitle: false,
    autoTitled: false,
    llmTitled: false,
    editingSessionTitle: null,
    setupGate: { needsSetup: false, state: "loading" },
    providerStep: "hidden",
    imagePreview: null,
    readingPreview: null,
    composerPreview: null,
    manageTab: "packages",
    sources: emptySources(),

    setTab(tab: Tab) {
      // 012 T121: while the setup gate holds, the tabs do not exist — a
      // programmatic switch must not land anywhere either.
      if (get().setupGate.needsSetup && get().setupGate.state === "ready") return;
      set({ tab });
      if (tab === "sessions") void get().refreshSessions();
    },

    runBuiltinCommand(action: BuiltinAction) {
      const bumpPicker = (target: "model" | "thinking") =>
        set({ pickerSignal: { target, nonce: (get().pickerSignal?.nonce ?? 0) + 1 } });
      switch (action) {
        case "model-picker":
          bumpPicker("model");
          return;
        case "thinking-picker":
          bumpPicker("thinking");
          return;
        case "new-session":
          void get().newSession();
          return;
        case "compact":
          void get().compact();
          return;
        // pi's /clone copies the whole session at the current position;
        // the plugin's forkSession() branches at the last user message and
        // would drop everything after it.
        case "clone":
          void get().cloneSession();
          return;
        case "sessions":
          get().setTab("sessions");
          return;
        case "manage":
          get().setTab("manage");
          return;
      }
    },

    clearPickerSignal() {
      set({ pickerSignal: null });
    },

    // -- session outline & search (spec 006) -----------------------------------

    toggleOutline(open?: boolean) {
      const next = open ?? !get().outlineOpen;
      // U2 (FR-001): opening the outline closes the status panel; closing the
      // outline must not resurrect it. The search keeps coexisting (红线:
      // only the status panel is exclusive).
      set({ outlineOpen: next, ...(next ? { statusPanelOpen: false } : {}) });
    },

    openSearch() {
      // U2: opening the search closes the status panel.
      set({ search: { ...get().search, open: true }, statusPanelOpen: false });
    },

    closeSearch() {
      set({ search: { open: false, query: "", index: 0 }, pendingSearchJump: null });
    },

    toggleSearch() {
      if (get().search.open) get().closeSearch();
      else get().openSearch();
    },

    // -- status panel (specs/20261128-092912-status-panel) -----------------------

    toggleStatusPanel(open?: boolean) {
      const next = open ?? !get().statusPanelOpen;
      // U2: opening the panel closes outline and search (the same instant
      // rule as FR-001); closing it touches nothing else.
      set({
        statusPanelOpen: next,
        ...(next ? { outlineOpen: false, search: { ...get().search, open: false } } : {}),
      });
    },

    async goToApproval() {
      set({ tab: "chat" });
      if (get().approvals.length === 0) return;
      // The card mounts with the tab switch — wait for the DOM. Two rAFs (a
      // frame for the state commit, one for the paint); a plain timeout when
      // there is no frame clock (headless store tests).
      await new Promise<void>((r) => {
        if (typeof requestAnimationFrame !== "function") return setTimeout(r, 0) as unknown as void;
        requestAnimationFrame(() => requestAnimationFrame(() => r()));
      });
      const card =
        typeof document === "undefined" ? null : document.querySelector<HTMLElement>(".approval-card");
      if (!card) return;
      card.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
      card.classList.add(FLASH_CLASS);
      window.setTimeout(() => card.classList.remove(FLASH_CLASS), 2000);
    },

    setSearchQuery(query: string) {
      set({ search: { ...get().search, query, index: 0 } });
    },

    searchHits() {
      const { search, items } = get();
      return hitsFromItems(items, search.query);
    },

    searchGo(delta: number) {
      const hits = get().searchHits();
      if (hits.length === 0) return;
      const n = hits.length;
      const index = ((get().search.index + delta) % n + n) % n;
      set({ search: { ...get().search, index } });
    },

    setSearchIndex(index: number) {
      const n = get().searchHits().length;
      if (n === 0) return;
      set({ search: { ...get().search, index: Math.max(0, Math.min(index, n - 1)) } });
    },

    requestSearchJump(query: string, hitIndex: number) {
      set({ pendingSearchJump: { query, hitIndex }, search: { ...get().search, open: true } });
    },

    clearSearchJump() {
      set({ pendingSearchJump: null });
    },

    async searchAllSessions(query: string) {
      const trimmed = query.trim();
      if (!bridge || trimmed.length < 2) {
        set({ sessionSearch: null });
        return;
      }
      const seq = ++sessionSearchSeq;
      try {
        const resp = await bridge.request<SessionSearchResponse>("sessions.search", { query: trimmed });
        if (seq !== sessionSearchSeq) return; // a newer query superseded this one
        set({ sessionSearch: resp });
      } catch {
        if (seq === sessionSearchSeq) {
          // A failed scan must not look like "no matches" (spec 003), but the
          // Sessions page also must not lose the list — report an empty scan.
          set({ sessionSearch: { results: [], scanned: 0, truncated: false } });
        }
      }
    },

    clearSessionSearch() {
      sessionSearchSeq++;
      set({ sessionSearch: null });
    },

    setThemePreference(preference: ThemePreference) {
      applyThemePreference(preference, true);
    },

    setFontSizePreference(preference: FontSizePreference) {
      if (!isFontSizePreference(preference)) return;
      set({ fontSizePreference: preference });
      writeLocalFontSizePreference(preference);
      applyDocumentFont(preference, get().fontSizes);
      if (bridge) {
        void bridge.request("config.setPrefs", { fontSizePreference: preference }).catch(() => undefined);
      }
    },

    setChatWidthPreference(preference: ChatWidthPreference) {
      if (!isChatWidthPreference(preference)) return;
      set({ chatWidthPreference: preference });
      writeLocalChatWidthPreference(preference);
      applyDocumentChatWidth(preference);
      if (bridge) {
        void bridge.request("config.setPrefs", { chatWidthPreference: preference }).catch(() => undefined);
      }
    },

    setSendMode(mode: SendMode) {
      if (!isSendMode(mode)) return;
      set({ sendMode: mode });
      writeLocalSendMode(mode);
      if (bridge) void bridge.request("config.setPrefs", { sendMode: mode }).catch(() => undefined);
    },

    cancelPendingImmediate() {
      immediateSeq += 1;
      set((state) => ({ sessionEpoch: state.sessionEpoch + 1 }));
    },

    async setLanguagePreference(pref: "system" | string) {
      // FR-001: an unknown code is corrected back to "system" so the failure
      // path cannot repeat on every start.
      const safe = pref === "system" || isRegistered(pref) ? pref : "system";
      set({ languagePref: safe });
      writeLocalLanguagePreference(safe);
      const language = await initI18n(safe, get().envLocale);
      set({ language });
      const current = get().composerSuggestion;
      if (current?.source === "local") {
        const next = localSuggestion(suggestionContext(get(), language));
        set({ composerSuggestion: next ? { ...current, text: next } : null });
      }
      if (bridge) {
        void bridge.request("config.setPrefs", { language: safe }).catch(() => undefined);
      }
    },

    async init() {
      // React StrictMode (dev) mounts effects twice; event wiring must happen once.
      if (initStarted) return;
      initStarted = true;
      // A fresh bridge connection invalidates any immediate send waiting on
      // the previous pi process's idle event.
      immediateSeq += 1;
      set((state) => ({ sessionEpoch: state.sessionEpoch + 1 }));
      bridge = await getBridge();
      set({ bridgeKind: bridge.kind });
      // Issue #36: keep Kotlin's status bar popup in sync with the whitelisted
      // subset the webview knows. Deduplicate by serialized payload so
      // unrelated state changes (streaming text, panels, etc.) stay silent.
      usePiStore.subscribe((state) => {
        if (!state.ready) return;
        const snapshot = buildStatusSnapshot({
          piStatus: state.piStatus,
          model: state.model,
          autoCompaction: state.autoCompaction,
          autoRetry: state.autoRetry,
          approvalMode: state.approvalMode,
        });
        const serialized = JSON.stringify(snapshot);
        if (serialized === lastPublishedStatus) return;
        lastPublishedStatus = serialized;
        void bridge?.request("status.publish", snapshot).catch(() => undefined);
      });
      bridge.onEvent((name, data) => {
        if (name === "pi") {
          handlePiEvent(data as Record<string, unknown>);
        } else if (name === "queue") {
          applyQueueState(data as QueueStateEvent);
        } else if (name === "auth") {
          // spec 014: browser-OAuth login progress (single login at a time).
          applyAuthEvent(data as AuthLoginEventData);
        } else if (name === "ide") {
          // Editor action (e.g. "Explain with Pi"): pre-fill the composer and
          // switch to chat. The Composer consumes pendingPrompt and focuses.
          const d = (data ?? {}) as {
            kind?: string;
            text?: string;
            files?: unknown;
            fromDrop?: boolean;
            blocks?: unknown;
          };
          const dropStamp = d.fromDrop ? Date.now() : get().lastIdeDropAt;
          if (d.kind === "prompt") {
            const refs = toPendingRefs(d.files);
            set({
              tab: "chat",
              pendingPrompt: {
                text: String(d.text ?? ""),
                id: ++promptSeq,
                mode: "replace",
                ...(refs.length > 0 ? { refs } : {}),
              },
            });
          } else if (d.kind === "refs") {
            // Spec 015: "Add Directory / Send File" push references, not
            // prompt text. Successive right-clicks must accumulate (add two
            // directories in a row keeps both), so merge into whatever
            // pendingPrompt is already waiting instead of replacing it.
            const incoming = toPendingRefs(d.files);
            if (incoming.length === 0) return;
            const cur = get().pendingPrompt;
            if (cur) {
              set({
                tab: "chat",
                pendingPrompt: { ...cur, refs: [...(cur.refs ?? []), ...incoming], id: ++promptSeq },
                lastIdeDropAt: dropStamp,
              });
            } else {
              set({
                tab: "chat",
                pendingPrompt: { text: "", id: ++promptSeq, mode: "replace", refs: incoming },
                lastIdeDropAt: dropStamp,
              });
            }
          } else if (d.kind === "context") {
            // Issue #40: collected terminal / Problems context. Appends as
            // removable blocks — never touches pendingPrompt (draft preserved)
            // and never auto-sends.
            const blocks = toContextBlocks(d.blocks);
            if (blocks.length > 0) set({ tab: "chat", contextBlocks: [...get().contextBlocks, ...blocks] });
          }
        } else if (name === "theme") {
          const t = (data ?? {}) as { theme?: unknown };
          if (isAppTheme(t.theme)) applyIdeTheme(t.theme);
        } else if (name === "font") {
          const f = (data ?? {}) as Partial<FontEventData>;
          const sizes = {
            editorFontSize: f.editorFontSize,
            uiFontSize: f.uiFontSize,
          };
          set({ fontSizes: sizes });
          applyDocumentFont(get().fontSizePreference, sizes);
        } else if (name === "pi-disk-version") {
          // The on-disk installation moved (an external update). Keep the
          // running version untouched — it is still what the process runs.
          const dv = data as { version?: string };
          set({ piDiskVersion: dv.version ?? "" });
        } else if (name === "pi-state") {
          const st = data as {
            status: PiStore["piStatus"];
            version?: string;
            message?: string;
            stderr?: string;
            cause?: string;
            notice?: PiNotice;
          };
          // 051: 插件改了启动参数时要说出来（provider 没了 → 改用默认模型）。
          // But the notice is *temporary*, not a fixture: the banner shows only
          // when it differs from the one the user already dismissed. The
          // dismissal is remembered (per browser) so a pi restart reporting the
          // same fallback stays down; a genuinely different fallback surfaces.
          const reportedNotice = st.notice ?? null;
          const dismissed = get().dismissedNotice;
          const noticeGone =
            reportedNotice != null &&
            dismissed != null &&
            dismissed.provider === reportedNotice.provider &&
            dismissed.model === reportedNotice.model;
          set({
            piStatus: st.status,
            piVersion: st.version ?? get().piVersion,
            // 051: 病因优先——横幅标题是 pi 自己的错误行（`Unknown provider
            // "ds"`），不是那句没信息量的壳话（`pi process closed stdout
            // (exit code 1)`）。
            exitMessage: st.cause || st.message || "",
            exitStderr: st.stderr ?? "",
            piNotice: noticeGone ? null : reportedNotice,
            // D1: setStatus entries belong to the pi process. Leaving running
            // (exited, or a new process starting) clears the mirror wholesale —
            // old entries would be residue of a dead process.
            ...(st.status !== "running" ? { extensionStatuses: [] } : {}),
            // 缺陷 2: pi 退出（含实例被删）时，标题状态必须一并作废，否则
            // 重启 pi 后的新会话会沿用旧标题——autoTitled/llmTitled/manualTitle
            // 拦着不再命名，sessionName 又显示旧名。实例已不在，这条会话链路
            // 就该整体重置（磁盘上的会话文件保留，可恢复；只是在内存里不再
            // 假装它还是当前会话）。
            ...(st.status === "exited"
              ? { sessionName: undefined, manualTitle: false, autoTitled: false, llmTitled: false }
              : {}),
          });
          if (st.status === "running") {
            refreshMeta();
            // 051: the fallback must be the session's model, not a silent
            // override. pi started on its own default (the plugin withheld the
            // stale `--provider/--model`), so make the session reflect it —
            // on a live restart the store still holds the dead provider/model,
            // and nothing else re-reads get_state here (a fresh page's init()
            // already does, so this is a no-op there). Best-effort: a failed
            // read keeps the banner, which is still the actionable part.
            if (st.notice) void get().reconcileFallbackModel();
          }
        }
      });

      // 012 T121: exactly ONE envDetect per boot — SetupCard reads the gate.
      void get().detectSetup();
      try {
        const env = await bridge.request<{
          theme?: unknown;
          locale?: string;
          projectPath?: string;
          editorFontSize?: unknown;
          uiFontSize?: unknown;
        }>("env");
        if (isAppTheme(env.theme)) applyIdeTheme(env.theme);
        if (typeof env.editorFontSize === "number" || typeof env.uiFontSize === "number") {
          const sizes = { editorFontSize: env.editorFontSize, uiFontSize: env.uiFontSize } as Partial<FontEventData>;
          if (sizes.editorFontSize !== undefined || sizes.uiFontSize !== undefined) {
            set({ fontSizes: sizes });
            applyDocumentFont(get().fontSizePreference, sizes);
          }
        }
        set({ envLocale: String(env.locale ?? ""), projectPath: String(env.projectPath ?? "") });
      } catch {
        // standalone mock provides env as well; ignore failures
      }

      // Non-pi reads first: the approval policy (bundled pi-approve extension)
      // and preferences pi does not expose via get_state both live on the IDE
      // side (a policy file / PiUserPrefs) and never touch the pi process, so
      // they cannot trigger a cold start. Theme and language ride on them and
      // the first paint needs both, so they settle before ready flips.
      const b = bridge;
      await Promise.all([
        get().loadSource("policy", async () => {
          const policy = await b.request<{ mode?: string }>("approval.getPolicy");
          if (policy.mode === "yolo" || policy.mode === "ask") set({ approvalMode: policy.mode });
        }),
        get().loadSource("prefs", async () => {
          const prefs = await b.request<{
            autoRetry?: boolean;
            fontSizePreference?: unknown;
            chatWidthPreference?: unknown;
            theme?: unknown;
            language?: unknown;
            sendMode?: unknown;
          }>("config.getPrefs");
          if (typeof prefs.autoRetry === "boolean") set({ autoRetry: prefs.autoRetry });
          // Issue #37: IDE-side preferences win; localStorage only backs
          // standalone/mock runs.
          if (isFontSizePreference(prefs.fontSizePreference)) {
            set({ fontSizePreference: prefs.fontSizePreference, fontSizes: get().fontSizes });
            writeLocalFontSizePreference(prefs.fontSizePreference);
            applyDocumentFont(prefs.fontSizePreference, get().fontSizes);
          }
          if (isChatWidthPreference(prefs.chatWidthPreference)) {
            set({ chatWidthPreference: prefs.chatWidthPreference });
            writeLocalChatWidthPreference(prefs.chatWidthPreference);
            applyDocumentChatWidth(prefs.chatWidthPreference);
          }
          // Issue #39: an explicit IDE-side choice wins; "auto" (removed
          // option) and unknown values migrate to the default "steer". Only
          // when the IDE has no saved choice do we fall back to localStorage.
          if (isSendMode(prefs.sendMode)) {
            set({ sendMode: prefs.sendMode });
            writeLocalSendMode(prefs.sendMode);
          } else {
            // A legacy "auto" or unknown value resets to the default rather
            // than falling back to a stale localStorage copy.
            set({ sendMode: DEFAULT_SEND_MODE });
            writeLocalSendMode(DEFAULT_SEND_MODE);
          }
          // IDE-side preference wins over the dev localStorage fallback.
          if (isThemePreference(prefs.theme)) applyThemePreference(prefs.theme, false);
          if (typeof prefs.language === "string" && prefs.language !== "system" && !isRegistered(prefs.language)) {
            // D1: an unregistered leftover code is corrected back to "system".
            void b.request("config.setPrefs", { language: "system" }).catch(() => undefined);
          }
          // IDE pref wins; the localStorage copy covers standalone/mock runs.
          const stored =
            typeof prefs.language === "string" && (prefs.language === "system" || isRegistered(prefs.language))
              ? prefs.language
              : readLocalLanguagePreference();
          if (stored) set({ languagePref: stored });
        }),
      ]);

      // 008: resolve the language BEFORE the first paint — the base bundle is
      // synchronous, so worst case this is a no-op (FR-017).
      try {
        const language = await initI18n(get().languagePref, get().envLocale);
        set({ language });
      } catch (e) {
        // i18n must never block startup; a broken dictionary surfaces via the
        // ⟦key⟧ marker instead of a blank tool window — but never silently.
        console.warn("[i18n] init failed; staying on the fallback language", e);
      }

      // plugin-lazy-load: ready flips HERE, before any pi-dependent read. From
      // this point the panel renders (tabs / composer / status bar) and no
      // longer waits for pi's cold start. pi's process state and version arrive
      // later on the `pi-state` event (piStatus notStarted → starting → running);
      // issuing the reads below is what lazily starts pi on the Kotlin side,
      // exactly as an on-demand client() call would.
      set({ ready: true });

      // pi-dependent reads: each is an RPC the Kotlin side answers by lazily
      // starting the pi process. They run AFTER ready on purpose — the first
      // paint must not block on pi. The data still lands here (FR-4).
      await Promise.all([
        rpc<{ model?: ModelInfo; thinkingLevel?: string; isStreaming?: boolean; sessionName?: string; sessionId?: string; autoCompactionEnabled?: boolean }>(
          b,
          { type: "get_state" },
        ).then((s) =>
          set({
            model: s.model,
            thinkingLevel: s.thinkingLevel ?? "medium",
            isStreaming: Boolean(s.isStreaming),
            sessionName: s.sessionName,
            sessionId: s.sessionId,
            autoCompaction: typeof s.autoCompactionEnabled === "boolean" ? s.autoCompactionEnabled : null,
          }),
        ).catch(() => undefined),
        get().loadSource("models", async () => {
          const r = await rpc<{ models: ModelInfo[] }>(b, { type: "get_available_models" });
          set({ models: r.models ?? [] });
        }),
        get().loadSource("thinkingLevels", async () => {
          const r = await rpc<{ levels: string[] }>(b, { type: "get_available_thinking_levels" });
          set({ thinkingLevels: r.levels ?? [] });
        }),
        get().refreshCommands(),
        get().refreshStats(),
      ]);

      // Replay the current session so a reopened tool window shows history.
      try {
        const messages = await rpc<{ messages: unknown[] }>(bridge, { type: "get_messages" });
        const restored = itemsFromMessages(messages.messages ?? []);
        if (restored.length > 0) set({ items: restored });
        // FR-011 channel D: the same replay carries the sub-agent records.
        set({ subagentRuns: subagentRunsFromMessages(messages.messages ?? []) });
      } catch {
        // mock bridge without get_messages support
      }

      // Restore the queue mirror (webview reload, spec 005 FR-001).
      void get().refreshQueue();

      // Re-apply the persisted auto-retry choice to the fresh pi process.
      const retry = get().autoRetry;
      if (retry != null) void get().setAutoRetry(retry);
    },

    async send(text: string, mode: SendMode) {
      await get().sendImages(text, [], mode);
    },

    async sendImages(text: string, images: Array<{ data: string; mimeType: string }>, mode: SendMode) {
      if (!bridge) return;
      if (!text.trim() && images.length === 0) return;
      hideSuggestion();
      const activeBridge = bridge;
      const activeEpoch = get().sessionEpoch;
      // 缺陷 2: pi 已退出（实例已删）时绝不把消息发给一个不存在的进程。
      // notStarted / starting 时允许发送：prompt RPC 会按需启动 pi；这也是懒加载
      // 契约要求的行为，不能要求用户先等 status-dot 变 running 再点击发送。
      if (get().piStatus === "exited") {
        const item = emptyItem("system", [
          { kind: "text", text: t("notice.send.piNotRunning", { status: get().piStatus }), done: true },
        ]);
        item.done = true;
        item.isError = true;
        set({ items: [...get().items, item] });
        return;
      }
      const { isStreaming } = get();
      if (isStreaming) {
        if (mode === "immediate") {
          // Issue #39: interrupt the run, wait for session idle, then prompt.
          // The message never enters pi's queue; an existing queue is parked
          // by the abort handler with pauseReason="aborted".
          const seq = ++immediateSeq;
          const isCurrent = () => seq === immediateSeq && activeEpoch === get().sessionEpoch;
          let settleResolve: (() => void) | null = null;
          const settled = new Promise<void>((resolve) => {
            settleResolve = resolve;
          });
          const onSettled = () => {
            if (get().isStreaming) return;
            settleResolve?.();
            settleResolve = null;
            unsubscribeSettled();
          };
          const unsubscribeSettled = usePiStore.subscribe(onSettled);
          onSettled();
          try {
            await rpc(activeBridge, { type: "abort" });
          } catch (e) {
            settleResolve = null;
            unsubscribeSettled();
            if (isCurrent()) appendError(t("error.sendImmediate.abortFailed", { msg: (e as Error).message }));
            return;
          }
          if (!isCurrent()) return;
          const idle = await Promise.race([
            settled,
            new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), IMMEDIATE_IDLE_TIMEOUT_MS)),
          ]);
          settleResolve = null;
          unsubscribeSettled();
          if (idle === "timeout") {
            if (isCurrent()) appendError(t("error.sendImmediate.timeout"));
            return;
          }
          if (!isCurrent()) {
            return;
          }
          // Refresh the queue mirror so the "aborted / parked" state reaches
          // the UI before the new run starts.
          void get().refreshQueue();
          await sendPromptDirect(activeBridge, text, images, activeEpoch, seq, isCurrent);
          return;
        }
        // steer / followUp join the queue (spec 005); steer fires an插话 into
        // the running turn.
        const queueMode: QueueMode = mode === "steer" ? "steer" : "followUp";
        try {
          const res = await activeBridge.request<{ ok: boolean; retained?: boolean; error?: string }>(
            "queue.enqueue",
            {
              mode: queueMode,
              text,
              images: images.map((img) => ({ data: img.data, mimeType: img.mimeType })),
            },
          );
          if (!res.ok && !res.retained) {
            appendError(t("error.queueEnqueue.failed", { msg: res.error ?? t("error.queueEnqueue.unknown") }));
          }
        } catch (e) {
          appendError(t("error.queueEnqueue.failed", { msg: (e as Error).message }));
          return;
        }
        if (queueMode === "steer") {
          // Fire-and-trace (plan decision 5): render the fire immediately with
          // the「插话」badge; the next replay drops it once pi has recorded the
          // real user message — the transcript is the only source of truth.
          const item = emptyItem("user", [
            { kind: "text", text, done: true },
            ...images.map((img) => ({ kind: "image" as const, data: img.data, mimeType: img.mimeType })),
          ]);
          item.done = true;
          item.ephemeral = true;
          item.steer = true;
          // Issue #8 FR-003: a fresh steer starts in the queue.
          item.steerState = "queued";
          // A new steer with the same text is a new entry: the old withdrawal
          // marker must not shadow it.
          withdrawnSteerTexts.delete(text);
          set({ items: [...get().items, item] });
        }
        return;
      }
      // Issue #39: idle always sends directly, independent of the mode setting.
      await sendPromptDirect(activeBridge, text, images, activeEpoch, null, null);
    },

    async resolveRefs(inputs) {
      if (inputs.length === 0) return [];
      if (!bridge) return inputs;
      try {
        const res = await bridge.request<{ refs?: Array<{ path?: unknown; dir?: unknown }> }>("files.relpath", {
          paths: inputs.map((i) => ({ path: i.path, dir: i.dir })),
        });
        const refs = toPendingRefs(res.refs);
        return refs.length > 0 ? refs : inputs;
      } catch {
        // An older IDE side without the RPC: the raw paths still work —
        // pi reads absolute paths just fine. This is only cosmetic.
        return inputs;
      }
    },

    /** 044 FR-012: text → temp file → insertable absolute path. */
    async savePasteToTempFile(text) {
      if (!bridge) return { ok: false, error: "no bridge" };
      try {
        const res = await bridge.request<{ path?: string }>("files.saveTemp", { text });
        return res.path ? { ok: true, path: res.path } : { ok: false, error: "no path returned" };
      } catch (e) {
        // Write failure must not lose the content — the caller keeps the
        // folded chip and the user can retry or send inline (FR-013).
        return { ok: false, error: (e as Error).message };
      }
    },

    /** 041 FR-002/FR-007: snippet → read-only IDE tab; false lets the button flash ✗. */
    async openSnippet(language, text) {
      if (!bridge) return false;
      try {
        // The mock resolves `{ok:false}`; the JCEF transport rejects. Handle
        // both so the failure flash behaves identically everywhere.
        const res = await bridge.request<{ ok?: boolean }>("ide.openSnippet", { language, text });
        return res?.ok !== false;
      } catch {
        return false;
      }
    },

    /** 044 FR-014: batch existence check; fail-open on transport errors. */
    async checkTempRefs(paths) {
      if (paths.length === 0) return {};
      if (!bridge) return Object.fromEntries(paths.map((p) => [p, true]));
      try {
        const res = await bridge.request<{ exists?: boolean[] }>("files.exist", { paths });
        const flags = res.exists ?? [];
        return Object.fromEntries(paths.map((p, i) => [p, flags[i] !== false]));
      } catch {
        return Object.fromEntries(paths.map((p) => [p, true]));
      }
    },

    async takeDroppedRefs() {
      if (!bridge) return [];
      try {
        const res = await bridge.request<{ refs?: Array<{ path?: unknown; dir?: unknown }> }>("files.takeDrop");
        return toPendingRefs(res.refs);
      } catch {
        // Older IDE side: no such RPC. The DataTransfer fallback still runs.
        return [];
      }
    },

    async pickFiles() {
      if (!bridge) return [];
      try {
        const res = await bridge.request<{ files?: unknown }>("ide.pickFiles");
        return toPickedFiles(res.files);
      } catch {
        // The dialog failed or the IDE side is too old: nothing was picked.
        return [];
      }
    },

    async takeClipboardFiles(names) {
      if (!bridge || names.length === 0) return [];
      try {
        const res = await bridge.request<{ matches?: unknown }>("files.takeClipboard", { names });
        return toClipboardMatches(res.matches);
      } catch {
        // The IDE side could not read the clipboard: nothing was located.
        return [];
      }
    },

    async abort() {
      if (!bridge) return;
      // Approval cards belong to the run being aborted.
      set({ approvals: [] });
      hideSuggestion();
      try {
        await rpc(bridge, { type: "abort" });
      } catch {
        // ignore: state events will settle the UI
      }
    },

    // -- message queue (spec 005) --------------------------------------------

    async refreshQueue() {
      if (!bridge) return;
      try {
        const state = await bridge.request<QueueState>("queue.get");
        applyQueueState(state);
      } catch {
        // A bridge without queue support keeps the empty default; the mirror
        // stays driven by "queue" events once operations start flowing.
      }
    },

    async queueMove(id: string, delta: number) {
      if (!bridge) return;
      try {
        await bridge.request("queue.move", { id, delta });
      } catch (e) {
        appendError(t("error.queueMove.failed", { msg: (e as Error).message }));
      }
      // Success pushes a queue_state snapshot; a rejection (at edge) changes
      // nothing, so no extra refresh is needed.
    },

    async queueRemove(id: string) {
      if (!bridge) return;
      // Issue #8: the frontend withdrew this entry itself, so it says so
      // BEFORE the request — the queue snapshot that comes back would
      // otherwise read the disappearance as "pi injected it" (FR-004).
      const text = queueItemText(id);
      if (text) withdrawnSteerTexts.add(text);
      try {
        const res = await bridge.request<{ ok?: boolean }>("queue.remove", { id });
        if (res?.ok === false) {
          // The entry is still in the queue → the transcript copy stays too.
          if (text) withdrawnSteerTexts.delete(text);
          return;
        }
        // The entry is gone from the queue: its transcript copy goes with it,
        // otherwise "not in the queue but still in the transcript" is the very
        // ambiguity this issue is about.
        if (text) {
          set((state) => ({
            items: dropOneSteerCopy(state.items, text),
          }));
        }
      } catch (e) {
        if (text) withdrawnSteerTexts.delete(text);
        appendError(t("error.queueRemove.failed", { msg: (e as Error).message }));
      }
    },

    async queueRestore(id: string) {
      if (!bridge) return false;
      // Issue #8: mark the withdrawal BEFORE the request — the queue snapshot
      // that comes back would otherwise read the disappearance as "pi
      // injected it" and mark the transcript copy as injected (FR-004).
      const mirrored = queueItemText(id);
      if (mirrored) withdrawnSteerTexts.add(mirrored);
      // FR-001/FR-004: a steer that is still queued leaves the transcript
      // with the queue entry (the user is editing it); one that pi already
      // took stays in the transcript — it is in pi's context now and must
      // not be withdrawn silently.
      const restoredText = mirrored;
      const injected = get().items.some(
        (item) => item.steer && item.steerState === "injected" && steerItemText(item) === restoredText,
      );
      const newItems = injected ? get().items : dropOneSteerCopy(get().items, restoredText);
      // When the mirror still holds the entry, apply the take-back
      // SYNCHRONOUSLY so the draft is back in the composer before the user
      // can type. Awaiting the RPC first let an immediate edit race the
      // restore and append the old draft onto the new one ("edit
      // meedited version"). A mirror that is empty (pi already took the
      // steer) falls back to the authoritative RPC below.
      if (mirrored) {
        set({
          pendingPrompt: {
            text: mirrored,
            id: ++promptSeq,
            mode: "restore",
            images: get().queue.items.find((item) => item.id === id)?.images ?? [],
          },
          items: newItems,
        });
        if (injected) {
          // FR-004: no silent withdrawal — say it in words, not with a bare
          // error code the user cannot read.
          appendError(t("queue.restore.injected"));
        }
      }
      try {
        const res = await bridge.request<{
          ok: boolean;
          text?: string;
          images?: QueueImage[];
          error?: string;
        }>("queue.restore", { id });
        if (!res.ok) {
          if (mirrored) withdrawnSteerTexts.delete(mirrored);
          appendError(res.error ?? t("error.queueRestore.failed", { msg: "" }));
          return false;
        }
        if (!mirrored) {
          // The mirror was empty/stale — apply the authoritative text now.
          const authText = res.text ?? "";
          const authInjected = get().items.some(
            (item) => item.steer && item.steerState === "injected" && steerItemText(item) === authText,
          );
          set({
            pendingPrompt: {
              text: authText,
              id: ++promptSeq,
              mode: "restore",
              images: res.images ?? [],
            },
            items: authInjected ? get().items : dropOneSteerCopy(get().items, authText),
          });
          if (authInjected) {
            appendError(t("queue.restore.injected"));
          }
        }
        return true;
      } catch (e) {
        if (mirrored) withdrawnSteerTexts.delete(mirrored);
        appendError(t("error.queueRestore.failed", { msg: (e as Error).message }));
        return false;
      }
    },

    async queuePromote(id: string) {
      if (!bridge) return;
      try {
        await bridge.request("queue.promote", { id });
      } catch (e) {
        appendError(t("error.queuePromote.failed", { msg: (e as Error).message }));
      }
    },

    async queueResume() {
      if (!bridge) return;
      try {
        await bridge.request("queue.resume");
      } catch (e) {
        appendError(t("error.queueResume.failed", { msg: (e as Error).message }));
      }
    },

    async queueClear() {
      if (!bridge) return;
      try {
        await bridge.request("queue.clear");
      } catch (e) {
        appendError(t("error.queueClear.failed", { msg: (e as Error).message }));
      }
    },

    queueDismissDrift() {
      set({ driftAck: true });
    },

    async confirmQueueDiscard(proceed: boolean) {
      const confirm = get().queueDiscardConfirm;
      set({ queueDiscardConfirm: null });
      if (!confirm || !proceed) return;
      await get().queueClear();
      // Drop the local snapshot too: the session change below re-checks the
      // queue, and the pushed snapshot may not have arrived yet.
      set({ queue: { items: [], paused: false, pauseReason: null, drift: false } });
      if (confirm.kind === "new") {
        await runNewSession();
      } else if (confirm.file) {
        await get().switchSession(confirm.file);
      }
    },

    askConfirm(request: ConfirmRequest) {
      set({ confirm: request });
    },

    closeConfirm() {
      set({ confirm: null });
    },

    applyAuthEvent(data: AuthLoginEventData) {
      applyAuthEvent(data);
    },

    resetAuthLogin() {
      set({
        authLogin: { phase: "idle", provider: null, events: [], browserOpened: false, prompt: null, done: null },
      });
    },

    async newSession() {
      if (!bridge) return;
      const state = get();
      // 007 FR-011: an empty, idle session has nothing to lose — asking there
      // would be pure noise.
      const hasContent = state.items.length > 0 || state.isStreaming;
      if (!hasContent) {
        await runNewSession();
        return;
      }
      // i18n: confirm.newSession.title / .streaming / .confirm / .cancel
      const streaming = state.isStreaming;
      state.askConfirm({
        title: streaming ? t("confirm.newSession.titleStreaming") : t("confirm.newSession.title"),
        message: streaming ? t("confirm.newSession.messageStreaming") : t("confirm.newSession.message"),
        confirmLabel: t("confirm.newSession.confirm"),
        danger: streaming,
        onConfirm: runNewSession,
      });
    },

    async compact() {
      if (!bridge) return;
      try {
        const result = await rpc<{ tokensBefore?: number; estimatedTokensAfter?: number }>(bridge, { type: "compact" });
        const item = emptyItem("system", [
          {
            kind: "text",
            // 031: copy snapshotted at generation time; tokens grouped per locale (FR-005/010).
            text: t("notice.compaction.end", {
              before: formatTokens(result.tokensBefore),
              after: formatTokens(result.estimatedTokensAfter),
            }),
            done: true,
          },
        ]);
        item.done = true;
        set({ items: [...get().items, item] });
        await get().refreshStats();
      } catch (e) {
        const item = emptyItem("system", [
          { kind: "text", text: t("notice.compaction.failed", { msg: (e as Error).message }), done: true },
        ]);
        item.done = true;
        item.isError = true;
        set({ items: [...get().items, item] });
      }
    },

    async restartPi() {
      if (!bridge) return;
      immediateSeq += 1;
      set((state) => ({ sessionEpoch: state.sessionEpoch + 1 }));
      try {
        await bridge.request("rpc.restart");
        set({ items: [], stats: undefined, aborted: false, isStreaming: false });
        await get().refreshStats();
        await get().replayMessages();
        // A restarted process re-reads auth.json and models.json: the catalog
        // may legitimately differ now (spec 017).
        void get().reloadModels();
      } catch (e) {
        const item = emptyItem("system", [
          { kind: "text", text: t("error.restart.failed", { msg: (e as Error).message }), done: true },
        ]);
        item.done = true;
        item.isError = true;
        set({ items: [...get().items, item] });
      }
    },

    async refreshSessions() {
      if (!bridge) return;
      const b = bridge;
      await get().loadSource("sessions", async () => {
        const result = await b.request<{ sessions: SessionInfo[] }>("sessions.list");
        set({ sessions: result.sessions ?? [] });
      });
    },

    async switchSession(file: string): Promise<boolean> {
      if (!bridge) return false;
      immediateSeq += 1;
      set((state) => ({ sessionEpoch: state.sessionEpoch + 1 }));
      // FR-012: confirm before a session change discards queued entries.
      if (get().queue.items.length > 0) {
        set({ queueDiscardConfirm: { count: get().queue.items.length, kind: "switch", file } });
        return false;
      }
      const b = bridge;
      const startedAt = performance.now();
      // 030: bumping the generation is what makes this click "the newest one";
      // the runner below re-reads it per round instead of capturing it here.
      ++switchSeq;
      // Captured before the optimistic set below clears it — the abort must
      // still happen for a run that was streaming at click time.
      const wasStreaming = get().isStreaming;
      // D2: a frame still pending from the old session must not flush into the
      // target one; the snapshot reset lives in the set below.
      subagentPending = undefined;

      // 021 D3: jump first, fill later. Everything the user can see switches
      // to the target in this one synchronous set (+ repaint); the RPCs below
      // only fill in content, so T1/T2 no longer depend on pi.
      set({
        pendingSwitch: { kind: "history", file, startedAt },
        items: [],
        stats: undefined,
        aborted: false,
        isStreaming: false,
        tab: "chat",
        editing: null,
        manualTitle: false,
        autoTitled: false,
        llmTitled: false,
        editingSessionTitle: null,
        // 006 FR-015: outline/search reset on session switch (no stale hits).
        outlineOpen: false,
        search: { open: false, query: "", index: 0 },
        pendingSearchJump: null,
        // D2: the old session's job snapshot must not leak into the target
        // session; `seen` stays (installed-ness is machine-level).
        subagentAsync: { seen: get().subagentAsync.seen, snapshot: null, updatedAt: Date.now() },
        // FR-011 channel D: same rule for the transcript-rebuilt runs.
        subagentRuns: [],
      });
      requestRepaint();
      perfMark("switch.pending", startedAt, { kind: "history" });

      // 030: single-flight. The view has already jumped to this target above,
      // so a switch that is still on the wire only has to be told where to go
      // next — it relays there when it finishes (see the loop below). The tap
      // that gets queued stays pending until its own round runs, so callers can
      // still await "did my session become the visible one".
      if (switchBusy) {
        switchQueued?.settle(false); // superseded before it ever got a round
        return new Promise<boolean>((resolve) => {
          switchQueued = { file, settle: resolve };
        });
      }

      /** One switch: RPC, three reads, paint. Resolves `true` only when this
       *  target is what the screen ends up showing; its seq check decides that,
       *  so a relay round that gets overtaken again drops its content instead
       *  of flashing it and reports `false` to whoever awaited it. */
      const runSwitch = async (target: string, at: number, seqAt: number, doAbort: boolean): Promise<boolean> => {
        try {
          // A run still tied to the old session would keep streaming into the
          // new one — but abort after the visible switch, so the user waits on
          // the page they asked for instead of on the old run settling. 026: a
          // hung abort is the suspected stuck-switch trigger, so it gets its own
          // deadline and a hung one fails the switch (reason=abort_timeout)
          // instead of parking the placeholder forever. Only the first round can
          // owe an abort — the optimistic set cleared isStreaming.
          if (doAbort) {
            await withTimeout(get().abort(), SWITCH_ABORT_TIMEOUT_MS, "abort");
          }
          await withTimeout(rpc(b, { type: "switch_session", sessionPath: target }), SWITCH_RPC_TIMEOUT_MS, "switch_session");

          // 021 D3: three independent reads in parallel, one set. Sequential
          // awaits added ~330ms of pure latency; separate sets would flash.
          // 026: each read is bounded, but a read timeout only degrades to empty
          // content (the catch below) — it must not fail the switch (FR-006).
          const [messages, stats, state] = await Promise.all([
            withTimeout(rpc<{ messages: unknown[] }>(b, { type: "get_messages" }), SWITCH_READ_TIMEOUT_MS, "get_messages").catch(
              () => ({ messages: [] as unknown[] }),
            ),
            withTimeout(rpc<SessionStats>(b, { type: "get_session_stats" }), SWITCH_READ_TIMEOUT_MS, "get_session_stats").catch(
              () => undefined,
            ),
            withTimeout(
              rpc<{ sessionName?: string; sessionId?: string; model?: ModelInfo; thinkingLevel?: string }>(b, {
                type: "get_state",
              }),
              SWITCH_READ_TIMEOUT_MS,
              "get_state",
            ).catch(() => undefined),
          ]);
          if (seqAt !== switchSeq) {
            clearOwnPending(at); // 026 FR-003: D8 drop still cleans itself
            return false; // D8: a newer target owns the screen
          }

          set({
            items: itemsFromMessages(messages.messages ?? []).filter((i) => !i.ephemeral),
            // FR-011 channel D: sub-agent runs belong to the session that
            // spawned them — they never leak across a session switch.
            subagentRuns: subagentRunsFromMessages(messages.messages ?? []),
            stats,
            sessionName: state?.sessionName,
            sessionId: state?.sessionId,
            model: state?.model,
            thinkingLevel: state?.thinkingLevel ?? "medium",
            pendingSwitch: null,
            // 026 FR-005: also covers late-success-after-timeout — the target
            // came through after all, so the retry bar must go.
            retrySwitch: null,
          });
          perfMark("switch.content", at, { kind: "history" });
          requestRepaint();
          perfMark("switch.ready", at, { kind: "history" });
          return true;
        } catch (e) {
          if (seqAt !== switchSeq) {
            clearOwnPending(at); // 026 FR-003: a stale failure still cleans itself
            return false;
          }
          // 026 FR-007: timeout and RPC refusal are the same failure to the
          // user, but the log keeps them apart for real-machine attribution.
          perfMark("switch.failed", at, { reason: switchFailReason(e) });
          // D3/Q3: land back on the list rather than on an empty transcript.
          // 026 FR-005: remember the target so the retry bar can re-fire it.
          set({ pendingSwitch: null, tab: "sessions", items: [], retrySwitch: target });
          appendError(t("error.switchSession.failed", { msg: (e as Error).message }));
          return false;
        }
      };

      switchBusy = true;
      try {
        let target = file;
        let at = startedAt;
        let doAbort = wasStreaming;
        /** Settles the tap that queued this round (the first round's caller is
         *  the runner itself and gets `result` instead). */
        let settleRound: ((ok: boolean) => void) | null = null;
        let result = false;
        let first = true;
        // Relay to whatever was asked for while this switch was in flight. Each
        // round re-reads the newest target, so it converges even while taps keep
        // arriving; a target re-picked after being queued runs again rather than
        // being skipped, because its own seq is what the paint is gated on.
        for (;;) {
          const seqAt = switchSeq;
          const ok = await runSwitch(target, at, seqAt, doAbort);
          if (first) {
            result = ok;
            first = false;
          }
          settleRound?.(ok);
          const next = switchQueued;
          switchQueued = null;
          if (next == null) break;
          target = next.file;
          settleRound = next.settle;
          at = performance.now();
          doAbort = false;
        }
        return result;
      } finally {
        switchBusy = false;
        // A tap that arrived in the last sync window (between the queue read and
        // here) would otherwise wait forever; it never got a round, so it failed.
        const leftover = switchQueued;
        switchQueued = null;
        leftover?.settle(false);
      }
    },

    async retryLastSwitch() {
      const file = get().retrySwitch;
      if (!file) return;
      await get().switchSession(file);
    },

    clearRetrySwitch() {
      set({ retrySwitch: null });
    },

    async renameSession(name: string, manual = true) {
      if (!bridge) return false;
      try {
        await rpc(bridge, { type: "set_session_name", name });
        set({ sessionName: name, manualTitle: manual });
        await get().refreshSessions();
        return true;
      } catch (e) {
        const item = emptyItem("system", [
          { kind: "text", text: t("notice.rename.failed", { msg: (e as Error).message }), done: true },
        ]);
        item.done = true;
        item.isError = true;
        set({ items: [...get().items, item] });
        return false;
      }
    },

    async detectSetup(force = false) {
      const b = bridge;
      if (!b) return;
      if (!force && get().setupGate.state !== "loading") return;
      try {
        const api = manageApi(b);
        const result = await api.envDetect();
        if (!result.ok) {
          // Never a lock: the main UI stays, the error is visible (T122).
          set({ setupGate: { needsSetup: false, state: "error", error: result.error } });
          return;
        }
        set({
          setupGate: {
            needsSetup: result.needsSetup === true,
            state: "ready",
            env: result,
          },
        });
      } catch (e) {
        set({ setupGate: { needsSetup: false, state: "error", error: (e as Error).message } });
      }
    },

    setManageTab(tab) {
      set({ manageTab: tab });
    },

    openImagePreview(itemId: number, blockIndex: number) {
      set({ imagePreview: { itemId, blockIndex } });
    },

    closeImagePreview() {
      set({ imagePreview: null });
    },

    openReadingPreview(payload: ReadingPreviewPayload) {
      set({ readingPreview: payload });
    },

    closeReadingPreview() {
      set({ readingPreview: null });
    },

    openComposerPreview(images: Array<{ src: string; label: string }>, index: number) {
      set({ composerPreview: { images, index } });
    },

    closeComposerPreview() {
      set({ composerPreview: null });
    },

    offerProviderStep() {
      set({ providerStep: "offered" });
    },

    async dismissProviderStep(skip: boolean) {
      set({ providerStep: "hidden" });
      if (skip) {
        try {
          const b = bridge;
          if (b) await b.request("config.setPrefs", { providerSetupSkipped: true });
        } catch {
          // a failed skip write must not keep the card up: it is already gone
        }
      }
    },

    beginEditSessionTitle(file?: string) {
      const target =
        file ??
        get().sessions.find((s) => s.id && s.id === get().sessionId)?.file ??
        // The live session may not be listed yet (no file on disk): the
        // status bar can still rename it through pi's set_session_name.
        "current";
      set({ editingSessionTitle: target });
    },

    cancelEditSessionTitle() {
      set({ editingSessionTitle: null });
    },

    async submitSessionTitle(name: string) {
      const verdict = validateSessionTitle(name);
      if (verdict !== "ok") return verdict;
      const target = get().editingSessionTitle;
      const currentFile = get().sessions.find((s) => s.id && s.id === get().sessionId)?.file;
      // The live session goes through pi (its process owns the file and the
      // status-bar name); any other row renames the file directly.
      const ok =
        target && target !== "current" && target !== currentFile
          ? await get().renameSessionFile(target, name.trim())
          : await get().renameSession(name.trim(), true);
      if (ok) set({ editingSessionTitle: null });
      return ok ? "ok" : "failed";
    },

    async renameSessionFile(file: string, name: string) {
      if (!bridge) return false;
      try {
        await bridge.request("sessions.rename", { file, name });
        await get().refreshSessions();
        return true;
      } catch {
        // The editor stays open (submitSessionTitle keeps it); the old name
        // is untouched on disk, so a retry is always safe.
        return false;
      }
    },

    /**
     * 024 US1: the clipboard gets two lines — title, then ID — straight from
     * the same fields the row renders. A missing id is rare (half-written
     * file) but must not fake success: the title alone lands, with a visible
     * note (FR-001/FR-002).
     */
    async copySessionInfo(file: string) {
      const s = get().sessions.find((x) => x.file === file);
      const title = s?.name || s?.preview?.slice(0, 60) || s?.id || "Untitled";
      const id = s?.id;
      const ok = await copyText(id ? `${title}\n${id}` : title);
      if (!ok) {
        showSessionsNotice(t("sessions.copyFailed"), "error");
        return;
      }
      if (!id) {
        showSessionsNotice(t("sessions.copyNoId"), "error");
        return;
      }
      showSessionsNotice(t("sessions.copied"), "info");
    },

    /**
     * 024 US2/US3: full-copy fork from the session list, replacing the old
     * clone button. pi's `clone` RPC only works on the live session (its
     * sessionPath argument is silently ignored — the "always copies the top
     * row" bug), so:
     * - the live session goes through the `clone` RPC, no sessionPath;
     * - any other row goes through the `sessions.fork` bridge (a one-shot
     *   `pi --mode rpc --fork` process) and must not disturb what's on screen.
     * Single-flight (FR-007): one list-level fork at a time; other rows get a
     * notice instead of a disabled button.
     */
    async forkSessionFromList(file: string) {
      const b = bridge;
      if (!b) return;
      if (get().forkingFile) {
        if (get().forkingFile === file) return; // already running for this row
        showSessionsNotice(t("sessions.forkBusyOther"), "error");
        return;
      }
      const currentFile = get().sessions.find((s) => s.id === get().sessionId)?.file;
      const isLive = file === currentFile;
      set({ forkingFile: file });
      try {
        if (isLive) {
          // FR-004: same semantics as today's clone — minus the bogus
          // sessionPath argument — plus the 018 (fork) title suffix.
          const result = await rpc<{ cancelled?: boolean }>(b, { type: "clone" });
          if (result?.cancelled) {
            showSessionsNotice(t("error.clone.cancelled"), "error");
            return;
          }
          await syncAfterBranch();
          await applyForkSuffix();
        } else {
          // FR-005: a one-shot process on disk; the live session, the draft
          // and any stream are untouched. 30s deadline (FR-006) — pi exits by
          // itself right after forking, so this is only a stuck-process guard.
          const forked = await b.request<{ ok: boolean; file: string }>("sessions.fork", { file }, 30_000);
          // 018's suffix rule: an inherited name gets " (fork)" appended, an
          // unnamed parent stays unnamed for the auto-titler.
          const source = get().sessions.find((s) => s.file === file);
          const inherited = source?.name || "";
          if (inherited && !inherited.endsWith(t("session.forkSuffix"))) {
            await b.request("sessions.rename", { file: forked.file, name: `${inherited}${t("session.forkSuffix")}` });
          }
          await get().refreshSessions();
          showSessionsNotice(t("sessions.forkDone"), "info");
        }
      } catch (e) {
        showSessionsNotice(t("sessions.forkFailed", { msg: (e as Error).message }), "error");
        // US3: no ghost row — drop anything the failed run might have half-registered.
        await get().refreshSessions();
      } finally {
        set({ forkingFile: null });
      }
    },

    async deleteSession(file: string) {
      if (!bridge) return;
      const name = get().sessions.find((s) => s.file === file)?.name;
      get().askConfirm({
        title: t("confirm.deleteSession.title"),
        message: name ? t("confirm.deleteSession.named", { name }) : t("confirm.deleteSession.unnamed"),
        confirmLabel: t("common.delete"),
        danger: true,
        // runDeleteSession starts a fresh session when the deleted file was the
        // one on screen, so the chat never points at a dead file.
        onConfirm: () => runDeleteSession(file),
      });
    },

    async forkSession() {
      if (!bridge) return;
      if (get().isStreaming) {
        appendError(t("error.fork.busy"));
        return;
      }
      // i18n: confirm.fork.title / .message / .fork / .cancel
      get().askConfirm({
        title: t("confirm.fork.title"),
        message: t("confirm.fork.message"),
        confirmLabel: t("confirm.fork.confirm"),
        onConfirm: runForkSession,
      });
    },

    async cloneSession() {
      if (!bridge) return;
      if (get().isStreaming) {
        appendError(t("error.fork.busy"));
        return;
      }
      if (get().editing) {
        appendError(t("error.fork.editing"));
        return;
      }
      // pi refuses to clone a session that was never saved (agent-session-runtime
      // "This session has not been saved yet"). The UI knows it is empty, so
      // answer in the user's language instead of letting the English error
      // bubble up (found on the PyCharm real machine 2026-11-28).
      if (get().items.length === 0) {
        appendError(t("error.clone.empty"));
        return;
      }
      // i18n: confirm.clone.title / .message / .clone / .cancel
      get().askConfirm({
        title: t("confirm.clone.title"),
        message: t("confirm.clone.message"),
        confirmLabel: t("confirm.clone.confirm"),
        onConfirm: runCloneSession,
      });
    },

    async forkAtItem(itemId: number) {
      if (!bridge) return;
      if (get().isStreaming) {
        appendError(t("error.fork.busy"));
        return;
      }
      const items = get().items;
      const end = roundEndIndex(items, items.findIndex((i) => i.id === itemId));
      if (end < 0) {
        appendError(t("error.fork.notReply"));
        return;
      }
      // 023 D3: the copy is derived from the same normalised item the branch
      // point uses — otherwise a mid-round click would show "content after it
      // is dropped" while the branch actually keeps the whole round.
      const item = items[end];
      // "Last reply" is asked per role, like the action matrix does: a trailing
      // system notice must not turn the last answer into a middle one.
      const lastReply = [...items].reverse().find((i) => i.role === "assistant");
      const isLast = lastReply?.id === item.id;
      // i18n: confirm.forkReply.title / .message / .last / .fork / .cancel
      get().askConfirm({
        title: t("confirm.forkAt.title"),
        message: isLast ? t("confirm.forkAt.last") : t("confirm.forkAt.middle"),
        confirmLabel: t("confirm.fork.confirm"),
        onConfirm: () => runForkAtItem(itemId),
      });
    },

    async exportSession(file: string) {
      if (!bridge) return;
      try {
        // The IDE side opens the save dialog and fires a balloon with the
        // chosen path; nothing to render here.
        await bridge.request("sessions.exportHtml", { file });
      } catch (e) {
        const item = emptyItem("system", [
          { kind: "text", text: t("notice.export.failed", { msg: (e as Error).message }), done: true },
        ]);
        item.done = true;
        item.isError = true;
        set({ items: [...get().items, item] });
      }
    },

    async replayMessages() {
      if (!bridge) return;
      try {
        const messages = await rpc<{ messages: unknown[] }>(bridge, { type: "get_messages" });
        // Ephemeral items (steer fire traces) never survive a replay: pi
        // records the real message itself, and the transcript wins (plan 5).
        const restored = itemsFromMessages(messages.messages ?? []).filter((i) => !i.ephemeral);
        set({ items: restored });
        // FR-011 channel D: refresh the sub-agent runs with the same replay.
        set({ subagentRuns: subagentRunsFromMessages(messages.messages ?? []) });
      } catch {
        // mock bridge without get_messages support
      }
    },

    async setModel(provider: string, modelId: string) {
      if (!bridge) return;
      try {
        const model = await rpc<ModelInfo>(bridge, { type: "set_model", provider, modelId });
        // 051: 用户自己选了模型，之前那条「provider 没了，已改用默认模型」的
        // 告知就此作废。清掉 dismissed 记忆，让将来一次真正的回退能再次弹出。
        set({ model, piNotice: null, dismissedNotice: null });
        writeDismissedNotice(null);
        // Remember across restarts: the next pi process starts with this model.
        void bridge.request("config.setLastModel", { provider, model: modelId }).catch(() => undefined);
      } catch (e) {
        const item = emptyItem("system", [
          { kind: "text", text: t("notice.setModel.failed", { msg: (e as Error).message }), done: true },
        ]);
        item.done = true;
        item.isError = true;
        set({ items: [...get().items, item] });
      }
    },

    dismissPiNotice() {
      // 051: the notice is temporary, not a fixture — the user closes it and it
      // stays down. Keyed to the notice itself (not a flag) so the *same*
      // fallback stays dismissed across a pi restart / page reload while a
      // genuinely different fallback still surfaces. The banner hides at once;
      // the pi-state handler later reconciles it against the dismissal.
      const n = get().piNotice;
      if (n) {
        set({ piNotice: null, dismissedNotice: n });
        writeDismissedNotice(n);
      }
    },

    async reconcileFallbackModel() {
      if (!bridge) return;
      try {
        // pi runs on its own default (the plugin withheld the stale
        // --provider/--model). get_state reports the model the process is
        // actually on, so reading it here makes the session reflect the default
        // instead of leaving the dead provider/model in the picker.
        const s = await rpc<{ model?: ModelInfo }>(bridge, { type: "get_state" });
        if (s.model) set({ model: s.model });
      } catch {
        // A failed read must not break anything: the banner already says the
        // session fell back, which is the actionable part.
      }
    },

    async setThinkingLevel(level: string) {
      if (!bridge) return;
      try {
        await rpc(bridge, { type: "set_thinking_level", level });
        set({ thinkingLevel: level });
      } catch (e) {
        const item = emptyItem("system", [
          { kind: "text", text: t("notice.thinking.failed", { msg: (e as Error).message }), done: true },
        ]);
        item.done = true;
        item.isError = true;
        set({ items: [...get().items, item] });
      }
    },

    async refreshStats() {
      if (!bridge) return;
      const b = bridge;
      await get().loadSource("stats", async () => {
        const stats = await rpc<SessionStats>(b, { type: "get_session_stats" });
        set({ stats });
      });
    },

    async reloadModels() {
      if (!bridge) return false;
      const b = bridge;
      /**
       * Issue #10: the model catalog and the thinking levels are two
       * independent sources, but they describe the SAME provider
       * configuration — a provider saved in the auth panel changes both. So a
       * refresh reads both, and the thinking levels are usable right away
       * instead of after the panel is reopened (which re-ran init()).
       *
       * Each read keeps its own failure: a thinking-levels read that fails
       * marks that source failed and leaves the catalog refresh alone.
       */
      const run = async (): Promise<boolean> => {
        let refreshed = false;
        // A read that is still on the wire (init() may be running) would be
        // refused by the source machine — wait it out, then read again, so
        // "refresh twice" really refreshes twice.
        await Promise.all([waitSourceIdle("models"), waitSourceIdle("thinkingLevels")]);
        await Promise.all([
          // Goes through the source machine so a failure stays visible in the
          // diagnostics panel instead of leaving the picker silently stale (003).
          get().loadSource("models", async () => {
            // The bridge asks pi to rebuild its catalog (models.json needs
            // the in-process refresh) and answers with the new list.
            const r = await b.request<{ models?: ModelInfo[]; refreshed?: boolean }>("models.reload");
            refreshed = r.refreshed !== false;
            if (Array.isArray(r.models)) {
              set({ models: r.models });
              return;
            }
            // No catalog in the answer → read it from pi directly.
            const list = await rpc<{ models?: ModelInfo[] }>(b, { type: "get_available_models" });
            if (Array.isArray(list.models)) set({ models: list.models });
          }),
          get().loadSource("thinkingLevels", async () => {
            const r = await rpc<{ levels: string[] }>(b, { type: "get_available_thinking_levels" });
            set({ thinkingLevels: r.levels ?? [] });
          }),
        ]);
        return refreshed;
      };
      // Serialize: the second refresh starts after the first one finished, so
      // the in-flight guard cannot swallow it.
      const next = modelsReloadChain.then(run, run);
      modelsReloadChain = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },

    async refreshCommands() {
      if (!bridge) return;
      const b = bridge;
      await get().loadSource("commands", async () => {
        const r = await rpc<{ commands: CommandInfo[] }>(b, { type: "get_commands" });
        // spec 017: the plugin's own extension command is an implementation
        // detail — it must not show up in slash completion.
        const visible = (r.commands ?? []).filter((c) => !c.name.startsWith(INTERNAL_COMMAND_PREFIX));
        // Keep the previous list on an empty answer: pi has no commands until
        // its extensions are loaded, and wiping it would blink the menu empty.
        if (visible.length) set({ commands: visible });
      });
    },

    loadSource(id, fetcher) {
      return runSource(id, fetcher);
    },

    async retrySource(id) {
      const loader = sourceLoaders.get(id);
      if (!loader) return;
      await runSource(id, loader);
    },

    retryFailedSources() {
      for (const id of failedForAutoRetry(get().sources)) void get().retrySource(id);
    },

    async loadFiles() {
      if (!bridge) return;
      const b = bridge;
      await get().loadSource("files", async () => {
        // force: the menu's ↻ Refresh must bypass the bridge's 30s file cache,
        // otherwise "new file → Refresh" shows a stale list (real-machine bug).
        const resp = await b.request<{ files?: string[] }>("files.list", { force: true });
        set({ files: resp.files ?? [] });
      });
    },

    async loadSkills() {
      const b = bridge;
      if (!b) {
        // No bridge: nothing was attempted, so the list stays "idle". A
        // "failed" here could never be retried and would show the user a
        // fault it cannot fix.
        return;
      }
      set({ skillsStatus: "loading", skillsError: undefined });
      try {
        const result = await manageApi(b).skillsList();
        if (!result.ok) {
          set({ skillsStatus: "failed", skillsError: skillErrorText(result.error) });
          return;
        }
        set({
          skills: result.skills ?? [],
          skillsStatus: "ready",
          skillsError: undefined,
          // The base the server used — the menu recomputes project-relative
          // paths against it when displayPath is missing (FR-5).
          skillsProjectBasePath: result.projectBasePath,
        });
      } catch (e) {
        set({ skillsStatus: "failed", skillsError: skillErrorText(e) });
      }
    },

    clearPendingPrompt() {
      set({ pendingPrompt: null });
    },

    addContextBlocks(blocks) {
      if (blocks.length === 0) return;
      // Collected context belongs to the composer — land on chat like the
      // other ide pushes. Never touches pendingPrompt (draft preserved).
      set({ tab: "chat", contextBlocks: [...get().contextBlocks, ...blocks] });
    },

    removeContextBlock(id) {
      set({ contextBlocks: get().contextBlocks.filter((b) => b.id !== id) });
    },

    clearContextBlocks() {
      set({ contextBlocks: [] });
    },

    quoteToComposer(item) {
      // Nothing to quote on a pure-image message; the button is hidden there,
      // so this is a guard for programmatic callers.
      const source = itemToMarkdownSource(item);
      if (!source) return;
      pushPendingPrompt(quoteMarkdownSource(source), "quote");
    },

    quoteSelectionToComposer(text) {
      if (text.trim().length === 0) return;
      pushPendingPrompt(quoteMarkdownSource(text), "quote");
    },

    async regenerate() {
      if (!bridge) return;
      const b = bridge;
      if (get().isStreaming) {
        appendError(t("error.regenerate.busy"));
        return;
      }
      if (get().editing) {
        appendError(t("error.regenerate.editing"));
        return;
      }
      try {
        // The action only exists on the last answer, so the entry to re-ask is
        // the last forkable user message — the same one pi would branch at.
        const entries = await forkEntries(b);
        const last = entries[entries.length - 1];
        if (!last) {
          appendError(t("error.regenerate.noUser"));
          return;
        }
        if (!(await branchTo(b, last.entryId))) {
          appendError(t("error.regenerate.cancelled"));
          return;
        }
        // Re-ask verbatim: a rewritten prompt would be a different question.
        // Skill-expanded entries go out folded (011 US4) — pi re-expands
        // `/skill:<name>` on send, so the re-asked message stays equivalent.
        await get().sendImages(displaySkillText(last.text), [], "immediate");
      } catch (e) {
        appendError(t("error.regenerate.failed", { msg: (e as Error).message }));
      }
    },

    async beginEditMessage(item) {
      if (!bridge) return;
      const b = bridge;
      const source = itemToMarkdownSource(item);
      if (!source) return;
      if (get().isStreaming || get().editing) return;
      try {
        // Resolve the entry without branching: forking here would rewrite the
        // transcript before the user typed anything, so cancelling could no
        // longer be side-effect free (spec US4 scenario 3).
        const entries = await forkEntries(b);
        const last = entries[entries.length - 1];
        if (!last) {
          appendError(t("error.edit.noUser"));
          return;
        }
        set({ editing: { entryId: last.entryId, text: source } });
        pushPendingPrompt(source, "edit");
      } catch (e) {
        appendError(`edit failed: ${(e as Error).message}`);
      }
    },

    cancelEditMessage() {
      set({ editing: null });
    },

    async sendEdited(text) {
      const target = get().editing;
      if (!bridge || !target) return;
      if (!text.trim()) return;
      // Clear first: the composer must not stay in edit mode while fork runs.
      set({ editing: null });
      try {
        if (!(await branchTo(bridge, target.entryId))) {
          appendError(t("error.edit.cancelled"));
          return;
        }
        // The branch dropped the old version and everything after it, so the
        // optimistic user item lands on a transcript that no longer has it.
        await get().sendImages(text, [], "immediate");
      } catch (e) {
        appendError(`edit failed: ${(e as Error).message}`);
      }
    },

    async openFile(path: string, line: number): Promise<boolean> {
      if (!bridge) return false;
      try {
        const res = await bridge.request<{ ok?: boolean }>("ide.openFile", { path, line });
        // The transport rejects when the IDE threw (e.g. "file not found"),
        // and the payload can carry ok:false as well. Either way the link
        // opened nothing — and a link that silently does nothing is
        // indistinguishable from a click that never landed.
        return res?.ok !== false;
      } catch {
        return false;
      }
    },

    /**
     * 20261204-221808: batch probe. Dedupe + cap (FR-8d), and a transport
     * failure degrades every entry to `none` — never a guess (spec §7.3).
     */
    async probePaths(paths: string[]): Promise<ProbeResult[]> {
      const unique = Array.from(new Set(paths)).slice(0, 64);
      if (!bridge || unique.length === 0) {
        return unique.map((path) => ({ path, exists: false, kind: "none" as const }));
      }
      try {
        const res = await bridge.request<{ results?: ProbeResult[] }>("ide.probePaths", {
          paths: unique,
        });
        const byPath = new Map((res?.results ?? []).map((r) => [r.path, r]));
        return unique.map(
          (path) => byPath.get(path) ?? { path, exists: false, kind: "none" as const },
        );
      } catch {
        return unique.map((path) => ({ path, exists: false, kind: "none" as const }));
      }
    },

    /** 20261204-221808: cached — the platform's abilities do not change mid-session. */
    async pathCapabilities(): Promise<PathCapabilities> {
      if (capabilitiesCache) return capabilitiesCache;
      const fallback: PathCapabilities = {
        canRevealFile: false,
        canOpenDirectory: false,
        fileManagerName: "",
      };
      if (!bridge) return fallback;
      try {
        capabilitiesCache = await bridge.request<PathCapabilities>("ide.pathCapabilities");
        return capabilitiesCache;
      } catch {
        return fallback;
      }
    },

    /** 20261204-221808: failures are returned so the menu can show them (FR-7). */
    async revealPath(path: string, kind: "file" | "dir"): Promise<RevealResult> {
      if (!bridge) return { ok: false, reason: "no-bridge" };
      try {
        return await bridge.request<RevealResult>("ide.revealPath", { path, kind });
      } catch (e) {
        return { ok: false, reason: (e as Error).message || "bridge-failed" };
      }
    },

    /**
     * Shows pi's changes to a file in the IDE's native diff viewer. Resolves
     * whether the diff opened — it used to swallow its outcome, but the
     * output section's click (D5 openOutput) needs it to decide on a
     * fallback. Existing `void` callers keep working unchanged.
     */
    async showFileDiff(path: string): Promise<boolean> {
      if (!bridge) return false;
      try {
        await bridge.request("ide.showFileDiff", { path });
        return true;
      } catch {
        // non-fatal: e.g. file no longer exists
        return false;
      }
    },

    /** D5 (FR-006): diff first; when the IDE refuses (file gone, no diff), open the file instead. */
    async openOutput(path: string): Promise<boolean> {
      if (await get().showFileDiff(path)) return true;
      // Kotlin coerces the line to at least 1 (BridgeService openFileInEditor),
      // so 0 means "no particular line".
      return get().openFile(path, 0);
    },

    /**
     * Answers a pending extension_ui_request. The run is blocked until the
     * response arrives, so the card is removed optimistically.
     *
     * `confirm` is a yes/no; `select`/`input`/`editor` answer with the option
     * or the typed text. `null` is the shared cancellation reply — the only
     * way out of a dialog that is not a confirm (see pi's rpc-extension-ui).
     */
    async respondApproval(id: string, answer: boolean | string | null) {
      if (!bridge) return;
      const target = get().approvals.find((a) => a.id === id);
      set({ approvals: get().approvals.filter((a) => a.id !== id) });
      if (!target) return;
      const command: Record<string, unknown> =
        target.method === "confirm"
          ? { type: "extension_ui_response", id, confirmed: answer === true }
          : typeof answer === "string"
            ? { type: "extension_ui_response", id, value: answer }
            : { type: "extension_ui_response", id, cancelled: true };
      try {
        await rpc(bridge, command);
      } catch {
        // A dead run takes its dialog with it; nothing left to render.
      }
    },

    /** Switches the bundled extension between "ask" and "yolo" (no restart). */
    async setApprovalMode(mode: "ask" | "yolo") {
      if (!bridge) return;
      const prev = get().approvalMode;
      set({ approvalMode: mode, settingsError: null });
      try {
        await bridge.request("approval.setPolicy", { mode, allow: [] });
      } catch (e) {
        set({ approvalMode: prev });
        // Say it failed: the switch snapping back on its own looks broken.
        set({ settingsError: t("options.settingFailed", { msg: (e as Error)?.message ?? String(e) }) });
        console.warn("approval.setPolicy failed", e);
      }
    },

    async setAutoCompaction(enabled: boolean) {
      if (!bridge) return;
      const prev = get().autoCompaction;
      set({ autoCompaction: enabled, settingsError: null });
      try {
        await rpc(bridge, { type: "set_auto_compaction", enabled });
      } catch (e) {
        set({ autoCompaction: prev });
        set({ settingsError: t("options.settingFailed", { msg: (e as Error)?.message ?? String(e) }) });
        console.warn("set_auto_compaction failed", e);
      }
    },

    async setAutoRetry(enabled: boolean) {
      if (!bridge) return;
      const prev = get().autoRetry;
      set({ autoRetry: enabled, settingsError: null });
      try {
        await rpc(bridge, { type: "set_auto_retry", enabled });
        // Persist so a restarted pi process gets the same choice. The switch
        // itself is already applied, so a persistence failure is reported on
        // its own instead of pretending the setting was lost.
        void bridge.request("config.setPrefs", { autoRetry: enabled }).catch((e) => {
          set({ settingsError: t("options.persistFailed", { msg: (e as Error)?.message ?? String(e) }) });
        });
      } catch (e) {
        set({ autoRetry: prev });
        set({ settingsError: t("options.settingFailed", { msg: (e as Error)?.message ?? String(e) }) });
        console.warn("set_auto_retry failed", e);
      }
    },

    hideSuggestion,
  };
});

// Test/diagnostic hook: lets e2e and the IDE console inspect state without a
// bridge round-trip. Harmless in production; not used by application code.
if (typeof window !== "undefined") {
  (window as unknown as { __piStore?: typeof usePiStore }).__piStore = usePiStore;
}
