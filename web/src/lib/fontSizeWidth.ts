/** Font-size and chat-width preference helpers (Issue #37). */

export type FontSizePreference = "small" | "medium" | "large" | "ide";
export type ChatWidthPreference = "medium" | "narrow" | "wide";

/**
 * "跟随 IDE" stays leftmost, matching the Theme / Language rows so the
 * automatic option is always first; fixed tiers follow. Fixed tiers use one
 * logical editor/UI pair.
 */
export const FONT_SIZE_OPTIONS: ReadonlyArray<{ value: FontSizePreference }> = [
  { value: "ide" },
  { value: "small" },
  { value: "medium" },
  { value: "large" },
];

/** Chat width order follows the issue: medium, narrow, wide. */
export const CHAT_WIDTH_OPTIONS: ReadonlyArray<{ value: ChatWidthPreference }> = [
  { value: "medium" },
  { value: "narrow" },
  { value: "wide" },
];

export const DEFAULT_FONT_SIZE: FontSizePreference = "medium";
export const DEFAULT_CHAT_WIDTH: ChatWidthPreference = "medium";

/** IDE sizes arrive as logical px; clamp before they can bust out a popover. */
export const MIN_FONT_SIZE = 9;
export const MAX_FONT_SIZE = 24;
const FALLBACK_FONT_SIZE = 13;

export function isFontSizePreference(value: unknown): value is FontSizePreference {
  return value === "small" || value === "medium" || value === "large" || value === "ide";
}

export function isChatWidthPreference(value: unknown): value is ChatWidthPreference {
  return value === "medium" || value === "narrow" || value === "wide";
}

export function clampFontSize(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return FALLBACK_FONT_SIZE;
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, value));
}

function fixedTierSize(pref: Exclude<FontSizePreference, "ide">): number {
  return pref === "small" ? 11.5 : pref === "large" ? 15 : 13;
}

/** Resolves the CSS variables JS writes to `:root`. */
export function fontSizeVariables(
  pref: FontSizePreference,
  sizes: { editorFontSize?: unknown; uiFontSize?: unknown } = {},
): { "--fs-ui": string; "--fs-editor": string } {
  if (pref === "ide") {
    return {
      "--fs-ui": `${clampFontSize(sizes.uiFontSize)}px`,
      "--fs-editor": `${clampFontSize(sizes.editorFontSize)}px`,
    };
  }
  const size = fixedTierSize(pref);
  return { "--fs-ui": `${size}px`, "--fs-editor": `${size}px` };
}

/** Width preference maps onto the shared `--content-max` axis only. */
export function resolveChatWidthMax(pref: ChatWidthPreference): string {
  return pref === "narrow" ? "720px" : pref === "wide" ? "none" : "900px";
}
