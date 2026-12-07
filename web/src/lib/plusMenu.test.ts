/**
 * Pure logic behind the composer's "+" menu — the two-layer version.
 *
 * The top level is four entries (two direct actions + two submenu triggers);
 * the skill and command submenus hold the searchable lists. Everything the
 * menus decide — which entries exist, how a query splits and matches, which
 * path form a skill shows, what the hover card carries — is decided here in
 * plain functions over plain data (no React, no i18n, no store access).
 */

import { describe, expect, it } from "vitest";
import { BUILTIN_COMMANDS, type SlashBuiltinDescKey } from "./builtinCommands";
import type { SkillInfo } from "../manage";
import type { CommandInfo } from "../store/types";
import {
  PLUS_MENU_DESCRIPTION_BUDGET,
  PLUS_MENU_UNSUPPORTED_TYPE_KEY,
  buildAllCommandItems,
  hasPlusSubmenu,
  buildSkillItems,
  buildTopLevelEntries,
  commandHoverInfo,
  judgeImageFile,
  matchesSearchKeywords,
  skillHoverInfo,
  skillPathDisplay,
  splitSearchKeywords,
  truncateDescription,
  type PlusMenuKind,
  type PlusMenuText,
} from "./plusMenu";

/** Localized copy — the module never reads i18n itself. */
const TEXT: PlusMenuText = {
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

describe("buildTopLevelEntries", () => {
  it("is exactly the four entries, in order", () => {
    const kinds = buildTopLevelEntries(TEXT).map((i) => i.kind);
    expect(kinds).toEqual(["attach", "file-ref", "skill-submenu", "command-submenu"]);
  });

  it("labels the two submenu triggers with the localized section names", () => {
    const items = buildTopLevelEntries(TEXT);
    const skillEntry = items.find((i) => i.kind === "skill-submenu")!;
    const commandEntry = items.find((i) => i.kind === "command-submenu")!;
    expect(skillEntry.label).toBe("Skill");
    expect(skillEntry.icon).toBe("sparkles");
    expect(commandEntry.label).toBe("Command");
    expect(commandEntry.icon).toBe("terminal");
  });

  it("labels the two static actions with words people look for", () => {
    // The top level has no search field; the words still matter for the
    // screen-reader label and the future — the entry names what it does.
    const items = buildTopLevelEntries(TEXT);
    const attach = items.find((i) => i.kind === "attach")!;
    expect(attach.label).toContain("file");
    expect(attach.label).toContain("image");
    expect(attach.description.length).toBeGreaterThan(0);
  });

  it("fits every description into the budget", () => {
    const longText: PlusMenuText = {
      ...TEXT,
      attach: { label: "Add file or image", description: "x".repeat(100) },
    };
    for (const item of buildTopLevelEntries(longText)) {
      expect(item.description.length).toBeLessThanOrEqual(PLUS_MENU_DESCRIPTION_BUDGET);
    }
  });
});

describe("buildSkillItems", () => {
  it("excludes disabled and duplicate skills", () => {
    const items = buildSkillItems(
      [skill({ name: "kept" }), skill({ name: "disabled", enabled: false }), skill({ name: "dupe", duplicate: true })],
      TEXT,
    );
    expect(items.map((i) => i.id)).toEqual(["kept"]);
  });

  it("keeps every usable skill — the submenu scrolls, nothing is cut off", () => {
    const skills = Array.from({ length: 30 }, (_, i) => skill({ name: `skill-${i}` }));
    expect(buildSkillItems(skills, TEXT)).toHaveLength(30);
  });

  it("prefers the server's shortened path for a project skill", () => {
    const items = buildSkillItems(
      [skill({ scope: "project", path: "/tmp/proj/.pi/skills/x", displayPath: ".pi/skills/x" })],
      TEXT,
      "/tmp/proj",
    );
    expect(items[0].searchPath).toBe(".pi/skills/x");
  });

  it("computes the project-relative path when the server omitted displayPath", () => {
    const items = buildSkillItems(
      [skill({ scope: "project", path: "/tmp/proj/.pi/skills/x" })],
      TEXT,
      "/tmp/proj/",
    );
    expect(items[0].searchPath).toBe(".pi/skills/x");
  });

  it("shows the ~ short form for user skills, the full path when it is missing", () => {
    const withDisplay = buildSkillItems(
      [skill({ scope: "user", path: "/home/u/.agents/skills/manual-skill", displayPath: "~/.agents/skills/manual-skill" })],
      TEXT,
    );
    expect(withDisplay[0].searchPath).toBe("~/.agents/skills/manual-skill");

    const withoutDisplay = buildSkillItems([skill({ scope: "user", path: "/home/u/.pi/skills/pdf-tools" })], TEXT);
    expect(withoutDisplay[0].searchPath).toBe("/home/u/.pi/skills/pdf-tools");
  });

  it("shows the full path when neither rule applies", () => {
    const items = buildSkillItems(
      [skill({ scope: "external" as SkillInfo["scope"], path: "/opt/vendor/skills/x" })],
      TEXT,
    );
    expect(items[0].searchPath).toBe("/opt/vendor/skills/x");
  });
});

describe("buildAllCommandItems", () => {
  it("keeps all seven built-ins and every pi command, without the eight-row cap", () => {
    const commands = Array.from({ length: 12 }, (_, i) =>
      command({ name: `cmd-${String(i + 1).padStart(2, "0")}` }),
    );
    const items = buildAllCommandItems(commands, TEXT);
    const ids = items.map((i) => i.id);
    for (const builtin of BUILTIN_COMMANDS) {
      expect(ids, `built-in ${builtin.name}`).toContain(builtin.name);
    }
    for (const c of commands) {
      expect(ids, `command ${c.name}`).toContain(c.name);
    }
    expect(items).toHaveLength(12 + BUILTIN_COMMANDS.length);
  });

  it("drops skill-sourced commands so a skill appears exactly once", () => {
    const items = buildAllCommandItems(
      [
        command({ name: "skill:pdf-tools", source: "skill" }),
        command({ name: "fix-tests", source: "prompt" }),
      ],
      TEXT,
    );
    const ids = items.map((i) => i.id);
    expect(ids).not.toContain("skill:pdf-tools");
    expect(ids.filter((id) => id === "fix-tests")).toHaveLength(1);
  });
});

describe("splitSearchKeywords", () => {
  it("splits on whitespace runs and drops empties", () => {
    expect(splitSearchKeywords("")).toEqual([]);
    expect(splitSearchKeywords("   ")).toEqual([]);
    expect(splitSearchKeywords("  pdf tool ")).toEqual(["pdf", "tool"]);
  });

  it("lowercases the keywords", () => {
    expect(splitSearchKeywords("PDF Tool")).toEqual(["pdf", "tool"]);
  });
});

describe("matchesSearchKeywords", () => {
  const entry = { label: "manual-skill", searchPath: "~/.agents/skills/manual-skill" };

  it("matches an empty keyword list against everything", () => {
    expect(matchesSearchKeywords(entry, [])).toBe(true);
  });

  it("matches every keyword (AND), on the label or the path", () => {
    expect(matchesSearchKeywords(entry, ["manual"])).toBe(true);
    expect(matchesSearchKeywords(entry, ["skill", "manual"])).toBe(true);
    expect(matchesSearchKeywords(entry, ["skill", "agents"])).toBe(true);
    // one keyword out of two missing the entry entirely
    expect(matchesSearchKeywords(entry, ["manual", "zzz"])).toBe(false);
  });

  it("matches case-insensitively", () => {
    expect(matchesSearchKeywords({ label: "PDF-Tools", searchPath: "" }, ["pdf-tools"])).toBe(true);
  });

  it("does not read the description", () => {
    // "extract" lives only in the description — the search must not find it
    // there (FR-2: description words must not cause hits).
    expect(matchesSearchKeywords({ label: "manual-skill", searchPath: "~/.agents/skills/manual-skill" }, ["extract"])).toBe(false);
  });

  it("matches substrings of the label and of the path", () => {
    expect(matchesSearchKeywords({ label: "fix-tests", searchPath: "" }, ["fix"])).toBe(true);
    expect(matchesSearchKeywords({ label: "fix-tests", searchPath: "" }, ["fix-tests"])).toBe(true);
    expect(matchesSearchKeywords({ label: "manual-skill", searchPath: "~/.agents/skills/manual-skill" }, ["agents", "skill"])).toBe(true);
    expect(matchesSearchKeywords({ label: "fix-tests", searchPath: "" }, ["zzz"])).toBe(false);
  });
});

describe("skillPathDisplay", () => {
  it("project scope → project-relative (server form preferred)", () => {
    expect(
      skillPathDisplay(
        { path: "/tmp/proj/.pi/skills/x", scope: "project", displayPath: ".pi/skills/x" },
        "/tmp/proj",
      ),
    ).toBe(".pi/skills/x");
  });

  it("project scope → recomputed relative form without displayPath", () => {
    expect(
      skillPathDisplay({ path: "/tmp/proj/.pi/skills/x", scope: "project", displayPath: undefined }, "/tmp/proj"),
    ).toBe(".pi/skills/x");
  });

  it("project scope outside the base → the full path", () => {
    expect(
      skillPathDisplay({ path: "/opt/vendor/skills/x", scope: "project", displayPath: undefined }, "/tmp/proj"),
    ).toBe("/opt/vendor/skills/x");
  });

  it("user scope → ~ form when the server sent one", () => {
    expect(
      skillPathDisplay({ path: "/home/u/.agents/skills/x", scope: "user", displayPath: "~/.agents/skills/x" }),
    ).toBe("~/.agents/skills/x");
  });

  it("user scope without displayPath → the full path", () => {
    expect(
      skillPathDisplay({ path: "/home/u/.pi/skills/x", scope: "user", displayPath: undefined }),
    ).toBe("/home/u/.pi/skills/x");
  });

  it("any other scope → the full path", () => {
    expect(
      skillPathDisplay({ path: "/opt/vendor/skills/x", scope: "external" as SkillInfo["scope"] }),
    ).toBe("/opt/vendor/skills/x");
  });

  it("normalizes Windows separators while computing the project form", () => {
    expect(
      skillPathDisplay(
        { path: "C:/proj/.pi/skills/x", scope: "project", displayPath: undefined },
        "C:/proj",
      ),
    ).toBe(".pi/skills/x");
  });
});

describe("hover info assembly", () => {
  it("a skill card carries name, path, source and scope", () => {
    const info = skillHoverInfo(
      skill({
        name: "manual-skill",
        path: "/home/u/.agents/skills/manual-skill",
        displayPath: "~/.agents/skills/manual-skill",
        source: "user-agents",
      }),
    );
    expect(info.kind).toBe("skill");
    expect(info.title).toBe("manual-skill");
    expect(info.path).toBe("~/.agents/skills/manual-skill");
    expect(info.source).toBe("user-agents");
    expect(info.scope).toBe("user");
  });

  it("a command card carries name, source and description — never a path", () => {
    const info = commandHoverInfo(command({ source: "extension" }));
    expect(info.kind).toBe("command");
    expect(info.title).toBe("fix-tests");
    expect(info.source).toBe("extension");
    expect(info.description).toBe("Fix the failing tests");
    expect("path" in info && info.path).toBeFalsy();
  });

  it("a built-in command card names its source as builtin", () => {
    expect(commandHoverInfo({ name: "model", source: "builtin" }, "builtin")).toMatchObject({
      kind: "command",
      title: "model",
      source: "builtin",
    });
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

describe("hasPlusSubmenu", () => {
  it("marks the two submenu triggers", () => {
    expect(hasPlusSubmenu("skill-submenu")).toBe(true);
    expect(hasPlusSubmenu("command-submenu")).toBe(true);
  });

  it("leaves every other kind unmarked", () => {
    for (const kind of ["attach", "file-ref", "skill", "command"] as PlusMenuKind[]) {
      expect(hasPlusSubmenu(kind), kind).toBe(false);
    }
  });
});