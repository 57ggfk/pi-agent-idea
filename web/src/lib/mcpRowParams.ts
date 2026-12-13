/**
 * The bridge params a server row's actions must carry (2026-12-13).
 *
 * A row knows which file defines its server, and every action on it has to
 * address that file. Two actions used to drop the row's scope on the way to
 * the bridge:
 *
 *  - Remove sent `{ name }` only, so `pi mcp remove` ran without `--local`
 *    and could only ever touch the user-level file — removing a project row
 *    deleted (or failed to find) a same-named global server instead;
 *  - Test connection sent `{ name }` only, so the backend fell back to the
 *    user-level file and a project row was tested against a same-named global
 *    server (or reported that the global file has none).
 *
 * These builders are pure so a unit test can pin the contract without a DOM.
 */

/** A row's identity: the server name plus the layer that defines it. */
export interface McpRowTarget {
  name: string;
  /** `global` (the user file), `project` (`.pi/mcp.json`) or `session`. */
  scope: string;
  /** The endpoint of a session-level server; never set for a saved row. */
  url?: string;
}

/** What `manage.mcpRemove` needs to remove the row's own entry. */
export function removeParams(row: McpRowTarget): { name: string; local?: boolean } {
  // `local` means "the project's .pi/mcp.json"; pi's own `--local` flag. It is
  // left out for a user-level row so the removal can never reach the project
  // file by accident. BridgeService adds projectPath on its own.
  return row.scope === "project" ? { name: row.name, local: true } : { name: row.name };
}

/** What `manage.mcpProbe` needs to test the row's own saved entry. */
export function probeParams(row: McpRowTarget): { name: string; scope?: string; url?: string } {
  // A session-level server lives in no config file, so it is addressed by its
  // endpoint. A saved row is addressed by name + scope and carries no url: a
  // url would make the backend treat the payload as an unsaved config.
  if (row.scope === "session") {
    return row.url ? { name: row.name, url: row.url } : { name: row.name };
  }
  return { name: row.name, scope: row.scope };
}
