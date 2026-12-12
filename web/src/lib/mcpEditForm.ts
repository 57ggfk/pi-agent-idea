/**
 * The edit-server form's pure halves (MCP edit, 2026-12-12).
 *
 * pi 1.7.0 has no `mcp update`: `pi mcp add` is "add or replace" and
 * overwrites the whole entry, which would silently drop `enabled`,
 * `toolExposure`, `timeout` and `oauth`. Editing is therefore an in-place
 * rewrite of the entry in the file that defines it, and these two functions
 * hold its rules:
 *
 *  - [mcpEntryToForm] turns the saved entry into the add form's shape, so the
 *    edit form shows exactly the values pi will read;
 *  - [buildMcpEditPayload] validates with the add form's own builder (one set
 *    of rules, no second dialect) and only changes what the form owns.
 *
 * The name is never editable: pi has no rename, tools are named
 * `mcp__<server>__<tool>`, and OAuth credentials are keyed by server name +
 * URL — a new name would be a different server that has to sign in again.
 */

import { buildMcpAddPayload, type McpAddError, type McpAddForm, type McpAddPayload } from "./mcpAddForm";

/**
 * One saved server as the bridge reports it for editing.
 *
 * Deliberately narrow: the backend sends only the fields the form owns, so an
 * entry's `oauth` block (client secrets) and `toolExposure` never reach the
 * webview. Fields the form does not show are preserved by the backend.
 */
export interface McpEntryConfig {
  name: string;
  /** `global` (the user file) or `project` (`.pi/mcp.json`). */
  scope: string;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  cwd?: string;
  description?: string;
  exposure?: string;
  enabled?: boolean;
}

/** One map as the form's line grammar writes it back. */
function toLines(values: Record<string, string> | undefined, separator: string): string {
  return Object.entries(values ?? {})
    .map(([key, value]) => key + separator + value)
    .join("\n");
}

/**
 * The add form prefilled with a saved entry.
 *
 * A blank exposure means "the entry has none": pi then applies its own
 * default, and an edit that does not touch the field must not invent one.
 */
export function mcpEntryToForm(entry: McpEntryConfig): McpAddForm {
  return {
    name: entry.name,
    protocol: entry.command ? "stdio" : entry.url ? "http" : "",
    command: entry.command ?? "",
    // The add form's args grammar is "space separated"; joining is its inverse.
    args: (entry.args ?? []).join(" "),
    url: entry.url ?? "",
    cwd: entry.cwd ?? "",
    headers: toLines(entry.headers, ": "),
    env: toLines(entry.env, "="),
    description: entry.description ?? "",
    exposure: entry.exposure ?? "",
  };
}

/** True when the saved arguments cannot survive the form's space-split grammar. */
function argsHoldWhitespace(entry: McpEntryConfig): boolean {
  return (entry.args ?? []).some((arg) => /\s/.test(arg));
}

/**
 * The bridge payload for one edit.
 *
 * Validation is the add form's own [buildMcpAddPayload] — command XOR url,
 * URL scheme, env/header line grammar, exposure vocabulary — so the two forms
 * cannot drift apart. Three things differ from adding:
 *
 *  - the name is the saved one, whatever the field says (no rename);
 *  - a blank exposure omits the key, leaving the entry's own value alone;
 *  - untouched arguments are sent exactly as saved. An argument that contains
 *    a space cannot be expressed in the form's grammar, so changing the
 *    arguments of such a server is refused instead of silently splitting it
 *    into two.
 */
export function buildMcpEditPayload(
  form: McpAddForm,
  entry: McpEntryConfig,
): { payload: McpAddPayload | null; error: McpAddError | null } {
  const exposure = form.exposure.trim();
  const { payload, error } = buildMcpAddPayload({
    ...form,
    name: entry.name,
    // The builder needs a valid mode to validate; blank is handled below.
    exposure: exposure || "deferred",
  });
  if (!payload) return { payload: null, error };

  const next: McpAddPayload = { ...payload };
  if (exposure === "") delete next.exposure;

  if (payload.args) {
    const untouched = form.args.trim() === (entry.args ?? []).join(" ").trim();
    if (untouched) {
      next.args = [...(entry.args ?? [])];
    } else if (argsHoldWhitespace(entry)) {
      return {
        payload: null,
        error: {
          text:
            "this server has an argument that contains a space, which this form cannot express " +
            "(bad argument: " + (entry.args ?? []).find((arg) => /\s/.test(arg)) + ") — " +
            "edit mcp.json directly, or remove and re-add the server",
        },
      };
    }
  }
  return { payload: next, error: null };
}
