/**
 * Prompt-template helpers (spec 20261204-013800-prompt-templates, D4).
 *
 * The panel editor, the bridge mock and the Kotlin bridge (twin assertions
 * in PiManagePromptsTest) all enforce these same rules, so a change here has
 * to be mirrored on both sides of the contract.
 */

/** Where a template lives: the user dir or the project's `.pi/prompts`. */
export type PromptScope = "user" | "project";

/** One `.md` file as the panel lists it (never the shortened displayPath). */
export interface PromptTemplate {
  name: string;
  scope: PromptScope;
  path: string;
  displayPath: string;
  description: string;
  argumentHint?: string;
}

/** Why a proposed template name is unusable; `null` means valid. */
export type PromptNameError = "empty" | "tooLong" | "illegal";

/**
 * kebab-case, lowercase, at most 64 characters — the same rule the Kotlin
 * side enforces (`^[a-z0-9](-?[a-z0-9]){0,63}$`).
 *
 * The length check runs before the pattern check: a hyphenated name could
 * otherwise grow past the regex group budget instead of failing cleanly.
 */
const PROMPT_NAME = /^[a-z0-9](-?[a-z0-9]){0,63}$/;

export function validatePromptName(name: string): PromptNameError | null {
  if (name.trim() === "") return "empty";
  if (name.length > 64) return "tooLong";
  return PROMPT_NAME.test(name) ? null : "illegal";
}

/**
 * A body whose first non-empty line opens a front-matter block must close it
 * with a later `---` line; anything else is plain markdown and passes.
 */
export function frontmatterBalanced(text: string): boolean {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim() !== "");
  if (first < 0 || lines[first].trim() !== "---") return true;
  return lines.some((line, i) => i > first && line.trim() === "---");
}

/** `key: value` pairs of a closed front-matter block (block scalars joined). */
function parseFrontmatter(lines: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (let i = 0; i < lines.length; i++) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (value === "|" || value === "|-" || value === ">" || value === ">-") {
      const folded = value.startsWith(">");
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) {
        i++;
        block.push(lines[i].trim());
      }
      value = folded ? block.join(" ") : block.join("\n");
    } else if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    map.set(key, value);
  }
  return map;
}

/** First non-empty line from `from`, with leading `#` heading markers stripped. */
function fallbackDescription(lines: string[], from: number): string {
  for (let i = from; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === "") continue;
    return line.replace(/^#+\s*/, "");
  }
  return "";
}

/**
 * Display description (+ optional argument-hint) for a template body:
 * front-matter `description` / `argument-hint` when the block is closed,
 * otherwise the first heading line. An unclosed block extracts nothing.
 */
export function describeTemplate(text: string): { description: string; argumentHint?: string } {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim() !== "");
  let description: string | undefined;
  let argumentHint: string | undefined;
  let bodyStart = 0;
  if (first >= 0 && lines[first].trim() === "---") {
    const close = lines.findIndex((line, i) => i > first && line.trim() === "---");
    if (close > 0) {
      bodyStart = close + 1;
      const parsed = parseFrontmatter(lines.slice(first + 1, close));
      description = parsed.get("description");
      argumentHint = parsed.get("argument-hint");
    }
  }
  if (description === undefined || description === "") {
    description = fallbackDescription(lines, bodyStart);
  }
  return argumentHint === undefined ? { description } : { description, argumentHint };
}

/** Splits a listing into the two scope groups, preserving each group's order. */
export function groupTemplates(rows: PromptTemplate[]): {
  user: PromptTemplate[];
  project: PromptTemplate[];
} {
  const user: PromptTemplate[] = [];
  const project: PromptTemplate[] = [];
  for (const row of rows) (row.scope === "project" ? project : user).push(row);
  return { user, project };
}
