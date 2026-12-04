import { describe, expect, it } from "vitest";
import {
  describeTemplate,
  frontmatterBalanced,
  groupTemplates,
  validatePromptName,
} from "./prompts";

/**
 * Prompt-template helpers (spec 20261204-013800-prompt-templates, D4).
 *
 * The panel editor, the bridge mock and the Kotlin bridge (twin assertions
 * in PiManagePromptsTest) all enforce these same rules, so a change here has
 * to be mirrored on both sides of the contract.
 */
describe("validatePromptName", () => {
  it("treats an empty or whitespace-only name as empty", () => {
    expect(validatePromptName("")).toBe("empty");
    expect(validatePromptName("   ")).toBe("empty");
  });

  it("caps the name at 64 characters before the pattern check", () => {
    expect(validatePromptName("a".repeat(64))).toBeNull();
    expect(validatePromptName("a".repeat(65))).toBe("tooLong");
    // Hyphenated names could otherwise grow past the regex group budget;
    // the length check runs first and stops them.
    expect(validatePromptName("ab-".repeat(30))).toBe("tooLong");
  });

  it("accepts kebab-case names, including ones starting with a digit", () => {
    for (const name of ["a", "review", "commit-msg", "9g", "a1-b2-c3"]) {
      expect(validatePromptName(name), name).toBeNull();
    }
  });

  it("rejects separators, traversal, case, spaces and bad hyphens", () => {
    const illegal = [
      "../evil",
      "..",
      ".hidden",
      "a/b",
      "a\\b",
      "Bad_Name",
      "UPPER",
      "a b",
      "a..b",
      "-lead",
      "trail-",
      "a--b",
    ];
    for (const name of illegal) {
      expect(validatePromptName(name), name).toBe("illegal");
    }
  });
});

describe("frontmatterBalanced", () => {
  it("passes text without a front-matter block", () => {
    expect(frontmatterBalanced("")).toBe(true);
    expect(frontmatterBalanced("# Just markdown\n")).toBe(true);
    // A --- line that is not the first non-empty line is plain content.
    expect(frontmatterBalanced("body\n---\nnot front matter")).toBe(true);
  });

  it("requires a closing --- when the first non-empty line opens the block", () => {
    expect(frontmatterBalanced("---\ndescription: x\n---\nbody")).toBe(true);
    expect(frontmatterBalanced("---\n---")).toBe(true);
    expect(frontmatterBalanced("---\ndescription: x")).toBe(false);
    expect(frontmatterBalanced("\n\n---\ndescription: x")).toBe(false);
    expect(frontmatterBalanced("---")).toBe(false);
  });
});

describe("describeTemplate", () => {
  it("reads description and argument-hint from a closed front-matter block", () => {
    const text = "---\ndescription: Review the diff\nargument-hint: <files>\n---\n# body\n";
    expect(describeTemplate(text)).toEqual({
      description: "Review the diff",
      argumentHint: "<files>",
    });
  });

  it("reports no argument-hint when the key is absent", () => {
    const described = describeTemplate("---\ndescription: Only text\n---\nbody");
    expect(described.description).toBe("Only text");
    expect(described.argumentHint).toBeUndefined();
  });

  it("joins a literal block scalar across its indented lines", () => {
    const text = "---\ndescription: |\n  first line\n  second line\n---\nbody";
    expect(describeTemplate(text).description).toBe("first line\nsecond line");
  });

  it("falls back to the body heading when description is missing", () => {
    const described = describeTemplate("---\nargument-hint: <x>\n---\n# Named by heading");
    expect(described.description).toBe("Named by heading");
    expect(described.argumentHint).toBe("<x>");
  });

  it("falls back to the first line with its leading hashes stripped", () => {
    expect(describeTemplate("# Review the diff\n\nmore text").description).toBe("Review the diff");
    expect(describeTemplate("plain first line").description).toBe("plain first line");
  });

  it("extracts nothing from an unclosed front-matter block", () => {
    const described = describeTemplate("---\ndescription: broken\nargument-hint: leaked");
    expect(described.description).not.toBe("broken");
    expect(described.argumentHint).toBeUndefined();
  });
});

describe("groupTemplates", () => {
  const tpl = (name: string, scope: "user" | "project") => ({
    name,
    scope,
    path: "/x/" + name + ".md",
    displayPath: name,
    description: "",
  });

  it("splits by scope and keeps each group's order", () => {
    const grouped = groupTemplates([tpl("b", "project"), tpl("a", "user"), tpl("c", "project")]);
    expect(grouped.user.map((row) => row.name)).toEqual(["a"]);
    expect(grouped.project.map((row) => row.name)).toEqual(["b", "c"]);
  });

  it("returns both groups for an empty list", () => {
    const grouped = groupTemplates([]);
    expect(grouped.user).toEqual([]);
    expect(grouped.project).toEqual([]);
  });
});
