/**
 * Whether a name the add form wants is already taken (2026-12-13).
 *
 * The add form always writes the **user-level** `mcp.json`, and `pi mcp add` is
 * an add-or-replace: it writes the entry whole, so a name that file already
 * defines would silently drop everything the form does not carry — the stored
 * OAuth credentials, the enabled state, `timeout` and `toolExposure`. The user
 * would see a success banner and have lost settings they never touched.
 * Editing exists for exactly that case: it rewrites only the fields the form
 * owns and copies the rest over (R8 in docs/JCEF_UI_SPEC.md). So the form
 * refuses such a name and points at Edit.
 *
 * A project row (`.pi/mcp.json`) is a separate definition in another file:
 * adding the user-level server overwrites nothing, so it does not block. A
 * session row does block, for a different reason — the IDE's own server is not
 * in any file, and a file entry of the same name would be hidden behind it, so
 * the user would get a success banner for a server the panel never shows.
 *
 * Pure, so a unit test can pin the rule without a DOM.
 */

/** The fields the rule needs from a listed server. */
export interface McpNameClashRow {
  name?: string;
  /** `global` (the user file), `project` (`.pi/mcp.json`) or `session`. */
  scope?: string;
  /** True for the IDE's own session-level server. */
  readonly?: boolean;
}

/**
 * Which kind of row blocks the add, with the row itself.
 *
 * - `saved` — the user-level file already defines it; `pi mcp add` would
 *   replace that entry. Edit is the way to change it.
 * - `session` — this IDE's session server carries the name; an added entry
 *   would be hidden behind it, and that row has no Edit to offer.
 */
export interface McpNameClash<T> {
  row: T;
  kind: "saved" | "session";
}

/** The row that blocks adding [name], or null when the name is free. */
export function mcpNameClash<T extends McpNameClashRow>(
  rows: readonly T[],
  name: string,
): McpNameClash<T> | null {
  const wanted = name.trim();
  if (wanted === "") return null;
  for (const row of rows) {
    if (String(row.name ?? "") !== wanted) continue;
    if (row.readonly === true || row.scope === "session") return { row, kind: "session" };
    // A project row lives in another file; adding the user-level server of the
    // same name replaces nothing.
    if (row.scope === "project") continue;
    return { row, kind: "saved" };
  }
  return null;
}
