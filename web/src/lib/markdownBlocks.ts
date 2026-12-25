import type { Token } from "marked";

/**
 * Block-level Markdown source mapping for reading-experience copy actions.
 *
 * The rendered DOM is the wrong source of truth for "Copy Markdown": once
 * marked has turned `**bold**` into `<strong>`, or a pipe table into `<table>`,
 * the original Markdown is gone. The top-level marked tokens still carry
 * their original `raw` slice, so we pair each token with the number of
 * top-level elements it produces and walk the rendered DOM in lockstep.
 */

export interface BlockSourceEntry {
  source: string | null;
  /** Number of top-level rendered elements this token produced. */
  count: number;
}

/** Drop trailing line breaks without eating Markdown hard-break spaces. */
export function trimBlockSource(raw: string): string {
  return raw.replace(/(?:\r?\n)+$/, "");
}

/**
 * The exact Markdown source for one top-level token, or null when the token
 * produces no independently copyable block.
 */
export function sourceForToken(token: Token, footnoteTokens: Token[] = []): string | null {
  const type = token.type;
  if (type === "space" || type === "def" || type === "footnote") return null;
  if (type === "footnotes") {
    const definitions = footnoteTokens
      .map((entry) => trimBlockSource(entry.raw ?? ""))
      .filter((entry) => entry.trim().length > 0);
    return definitions.length > 0 ? definitions.join("\n\n") : null;
  }
  const raw = trimBlockSource(token.raw ?? "");
  return raw.trim().length > 0 ? raw : null;
}

/** How many top-level elements a raw HTML token produced after sanitizing. */
export function countTopLevelHtmlElements(html: string): number {
  if (!html.trim()) return 0;
  if (typeof DOMParser === "undefined") return 1;
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return doc.body.children.length;
  } catch {
    return 1;
  }
}

/**
 * Build the ordered source/count list for a token stream.
 *
 * `renderHtmlToken` must run the same parse + sanitize path used for the full
 * document; raw HTML can contain several top-level elements or be stripped to
 * nothing, and the DOM walk has to agree with that outcome.
 */
export function sourceEntriesForTokens(
  tokens: Token[],
  renderHtmlToken: (token: Token) => string,
): BlockSourceEntry[] {
  const footnoteTokens = tokens.filter((token) => token.type === "footnote");
  const entries: BlockSourceEntry[] = [];
  for (const token of tokens) {
    if (token.type === "space" || token.type === "def" || token.type === "footnote") continue;
    if (token.type === "html") {
      const count = countTopLevelHtmlElements(renderHtmlToken(token));
      if (count > 0) entries.push({ source: sourceForToken(token, footnoteTokens), count });
      continue;
    }
    const source = sourceForToken(token, footnoteTokens);
    if (source !== null) entries.push({ source, count: 1 });
  }
  return entries;
}
