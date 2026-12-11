/**
 * The add-server form's payload builder.
 *
 * Lives outside the component so a unit test can pin the contract without
 * rendering: the form's fields are free-text, and the rules that matter
 * (command XOR url, exposure default, whitespace-split args, blank advanced
 * fields dropped) are exactly the kind that regress silently.
 */

import { PROTOCOL_HTTP, PROTOCOL_STDIO, type McpProtocol } from "./mcpProtocol";

export interface McpAddForm {
  name: string;
  /** The transport chosen first; "" until the user picks one (US2). */
  protocol: McpProtocol;
  command: string;
  args: string;
  url: string;
  cwd: string;
  headers: string;
  env: string;
  description: string;
  exposure: string;
}

/** What the backend accepts for one field; null when omitted. */
export type McpAddPayload = {
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  cwd?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  description?: string;
  exposure?: string;
};

/**
 * The translation keys the form can refuse with. Kept as a literal union so
 * the caller can hand the key to t() without a cast — a typo in a key is a
 * compile error, not a runtime blank label.
 */
export type McpAddErrorKey =
  | "manage.mcp.nameRequired"
  | "manage.mcp.nameInvalid"
  | "manage.mcp.protocolRequired"
  | "manage.mcp.commandRequired"
  | "manage.mcp.urlRequired"
  | "manage.mcp.urlFormat"
  | "manage.mcp.badExposure";

/**
 * Why the form refused to build a payload: either a known translation key
 * (the UI looks it up) or already-readable text from the line parser (the
 * bad line itself is in it, so translating it would lose the evidence).
 */
export type McpAddError = { key: McpAddErrorKey } | { text: string };

const EXPOSURES = new Set(["codemode", "deferred", "direct", "hidden"]);

/** "KEY=VALUE" lines to map; the first bad line fails the whole parse. */
export function keyValueLines(
  lines: string,
  colon: boolean = false,
): { values: Record<string, string>; error: string | null } {
  const values: Record<string, string> = {};
  for (const raw of lines.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length === 0) continue;
    const sep = colon ? ":" : "=";
    const idx = line.indexOf(sep);
    if (idx === line.length - 1 || idx === 0) {
      return { values, error: "the KEY part must not be blank (bad line: " + line + ")" };
    }
    if (idx < 0) {
      return { values, error: "each line must be KEY" + sep + "VALUE (bad line: " + line + ")" };
    }
    const key = line.slice(0, idx).trim();
    if (key.length === 0 || /\s/.test(key)) {
      return {
        values,
        error: "the KEY part must not be blank or hold whitespace (bad line: " + line + ")",
      };
    }
    values[key] = line.slice(idx + 1).trim();
  }
  return { values, error: null };
}

/**
 * Builds the bridge payload from the form's grammar, protocol-aware (US2).
 *
 * The protocol is chosen first and decides which fields the payload carries:
 * stdio writes command/args/env/cwd, Streamable HTTP writes url/headers —
 * never both, so the pi validator's command-XOR-url rule cannot be tripped
 * by a stale value in the field the form just hid. Values typed under the
 * other protocol stay in the form (switching back does not lose them) but are
 * not written: pi decides the transport by which key the entry carries.
 *
 * args is NOT required: a stdio server with no arguments (uvx some-tool,
 * node server.cjs) is valid pi config, and refusing it would make such
 * servers unaddable from the UI while the CLI adds them fine.
 */
export function buildMcpAddPayload(
  form: McpAddForm,
): { payload: McpAddPayload | null; error: McpAddError | null } {
  const name = form.name.trim();
  if (name.length === 0) return { payload: null, error: { key: "manage.mcp.nameRequired" } };
  // pi's SERVER_NAME regex: [A-Za-z0-9_-]+. A server name is also an
  // mcp.json key, so whitespace/dots/unicode must be refused here instead of
  // dying with pi's CLI error at save time (T013).
  if (!/^[A-Za-z0-9_-]+$/.test(name)) {
    return { payload: null, error: { key: "manage.mcp.nameInvalid" } };
  }

  const protocol = form.protocol;
  if (protocol !== PROTOCOL_STDIO && protocol !== PROTOCOL_HTTP) {
    return { payload: null, error: { key: "manage.mcp.protocolRequired" } };
  }

  const command = form.command.trim();
  const url = form.url.trim();
  if (protocol === PROTOCOL_STDIO && command.length === 0) {
    return { payload: null, error: { key: "manage.mcp.commandRequired" } };
  }
  if (protocol === PROTOCOL_HTTP) {
    if (url.length === 0) return { payload: null, error: { key: "manage.mcp.urlRequired" } };
    if (!/^https?:\/\//i.test(url)) return { payload: null, error: { key: "manage.mcp.urlFormat" } };
  }

  // Only the chosen protocol's line fields are parsed and carried: a broken
  // env line must not block an HTTP save, and vice versa.
  const env = keyValueLines(form.env);
  if (protocol === PROTOCOL_STDIO && env.error) return { payload: null, error: { text: env.error } };
  const headers = keyValueLines(form.headers, true);
  if (protocol === PROTOCOL_HTTP && headers.error) return { payload: null, error: { text: headers.error } };

  // The default is deferred, matching the IDE-side default: a new server's
  // tool declarations must not ride along in every system prompt.
  const exposure = (form.exposure || "deferred").trim();
  if (!EXPOSURES.has(exposure)) return { payload: null, error: { key: "manage.mcp.badExposure" } };

  const payload: McpAddPayload = { name };
  if (protocol === PROTOCOL_STDIO) {
    payload["command"] = command;
    const args = form.args.trim();
    if (args.length > 0) payload["args"] = args.split(/\s+/);
    if (Object.keys(env.values).length > 0) payload["env"] = env.values;
    if (form.cwd.trim().length > 0) payload["cwd"] = form.cwd.trim();
  } else {
    payload["url"] = url;
    if (Object.keys(headers.values).length > 0) payload["headers"] = headers.values;
  }
  if (form.description.trim().length > 0) payload["description"] = form.description.trim();
  payload["exposure"] = exposure;
  return { payload, error: null };
}
