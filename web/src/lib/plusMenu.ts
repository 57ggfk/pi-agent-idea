/**
 * Pure logic behind the composer's "+" (plus) menu.
 *
 * The menu mixes four kinds of entries — attach an image, reference a project
 * file, invoke a skill, run a command — into one grouped list. The renderer
 * comes later; every decision that list needs (which entries exist, how they
 * are grouped, which copy survives the description budget, whether a file may
 * be attached as an image) is made here.
 *
 * The module is deliberately free of React, i18n and store access: the
 * localized copy arrives as plain input, so the whole layer stays unit
 * testable in Node and the caller keeps control of the wording.
 */

import { BUILTIN_COMMANDS, type SlashBuiltinDescKey } from "./builtinCommands";
import type { CommandInfo } from "../store/types";
import type { SkillInfo } from "../manage";
import type { IconName } from "../components/Icon";

export type PlusMenuKind = "attach" | "file-ref" | "skill" | "command";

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
}

/** The i18n key of a section heading (FR-11). */
export type PlusMenuSectionKey =
  | "plus.section.add"
  | "plus.section.skill"
  | "plus.section.command";

export interface PlusMenuSection {
  /** i18n key of the section heading (FR-11). */
  titleKey: PlusMenuSectionKey;
  items: PlusMenuItem[];
  /**
   * One line saying what the group is for — the heading alone ("Skills")
   * does not say that picking one hands its instructions to the agent.
   */
  description?: string;
  /**
   * The accessible name of the group. A screen reader announces the group
   * ("Reference skill"), not just its heading ("Skills").
   */
  ariaLabel?: string;
}

/** Section heading keys — the menu shows three groups, in this order. */
export const PLUS_MENU_SECTION_ADD: PlusMenuSectionKey = "plus.section.add";
export const PLUS_MENU_SECTION_SKILL: PlusMenuSectionKey = "plus.section.skill";
export const PLUS_MENU_SECTION_COMMAND: PlusMenuSectionKey = "plus.section.command";

/**
 * How many characters a description may use (FR-13). The menu shows one
 * description line per entry; without a budget a single verbose skill
 * description would push the rest of the list out of view.
 */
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

/** A label plus its one-line purpose description. */
export interface PlusMenuLabel {
  /** Primary label. */
  label: string;
  /** Purpose description. */
  description: string;
}

/**
 * All localized copy the assembly needs. Labels of user-owned entries (skill
 * names, command names, their descriptions) are taken verbatim from the data;
 * these texts only cover the static actions and the fallbacks.
 */
export interface PlusMenuText {
  /** Copy for the "add" group — its accessible name. */
  add: PlusMenuLabel;
  /** Copy for the static "add file or image" action. */
  attach: PlusMenuLabel;
  /** Copy for the static "reference project file" action. */
  fileRef: PlusMenuLabel;
  /** Generic copy for skill entries — a skill's own name and description win. */
  skill: PlusMenuLabel;
  /** Generic copy for pi command entries. */
  command: PlusMenuLabel;
  /** Localized descriptions of pi's built-in slash commands, keyed by descKey. */
  builtin: Readonly<Record<SlashBuiltinDescKey, string>>;
}

/** The data the menu is assembled from — a snapshot, never a live store. */
export interface PlusMenuSource {
  /** Skills as returned by `manage.skillsList`. */
  skills?: readonly SkillInfo[];
  /** Commands as returned by pi's `get_commands`. */
  commands?: readonly CommandInfo[];
}

/**
 * Assembles the menu: one section of actions, one of skills (only when there
 * are any), one of commands.
 *
 * The command section always holds the built-in slash commands, so it is
 * never empty; the skill section disappears entirely when no skill qualifies
 * — an empty group reads as a broken menu (FR-11).
 */
export function buildPlusMenuSections(
  source: PlusMenuSource,
  text: PlusMenuText,
): PlusMenuSection[] {
  const sections: PlusMenuSection[] = [
    {
      titleKey: PLUS_MENU_SECTION_ADD,
      // No description of its own: the group holds two actions and each of
      // them carries its own line. A group line that repeats one of its
      // entries reads like a mistake (and the entries are the same words).
      description: text.add.description,
      // The group's own name, not one of its children's: the group holds the
      // file/image entry AND the file reference, so naming it after either
      // of them would announce the group as one of its own entries.
      ariaLabel: text.add.label,
      items: [attachItem(text), fileRefItem(text)],
    },
  ];

  const skills = buildSkillItems(source.skills ?? [], text);
  if (skills.length > 0) {
    sections.push({
      titleKey: PLUS_MENU_SECTION_SKILL,
      description: text.skill.description,
      ariaLabel: text.skill.label,
      items: skills,
    });
  }

  sections.push({
    titleKey: PLUS_MENU_SECTION_COMMAND,
    description: text.command.description,
    ariaLabel: text.command.label,
    items: [...buildBuiltinCommandItems(text), ...buildCommandItems(source.commands ?? [], text)],
  });

  return sections;
}


/**
 * The static "add file or image" entry.
 *
 * One entry for both kinds, the way MiniMax Code does it: the user picks
 * whatever they have, and the file decides what happens to it — an image
 * becomes an attachment, anything else becomes a file reference.
 */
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

/**
 * One entry per usable skill. A skill that pi disabled or that duplicates an
 * earlier one is dropped — pi keeps the first of the two, so listing both
 * would offer the user an entry that does nothing.
 */
function buildSkillItems(skills: readonly SkillInfo[], text: PlusMenuText): PlusMenuItem[] {
  return skills
    .filter((s) => s.enabled !== false && s.duplicate !== true)
    .map((s) => ({
      kind: "skill" as const,
      id: s.name,
      label: s.name || text.skill.label,
      description: truncateDescription(s.description?.trim() || text.skill.description),
      icon: "sparkles" as const,
      keywords: buildKeywords(s.name, s.description, text.skill.label),
    }));
}

/**
 * pi's built-in slash commands. They execute on plugin surfaces instead of
 * being sent as text, so they lead the command section.
 */
function buildBuiltinCommandItems(text: PlusMenuText): PlusMenuItem[] {
  return BUILTIN_COMMANDS.map((c) => {
    // The fallback is deliberate: an untyped caller may hand over a
    // partial map, and a missing description must not blank the entry.
    const description = text.builtin[c.descKey] ?? text.command.description;
    return {
      kind: "command" as const,
      id: c.name,
      label: c.name,
      description: truncateDescription(description),
      icon: "terminal" as const,
      keywords: buildKeywords(c.name, description, text.command.label),
    };
  });
}

/**
 * pi's own commands. Skill-sourced entries are filtered out: pi's
 * `get_commands` also reports every skill as `skill:<name>`, and listing it
 * here would show the same skill twice with the very same inserted text
 * (FR-6).
 */
function buildCommandItems(commands: readonly CommandInfo[], text: PlusMenuText): PlusMenuItem[] {
  return commands
    .filter((c) => c.source !== "skill")
    .map((c) => {
      const description = c.description?.trim() || text.command.description;
      return {
        kind: "command" as const,
        id: c.name,
        label: c.name,
        description: truncateDescription(description),
        icon: "terminal" as const,
        keywords: buildKeywords(c.name, description, text.command.label),
      };
    });
}

/**
 * Flattens the sections into one list, in the order the menu shows them.
 *
 * The composer drives the highlight and `aria-activedescendant` over this
 * list, so the order has to be the order the entries are rendered in.
 */
export function flattenPlusMenuItems(
  sections: readonly PlusMenuSection[],
): PlusMenuItem[] {
  return sections.flatMap((section) => section.items);
}

/**
 * DOM id of the nth entry of the flattened list.
 *
 * The id lives here because two places need it and they must not drift: the
 * renderer puts it on the row, the composer puts it into
 * `aria-activedescendant`.
 */
export function plusMenuItemDomId(index: number): string {
  return `plus-menu-item-${index}`;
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

/** The slice of a browser `File` the image judgement needs. */
export interface PlusMenuFileLike {
  /** MIME type — empty when the browser could not tell. */
  type?: string;
  /** File name; its extension is the fallback when the MIME type is empty. */
  name?: string;
}

/** The outcome of the image judgement. */
export interface PlusMenuFileJudgement {
  /** True when the file may be attached as an image. */
  isImage: boolean;
  /** i18n key of the human-facing reason — only set when it is not an image. */
  reasonKey?: string;
}

/**
 * Decides whether a file may be attached as an image. pi's protocol carries
 * image blocks only, so anything else has to be refused with a visible reason
 * instead of being dropped silently (FR-4).
 *
 * The MIME type the browser reports wins; when it is empty the extension
 * decides.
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

/**
 * Matches a menu entry against a query. An empty query matches everything —
 * that is the state of a menu that has not been searched yet.
 */
export function matchesPlusMenuQuery(
  item: Pick<PlusMenuItem, "label" | "keywords">,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return true;
  return (
    item.label.toLowerCase().includes(needle) || item.keywords.toLowerCase().includes(needle)
  );
}

/** Joins the searchable parts of an entry into one lowercase keyword string. */
function buildKeywords(...parts: Array<string | undefined>): string {
  return parts
    .map((p) => (p ?? "").trim().toLowerCase())
    .filter((p) => p.length > 0)
    .join(" ");
}
