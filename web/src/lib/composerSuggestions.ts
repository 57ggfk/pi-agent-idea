/**
 * Issue #42 — offline, zero-token local suggestion rules.
 *
 * Pure and synchronous: the store calls this the moment a turn settles so the
 * user sees a next-step prompt immediately, then optionally replaces it with a
 * one-shot model suggestion. Every string comes from the i18n dictionaries —
 * no English-only fallback leaks into the Chinese UI.
 */

import { en } from "../i18n/locales/en";
import { zh } from "../i18n/locales/zh";

export type SuggestionState =
  | "approval"
  | "paused"
  | "aborted"
  | "network"
  | "rateLimit"
  | "auth"
  | "model"
  | "error"
  | "done";

export interface SuggestionContext {
  piStatus: "notStarted" | "starting" | "running" | "exited";
  isStreaming: boolean;
  aborted: boolean;
  paused: boolean;
  pauseReason: string | null;
  approvalCount: number;
  retryInfo: { attempt: number; maxAttempts: number; delayMs: number; errorMessage: string } | null;
  lastErrorText: string;
  lastAssistantText: string;
  locale: string;
}

const NETWORK_RE = /timeout|timed out|etimedout|econnreset|enotfound|network|fetch failed|socket hang up|连接超时|网络/i;
const RATE_LIMIT_RE = /429|rate limit|too many requests|quota|限流|频率/i;
const AUTH_RE = /401|403|unauthorized|forbidden|api key|auth|credential|login|鉴权|认证|未登录/i;
const MODEL_RE = /model not found|unknown model|model not available|no model|provider_not_found|unknown provider|模型不可用|未知模型/i;

export function classifySuggestionState(ctx: SuggestionContext): SuggestionState {
  // Waiting on the user outranks everything else: until they answer, no
  // "continue" prompt makes sense.
  if (ctx.approvalCount > 0) return "approval";
  if (ctx.paused && ctx.pauseReason === "aborted") return "aborted";
  if (ctx.aborted) return "aborted";
  if (ctx.paused) return "paused";

  const errorText = `${ctx.retryInfo?.errorMessage ?? ""} ${ctx.lastErrorText}`.toLowerCase();
  if (errorText.trim()) {
    if (RATE_LIMIT_RE.test(errorText)) return "rateLimit";
    if (AUTH_RE.test(errorText)) return "auth";
    if (MODEL_RE.test(errorText)) return "model";
    if (NETWORK_RE.test(errorText)) return "network";
    return "error";
  }
  return "done";
}

/** Returns the localized local suggestion, or null when suggestions are not allowed. */
export function localSuggestion(ctx: SuggestionContext): string | null {
  if (ctx.piStatus !== "running") return null;
  if (ctx.isStreaming && ctx.approvalCount === 0) return null;
  const state = classifySuggestionState(ctx);
  const dict = ctx.locale.startsWith("zh") ? zh : en;
  return dict[`composer.suggestion.${state}` as keyof typeof en] || null;
}
