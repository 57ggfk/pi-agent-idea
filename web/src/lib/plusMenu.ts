/**
 * Pure logic behind the composer's "+" (plus) menu — the two-layer version.
 *
 * The top level is four entries: two direct actions (attach a file or
 * image, reference a project file) and two submenu triggers (skills,
 * commands). Each submenu is its own popover with a search field. The
 * renderer comes later; every decision the menus need — which entries
 * exist, how a query splits into keywords, which path form a skill shows,
 * what the hover card carries — is made here, in plain functions over
 * plain data, so the whole layer stays unit-testable in Node.
 *
 * The module is deliberately free of React, i18n and store access: the
 * localized copy arrives as plain input, so the caller keeps control of
 * the wording.
 */

import { BUILTIN_COMMANDS, type SlashBuiltinDescKey } from "./builtinCommands";
import type { CommandInfo } from "../store/types";
import type { SkillInfo } from "../manage";
import type { IconName } from "../components/Icon";

export type PlusMenuKind =
  | "attach"
  | "file-ref"
  /** The top-level entry that opens the skill submenu. */
  | "skill-submenu"
  /** The top-level entry that opens the command submenu. */
  | "command-submenu"
  /** An entry inside the skill submenu. */
  | "skill"
  /** An entry inside the command submenu. */
  | "command";

export interface PlusMenuItem {
  kind: PlusMenuKind;
  /** Stable identifier (skill name, command name, file path). */
  id: string;
  /** Primary label (already localized or verbatim). */
  label: string;
  /** Purpose description, subject to the description budget (FR-13). */
  description: string;
  /** Icon name — must be a valid `IconName` from web/src/components/Icon.tsx. */
  icon: IconName;
  /** Search keywords (lowercase). */
  keywords: string;
  /**
   * The path form this entry searches and shows in the hover card (FR-4/FR-5):
   * project-relative for project skills, ~-shortened for user skills, full
   * otherwise. Commands carry their source instead — they are not files.
   */
  searchPath?: string;
}

/** What the hover card shows for one entry (FR-7). */
export interface PlusHoverInfo {
  kind: "skill" | "command";
  /** The full name — the card never truncates it. */
  title: string;
  /** Only skills carry a path; commands show their source instead (Q4). */
  path?: string;
  /** Where the entry comes from: user-pi / project-agents / extension / … */
  source?: string;
  /** user | project — skills only. */
  scope?: string;
  /** The command's own description, shown in full on the card. */
  description?: string;
}

/** The i18n keys of the two submenu titles (the top-level entries reuse them). */
export const PLUS_SUBMENU_SKILL_TITLE_KEY = "plus.section.skill";
export const PLUS_SUBMENU_COMMAND_TITLE_KEY = "plus.section.command";

/**
 * All localized copy the assembly needs. Labels of user-owned entries (skill
 * names, command names, their descriptions) are taken verbatim from the data;
 * these texts only cover the static actions and the fallbacks.
 */
export interface PlusMenuText {
  attach: PlusMenuLabel;
  fileRef: PlusMenuLabel;
  skill: PlusMenuLabel;
  command: PlusMenuLabel;
  builtin: Readonly<Record<SlashBuiltinDescKey, string>>;
}

/** A label plus its one-line purpose description. */
export interface PlusMenuLabel {
  label: string;
  description: string;
}

/**
 * The top level: the four entries the "+" button opens, in order.
 *
 * The skills and commands live behind the two triggers — the top level must
 * stay short enough to read at a glance (FR-1).
 */
export function buildTopLevelEntries(text: PlusMenuText): PlusMenuItem[] {
  return [attachItem(text), fileRefItem(text), skillSubmenuItem(text), commandSubmenuItem(text)];
}

/**
 * Whether an entry opens a submenu rather than running directly. Only the two
 * top-level triggers (skills, commands) own a submenu — the arrow that says
 * "this one expands" is rendered exactly for these kinds.
 */
export function hasPlusSubmenu(kind: PlusMenuKind): boolean {
  return kind === "skill-submenu" || kind === "command-submenu";
}

/**
 * The skill submenu's entries.
 *
 * A skill that pi disabled or that duplicates an earlier one is dropped — pi
 * keeps the first of the two, so listing both would offer an entry that does
 * nothing. `searchPath` is budgeted here once (FR-4/FR-5), not by the search.
 */
export function buildSkillItems(
  skills: readonly SkillInfo[],
  text: PlusMenuText,
  projectBasePath?: string,
): PlusMenuItem[] {
  return skills
    .filter((s) => s.enabled !== false && s.duplicate !== true)
    .map((s) => ({
      kind: "skill" as const,
      id: s.name,
      label: s.name || text.skill.label,
      description: truncateDescription(s.description?.trim() || text.skill.description),
      icon: "sparkles" as const,
      searchPath: skillPathDisplay(s, projectBasePath),
      keywords: buildKeywords(s.name, s.description, text.skill.label),
    }));
}

/**
 * The command submenu's entries: pi's built-ins lead, then its own commands.
 *
 * Skill-sourced entries are filtered out: pi's `get_commands` also reports
 * every skill as `skill:<name>`, and listing it here would show the same skill
 * twice with the very same inserted text (FR-6, unchanged). Nothing is capped —
 * the submenu scrolls (FR-13).
 */
export function buildAllCommandItems(
  commands: readonly CommandInfo[],
  text: PlusMenuText,
): PlusMenuItem[] {
  return [...buildBuiltinCommandItems(text), ...buildCommandItems(commands, text)];
}

/**
 * Splits a search query into keywords: whitespace runs, lower-cased, empties
 * dropped. An empty result matches everything — that is the state of a field
 * nobody has typed into yet (FR-3).
 */
export function splitSearchKeywords(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .filter((kw) => kw.length > 0);
}

/**
 * Matches an entry against the query's keywords — AND semantics: every keyword
 * must hit the label or the path (FR-2/FR-4). The description is deliberately
 * NOT searched: skill descriptions are prose, and words in them cause hits the
 * user never meant (user decision 2026-12-05).
 */
export function matchesSearchKeywords(
  item: Pick<PlusMenuItem, "label" | "searchPath">,
  keywords: readonly string[],
): boolean {
  if (keywords.length === 0) return true;
  const label = item.label.toLowerCase();
  const path = (item.searchPath ?? "").toLowerCase();
  return keywords.every((kw) => label.includes(kw) || path.includes(kw));
}

/**
 * The path form a skill shows — and searches by (FR-5):
 *
 * - project scope → project-relative (the server's `displayPath` already is
 *   that form; it is recomputed here when the server omitted it or did not
 *   know the base);
 * - user scope → the ~-shortened form when the server sent one, else the full
 *   path (the front end cannot shorten without the home it never sees);
 * - anything else → the full path, honestly.
 *
 * The rule is one function so the card and the search can never drift apart.
 */
export function skillPathDisplay(
  skill: Pick<SkillInfo, "path" | "scope" | "displayPath">,
  projectBasePath?: string,
): string {
  const full = (skill.path ?? "").replace(/\\/g, "/");
  const display = skill.displayPath?.trim();
  if (skill.scope === "project") {
    if (display && projectBasePath) return display;
    const base = (projectBasePath ?? "").replace(/\\/g, "/").replace(/\/+$/u, "").toLowerCase();
    if (base && full.toLowerCase().startsWith(base + "/")) {
      return full.slice(base.length + 1);
    }
    return full;
  }
  if (skill.scope === "user") {
    return display || full;
  }
  return full;
}

/**
 * The hover card for one skill (FR-7): the name, the path under the user
 * rule, where it comes from, and what it does — the card carries the
 * description too, since the row only shows the truncated budget of it.
 */
export function skillHoverInfo(
  skill: SkillInfo,
  projectBasePath?: string,
): PlusHoverInfo {
  return {
    kind: "skill",
    title: skill.name,
    path: skillPathDisplay(skill, projectBasePath),
    source: skill.source,
    scope: skill.scope,
    description: skill.description?.trim() || undefined,
  };
}

/**
 * The hover card for one command (FR-7). Commands have no path field — pi's
 * `CommandInfo` carries name/description/source only — so the source takes the
 * path's row (user decision 2026-12-05). Built-ins arrive without a source
 * of their own; the caller hands over "builtin".
 */
export function commandHoverInfo(
  cmd: Pick<CommandInfo, "name" | "description" | "source">,
  sourceOverride?: string,
): PlusHoverInfo {
  return {
    kind: "command",
    title: cmd.name,
    source: sourceOverride ?? cmd.source,
    description: cmd.description?.trim() || undefined,
  };
}

/**
 * Cuts a description down to the budget. The cut prefers a word boundary and
 * never splits a surrogate pair — a lone surrogate renders as a replacement
 * glyph, which looks like a broken string in the menu.
 */
export function truncateDescription(
  text: string,
  budget: number = PLUS_MENU_DESCRIPTION_BUDGET,
): string {
  const ellipsis = "…";
  if (text.length <= budget) return text;
  if (budget <= ellipsis.length) return ellipsis.slice(0, Math.max(0, budget));

  const room = budget - ellipsis.length;
  let cut = text.slice(0, room);
  // A description cut mid-word reads like a bug, so back off to the last
  // space — but only when one is close enough to the budget to be worth it.
  const lastSpace = cut.lastIndexOf(" ");
  if (lastSpace >= 0 && lastSpace >= room - WORD_BOUNDARY_WINDOW) {
    cut = cut.slice(0, lastSpace);
  }
  cut = cut.replace(/\s+$/, "");
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut + ellipsis;
}

/** How far from the budget a word boundary may sit and still be preferred. */
const WORD_BOUNDARY_WINDOW = 24;

/** How many characters a description may use (FR-13). */
export const PLUS_MENU_DESCRIPTION_BUDGET = 80;

/** i18n key of the "this file cannot be attached as an image" notice (FR-4). */
export const PLUS_MENU_UNSUPPORTED_TYPE_KEY = "plus.error.unsupportedType";

/**
 * Extensions treated as images when the browser cannot tell the MIME type.
 * The browser's MIME type is authoritative; this list is only the fallback
 * for the files it leaves blank.
 */
export const PLUS_MENU_IMAGE_EXTENSIONS: readonly string[] = [
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".bmp",
  ".svg",
];

/** The slice of a browser `File` the image judgement needs. */
export interface PlusMenuFileLike {
  type?: string;
  name?: string;
}

/** The outcome of the image judgement. */
export interface PlusMenuFileJudgement {
  isImage: boolean;
  reasonKey?: string;
}

/**
 * Decides whether a file may be attached as an image. pi's protocol carries
 * image blocks only, so anything else has to be refused with a visible reason
 * instead of being dropped silently (FR-4).
 */
export function judgeImageFile(file: PlusMenuFileLike): PlusMenuFileJudgement {
  const mime = (file.type ?? "").trim().toLowerCase();
  if (mime.startsWith("image/")) return { isImage: true };
  if (mime === "" && PLUS_MENU_IMAGE_EXTENSIONS.includes(extensionOf(file.name ?? ""))) {
    return { isImage: true };
  }
  return { isImage: false, reasonKey: PLUS_MENU_UNSUPPORTED_TYPE_KEY };
}

/** The lowercase extension of a name, including the dot ("" when there is none). */
function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  return name.slice(dot).toLowerCase();
}

/** DOM id of the nth entry of a plus-menu list (top level or submenu). */
export function plusMenuItemDomId(index: number, prefix: string = "plus-menu"): string {
  return `${prefix}-item-${index}`;
}

/** The static "add file or image" entry. */
function attachItem(text: PlusMenuText): PlusMenuItem {
  return {
    kind: "attach",
    id: "attach",
    label: text.attach.label,
    description: truncateDescription(text.attach.description),
    icon: "paperclip",
    keywords: buildKeywords(
      "file",
      "image",
      "photo",
      "picture",
      "attach",
      "reference",
      text.attach.label,
      text.attach.description,
    ),
  };
}

/** The static "reference project file" entry. */
function fileRefItem(text: PlusMenuText): PlusMenuItem {
  return {
    kind: "file-ref",
    id: "file-ref",
    label: text.fileRef.label,
    description: truncateDescription(text.fileRef.description),
    icon: "file",
    keywords: buildKeywords(
      "file",
      "reference",
      "project",
      text.fileRef.label,
      text.fileRef.description,
    ),
  };
}

/** The top-level entry that opens the skill submenu. */
function skillSubmenuItem(text: PlusMenuText): PlusMenuItem {
  return {
    kind: "skill-submenu",
    id: "skills",
    label: text.skill.label,
    description: truncateDescription(text.skill.description),
    icon: "sparkles",
    keywords: buildKeywords("skill", "skills", text.skill.label, text.skill.description),
  };
}

/** The top-level entry that opens the command submenu. */
function commandSubmenuItem(text: PlusMenuText): PlusMenuItem {
  return {
    kind: "command-submenu",
    id: "commands",
    label: text.command.label,
    description: truncateDescription(text.command.description),
    icon: "terminal",
    keywords: buildKeywords("command", "commands", text.command.label, text.command.description),
  };
}

/**
 * pi's built-in slash commands. They execute on plugin surfaces instead of
 * being sent as text, so they lead the command submenu.
 */
function buildBuiltinCommandItems(text: PlusMenuText): PlusMenuItem[] {
  return BUILTIN_COMMANDS.map((c) => {
    const description = text.builtin[c.descKey] ?? text.command.description;
    return {
      kind: "command" as const,
      id: c.name,
      label: c.name,
      description: truncateDescription(description),
      icon: "terminal" as const,
      keywords: buildKeywords(c.name, description, text.command.label),
      // The card shows "builtin" as the source in place of a path (Q4).
      searchPath: "builtin",
    };
  });
}

/**
 * pi's own commands, minus the skill-sourced ones (see buildAllCommandItems).
 */
function buildCommandItems(commands: readonly CommandInfo[], text: PlusMenuText): PlusMenuItem[] {
  return commands
    .filter((c) => c.source !== "skill")
    .map((c) => ({
      kind: "command" as const,
      id: c.name,
      label: c.name,
      description: truncateDescription(c.description?.trim() || text.command.description),
      icon: "terminal" as const,
      keywords: buildKeywords(c.name, c.description, text.command.label),
      searchPath: c.source,
    }));
}

/** Joins the searchable parts of an entry into one lowercase keyword string. */
function buildKeywords(...parts: Array<string | undefined>): string {
  return parts
    .map((p) => (p ?? "").trim().toLowerCase())
    .filter((p) => p.length > 0)
    .join(" ");
}