import { describe, expect, it } from "vitest";
import { classifySuggestionState, localSuggestion, type SuggestionContext } from "./composerSuggestions";
import { en } from "../i18n/locales/en";
import { zh } from "../i18n/locales/zh";

const base: SuggestionContext = {
  piStatus: "running",
  isStreaming: false,
  aborted: false,
  paused: false,
  pauseReason: null,
  approvalCount: 0,
  retryInfo: null,
  lastErrorText: "",
  lastAssistantText: "Done — the fix is applied.",
  locale: "en",
};

const ctx = (patch: Partial<SuggestionContext> = {}): SuggestionContext => ({ ...base, ...patch });

describe("classifySuggestionState", () => {
  it("prioritizes waiting for the user over generic completion", () => {
    expect(classifySuggestionState(ctx({ approvalCount: 1, paused: true }))).toBe("approval");
    expect(classifySuggestionState(ctx({ approvalCount: 1 }))).toBe("approval");
  });

  it("distinguishes queue pause/abort from completion", () => {
    expect(classifySuggestionState(ctx({ paused: true, pauseReason: "aborted" }))).toBe("aborted");
    expect(classifySuggestionState(ctx({ paused: true, pauseReason: "pi-restarted" }))).toBe("paused");
    expect(classifySuggestionState(ctx({ paused: true, pauseReason: "manual" }))).toBe("paused");
    expect(classifySuggestionState(ctx({ aborted: true }))).toBe("aborted");
  });

  it("classifies error families from text", () => {
    expect(classifySuggestionState(ctx({ lastErrorText: "ETIMEDOUT: request timed out" }))).toBe("network");
    expect(classifySuggestionState(ctx({ lastErrorText: "ECONNRESET: fetch failed" }))).toBe("network");
    expect(classifySuggestionState(ctx({ lastErrorText: "429 Too Many Requests: rate limit exceeded" }))).toBe("rateLimit");
    expect(classifySuggestionState(ctx({ lastErrorText: "401 Unauthorized: invalid API key" }))).toBe("auth");
    expect(classifySuggestionState(ctx({ lastErrorText: "403 Forbidden" }))).toBe("auth");
    expect(classifySuggestionState(ctx({ lastErrorText: "Unknown model: gpt-xyz" }))).toBe("model");
    expect(classifySuggestionState(ctx({ lastErrorText: "provider_not_found" }))).toBe("model");
    expect(classifySuggestionState(ctx({ lastErrorText: "something broke" }))).toBe("error");
    expect(classifySuggestionState(ctx({ retryInfo: { attempt: 1, maxAttempts: 3, delayMs: 1000, errorMessage: "429" } }))).toBe("rateLimit");
  });

  it("falls back to done when idle and healthy", () => {
    expect(classifySuggestionState(ctx())).toBe("done");
  });
});

describe("localSuggestion (i18n + state coverage)", () => {
  const states: Array<[string, Partial<SuggestionContext>]> = [
    ["done", {}],
    ["approval", { approvalCount: 1 }],
    ["paused", { paused: true, pauseReason: "manual" }],
    ["aborted", { aborted: true }],
    ["network", { lastErrorText: "ETIMEDOUT: connection timed out" }],
    ["rateLimit", { lastErrorText: "429 rate limit exceeded" }],
    ["auth", { lastErrorText: "401 unauthorized: API key missing" }],
    ["model", { lastErrorText: "model not available" }],
    ["error", { lastErrorText: "unexpected failure" }],
  ];

  it.each(states)("has a distinct, localized suggestion for %s", (_kind, patch) => {
    const enText = localSuggestion(ctx({ ...patch, locale: "en" }));
    const zhText = localSuggestion(ctx({ ...patch, locale: "zh" }));
    expect(enText).toBeTruthy();
    expect(zhText).toBeTruthy();
    expect(enText).not.toBe(zhText);
    expect(enText).not.toContain("⟦");
    expect(zhText).not.toContain("⟦");
    // Chinese suggestion must actually contain CJK, English must not.
    expect(zhText).toMatch(/[\u4e00-\u9fff]/);
    expect(enText).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it("all suggestion keys exist in both dictionaries", () => {
    const keys = [
      "composer.suggestion.accept",
      "composer.suggestion.done",
      "composer.suggestion.approval",
      "composer.suggestion.paused",
      "composer.suggestion.aborted",
      "composer.suggestion.network",
      "composer.suggestion.rateLimit",
      "composer.suggestion.auth",
      "composer.suggestion.model",
      "composer.suggestion.error",
    ];
    for (const key of keys) {
      expect(en[key as keyof typeof en], `en misses ${key}`).toBeTruthy();
      expect(zh[key as keyof typeof zh], `zh misses ${key}`).toBeTruthy();
    }
  });

  it("does not suggest while streaming without waiting for the user", () => {
    expect(localSuggestion(ctx({ isStreaming: true }))).toBeNull();
    expect(localSuggestion(ctx({ isStreaming: true, approvalCount: 1 }))).toBeTruthy();
  });

  it("does not suggest when pi is not running", () => {
    expect(localSuggestion(ctx({ piStatus: "exited" }))).toBeNull();
    expect(localSuggestion(ctx({ piStatus: "starting" }))).toBeNull();
  });
});
