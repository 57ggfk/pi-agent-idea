import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Spec 032 T1305: the pi-env extension is a bundled RESOURCE (it runs inside
 * the pi process), so its behaviour is pinned by importing the very file the
 * plugin ships and driving it through a fake `pi` object. The assertions lock
 * the four contract points: append-not-replace, both runtime shapes, the
 * enabled flag (FR-010), and silent degradation (FR-001).
 */
type EnvExtension = (
  pi: {
    on: (name: string, handler: (event: unknown, ctx?: unknown) => Promise<unknown>) => void;
  },
) => void;

/** The structured prompt options modern pi hands to a before_agent_start handler. */
type PromptOptions = {
  sections: Record<string, string>;
  [key: string]: unknown;
};

// The resource ships in the plugin jar (outside web/); vite transforms the
// relative literal import fine, TS just has no declarations for a plain .js —
// the runtime shape is pinned by the assertions below instead.
// @ts-expect-error TS7016: no declaration file for the bundled JS resource
const extension = (await import("../../src/main/resources/pi-env/pi-env.js")).default as EnvExtension;

let dir: string;
const envBefore = process.env.PI_IDE_ENV_SNAPSHOT;

function fakePi() {
  const handlers: Record<string, (event: unknown, ctx?: unknown) => Promise<unknown>> = {};
  const pi: Parameters<EnvExtension>[0] = {
    on: (name, handler) => {
      handlers[name] = handler;
    },
  };
  return { pi, handlers };
}

function writeSnapshot(body: unknown): string {
  const file = join(dir, `snap-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body));
  return file;
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-env-test-"));
});

afterAll(() => {
  if (envBefore === undefined) delete process.env.PI_IDE_ENV_SNAPSHOT;
  else process.env.PI_IDE_ENV_SNAPSHOT = envBefore;
  rmSync(dir, { recursive: true, force: true });
});

describe("pi-env extension (032)", () => {
  it("registers a before_agent_start handler", () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    expect(Object.keys(handlers)).toContain("before_agent_start");
  });

  it("appends the snapshot to the current prompt without replacing it", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    process.env.PI_IDE_ENV_SNAPSHOT = writeSnapshot({ enabled: true, text: "# IDE environment snapshot\n- JDK 21" });
    const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as {
      systemPrompt: string;
    };
    expect(result.systemPrompt.startsWith("You are pi.")).toBe(true);
    expect(result.systemPrompt).toContain("# IDE environment snapshot");
    expect(result.systemPrompt).toContain("JDK 21");
  });

  it("normalizes the string[] shape from the 18.x flavor", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    process.env.PI_IDE_ENV_SNAPSHOT = writeSnapshot({ enabled: true, text: "ENV-BLOCK" });
    const result = (await handlers["before_agent_start"]({ systemPrompt: ["part one", "part two"] })) as {
      systemPrompt: string;
    };
    expect(result.systemPrompt.startsWith("part one\npart two")).toBe(true);
    expect(result.systemPrompt.endsWith("ENV-BLOCK")).toBe(true);
  });

  it("appends the render-capability hint before the snapshot when the current prompt is empty", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    process.env.PI_IDE_ENV_SNAPSHOT = writeSnapshot({ enabled: true, text: "ONLY" });
    const result = (await handlers["before_agent_start"]({ systemPrompt: "" })) as { systemPrompt: string };
    // 052：渲染能力声明始终在前（current 为空时它就是开头），snapshot 追加在它后面。
    expect(result.systemPrompt.startsWith("# Rendered blocks (Pi Agent plugin)")).toBe(true);
    expect(result.systemPrompt.endsWith("\n\nONLY")).toBe(true);
  });

  it("keeps only the render hint (drops the snapshot) when the flag is disabled (FR-010)", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    process.env.PI_IDE_ENV_SNAPSHOT = writeSnapshot({ enabled: false, text: "SHOULD-NOT-APPEAR" });
    const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as { systemPrompt: string };
    // 052：渲染声明与 snapshot 开关无关，snapshot 被丢掉，声明仍在。
    expect(result.systemPrompt.startsWith("You are pi.")).toBe(true);
    expect(result.systemPrompt).toContain("Rendered blocks");
    expect(result.systemPrompt).not.toContain("SHOULD-NOT-APPEAR");
  });

  it("still injects the render hint when the snapshot file is missing (FR-001 degrade)", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    process.env.PI_IDE_ENV_SNAPSHOT = join(dir, "does-not-exist.json");
    const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as { systemPrompt: string };
    expect(result.systemPrompt.startsWith("You are pi.")).toBe(true);
    expect(result.systemPrompt).toContain("Rendered blocks");
  });

  it("058: the render hint names fenced CSV/TSV tables as a supported form", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    delete process.env.PI_IDE_ENV_SNAPSHOT;
    const result = (await handlers["before_agent_start"]({ systemPrompt: "" })) as { systemPrompt: string };
    expect(result.systemPrompt).toContain("CSV / TSV tables");
    expect(result.systemPrompt).toContain("```csv");
    expect(result.systemPrompt).toContain("```tsv");
    expect(result.systemPrompt).toContain("Fenced only");
  });

  it("injects the render hint when no snapshot path is configured", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    delete process.env.PI_IDE_ENV_SNAPSHOT;
    const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as { systemPrompt: string };
    expect(result.systemPrompt.startsWith("You are pi.")).toBe(true);
    expect(result.systemPrompt).toContain("Rendered blocks");
  });

  it("drops an empty snapshot body but keeps the render hint", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    process.env.PI_IDE_ENV_SNAPSHOT = writeSnapshot({ enabled: true, text: "   " });
    const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as { systemPrompt: string };
    expect(result.systemPrompt.startsWith("You are pi.")).toBe(true);
    expect(result.systemPrompt).toContain("Rendered blocks");
  });

  it("stamps lastAppliedAt on a successful injection and never on a skip", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    const appliedFile = writeSnapshot({ enabled: true, text: "APPLIED" });
    process.env.PI_IDE_ENV_SNAPSHOT = appliedFile;
    await handlers["before_agent_start"]({ systemPrompt: "You are pi." });
    const stamped = JSON.parse(readFileSync(appliedFile, "utf8"));
    expect(stamped.lastAppliedAt).toBeTruthy();
    expect(stamped.text).toBe("APPLIED");

    const skippedFile = writeSnapshot({ enabled: false, text: "SKIPPED" });
    process.env.PI_IDE_ENV_SNAPSHOT = skippedFile;
    await handlers["before_agent_start"]({ systemPrompt: "You are pi." });
    expect(JSON.parse(readFileSync(skippedFile, "utf8")).lastAppliedAt).toBeUndefined();
  });

  describe("render-capability hint (052)", () => {
    it("appends the render hint even with no snapshot configured", async () => {
      const { pi, handlers } = fakePi();
      extension(pi);
      delete process.env.PI_IDE_ENV_SNAPSHOT;
      const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as { systemPrompt: string };
      // 052 精化轮：声明三类块的输出方式（内联 vs 围栏）+ 适用场景。
      expect(result.systemPrompt).toContain("### SVG");
      expect(result.systemPrompt).toContain("### Formulas");
      expect(result.systemPrompt).toContain("### Mermaid diagrams");
      expect(result.systemPrompt).toContain("pick by the situation");
    });

    it("declares inline and fenced forms for SVG and formulas with their scenarios", async () => {
      const { pi, handlers } = fakePi();
      extension(pi);
      delete process.env.PI_IDE_ENV_SNAPSHOT;
      const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as { systemPrompt: string };
      // SVG：内联 = 直接输出 `<svg>…</svg>` 不带围栏（对话附带展示、快速预览）；
      // 围栏 = ```svg（复杂图形、可复制修改）。
      expect(result.systemPrompt).toContain("```svg");
      expect((result.systemPrompt.match(/- Inline:/g) ?? []).length).toBe(2);
      expect((result.systemPrompt.match(/- Fenced:/g) ?? []).length).toBe(2);
      expect(result.systemPrompt).toContain("quick preview");
      expect(result.systemPrompt).toContain("copy or edit");
      // 公式：围栏形式覆盖 latex 与 math 两种围栏语言。
      expect(result.systemPrompt).toContain("```latex");
      expect(result.systemPrompt).toContain("```math");
    });

    it("declares Mermaid as fenced-only", async () => {
      const { pi, handlers } = fakePi();
      extension(pi);
      delete process.env.PI_IDE_ENV_SNAPSHOT;
      const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as { systemPrompt: string };
      expect(result.systemPrompt).toContain("```mermaid");
      expect(result.systemPrompt).toContain("Fenced only");
      expect(result.systemPrompt).toContain("plain code block");
    });

    it("does NOT include implementation details in the hint", async () => {
      const { pi, handlers } = fakePi();
      extension(pi);
      delete process.env.PI_IDE_ENV_SNAPSHOT;
      const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as { systemPrompt: string };
      // 不写实现细节：不出现 DOMPurify、KaTeX、rasterize、data-* 属性等实现词。
      expect(result.systemPrompt).not.toContain("DOMPurify");
      expect(result.systemPrompt).not.toContain("KaTeX");
      expect(result.systemPrompt).not.toContain("rasterize");
      expect(result.systemPrompt).not.toContain("foreignObject");
      expect(result.systemPrompt).not.toContain("data-latex-source");
    });

    it("keeps pi's built-in prompt intact (append, not replace)", async () => {
      const { pi, handlers } = fakePi();
      extension(pi);
      delete process.env.PI_IDE_ENV_SNAPSHOT;
      const builtIn = "You are pi.\n\n# Identity\nYou help with coding tasks.";
      const result = (await handlers["before_agent_start"]({ systemPrompt: builtIn })) as { systemPrompt: string };
      expect(result.systemPrompt.startsWith(builtIn)).toBe(true);
      expect(result.systemPrompt).toContain("Rendered blocks");
    });

    it("injects the render hint even for the empty-string-array prompt shape", async () => {
      const { pi, handlers } = fakePi();
      extension(pi);
      delete process.env.PI_IDE_ENV_SNAPSHOT;
      const result = (await handlers["before_agent_start"]({ systemPrompt: [] })) as { systemPrompt: string };
      expect(result.systemPrompt).toContain("Rendered blocks");
    });
  });
});

describe("pi-env extension — session-scoped sections (2026-12-20)", () => {
  /**
   * The handler's modern path: pi hands over the structured prompt options,
   * and the extension writes into `sections`. pi then diffs the sections
   * against the transcript and appends ONE system message for the changed
   * ones — so the render declaration lands in the session once, instead of
   * being forced into every request's leading system prompt.
   */
  function sectionOptions(): PromptOptions {
    return { sections: {} };
  }

  it("declares the render capability in a section instead of forcing the prompt", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    delete process.env.PI_IDE_ENV_SNAPSHOT;
    const options = sectionOptions();
    const result = await handlers["before_agent_start"]({
      systemPrompt: "You are pi.",
      systemPromptOptions: options,
    });
    // No forced prompt: the declaration rides in the session, not in a
    // per-request system prompt replacement.
    expect(result).toBeUndefined();
    expect(options.sections.render_capabilities).toContain("# Rendered blocks (Pi Agent plugin)");
  });

  it("puts the IDE snapshot in its own section", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    process.env.PI_IDE_ENV_SNAPSHOT = writeSnapshot({ enabled: true, text: "# IDE environment snapshot\n- JDK 21" });
    const options = sectionOptions();
    await handlers["before_agent_start"]({ systemPrompt: "You are pi.", systemPromptOptions: options });
    expect(options.sections.ide_environment).toContain("JDK 21");
    expect(options.sections.render_capabilities).toContain("Rendered blocks");
  });

  it("drops the snapshot section when the switch is off", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    const options = sectionOptions();
    options.sections.ide_environment = "STALE";
    process.env.PI_IDE_ENV_SNAPSHOT = writeSnapshot({ enabled: false, text: "SHOULD-NOT-APPEAR" });
    await handlers["before_agent_start"]({ systemPrompt: "You are pi.", systemPromptOptions: options });
    // The stale snapshot must GO AWAY, not merely stop being refreshed.
    expect(options.sections.ide_environment).toBeUndefined();
    // The render declaration is plugin-owned and stays.
    expect(options.sections.render_capabilities).toContain("Rendered blocks");
  });

  it("keeps the render declaration when the snapshot file is missing (FR-001 degrade)", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    process.env.PI_IDE_ENV_SNAPSHOT = join(dir, "does-not-exist.json");
    const options = sectionOptions();
    await handlers["before_agent_start"]({ systemPrompt: "You are pi.", systemPromptOptions: options });
    expect(options.sections.render_capabilities).toContain("Rendered blocks");
    expect(options.sections.ide_environment).toBeUndefined();
  });

  it("writes the same declaration on every turn, so pi's diff stays empty", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    delete process.env.PI_IDE_ENV_SNAPSHOT;
    const first = sectionOptions();
    await handlers["before_agent_start"]({ systemPrompt: "You are pi.", systemPromptOptions: first });
    const second = sectionOptions();
    await handlers["before_agent_start"]({ systemPrompt: "You are pi.", systemPromptOptions: second });
    // Identical content: pi's section diff produces no patch, so nothing is
    // re-sent to the model on the second message.
    expect(second.sections.render_capabilities).toBe(first.sections.render_capabilities);
  });

  it("declares fenced CSV and TSV tables, inline and fenced formulas, SVG and Mermaid", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    delete process.env.PI_IDE_ENV_SNAPSHOT;
    const options = sectionOptions();
    await handlers["before_agent_start"]({ systemPrompt: "You are pi.", systemPromptOptions: options });
    const hint = options.sections.render_capabilities;
    // Every supported rendering form is named, with the inline/fenced choice.
    expect(hint).toContain("### SVG");
    expect(hint).toContain("### Formulas");
    expect(hint).toContain("### Mermaid diagrams");
    expect(hint).toContain("### CSV / TSV tables");
    expect(hint).toContain("```csv");
    expect(hint).toContain("```tsv");
    expect(hint).toContain("```svg");
    expect(hint).toContain("```mermaid");
    expect(hint).toContain("```latex");
    expect(hint).toContain("```math");
    // Inline and fenced forms are both offered for SVG and formulas.
    expect((hint.match(/- Inline:/g) ?? []).length).toBe(2);
    expect((hint.match(/- Fenced:/g) ?? []).length).toBe(2);
    // Mermaid and CSV/TSV are fenced only.
    expect((hint.match(/Fenced only/g) ?? []).length).toBe(2);
  });

  it("stamps lastAppliedAt when the snapshot section is written", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    const file = writeSnapshot({ enabled: true, text: "APPLIED" });
    process.env.PI_IDE_ENV_SNAPSHOT = file;
    const options = sectionOptions();
    await handlers["before_agent_start"]({ systemPrompt: "You are pi.", systemPromptOptions: options });
    expect(JSON.parse(readFileSync(file, "utf8")).lastAppliedAt).toBeTruthy();
  });

  it("falls back to the forced prompt when pi hands over no prompt options", async () => {
    const { pi, handlers } = fakePi();
    extension(pi);
    delete process.env.PI_IDE_ENV_SNAPSHOT;
    // Older pi: only the rendered prompt string, so the legacy shape is used.
    const result = (await handlers["before_agent_start"]({ systemPrompt: "You are pi." })) as {
      systemPrompt: string;
    };
    expect(result.systemPrompt.startsWith("You are pi.")).toBe(true);
    expect(result.systemPrompt).toContain("Rendered blocks");
  });
});
