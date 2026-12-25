/**
 * Chat item model + event reducer.
 *
 * The reducer folds pi's RPC event stream (docs/json.md) into a flat list of
 * chat items. It has no React dependency and stays unit-testable in plain
 * Node; the one piece of ambient state it reads is the i18n locale — system
 * notice copy is snapshotted in the language current at generation time
 * (spec 031 FR-005, same convention as the store's error.* notices), and the
 * eager English base bundle keeps Node tests producing real text (FR-007).
 */

import { displaySkillText, parseSkillBlock } from "../lib/skillDisplay";
import { FALLBACK, i18n } from "../i18n";
import { formatNumber } from "../i18n/format";

/** Shorthand for reducer-side (non-React) copy; English falls out of the base bundle. */
const t = i18n.t.bind(i18n);

/**
 * Locale-aware token figure for compaction notices (031 FR-010): thousands
 * grouping per the current locale ("12,000"), never a hardcoded comma.
 * Missing / non-numeric values degrade to the "?" the old template showed.
 */
export function formatTokens(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "?";
  return formatNumber(value, i18n.language || FALLBACK);
}

/**
 * Compaction reason for display (031 FR-009): the known pi values map to
 * localized words, anything else passes through verbatim. A missing reason
 * keeps the "manual" default the original template used.
 */
export function compactionReasonText(reason: unknown): string {
  const raw = String(reason ?? "manual");
  if (raw === "manual") return t("notice.compaction.reasonManual");
  if (raw === "auto") return t("notice.compaction.reasonAuto");
  return raw;
}

export type ContentBlock =
  | { kind: "text"; text: string; done: boolean }
  | { kind: "thinking"; text: string; done: boolean }
  /** Attached image; `data` is base64 without the data: URL prefix. */
  | { kind: "image"; data: string; mimeType: string }
  | {
      kind: "toolcall";
      id: string;
      toolName: string;
      argsJson: string;
      done: boolean;
      result?: ToolResult;
    };

export interface ToolResult {
  output: string;
  isError: boolean;
  durationMs?: number;
}

export interface ChatItem {
  id: number;
  role: "user" | "assistant" | "system";
  blocks: ContentBlock[];
  done: boolean;
  isError?: boolean;
  usage?: UsageInfo;
  /**
   * Fire-and-trace item (spec 005 US5): a steer fired into the running turn.
   * pi will record the real user message itself, so ephemeral items are
   * dropped on every replay — the transcript is the only source of truth.
   */
  ephemeral?: boolean;
  /** Renders the「插话」badge on an ephemeral steer item. */
  steer?: boolean;
  /**
   * Issue #8 FR-003: whether the steer is still waiting in pi's queue
   * ("queued") or pi has already taken it into the running turn
   * ("injected").
   *
   * Undefined on items that carry no state (an old transcript) — the UI
   * falls back to the plain badge for those.
   */
  steerState?: "queued" | "injected";
}

// -- Message queue (spec 005) ----------------------------------------------
//
// pi is the source of truth for queue content and order (`queue_update`
// carries the FULL steering/followUp text arrays; `clear_queue` returns them
// all). pi has no ids and no images, so the plugin keeps a mirror with both
// and aligns it by text, item by item.

export type QueueMode = "steer" | "followUp";

export interface QueueImage {
  /** Base64 without the data: URL prefix (same shape as prompt images). */
  data: string;
  mimeType: string;
}

export interface QueueItem {
  /** Plugin-generated (`q-<n>`); pi has no ids, the mirror needs them. */
  id: string;
  mode: QueueMode;
  text: string;
  /** Mirror-only: `queue_update` / `clear_queue` never report images. */
  images: QueueImage[];
  status: "queued" | "failed";
  /** Raw error text when status is "failed" (US5-4). */
  error?: string;
  /** Stable secondary sort key for identical texts. */
  createdAt: number;
}

export type QueuePauseReason = "aborted" | "pi-restarted" | "manual";

/** Full queue snapshot pushed on every change (Kotlin → web, event name "queue"). */
export interface QueueState {
  items: QueueItem[];
  paused: boolean;
  pauseReason?: QueuePauseReason | null;
  /** Mirror and pi queue disagreed; the mirror was rebuilt from pi. */
  drift: boolean;
}

export interface QueueStateEvent extends QueueState {
  type: "queue_state";
}

export interface UsageInfo {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  totalTokens?: number;
  cost?: { total?: number };
}

export interface ModelInfo {
  id: string;
  name?: string;
  provider: string;
  contextWindow?: number;
  reasoning?: boolean;
}

/**
 * 051: 插件替用户改了启动参数时，面板要当面说清楚。
 *
 * 目前只有一种：上次记住的 provider pi 已经不认识（它从 models.json 里被删
 * 了），插件改用默认模型启动。原选择仍在存储里——provider 加回来就会自动
 * 用回去，所以这不是「丢了设置」，而是「暂时用不了」。
 */
export interface PiNotice {
  kind: "staleModel";
  /** pi 已经不认识的 provider 名。 */
  provider: string;
  /** 当初记住的模型名（provider 没了，模型自然也没了）。 */
  model: string;
}

export interface CommandInfo {
  name: string;
  description?: string;
  source: string;
}

export interface SessionStats {
  totalMessages?: number;
  cost?: number;
  tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; total?: number };
  contextUsage?: { tokens: number | null; contextWindow: number; percent: number | null };
}

// ---------------------------------------------------------------------------
// Tool-approval requests (pi extension UI forwarded over RPC)
// ---------------------------------------------------------------------------

export type ApprovalMethod = "confirm" | "select" | "input" | "editor";

/** One pending extension_ui_request the user must answer before pi proceeds. */
export interface PendingApproval {
  id: string;
  method: ApprovalMethod;
  title: string;
  message: string;
  options?: string[];
  /** `input` only: pi's placeholder text for the free-form field. */
  placeholder?: string;
  /** `editor` only: multiline content pi wants edited. */
  prefill?: string;
  timeoutMs?: number;
  receivedAt: number;
}

/**
 * One file the user picked in the IDE's own file chooser (the "+" menu's
 * 「添加文件/图片」entry).
 *
 * **Why the IDE side picks, not the webview**: Chromium does not hand the
 * renderer the path of a picked file (see `IdeFileDrop.kt` for the same
 * constraint on the drag channel). A file *reference* needs the real path,
 * so the chooser runs on the IDE side and reports what it picked.
 *
 * The shape mirrors Kotlin's `IdeFilePicker.PickedFile` — the two sides
 * agree on these field names (constitution I).
 */
export interface PickedFile {
  /** Absolute path on disk — the reference points here. */
  path: string;
  /** File name, for the chip. */
  name: string;
  /** The OS' MIME type; empty when the OS could not tell. */
  mimeType: string;
  /** Size in bytes. */
  size: number;
  /** Whether the OS says this is an image. */
  image: boolean;
  /** Base64 content (no `data:` prefix) for images; absent otherwise. */
  data?: string;
}

/**
 * Normalizes the `files` payload of `ide.pickFiles` into picked files.
 *
 * A malformed entry is dropped rather than half-kept: a file without a path
 * cannot become a reference, and one without bytes cannot become an image.
 */
export function toPickedFiles(files: unknown): PickedFile[] {
  if (!Array.isArray(files)) return [];
  const out: PickedFile[] = [];
  for (const f of files) {
    const o = (f ?? {}) as {
      path?: unknown;
      name?: unknown;
      mimeType?: unknown;
      size?: unknown;
      image?: unknown;
      data?: unknown;
    };
    if (typeof o.path !== "string" || o.path.length === 0) continue;
    const name = typeof o.name === "string" && o.name.length > 0 ? o.name : o.path.split(/[\\/]/).pop() ?? o.path;
    out.push({
      path: o.path,
      name,
      mimeType: typeof o.mimeType === "string" ? o.mimeType : "",
      size: typeof o.size === "number" && o.size >= 0 ? o.size : 0,
      image: o.image === true,
      data: typeof o.data === "string" && o.data.length > 0 ? o.data : undefined,
    });
  }
  return out;
}

/**
 * One match between a pasted file's name and a file on the system clipboard.
 *
 * The webview only ever learns the NAME of a pasted file (Chromium hides the
 * path); the absolute path lives on the system clipboard, which only the IDE
 * side can read. So the IDE answers with name → path pairs, and the composer
 * turns the paths into `@path` references.
 *
 * The shape mirrors Kotlin's `IdeClipboard` match pairs (constitution I).
 */
export interface ClipboardMatch {
  /** The name the user pasted. */
  name: string;
  /** The absolute path on disk — the reference points here. */
  path: string;
}

/**
 * Normalizes the `matches` payload of `files.takeClipboard`.
 *
 * A match without a path cannot become a reference, so it is dropped.
 */
export function toClipboardMatches(matches: unknown): ClipboardMatch[] {
  if (!Array.isArray(matches)) return [];
  const out: ClipboardMatch[] = [];
  for (const m of matches) {
    const o = (m ?? {}) as { name?: unknown; path?: unknown };
    if (typeof o.path !== "string" || o.path.length === 0) continue;
    const name = typeof o.name === "string" && o.name.length > 0 ? o.name : o.path.split(/[\\/]/).pop() ?? o.path;
    out.push({ name, path: o.path });
  }
  return out;
}

const DIALOG_METHODS: readonly string[] = ["confirm", "select", "input", "editor"];

/**
 * Parses an `extension_ui_request` event into a PendingApproval, or returns
 * null for fire-and-forget methods (notify/setStatus/setWidget/…), which
 * carry no dialog the user has to answer.
 */
export function approvalFromEvent(event: AnyRecord): PendingApproval | null {
  if (event["type"] !== "extension_ui_request") return null;
  const method = String(event["method"] ?? "");
  if (!DIALOG_METHODS.includes(method)) return null;
  const id = String(event["id"] ?? "");
  if (!id) return null;
  return {
    id,
    method: method as ApprovalMethod,
    title: String(event["title"] ?? ""),
    message: String(event["message"] ?? ""),
    options: Array.isArray(event["options"]) ? event["options"].map(String) : undefined,
    placeholder: typeof event["placeholder"] === "string" ? event["placeholder"] : undefined,
    prefill: typeof event["prefill"] === "string" ? event["prefill"] : undefined,
    timeoutMs: typeof event["timeout"] === "number" ? event["timeout"] : undefined,
    receivedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Status panel data layer (specs/20261128-092912-status-panel, plan D1/D2/D4/D5)
//
// Pure folds over pi's wire events / transcript items — no React, no store.
// Wire shapes were verified against the local pi 1.6.1 package
// (dist/modes/rpc/rpc-mode.js:106-115 setStatus; dist/core/tools/write.d.ts
// and edit.d.ts args schemas; pi core ToolName union index.d.ts:23) and
// probe-036 (specs/20261128-092912-status-panel/probe.md §4/§5). The JSON
// wire carries no schema validation, so every parser degrades instead of
// throwing.
// ---------------------------------------------------------------------------

// -- D1: extension setStatus entries (FR-003) ---------------------------------

/**
 * One entry of the status bar a pi extension maintains via `setStatus(key,
 * text)`. The mirror belongs to the pi PROCESS: the store clears it wholesale
 * when piStatus leaves running (exited / a new process starting); session
 * switches inside one process do not clear it — the panel only mirrors, and
 * whether entries change is the extension's own setStatus business.
 */
export interface ExtensionStatus {
  statusKey: string;
  text: string;
  updatedAt: number;
}

/** Plan D1 D-推荐值: a chatty extension must not grow the mirror unbounded. */
export const EXTENSION_STATUS_CAP = 12;

/**
 * Folds one `setStatus` frame into the mirror. A string text upserts at the
 * key's existing position (insertion order stays stable); any non-string
 * text — including the key the wire drops when the extension called
 * `setStatus(key, undefined)` — clears the entry. Past the cap the oldest
 * updatedAt is evicted; a same-ms burst falls back to FIFO. `now` is
 * injectable so tests can pin eviction order.
 */
export function upsertExtensionStatus(
  list: ExtensionStatus[],
  statusKey: string,
  text: unknown,
  now: number = Date.now(),
): ExtensionStatus[] {
  const idx = list.findIndex((s) => s.statusKey === statusKey);
  if (typeof text !== "string") {
    return idx >= 0 ? list.filter((_, i) => i !== idx) : list;
  }
  if (idx >= 0) {
    const next = list.slice();
    next[idx] = { statusKey, text, updatedAt: now };
    return next;
  }
  const next = [...list, { statusKey, text, updatedAt: now }];
  if (next.length <= EXTENSION_STATUS_CAP) return next;
  let oldest = 0;
  for (let i = 1; i < next.length; i++) {
    if (next[i].updatedAt < next[oldest].updatedAt) oldest = i;
  }
  return next.filter((_, i) => i !== oldest);
}

// -- D2: pi-subagents async job view (FR-011, channel A) ----------------------
//
// pi-subagents publishes its job view through `setWidget("subagent-async")`;
// the first widget line carries `PI_SUBAGENT_ASYNC_JSON:<snapshot JSON>` and
// an empty frame registers the widget (probe-036 §4). Types below are the
// panel-facing subset of AsyncStatusSnapshot (pi-subagents
// src/runs/shared/async-status-projection.d.ts, probe-036 §5). Snapshots
// replace wholesale, never merge (extension-api.md:386).

export const SUBAGENT_ASYNC_WIDGET_KEY = "subagent-async";
export const SUBAGENT_ASYNC_PREFIX = "PI_SUBAGENT_ASYNC_JSON:";
export const SUBAGENT_ASYNC_SNAPSHOT_KIND = "pi-subagents.async-status-snapshot";
export const SUBAGENT_ASYNC_SNAPSHOT_VERSION = 1;

export interface AsyncStatusSnapshotCaps {
  maxRuns?: number;
  maxChildrenPerNode?: number;
  maxDepth?: number;
  maxStringLength?: number;
  maxSerializedBytes?: number;
}

export interface AsyncStatusSnapshotOmitted {
  runs?: number;
  children?: number;
  byteLimitExceeded?: boolean;
}

export interface AsyncStatusSnapshotNode {
  id: string;
  /** "subagent" | "workflow" | "step" | "host-step" on conforming frames. */
  kind?: string;
  label: string;
  /**
   * Raw wire value. The .d.ts contract is the八值
   * queued|running|complete|failed|partial|paused|stopped|rejected — a
   * violation renders as "unknown" (mapJobState), it never throws.
   */
  state?: unknown;
  children?: AsyncStatusSnapshotNode[];
}

export interface AsyncStatusSnapshot {
  kind: string;
  version: number;
  generatedAt?: string;
  caps?: AsyncStatusSnapshotCaps;
  omitted?: AsyncStatusSnapshotOmitted;
  runs: AsyncStatusSnapshotNode[];
}

/**
 * Parses the widgetLines of a `setWidget(subagent-async)` frame:
 * - widgetLines missing / empty (the probe's registration frame) → `null`, the
 *   CLEAR semantics (snapshot = none, extension installed);
 * - a frame failing prefix / JSON / kind / version validation → `undefined`,
 *   DROP it — current state stands;
 * - otherwise the parsed snapshot.
 */
export function parseSubagentAsyncWidget(widgetLines: unknown): AsyncStatusSnapshot | null | undefined {
  if (!Array.isArray(widgetLines) || widgetLines.length === 0) return null;
  const first = widgetLines[0];
  if (typeof first !== "string" || !first.startsWith(SUBAGENT_ASYNC_PREFIX)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(first.slice(SUBAGENT_ASYNC_PREFIX.length));
  } catch {
    return undefined;
  }
  const rec = asRecord(parsed);
  if (!rec) return undefined;
  if (rec["kind"] !== SUBAGENT_ASYNC_SNAPSHOT_KIND || rec["version"] !== SUBAGENT_ASYNC_SNAPSHOT_VERSION) {
    return undefined;
  }
  const caps = asRecord(rec["caps"]);
  const omitted = asRecord(rec["omitted"]);
  return {
    kind: SUBAGENT_ASYNC_SNAPSHOT_KIND,
    version: SUBAGENT_ASYNC_SNAPSHOT_VERSION,
    ...(typeof rec["generatedAt"] === "string" ? { generatedAt: rec["generatedAt"] } : {}),
    ...(caps ? { caps: snapshotCaps(caps) } : {}),
    ...(omitted ? { omitted: snapshotOmitted(omitted) } : {}),
    runs: Array.isArray(rec["runs"])
      ? rec["runs"].map(snapshotNode).filter((n): n is AsyncStatusSnapshotNode => n !== null)
      : [],
  };
}

function snapshotCaps(raw: AnyRecord): AsyncStatusSnapshotCaps {
  const num = (key: string) => (typeof raw[key] === "number" ? (raw[key] as number) : undefined);
  return {
    maxRuns: num("maxRuns"),
    maxChildrenPerNode: num("maxChildrenPerNode"),
    maxDepth: num("maxDepth"),
    maxStringLength: num("maxStringLength"),
    maxSerializedBytes: num("maxSerializedBytes"),
  };
}

function snapshotOmitted(raw: AnyRecord): AsyncStatusSnapshotOmitted {
  return {
    runs: typeof raw["runs"] === "number" ? (raw["runs"] as number) : undefined,
    children: typeof raw["children"] === "number" ? (raw["children"] as number) : undefined,
    byteLimitExceeded: raw["byteLimitExceeded"] === true,
  };
}

function snapshotNode(raw: unknown): AsyncStatusSnapshotNode | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const node: AsyncStatusSnapshotNode = {
    id: String(rec["id"] ?? ""),
    kind: typeof rec["kind"] === "string" ? rec["kind"] : undefined,
    label: typeof rec["label"] === "string" ? rec["label"] : "",
    state: rec["state"],
  };
  if (Array.isArray(rec["children"])) {
    const children = rec["children"].map(snapshotNode).filter((n): n is AsyncStatusSnapshotNode => n !== null);
    if (children.length > 0) node.children = children;
  }
  return node;
}

/** FR-011's panel badge set. "unknown" is neutral: shown verbatim lowercased, never forced into a group. */
export type JobBadge = "running" | "waiting" | "done" | "failed" | "unknown";

/**
 * Maps a snapshot node's raw state onto the panel's four states (plan D2):
 * running/queued → running (排队也是在跑), paused → waiting (等用户输入),
 * complete → done, failed/partial/stopped/rejected → failed (partial gets
 * its own copy later). Anything else — unknown values, or a missing /
 * non-string state (wire runtime violation; the .d.ts constrains only the
 * type side) — maps to "unknown".
 */
export function mapJobState(state: unknown): JobBadge {
  if (typeof state !== "string") return "unknown";
  switch (state.trim().toLowerCase()) {
    case "running":
    case "queued":
      return "running";
    case "paused":
      return "waiting";
    case "complete":
      return "done";
    case "failed":
    case "partial":
    case "stopped":
    case "rejected":
      return "failed";
    default:
      return "unknown";
  }
}

/** One rendered step of a chain (label + state); runs come before their children. */
export interface JobStep {
  label: string;
  badge: JobBadge;
  /** Lowercased raw state; set only when badge === "unknown" and the wire carried a non-empty string. */
  rawState?: string;
}

export interface JobChain {
  steps: JobStep[];
  /** The extension reported omitted children, or the walk hit caps.maxDepth. */
  truncated: boolean;
}

/**
 * Rebuilds the chain step sequence from the snapshot's runs[]/children[] tree
 * (depth-first, runs before their children — plan D2: `✓ scout → ● worker →
 * ○ reviewer`). Recursion caps at `caps.maxDepth` (runs are depth 0, their
 * children depth 1, …; a missing/negative maxDepth means no cap), and
 * `omitted.children` also flags truncation — the extension may have dropped
 * children before the wire ever saw them.
 */
export function jobStepChain(snapshot: AsyncStatusSnapshot | null | undefined): JobChain {
  if (!snapshot) return { steps: [], truncated: false };
  const cap = snapshot.caps?.maxDepth;
  const maxDepth = typeof cap === "number" && cap >= 0 ? cap : Number.POSITIVE_INFINITY;
  const steps: JobStep[] = [];
  let cut = false;
  const walk = (nodes: AsyncStatusSnapshotNode[], depth: number) => {
    for (const node of nodes) {
      const badge = mapJobState(node.state);
      steps.push({
        label: node.label || node.id,
        badge,
        ...(badge === "unknown" && typeof node.state === "string" && node.state.trim() !== ""
          ? { rawState: node.state.trim().toLowerCase() }
          : {}),
      });
      if (node.children && node.children.length > 0) {
        if (depth + 1 > maxDepth) {
          cut = true;
          continue;
        }
        walk(node.children, depth + 1);
      }
    }
  };
  walk(snapshot.runs, 0);
  return { steps, truncated: cut || Boolean(snapshot.omitted?.children) };
}

// -- Channel D: transcript rebuild (FR-011) -----------------------------------
//
// Channel A (the `setWidget(subagent-async)` snapshot) only carries the jobs
// that are live WHILE the extension is connected. After a reload — or when the
// panel attaches to a session whose snapshot frames were emitted before the
// bridge existed — channel A has nothing, and the panel would show an empty
// jobs section for work that demonstrably ran.
//
// pi-subagents documents the rebuild path (extension-api.md:157): the session
// file already holds the records — the `subagent` tool result's
// `details.results[]` for foreground runs, and the `subagent-notify` message's
// `details.runs[]` for background runs (extension-api.md:666).

/** A sub-agent run recovered from the transcript (channel D). */
export interface SubagentRun {
  /** The run's id when known; "" otherwise. */
  runId: string;
  /** The agent's name — `agent` on notify rows, `agent`/`name` on results. */
  agent: string;
  /** Raw status string: completed | failed | paused | stopped (notify rows). */
  status: string;
  /** "background" (notify) | "foreground" (tool result). */
  origin: "background" | "foreground";
}

const SUBAGENT_NOTIFY_CUSTOM_TYPE = "subagent-notify";

/**
 * Rebuilds the sub-agent runs from a raw transcript.
 *
 * Both records are read defensively — the transcript is user data and pi's
 * shape can change with the extension's version:
 * - a custom message with `customType === "subagent-notify"` carries
 *   `details.runs[]`, one entry per finished run, each with `agent` + `status`
 *   and optionally `runId` / `childRuns[]` (extension-api.md:666-672);
 * - a `toolResult` for the `subagent` tool carries `details.results[]` for
 *   foreground runs (extension-api.md:157).
 *
 * Rows are deduped by run id (a foreground result and the notify that later
 * describes the same run are the same work) and ordered by first appearance.
 */
export function subagentRunsFromMessages(messages: unknown[]): SubagentRun[] {
  const rows: SubagentRun[] = [];
  const seen = new Set<string>();
  const push = (run: SubagentRun) => {
    const key = run.runId || `${run.origin}:${run.agent}:${run.status}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(run);
  };

  for (const m of messages) {
    const rec = asRecord(m);
    if (!rec) continue;

    // Background: the completion notice.
    const customType = rec["customType"];
    if (customType === SUBAGENT_NOTIFY_CUSTOM_TYPE) {
      const details = asRecord(rec["details"]);
      const runs = details?.["runs"];
      if (!Array.isArray(runs)) continue;
      for (const raw of runs) {
        const run = asRecord(raw);
        if (!run) continue;
        const agent = typeof run["agent"] === "string" ? run["agent"] : "";
        const status = typeof run["status"] === "string" ? run["status"] : "";
        if (!agent && !status) continue;
        push({
          runId: typeof run["runId"] === "string" ? run["runId"] : "",
          agent,
          status,
          origin: "background",
        });
        // A workflow's children are runs too — the user asked for sub-agents
        // to be listed individually, not folded into their parent.
        const childRuns = run["childRuns"];
        if (Array.isArray(childRuns)) {
          for (const rawChild of childRuns) {
            const child = asRecord(rawChild);
            if (!child) continue;
            const childAgent = typeof child["agent"] === "string" ? child["agent"] : "";
            const childStatus = typeof child["status"] === "string" ? child["status"] : "";
            if (!childAgent && !childStatus) continue;
            push({
              runId: typeof child["runId"] === "string" ? child["runId"] : "",
              agent: childAgent,
              status: childStatus,
              origin: "background",
            });
          }
        }
      }
      continue;
    }

    // Foreground: the `subagent` tool's result.
    if (rec["role"] !== "toolResult") continue;
    if (String(rec["toolName"] ?? "") !== "subagent") continue;
    const details = asRecord(rec["details"]);
    const results = details?.["results"];
    if (!Array.isArray(results)) continue;
    for (const raw of results) {
      const res = asRecord(raw);
      if (!res) continue;
      const agent = typeof res["agent"] === "string" ? res["agent"] : "";
      const status = typeof res["status"] === "string" ? res["status"] : "";
      if (!agent && !status) continue;
      push({
        runId: typeof res["runId"] === "string" ? res["runId"] : "",
        agent,
        status,
        origin: "foreground",
      });
    }
  }
  return rows;
}

/**
 * The LIVE path of channel D: the same two records arrive as events while the
 * session runs — a `message_end` whose message has `role:"custom"` and
 * `customType:"subagent-notify"` (background), and a `tool_execution_end` for
 * the `subagent` tool (foreground).
 *
 * Returns the runs the event carries (possibly none). The caller merges them
 * into the store's list — the live path must not depend on a replay.
 */
export function subagentRunsFromEvent(event: AnyRecord): SubagentRun[] {
  const type = String(event["type"] ?? "");

  if (type === "message_end") {
    const message = asRecord(event["message"]);
    if (!message) return [];
    if (message["role"] !== "custom") return [];
    if (message["customType"] !== SUBAGENT_NOTIFY_CUSTOM_TYPE) return [];
    return subagentRunsFromMessages([message]);
  }

  if (type === "tool_execution_end") {
    if (String(event["toolName"] ?? "") !== "subagent") return [];
    const details = asRecord(event["details"]);
    const results = details?.["results"];
    if (!Array.isArray(results)) return [];
    return subagentRunsFromMessages([
      { role: "toolResult", toolName: "subagent", details: { results } },
    ]);
  }

  return [];
}

// -- D4: todo snapshot (FR-012) ------------------------------------------------
//
// No todo extension is installed on this machine, so there is no authoritative
// schema to read (plan D4) — this parser is a MOCK-ONLY tolerance layer: tool
// names match anything containing "todo" (case-insensitive) and every field
// has fallbacks. Shapes grow when the real machine meets one; the assertions
// in statusPanel.test.ts use mock shapes on purpose.

export type TodoStatus = "pending" | "active" | "done" | "cancelled";

export interface TodoSnapshotItem {
  text: string;
  status: TodoStatus;
}

/**
 * Latest-wins snapshot of the todo-type tool calls in the transcript: the
 * last completed (done===true) toolcall block whose toolName contains "todo"
 * provides the WHOLE snapshot — earlier ones are replaced, never merged.
 * Streaming and unparseable blocks are skipped, so the previous snapshot
 * survives them. null = no snapshot (FR-012: the section hides).
 */
export function todoSnapshotFromItems(items: ChatItem[]): TodoSnapshotItem[] | null {
  let snapshot: TodoSnapshotItem[] | null = null;
  for (const item of items) {
    for (const block of item.blocks) {
      if (block.kind !== "toolcall" || !block.done) continue;
      if (!block.toolName.toLowerCase().includes("todo")) continue;
      let args: AnyRecord | undefined;
      try {
        args = asRecord(JSON.parse(block.argsJson));
      } catch {
        continue; // unparseable — the previous snapshot survives
      }
      if (!args) continue;
      const rawList = ["items", "todos", "list"]
        .map((key) => args[key])
        .find((value) => Array.isArray(value));
      if (!rawList) continue;
      snapshot = (rawList as unknown[]).map(todoEntry).filter((e): e is TodoSnapshotItem => e !== null);
    }
  }
  return snapshot;
}

function todoEntry(raw: unknown): TodoSnapshotItem | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const text = [rec["text"], rec["content"], rec["label"], rec["title"]].find(
    (value): value is string => typeof value === "string",
  );
  if (text === undefined) return null;
  return { text, status: normalizeTodoStatus([rec["state"], rec["status"], rec["done"]]) };
}

/**
 * One entry's status: the first candidate that resolves wins. Strings run
 * through the alias table (mock-only — grows as real shapes arrive);
 * booleans map done/false→pending (plan D4). Unrecognized strings fall
 * through, and the entry defaults to pending rather than crashing.
 */
function normalizeTodoStatus(candidates: unknown[]): TodoStatus {
  for (const value of candidates) {
    if (typeof value === "boolean") return value ? "done" : "pending";
    if (typeof value !== "string") continue;
    const s = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (s === "pending" || s === "todo" || s === "not_started") return "pending";
    if (s === "in_progress" || s === "active" || s === "running" || s === "current") return "active";
    if (s === "completed" || s === "complete" || s === "done" || s === "finished") return "done";
    if (s === "cancelled" || s === "canceled") return "cancelled";
  }
  return "pending";
}

// -- D5: write-tool outputs (FR-006 / FR-007) ----------------------------------
//
// pi core tools (1.6.1 dist/core/tools/index.d.ts:23): read|bash|powershell|
// edit|write|grep|find|ls. The write pair is write + edit — read/grep/find/ls
// are read-only, and bash/powershell are deliberately excluded (spec
// boundary: "bash 里改文件看不到" — this list never claims to be git status).
// Future write-class extensions append here.
// argsJson schemas (write.d.ts / edit.d.ts): both carry `path`; the
// Claude-style file_path/filePath remain parse-time fallbacks only.

export const WRITE_TOOLS = ["write", "edit"] as const;

export type WriteTool = (typeof WRITE_TOOLS)[number];

export interface OutputEdit {
  path: string;
  /** Change kinds the path collected, in first-seen order (双类型并存 → 两徽标). */
  kinds: WriteTool[];
  /** How many write/edit calls touched the path. */
  count: number;
  /** Item id of the newest call — the panel's sort/dedup key (plan D5). */
  lastItemId: number;
}

/**
 * Derives the write-operation list from the transcript: every completed
 * toolcall block whose tool is in WRITE_TOOLS, its path parsed out of
 * argsJson, deduped by path (first-appearance order). A pure function of
 * `items` — runNewSession clears items and switchSession rebuilds them, so
 * per-session isolation holds by construction (FR-007); the panel calls this
 * through useMemo.
 */
export function outputEditsFromItems(items: ChatItem[]): OutputEdit[] {
  const byPath = new Map<string, OutputEdit>();
  for (const item of items) {
    for (const block of item.blocks) {
      if (block.kind !== "toolcall" || !block.done) continue;
      const toolName = block.toolName.toLowerCase();
      if (!(WRITE_TOOLS as readonly string[]).includes(toolName)) continue;
      let args: AnyRecord | undefined;
      try {
        args = asRecord(JSON.parse(block.argsJson));
      } catch {
        continue;
      }
      if (!args) continue;
      const path = [args["path"], args["file_path"], args["filePath"]].find(
        (value): value is string => typeof value === "string" && value.length > 0,
      );
      if (path === undefined) continue;
      const tool = toolName as WriteTool;
      const existing = byPath.get(path);
      if (existing) {
        byPath.set(path, {
          path,
          kinds: existing.kinds.includes(tool) ? existing.kinds : [...existing.kinds, tool],
          count: existing.count + 1,
          lastItemId: Math.max(existing.lastItemId, item.id),
        });
      } else {
        byPath.set(path, { path, kinds: [tool], count: 1, lastItemId: item.id });
      }
    }
  }
  return [...byPath.values()];
}

// -- D8: skills used in this session ----------------------------------------
//
// pi core has NO skill tool — dist/core/tools/index.d.ts:23 lists exactly
// nine (read|bash|powershell|edit|write|grep|find|ls). A skill therefore
// leaves a trace in the transcript in exactly two shapes:
//
//   1. an explicit `/skill:<name>` command — pi expands it into a user
//      message carrying a `<skill name="…" location="…">` block (the very
//      form parseSkillBlock reads; see lib/skillDisplay.ts);
//   2. a model-initiated load — the agent reads the skill's SKILL.md with
//      the `read` tool (pi's docs/skills.md: "the model reads SKILL.md and
//      follows its instructions").
//
// Both count as "used" (user's call): the panel answers "what did this
// session lean on", not "who asked for what".

/** Where a skill usage trace came from. */
export type SkillUsageSource = "slash" | "file";

export interface SkillUsage {
  /** Skill name — the `/skill:<name>` name, or the SKILL.md directory name. */
  name: string;
  /** Which traces produced this row (both can apply to one skill). */
  sources: SkillUsageSource[];
  /** How many traces in total. */
  count: number;
}

/**
 * Skill name from a SKILL.md path: the file's parent directory. pi discovers
 * skills as directories containing SKILL.md (docs/skills.md), so the directory
 * name IS the skill name. A SKILL.md sitting at the root of a path (no parent
 * segment) yields "" and is skipped.
 */
function skillNameFromPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const segments = normalized.split("/").filter((s) => s.length > 0);
  if (segments.length < 2) return "";
  const last = segments[segments.length - 1];
  if (last !== "SKILL.md") return "";
  return segments[segments.length - 2];
}

/**
 * The skill usages of one session, in first-seen order.
 *
 * A pure function of `items` — runNewSession clears items and switchSession
 * rebuilds them, so per-session isolation holds by construction (same
 * argument as outputEditsFromItems).
 */
export function skillsUsedFromItems(items: ChatItem[]): SkillUsage[] {
  const byName = new Map<string, SkillUsage>();
  const bump = (name: string, source: SkillUsageSource) => {
    if (!name) return;
    const existing = byName.get(name);
    if (existing) {
      if (!existing.sources.includes(source)) existing.sources.push(source);
      existing.count += 1;
      return;
    }
    byName.set(name, { name, sources: [source], count: 1 });
  };

  for (const item of items) {
    // 1. `/skill:<name>` — pi expanded it into a user text block. The regex
    // in parseSkillBlock is anchored to the WHOLE message, so the block's text
    // must be tested on its own.
    if (item.role === "user") {
      for (const block of item.blocks) {
        if (block.kind !== "text" || !block.done) continue;
        const parsed = parseSkillBlock(block.text);
        if (parsed) bump(parsed.name, "slash");
      }
    }
    // 2. the agent read the skill's SKILL.md.
    for (const block of item.blocks) {
      if (block.kind !== "toolcall" || !block.done) continue;
      if (block.toolName.toLowerCase() !== "read") continue;
      let args: AnyRecord | undefined;
      try {
        args = asRecord(JSON.parse(block.argsJson));
      } catch {
        continue;
      }
      if (!args) continue;
      const path = [args["path"], args["file_path"], args["filePath"]].find(
        (value): value is string => typeof value === "string" && value.length > 0,
      );
      if (path === undefined) continue;
      bump(skillNameFromPath(path), "file");
    }
  }
  return [...byName.values()];
}

// -- D9: MCP servers used in this session ------------------------------------
//
// pi registers MCP tools as `mcp__<server>__<tool>`
// (dist/extensions/mcp/index.js: "Tools are registered as
// `mcp__<server>__<tool>`"). Extension-provided tools carry NO such prefix
// (verified against 310 local session files: pi_browser / fetch_content /
// memory_read / todo_list … all bare names), so the prefix is a reliable
// discriminator.
//
// Scope: DIRECT calls only. Under pi's default `"exposure": "codemode"` the
// model reaches MCP tools through codemode scripts, so the transcript records
// a `codemode` call, not an `mcp__*` one — parsing those scripts for tool
// names is out of scope (and the user's call: direct calls only).

export interface McpServerUsage {
  /** Server segment of `mcp__<server>__<tool>`. */
  server: string;
  /** The server's tools this session called, in first-seen order. */
  tools: string[];
  /** How many MCP tool calls this session made against the server. */
  count: number;
}

/** Splits `mcp__<server>__<tool>` — returns null when the name does not fit. */
function parseMcpToolName(toolName: string): { server: string; tool: string } | null {
  if (!toolName.startsWith("mcp__")) return null;
  const rest = toolName.slice("mcp__".length);
  const sep = rest.indexOf("__");
  if (sep <= 0) return null;
  const server = rest.slice(0, sep);
  const tool = rest.slice(sep + 2);
  if (!server || !tool) return null;
  return { server, tool };
}

/**
 * The MCP servers this session actually called, in first-seen order.
 * A pure function of `items` — per-session isolation by construction.
 */
export function mcpServersUsedFromItems(items: ChatItem[]): McpServerUsage[] {
  const byServer = new Map<string, McpServerUsage>();
  for (const item of items) {
    for (const block of item.blocks) {
      if (block.kind !== "toolcall" || !block.done) continue;
      const parsed = parseMcpToolName(block.toolName);
      if (!parsed) continue;
      const existing = byServer.get(parsed.server);
      if (existing) {
        if (!existing.tools.includes(parsed.tool)) existing.tools.push(parsed.tool);
        existing.count += 1;
        continue;
      }
      byServer.set(parsed.server, { server: parsed.server, tools: [parsed.tool], count: 1 });
    }
  }
  return [...byServer.values()];
}

// ---------------------------------------------------------------------------
// App-internal confirmation dialog (spec 007 US3)
// ---------------------------------------------------------------------------

/**
 * One pending confirmation. The App renders a single instance from the store,
 * so every destructive entry point (New / Fork / delete) goes through the same
 * component instead of `window.confirm` — native dialogs are unstyleable and
 * untranslatable inside JCEF.
 */
export interface ConfirmRequest {
  title: string;
  message: string;
  /** Primary action text — always a verb ("Fork session", "Start new"). */
  confirmLabel: string;
  cancelLabel?: string;
  /** Paints the primary button in the danger colour. */
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

// ---------------------------------------------------------------------------
// Event reducer
// ---------------------------------------------------------------------------

let nextItemId = 1;

/** Resets the item id counter (tests). */
export function resetItemIds() {
  nextItemId = 1;
}

export function emptyItem(role: ChatItem["role"], blocks: ContentBlock[] = []): ChatItem {
  return { id: nextItemId++, role, blocks, done: false };
}

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | undefined {
  return v && typeof v === "object" ? (v as AnyRecord) : undefined;
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  const blocks = Array.isArray(content) ? content : [];
  return blocks
    .map((b) => {
      const rec = asRecord(b);
      if (!rec) return "";
      if (rec["type"] === "text") return String(rec["text"] ?? "");
      return "";
    })
    .join("");
}

function messageBlocks(message: AnyRecord): ContentBlock[] {
  const content = message["content"];
  if (typeof content === "string") {
    return [{ kind: "text", text: content, done: true }];
  }
  const blocks = Array.isArray(content) ? content : [];
  return blocks.map((b): ContentBlock => {
    const rec = asRecord(b) ?? {};
    if (rec["type"] === "thinking") {
      return { kind: "thinking", text: String(rec["thinking"] ?? ""), done: true };
    }
    if (rec["type"] === "image") {
      // Real pi uses the Anthropic wire shape {source:{type:"base64",mediaType,data}};
      // the prompt command path sends {data,mimeType}. Accept both.
      const source = asRecord(rec["source"]);
      const raw = String(source?.["data"] ?? rec["data"] ?? "");
      const mimeType = String(source?.["mediaType"] ?? rec["mimeType"] ?? rec["mediaType"] ?? "image/png");
      return {
        kind: "image",
        data: raw.startsWith("data:") ? raw.slice(raw.indexOf(",") + 1) : raw,
        mimeType,
      };
    }
    if (rec["type"] === "toolCall" || rec["type"] === "toolUse" || rec["type"] === "tool_call") {
      return {
        kind: "toolcall",
        id: String(rec["id"] ?? ""),
        toolName: String(rec["name"] ?? rec["toolName"] ?? "tool"),
        argsJson: JSON.stringify(rec["arguments"] ?? rec["input"] ?? {}),
        done: true,
      };
    }
    return { kind: "text", text: String(rec["text"] ?? ""), done: true };
  });
}

function lastIndexOfRole(items: ChatItem[], role: ChatItem["role"]): number {
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].role === role) return i;
  }
  return -1;
}

function findToolBlock(
  items: ChatItem[],
  toolCallId: string,
): { itemIndex: number; blockIndex: number } | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const blocks = items[i].blocks;
    for (let j = blocks.length - 1; j >= 0; j--) {
      if (blocks[j].kind === "toolcall" && (blocks[j] as { id: string }).id === toolCallId) {
        return { itemIndex: i, blockIndex: j };
      }
    }
  }
  return undefined;
}

function resultText(result: unknown): string {
  const rec = asRecord(result);
  if (!rec) return result == null ? "" : String(result);
  if (typeof rec["text"] === "string") return rec["text"];
  const content = rec["content"];
  if (Array.isArray(content)) {
    return content
      .map((c) => {
        const cr = asRecord(c);
        return cr && cr["type"] === "text" ? String(cr["text"] ?? "") : "";
      })
      .join("\n");
  }
  return JSON.stringify(rec, null, 2);
}

function updateBlock(
  items: ChatItem[],
  toolCallId: string,
  update: (block: Extract<ContentBlock, { kind: "toolcall" }>) => ContentBlock,
): ChatItem[] {
  const loc = findToolBlock(items, toolCallId);
  if (!loc) return items;
  const next = items.slice();
  const item = { ...next[loc.itemIndex] };
  const blocks = item.blocks.slice();
  const block = blocks[loc.blockIndex] as Extract<ContentBlock, { kind: "toolcall" }>;
  blocks[loc.blockIndex] = update(block);
  item.blocks = blocks;
  next[loc.itemIndex] = item;
  return next;
}

/**
 * Folds one pi session event into the item list.
 * Returns a new list; never mutates the input.
 */
export function applyEvent(items: ChatItem[], event: AnyRecord): ChatItem[] {
  const type = event["type"] as string | undefined;
  if (!type) return items;

  switch (type) {
    case "message_start": {
      const message = asRecord(event["message"]);
      if (!message) return items;
      const role = message["role"] as ChatItem["role"];
      if (role === "assistant") {
        // Defensive: ignore duplicate assistant starts (event replay guards).
        const tail = items[items.length - 1];
        if (tail && tail.role === "assistant" && !tail.done && tail.blocks.length === 0) {
          return items;
        }
        return [...items, emptyItem("assistant")];
      }
      // user: pi emits message_start with empty content before the prompt is
      // finalized — ignore it entirely and let message_end (authoritative)
      // dedupe against the optimistic item.
      return items;
    }

    case "message_update": {
      const ev = asRecord(event["assistantMessageEvent"]);
      if (!ev) return items;
      // Provider stream errors (e.g. 401/404/5xx from the API) arrive as
      // assistantMessageEvent {type:"error"} — surface them and stop the spin.
      if (ev["type"] === "error") {
        const text = t("notice.provider.error", {
          reason: String(ev["reason"] ?? "error"),
          error: String(ev["error"] ?? "unknown provider error"),
        });
        const idx = lastIndexOfRole(items, "assistant");
        if (idx >= 0) {
          const next = items.slice();
          next[idx] = { ...next[idx], done: true, isError: true, blocks: [{ kind: "text", text, done: true }] };
          return next;
        }
        const item = emptyItem("system", [{ kind: "text", text, done: true }]);
        item.done = true;
        item.isError = true;
        return [...items, item];
      }
      const idx = lastIndexOfRole(items, "assistant");
      if (idx < 0) return items;
      const next = items.slice();
      const item = { ...next[idx] };
      const blocks = item.blocks.slice();
      const contentIndex = typeof ev["contentIndex"] === "number" ? ev["contentIndex"] : 0;
      while (blocks.length <= contentIndex) {
        blocks.push({ kind: "text", text: "", done: false });
      }
      const evType = ev["type"] as string;
      const existing = blocks[contentIndex];

      if (evType === "text_start" || evType === "thinking_start") {
        if (existing.kind === "text" && existing.text === "" && !existing.done) {
          blocks[contentIndex] =
            evType === "text_start"
              ? { kind: "text", text: "", done: false }
              : { kind: "thinking", text: "", done: false };
        } else if (evType === "thinking_start") {
          blocks[contentIndex] = { kind: "thinking", text: "", done: false };
        }
      } else if (evType === "text_delta" || evType === "thinking_delta") {
        const delta = String(ev["delta"] ?? "");
        if (existing.kind === "text") {
          blocks[contentIndex] = { ...existing, text: existing.text + delta };
        } else if (existing.kind === "thinking") {
          blocks[contentIndex] = { ...existing, text: existing.text + delta };
        }
      } else if (evType === "text_end" || evType === "thinking_end") {
        const content = String(ev["content"] ?? "");
        blocks[contentIndex] =
          evType === "text_end"
            ? { kind: "text", text: content, done: true }
            : { kind: "thinking", text: content, done: true };
      } else if (evType === "toolcall_start") {
        blocks[contentIndex] = {
          kind: "toolcall",
          id: String(ev["id"] ?? ""),
          toolName: String(ev["toolName"] ?? "tool"),
          argsJson: "",
          done: false,
        };
      } else if (evType === "toolcall_delta") {
        if (existing.kind === "toolcall") {
          blocks[contentIndex] = { ...existing, argsJson: existing.argsJson + String(ev["delta"] ?? "") };
        }
      } else if (evType === "toolcall_end") {
        const tc = asRecord(ev["toolCall"]) ?? {};
        const existingId = existing.kind === "toolcall" ? existing.id : "";
        blocks[contentIndex] = {
          kind: "toolcall",
          id: String(tc["id"] ?? ev["id"] ?? existingId),
          toolName: String(tc["name"] ?? "tool"),
          argsJson: JSON.stringify(tc["arguments"] ?? {}),
          done: true,
        };
      }

      item.blocks = blocks;
      const usage = asRecord(event["usage"]);
      if (usage && usage["totalTokens"]) item.usage = usage as UsageInfo;
      next[idx] = item;
      return next;
    }

    case "message_end": {
      const message = asRecord(event["message"]);
      if (!message) return items;
      const role = message["role"] as ChatItem["role"];
      if (role === "user") {
        const text = messageText(message["content"]);
        const tail = items[items.length - 1];
        const item = emptyItem("user", [{ kind: "text", text, done: true }]);
        item.done = true;
        const tailText = tail && tail.role === "user" ? messageTextBlockText(tail) : "";
        // Optimistic copy already in place with the same text: nothing to do.
        if (tail && tail.role === "user" && tailText === text) {
          return items;
        }
        // Display-equal but raw-different (011 US4): the optimistic entry
        // holds the raw `/skill:` command while pi's authoritative message_end
        // carries the expanded body — same message, but the data layer keeps
        // pi's text (search and export read it), so replace.
        if (
          tail &&
          tail.role === "user" &&
          displaySkillText(tailText) === displaySkillText(text)
        ) {
          const next = items.slice();
          next[next.length - 1] = item;
          return next;
        }
        // pi finalizes the user message in message_end; an empty placeholder
        // tail (older event shape) is replaced instead of appended after.
        if (tail && tail.role === "user" && messageTextBlockText(tail).trim() === "" && text.trim() !== "") {
          const next = items.slice();
          next[next.length - 1] = item;
          return next;
        }
        return [...items, item];
      }
      if (role !== "assistant") return items;
      const idx = lastIndexOfRole(items, "assistant");
      const item = emptyItem("assistant", messageBlocks(message));
      item.done = true;
      const errorMessage = message["errorMessage"];
      if (typeof errorMessage === "string" && errorMessage) {
        item.isError = true;
        const hasVisibleText = item.blocks.some(
          (b) => (b.kind === "text" || b.kind === "thinking") && b.text.trim().length > 0,
        );
        if (!hasVisibleText) {
          item.blocks = [{ kind: "text", text: `⚠ ${errorMessage}`, done: true }];
        }
      }
      const usage = asRecord(message["usage"]);
      if (usage) item.usage = usage as UsageInfo;
      if (idx >= 0) {
        const next = items.slice();
        next[idx] = item;
        return next;
      }
      return [...items, item];
    }

    case "tool_execution_start": {
      const toolCallId = String(event["toolCallId"] ?? "");
      const existing = findToolBlock(items, toolCallId);
      if (existing) {
        return updateBlock(items, toolCallId, (b) => ({
          ...b,
          result: { output: "", isError: false },
        }));
      }
      // Tool result without a streamed toolcall block (restored sessions etc.)
      const item = emptyItem("assistant", [
        {
          kind: "toolcall",
          id: toolCallId,
          toolName: String(event["toolName"] ?? "tool"),
          argsJson: JSON.stringify(asRecord(event["args"]) ?? {}),
          done: false,
          result: { output: "", isError: false },
        },
      ]);
      return [...items, item];
    }

    case "tool_execution_update": {
      const toolCallId = String(event["toolCallId"] ?? "");
      const partial = resultText(asRecord(event["partialResult"]));
      return updateBlock(items, toolCallId, (b) => ({
        ...b,
        result: { output: (b.result?.output ?? "") + partial, isError: false },
      }));
    }

    case "tool_execution_end": {
      const toolCallId = String(event["toolCallId"] ?? "");
      const isError = Boolean(event["isError"]);
      const durationMs = typeof event["durationMs"] === "number" ? event["durationMs"] : undefined;
      return updateBlock(items, toolCallId, (b) => ({
        ...b,
        done: true,
        result: { output: resultText(asRecord(event["result"])), isError, durationMs },
      }));
    }

    // 031 FR-001: auto-compaction notices. Two pi distributions use different
    // event names for the SAME shapes — the runtime on this machine
    // (@earendil-works 1.5.0) emits `compaction_start`/`compaction_end`
    // (reason "manual" or the auto reason), while the @oh-my-pi 18.x bundle
    // renames them to `auto_compaction_*`. Accept both; `action` is
    // deliberately not rendered (FR-012). Copy snapshots at generation time
    // (FR-005).
    case "compaction_start":
    case "auto_compaction_start": {
      const item = emptyItem("system", [
        {
          kind: "text",
          text: t("notice.compaction.start", { reason: compactionReasonText(event["reason"]) }),
          done: true,
        },
      ]);
      item.done = true;
      return [...items, item];
    }

    case "compaction_end":
    case "auto_compaction_end": {
      const result = asRecord(event["result"]);
      const before = result ? result["tokensBefore"] : undefined;
      const after = result ? result["estimatedTokensAfter"] : undefined;
      const aborted = Boolean(event["aborted"]);
      const text = aborted
        ? t("notice.compaction.aborted")
        : t("notice.compaction.end", { before: formatTokens(before), after: formatTokens(after) });
      const item = emptyItem("system", [{ kind: "text", text, done: true }]);
      item.done = true;
      return [...items, item];
    }

    default:
      return items;
  }
}

function messageTextBlockText(item: ChatItem): string {
  return item.blocks
    .map((b) => (b.kind === "text" ? b.text : ""))
    .join("");
}

/** Restores chat items from get_messages response (session replay). */
export function itemsFromMessages(messages: unknown[]): ChatItem[] {
  const items: ChatItem[] = [];
  for (const m of messages) {
    const rec = asRecord(m);
    if (!rec) continue;
    const role = rec["role"] as ChatItem["role"] | "toolResult";
    // pi records every tool result as its own `toolResult` message. Skipping it
    // left a restored session's tool card with no result at all: the card could
    // not be expanded and the command output was simply gone.
    if (role === "toolResult") {
      const toolCallId = String(rec["toolCallId"] ?? "");
      const output = resultText(rec);
      const isError = Boolean(rec["isError"]);
      const loc = toolCallId ? findToolBlock(items, toolCallId) : undefined;
      if (loc) {
        const item = { ...items[loc.itemIndex] };
        const blocks = item.blocks.slice();
        const block = blocks[loc.blockIndex] as Extract<ContentBlock, { kind: "toolcall" }>;
        blocks[loc.blockIndex] = { ...block, done: true, result: { output, isError } };
        item.blocks = blocks;
        items[loc.itemIndex] = item;
      } else {
        // Result without a stored call (trimmed transcript): keep it visible as
        // its own card instead of dropping the output.
        const item = emptyItem("assistant", [
          {
            kind: "toolcall",
            id: toolCallId,
            toolName: String(rec["toolName"] ?? "tool"),
            argsJson: "{}",
            done: true,
            result: { output, isError },
          },
        ]);
        item.done = true;
        items.push(item);
      }
      continue;
    }
    if (role !== "user" && role !== "assistant") continue;
    const item = emptyItem(role, messageBlocks(rec));
    item.done = true;
    const usage = asRecord(rec["usage"]);
    if (usage) item.usage = usage as UsageInfo;
    items.push(item);
  }
  return items;
}

// ---------------------------------------------------------------------------
// Message-level actions (copy / quote / zoom / regenerate / edit)
// ---------------------------------------------------------------------------

export type MessageAction = "copy" | "quote" | "zoom" | "fork" | "regenerate" | "edit";

/** Everything about the *conversation* that decides which actions apply. */
export interface ActionContext {
  /** This item is the last user message in the transcript. */
  isLastUser: boolean;
  /** This item is the last assistant message in the transcript. */
  isLastAssistant: boolean;
  /**
   * A user message exists above this item, so there is something to branch at
   * (spec 007 FR-001 / edge case「没有任何用户消息」).
   */
  hasPrecedingUser: boolean;
  /**
   * 023 FR-001: the last pi reply of its round — nothing but this reply sits
   * between it and the next user message. `fork {entryId}` always cuts at a
   * *user* entry, so every reply inside one round produces the same branch;
   * offering Fork on each of them claimed a precision pi does not have (and
   * the "content after this reply is dropped" copy was simply false for the
   * middle ones). System notices do not end a round.
   */
  isRoundEnd: boolean;
  /** A run is in flight (or a history-rewriting action already started). */
  sessionBusy: boolean;
  /** An edit-and-resend is in progress; it owns the composer. */
  editing: boolean;
}

/** True when the item carries copyable text (a pure-image item does not). */
export function itemHasText(item: ChatItem): boolean {
  return item.blocks.some((b) => b.kind === "text" && b.text.trim().length > 0);
}

/**
 * The text a message-level copy should put on the clipboard.
 *
 * User messages: the text they were sent with (one text block).
 * Pi messages: the Markdown source — text blocks joined in order, so fenced
 * code keeps its ``` markers and lists keep their `-`. Thinking blocks, tool
 * cards and image data are deliberately excluded (spec FR-003).
 *
 * Returns null when there is nothing to copy (pure-image message), which is
 * what hides the copy/quote buttons instead of rendering dead ones (FR-007).
 *
 * Skill-expanded messages (011 US4) come out folded: the body pi spliced into
 * the message stays in the data layer, while copy / quote / edit hand the
 * `/skill:<name> <question>` marker onward instead of the SKILL.md text.
 */
export function itemToMarkdownSource(item: ChatItem): string | null {
  const parts = item.blocks
    .filter((b): b is Extract<ContentBlock, { kind: "text" }> => b.kind === "text")
    .filter((b) => b.text.trim().length > 0)
    .map((b) => displaySkillText(b.text));
  if (parts.length === 0) return null;
  // Join so separate text blocks keep their paragraph break; a single block is
  // returned verbatim (no trim) so a user message copies back character-exact.
  return parts.join("\n\n");
}

/**
 * The text a quote drops into the composer: the message source as a Markdown
 * blockquote, one `> ` per line.
 *
 * Fenced code inside the quote is left unescaped — the composer is a plain
 * textarea, so a ``` inside a blockquote has no rendering semantics there; pi
 * parses it back out after sending. Blank lines keep their `>` so the quote
 * stays one block instead of collapsing into paragraphs.
 */
export function quoteMarkdownSource(source: string): string {
  return source
    .split("\n")
    .map((line) => (line.trim().length === 0 ? ">" : `> ${line}`))
    .join("\n");
}

/**
 * The action matrix — the single source of truth for "which buttons does this
 * message get". Both the toolbar and its tests call this, so the two can never
 * drift apart.
 *
 * Precedence and exclusions, mapped to the spec:
 *  - FR-001: a still-streaming assistant message has no toolbar at all.
 *  - FR-001/FR-013: ordinary system notices have none either, but error items
 *    (item-error) stay copyable — copying an error into a bug report is the
 *    most common reason to touch one.
 *  - FR-007: copy/quote need text; a pure-image message hides them.
 *  - FR-008: regenerate only on the last assistant message while idle.
 *  - FR-009: edit only on the last user message while idle.
 *  - FR-010: regenerate and edit never both apply — `sessionBusy` covers a run
 *    in flight, `editing` covers an edit that already owns the composer.
 *
 * `hasText` is derived from the item rather than passed in: a second source of
 * truth for the same fact is exactly how button logic starts to drift.
 */
export function actionsForItem(item: ChatItem, ctx: ActionContext): MessageAction[] {
  const hasText = itemHasText(item);

  if (item.role === "assistant" && !item.done) return [];
  if (item.role === "system") return item.isError && hasText ? ["copy"] : [];

  const idle = !ctx.sessionBusy && !ctx.editing;
  // FR-001/FR-002: only pi replies get Fork, only while idle, only when there
  // is a user message above to branch at, and only on the last reply of the
  // round (023: "one round = one branch point"). Copy/quote stay untouched.
  const canFork = item.role === "assistant" && idle && ctx.hasPrecedingUser && ctx.isRoundEnd;

  if (!hasText) {
    // Nothing to copy or quote, but the last answer can still be regenerated.
    const actions: MessageAction[] = [];
    if (canFork) actions.push("fork");
    if (item.role === "assistant" && ctx.isLastAssistant && idle) actions.push("regenerate");
    return actions;
  }

  // Copy/quote/zoom all need text; a pure-image item skips them above.
  const actions: MessageAction[] = ["copy", "quote", "zoom"];
  if (canFork) actions.push("fork");
  if (item.role === "assistant" && ctx.isLastAssistant && idle) {
    actions.push("regenerate");
  }
  if (item.role === "user" && ctx.isLastUser && idle) {
    actions.push("edit");
  }
  return actions;
}

// ---------------------------------------------------------------------------
// Context blocks (Issue #40: terminal / run-console + IDE Problems collection)
//
// The IDE pushes one `ide` event with kind "context" carrying a list of blocks;
// the web side keeps them as removable chips above the composer. Blocks are
// never auto-sent and never overwrite the draft — the user attaches them to a
// message when ready. The wire shape mirrors Kotlin
// `dev.pi.agent.bridge.ContextBlocks`.
// ---------------------------------------------------------------------------

export type ContextKind = "terminal" | "problems";

export interface ContextBlock {
  id: string;
  kind: ContextKind;
  /** Terminal name / run config / current file path / "Problems". */
  source: string;
  /** Already formatted + truncated text. */
  content: string;
  truncated: boolean;
  /** Truncation explanation (total / kept counts). */
  note?: string;
  /** problems item count / terminal line count. */
  itemCount?: number;
}

export const CONTEXT_LIMITS = {
  terminalMaxLines: 200,
  terminalMaxChars: 16_000,
  problemsMaxItems: 50,
  problemsMaxChars: 12_000,
  problemsMaxTokens: 3_000,
} as const;

/** Conservative token estimate used only for the Problems cap guard. */
export function contextTokenEstimate(chars: number): number {
  return Math.ceil(chars / 4);
}

/**
 * Normalizes an incoming `ide` context payload. Invalid kinds, empty content
 * and oversized blocks are dropped (a malformed wire must never send runaway
 * content into the prompt); oversized content is re-truncated and flagged.
 */
export function toContextBlocks(blocks: unknown): ContextBlock[] {
  if (!Array.isArray(blocks)) return [];
  const out: ContextBlock[] = [];
  for (const raw of blocks) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const kind = (o["kind"] as string) ?? "";
    if (kind !== "terminal" && kind !== "problems") continue;
    const content = typeof o["content"] === "string" ? o["content"] : "";
    if (typeof content !== "string" || content.length === 0) continue;
    const source = typeof o["source"] === "string" && o["source"].length > 0 ? o["source"] : "Problems";
    const limit = kind === "terminal" ? CONTEXT_LIMITS.terminalMaxChars : CONTEXT_LIMITS.problemsMaxChars;
    let text = content;
    let truncated = Boolean(o["truncated"]);
    let note = typeof o["note"] === "string" ? o["note"] : undefined;
    if (text.length > limit) {
      text = text.slice(0, limit);
      truncated = true;
      note = (note ? `${note}；` : "") + `字符上限 ${limit}`;
    }
    out.push({
      id: typeof o["id"] === "string" && o["id"].length > 0 ? o["id"] : `ctx-${out.length + 1}`,
      kind,
      source,
      content: text,
      truncated,
      ...(note ? { note } : {}),
      ...(typeof o["itemCount"] === "number" ? { itemCount: o["itemCount"] } : {}),
    });
  }
  return out;
}

/**
 * Formats context blocks into the text appended to a message at send time.
 * Each block is wrapped in a fenced section with its kind, source and any
 * truncation note; removing a block removes it from the sent message.
 */
export function formatContextBlocks(blocks: ContextBlock[]): string {
  if (blocks.length === 0) return "";
  const sections = blocks.map((b) => {
    const head = `### ${b.kind} — ${b.source}`;
    const note = b.truncated && b.note ? `\n> ${b.note}` : "";
    return `${head}\n\`\`\`\n${b.content}\n\`\`\`${note}`;
  });
  return `\n\n${sections.join("\n\n")}\n`;
}
