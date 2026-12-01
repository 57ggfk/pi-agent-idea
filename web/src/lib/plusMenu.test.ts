/**
 * Pure menu logic behind the composer's "+" menu.
 *
 * The renderer comes later; everything the menu has to decide — which entries
 * exist, how they are grouped, which copy survives the description budget,
 * whether a file may be attached as an image — is decided here, in plain
 * functions over plain data (no React, no i18n, no store access).
 */

import { describe, expect, it } from "vitest";
import { BUILTIN_COMMANDS, type SlashBuiltinDescKey } from "./builtinCommands";
import type { SkillInfo } from "../manage";
import type { CommandInfo } from "../store/types";
import {
  PLUS_MENU_DESCRIPTION_BUDGET,
  PLUS_MENU_SECTION_ADD,
  PLUS_MENU_SECTION_COMMAND,
  PLUS_MENU_SECTION_SKILL,
  PLUS_MENU_UNSUPPORTED_TYPE_KEY,
  buildPlusMenuSections,
  judgeImageFile,
  matchesPlusMenuQuery,
  truncateDescription,
  type PlusMenuText,
} from "./plusMenu";

/** Localized copy — the module never reads i18n itself. */
const TEXT: PlusMenuText = {
  add: { label: "Add", description: "" },
  attach: { label: "Add file or image", description: "Pick a file for this message" },
  fileRef: { label: "Reference project file", description: "Add a project file as context" },
  skill: { label: "Skill", description: "Run a skill of this project" },
  command: { label: "Command", description: "Run a pi command" },
  builtin: Object.fromEntries(
    BUILTIN_COMMANDS.map((c) => [c.descKey, `Runs ${c.name}`]),
  ) as Record<SlashBuiltinDescKey, string>,
};

function skill(overrides: Partial<SkillInfo> = {}): SkillInfo {
  return {
    name: "pdf-tools",
    description: "Extract text from PDF files",
    path: "/home/u/.pi/skills/pdf-tools",
    scope: "user",
    source: "user-pi",
    disableModelInvocation: false,
    enabled: true,
    duplicate: false,
    ...overrides,
  };
}

function command(overrides: Partial<CommandInfo> = {}): CommandInfo {
  return {
    name: "fix-tests",
    description: "Fix the failing tests",
    source: "prompt",
    ...overrides,
  };
}

/** True when the text carries a surrogate half without its partner. */
function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) return true;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** The command section of an assembled menu. */
function commandItems(sections: ReturnType<typeof buildPlusMenuSections>) {
  const section = sections.find((s) => s.titleKey === PLUS_MENU_SECTION_COMMAND);
  expect(section, "the command section is always present").toBeTruthy();
  return section!.items;
}

describe("buildPlusMenuSections", () => {
  it("emits add / skill / command in a fixed order", () => {
    const sections = buildPlusMenuSections({ skills: [skill()] }, TEXT);
    expect(sections.map((s) => s.titleKey)).toEqual([
      PLUS_MENU_SECTION_ADD,
      PLUS_MENU_SECTION_SKILL,
      PLUS_MENU_SECTION_COMMAND,
    ]);
  });

  it("produces entries of all four kinds", () => {
    const sections = buildPlusMenuSections(
      { skills: [skill()], commands: [command()] },
      TEXT,
    );
    const kinds = new Set(sections.flatMap((s) => s.items.map((i) => i.kind)));
    expect(kinds).toEqual(new Set(["attach", "file-ref", "skill", "command"]));
  });

  it("keeps the two static actions in the add section", () => {
    const sections = buildPlusMenuSections({}, TEXT);
    const add = sections.find((s) => s.titleKey === PLUS_MENU_SECTION_ADD);
    expect(add!.items.map((i) => i.kind)).toEqual(["attach", "file-ref"]);
  });

  it("the merged entry covers files AND images (031: one door, not two)", () => {
    const sections = buildPlusMenuSections({}, TEXT);
    const attach = sections
      .find((s) => s.titleKey === PLUS_MENU_SECTION_ADD)!
      .items.find((i) => i.kind === "attach")!;
    expect(attach.id).toBe("attach");
    expect(attach.icon).toBe("paperclip");
    // The search finds it by either word — "file" and "image" are the two
    // things people look for, and the entry handles both.
    for (const word of ["file", "image", "photo", "picture"]) {
      expect(matchesPlusMenuQuery(attach, word), word).toBe(true);
    }
  });

  it("omits the skill section when the skill list is empty", () => {
    const sections = buildPlusMenuSections({ skills: [] }, TEXT);
    expect(sections.map((s) => s.titleKey)).not.toContain(PLUS_MENU_SECTION_SKILL);
  });

  it("never emits a section without items", () => {
    const sections = buildPlusMenuSections({ skills: [], commands: [] }, TEXT);
    for (const section of sections) {
      expect(section.items.length, `${section.titleKey} is empty`).toBeGreaterThan(0);
    }
  });

  it("keeps all seven built-in commands", () => {
    const ids = commandItems(buildPlusMenuSections({}, TEXT)).map((i) => i.id);
    for (const builtin of BUILTIN_COMMANDS) {
      expect(ids, `built-in ${builtin.name}`).toContain(builtin.name);
    }
    expect(BUILTIN_COMMANDS).toHaveLength(7);
  });

  it("keeps every pi command — the plus menu does not truncate to eight", () => {
    const commands = Array.from({ length: 12 }, (_, i) =>
      command({ name: `cmd-${String(i + 1).padStart(2, "0")}` }),
    );
    const items = commandItems(buildPlusMenuSections({ commands }, TEXT));
    const ids = items.map((i) => i.id);
    for (const c of commands) {
      expect(ids, `command ${c.name}`).toContain(c.name);
    }
    expect(items).toHaveLength(12 + BUILTIN_COMMANDS.length);
  });

  it("drops skill-sourced commands so a skill appears exactly once", () => {
    const sections = buildPlusMenuSections(
      {
        skills: [skill({ name: "pdf-tools" })],
        commands: [
          command({ name: "skill:pdf-tools", source: "skill" }),
          command({ name: "fix-tests", source: "prompt" }),
        ],
      },
      TEXT,
    );
    const ids = sections.flatMap((s) => s.items.map((i) => i.id));
    expect(ids).not.toContain("skill:pdf-tools");
    expect(ids.filter((id) => id === "pdf-tools")).toHaveLength(1);
  });

  it("excludes disabled and duplicate skills", () => {
    const sections = buildPlusMenuSections(
      {
        skills: [
          skill({ name: "kept" }),
          skill({ name: "disabled", enabled: false }),
          skill({ name: "dupe", duplicate: true }),
        ],
      },
      TEXT,
    );
    const skillSection = sections.find((s) => s.titleKey === PLUS_MENU_SECTION_SKILL)!;
    expect(skillSection.items.map((i) => i.id)).toEqual(["kept"]);
  });

  it("indexes skill names case-insensitively", () => {
    const sections = buildPlusMenuSections(
      { skills: [skill({ name: "PDF-Tools" })] },
      TEXT,
    );
    const item = sections.find((s) => s.titleKey === PLUS_MENU_SECTION_SKILL)!.items[0];
    expect(item.label).toBe("PDF-Tools");
    // The search index holds the name in lower case, so a query in any case
    // finds it. (A real skill entry cannot exercise the label branch on its
    // own — the index is derived from the label, so the keywords branch
    // always matches as well. The matcher fixtures above cover that branch.)
    expect(item.keywords).toBe(item.keywords.toLowerCase());
    expect(item.keywords).toContain("pdf-tools");
    expect(matchesPlusMenuQuery(item, "pdf-tools")).toBe(true);
    expect(matchesPlusMenuQuery(item, "PDF-TOOLS")).toBe(true);
    expect(matchesPlusMenuQuery(item, "pdf")).toBe(true);
  });

  it("keeps every entry — the menu scrolls, nothing is cut off", () => {
    const skills = Array.from({ length: 30 }, (_, i) => skill({ name: `skill-${i}` }));
    const commands = Array.from({ length: 12 }, (_, i) => command({ name: `cmd-${i}` }));
    const sections = buildPlusMenuSections({ skills, commands }, TEXT);
    expect(sections.flatMap((s) => s.items)).toHaveLength(
      2 + skills.length + commands.length + BUILTIN_COMMANDS.length,
    );
  });

  it("fits every description into the budget", () => {
    const sections = buildPlusMenuSections(
      { skills: [skill({ description: "x".repeat(100) })] },
      TEXT,
    );
    for (const item of sections.flatMap((s) => s.items)) {
      expect(item.description.length).toBeLessThanOrEqual(PLUS_MENU_DESCRIPTION_BUDGET);
    }
  });
});

describe("truncateDescription", () => {
  it("leaves a description that fits alone", () => {
    expect(truncateDescription("short")).toBe("short");
  });

  it("cuts a long description down to the budget", () => {
    const long = "a".repeat(100);
    const out = truncateDescription(long);
    expect(out.length).toBeLessThanOrEqual(PLUS_MENU_DESCRIPTION_BUDGET);
    expect(out.length).toBeLessThan(long.length);
  });

  it("does not split a surrogate pair", () => {
    // The emoji straddles the cut: a raw slice would keep its high surrogate
    // and drop its low half, and a lone surrogate renders as a replacement
    // glyph.
    const long = `${"a".repeat(78)}😀${"b".repeat(20)}`;
    const out = truncateDescription(long);
    expect(out.length).toBeLessThanOrEqual(PLUS_MENU_DESCRIPTION_BUDGET);
    expect(hasLoneSurrogate(out)).toBe(false);
    expect(out).not.toContain("\uFFFD");
  });

  it("keeps a surrogate pair that fits inside the cut", () => {
    const long = `${"a".repeat(70)}😀${"b".repeat(30)}`;
    expect(truncateDescription(long)).toContain("😀");
  });

  it("honours an explicit budget", () => {
    const out = truncateDescription("b".repeat(50), 10);
    expect(out.length).toBeLessThanOrEqual(10);
  });
});

describe("judgeImageFile", () => {
  it("accepts a file the browser typed as an image", () => {
    expect(judgeImageFile({ type: "image/png", name: "shot.png" }).isImage).toBe(true);
  });

  it("falls back to the extension when the MIME type is empty", () => {
    for (const name of ["a.jpg", "a.jpeg", "a.png", "a.gif", "a.webp", "a.bmp", "a.svg"]) {
      expect(judgeImageFile({ type: "", name }).isImage, name).toBe(true);
    }
  });

  it("rejects text and pdf files and says why", () => {
    // Not an image is no longer a refusal: the file becomes a reference.
    // The reason key is what the notice shows when the file's path cannot
    // be found either.
    for (const name of ["a.txt", "a.pdf"]) {
      const judgement = judgeImageFile({ type: "", name });
      expect(judgement.isImage, name).toBe(false);
      expect(judgement.reasonKey, name).toBe(PLUS_MENU_UNSUPPORTED_TYPE_KEY);
    }
  });

  it("rejects a file the browser typed as a document", () => {
    const judgement = judgeImageFile({ type: "application/pdf", name: "a.pdf" });
    expect(judgement.isImage).toBe(false);
    expect(judgement.reasonKey).toBe(PLUS_MENU_UNSUPPORTED_TYPE_KEY);
  });
});

describe("matchesPlusMenuQuery", () => {
  // The fixtures keep the searched word out of the *other* field on purpose.
  // The matcher checks "label OR keywords", so a fixture whose keywords
  // repeat the label's words lets a case-sensitive label comparison hide
  // behind the keywords branch — the suite would stay green while half of
  // the requirement was broken.
  const labelOnly = { label: "PDF-Tools", keywords: "skill invoke" };
  const keywordsOnly = { label: "Add file or image", keywords: "pdf-tools" };

  it("matches an empty query against everything", () => {
    expect(matchesPlusMenuQuery(labelOnly, "")).toBe(true);
    expect(matchesPlusMenuQuery(labelOnly, "   ")).toBe(true);
  });

  it("matches the label case-insensitively", () => {
    // the label carries the mixed-case spelling, the query the lowercase one
    expect(matchesPlusMenuQuery(labelOnly, "pdf-tools")).toBe(true);
  });

  it("matches the keywords case-insensitively", () => {
    // the query's case must not matter either
    expect(matchesPlusMenuQuery(keywordsOnly, "PDF-TOOLS")).toBe(true);
  });

  it("normalizes the keywords before comparing them", () => {
    // the matcher must not rely on the caller having lowercased them
    expect(
      matchesPlusMenuQuery({ label: "Insert image", keywords: "PDF-Tools" }, "pdf-tools"),
    ).toBe(true);
  });

  it("does not match an unrelated query", () => {
    expect(matchesPlusMenuQuery(labelOnly, "zzz")).toBe(false);
    expect(matchesPlusMenuQuery(keywordsOnly, "zzz")).toBe(false);
  });
});
