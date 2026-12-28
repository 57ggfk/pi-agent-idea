// Connection-test result rendering (spec 20261209-110300 US4).
//
// The backend helper (pi-mcp-probe.mjs) classifies the failure into an
// `errorKind`; the panel must turn that into ONE user-facing line. Keeping the
// mapping here — not inline in McpPanel — is what lets vitest assert every
// state without a DOM: the repository renders components to static markup and
// has no jsdom interaction layer, so the branch logic has to be callable plain.

import type { McpProbeResult } from "../manage";

export type ProbeKind =
  | "ok"
  | "timeout"
  | "auth"
  | "format"
  | "spawn"
  | "protocol"
  | "layout"
  | "busy"
  | "unknown";

export interface ProbeLine {
  /** Banner tone: green success vs red failure. */
  ok: boolean;
  /** Stable key for tests / styling. */
  kind: ProbeKind;
  /** Translation key whose text names the failure class. */
  textKey: string;
  /** Interpolation values (counts, durations, the raw tail). */
  params: Record<string, string | number>;
}

/** Map a bridge result to the kind + text the banner shows. */
export function describeProbeResult(result: McpProbeResult): ProbeLine {
  if (result.ok) {
    return {
      ok: true,
      kind: "ok",
      textKey: "manage.mcp.probe.ok",
      params: {
        count: typeof result.toolCount === "number" ? result.toolCount : 0,
        ms: typeof result.durationMs === "number" ? result.durationMs : 0,
      },
    };
  }
  const kind = normalizeKind(result.errorKind);
  // The raw error tail is evidence: timeouts and format errors must show what
  // actually came back (spec FR-016 — never swallow the cause).
  const params: Record<string, string | number> = {};
  if (typeof result.durationMs === "number") params.ms = result.durationMs;
  if (result.error) params.detail = result.error;
  if (result.target) params.target = result.target;
  return { ok: false, kind, textKey: `manage.mcp.probe.${kind}`, params };
}

/** Any unknown/absent errorKind folds to "unknown" so the switch is total. */
export function normalizeKind(errorKind?: string): ProbeKind {
  switch (errorKind) {
    case "timeout":
    case "auth":
    case "format":
    case "spawn":
    case "protocol":
    case "layout":
    case "busy":
      return errorKind;
    default:
      return "unknown";
  }
}
