/**
 * The add-server form's payload builder.
 *
 * Lives outside the component so a unit test can pin the contract without
 * rendering: the form's fields are free-text, and the rules that matter
 * (command XOR url, exposure default, whitespace-split args, blank advanced
 * fields dropped) are exactly the kind that regress silently.
 */

export interface McpAddForm {
  name: string;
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
  | "manage.mcp.commandAndUrl"
  | "manage.mcp.commandOrUrl"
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
 * Builds the bridge payload from the form's grammar. Returns null when the
 * form is invalid (caller then shows the message); a payload with only the
 * name is never produced — command XOR url is required.
 */
export function buildMcpAddPayload(
  form: McpAddForm,
): { payload: McpAddPayload | null; error: McpAddError | null } {
  const name = form.name.trim();
  if (name.length === 0) return { payload: null, error: { key: "manage.mcp.nameRequired" } };
  const hasCommand = form.command.trim().length > 0;
  const hasUrl = form.url.trim().length > 0;
  if (hasCommand && hasUrl) return { payload: null, error: { key: "manage.mcp.commandAndUrl" } };
  if (!hasCommand && !hasUrl) return { payload: null, error: { key: "manage.mcp.commandOrUrl" } };

  const env = keyValueLines(form.env);
  if (env.error) return { payload: null, error: { text: env.error } };
  const headers = keyValueLines(form.headers, true);
  if (headers.error) return { payload: null, error: { text: headers.error } };

  // The default is deferred, matching the IDE-side default: a new server's
  // tool declarations must not ride along in every system prompt.
  const exposure = (form.exposure || "deferred").trim();
  if (!EXPOSURES.has(exposure)) return { payload: null, error: { key: "manage.mcp.badExposure" } };

  const payload: McpAddPayload = { name };
  if (hasCommand) {
    payload["command"] = form.command.trim();
    const args = form.args.trim();
    if (args.length > 0) payload["args"] = args.split(/\s+/);
  } else {
    payload["url"] = form.url.trim();
  }
  if (form.cwd.trim().length > 0) payload["cwd"] = form.cwd.trim();
  if (form.description.trim().length > 0) payload["description"] = form.description.trim();
  if (Object.keys(env.values).length > 0) payload["env"] = env.values;
  if (Object.keys(headers.values).length > 0) payload["headers"] = headers.values;
  payload["exposure"] = exposure;
  return { payload, error: null };
}
