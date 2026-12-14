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
