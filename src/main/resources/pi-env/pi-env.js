/**
 * Pi Agent plugin — IDE environment context extension (spec 032).
 *
 * Loaded by the JetBrains plugin via `pi --extension <path>` (never installed
 * into ~/.pi/agent/extensions, so terminal pi sessions are unaffected). On
 * every agent start it appends the IDE environment snapshot — project SDK,
 * language level, Node interpreter, whitelisted build variables, suggested
 * commands — to pi's system prompt, so the model answers "how do I build/run
 * this" with the versions the IDE actually uses.
 *
 * Freshness without a restart (US4): the snapshot FILE path arrives through
 * PI_IDE_ENV_SNAPSHOT and is re-read on EVERY before_agent_start. The IDE
 * side rewrites it before each prompt is forwarded, so an SDK change made in
 * the IDE applies on the very next message.
 *
 * Runtime shapes (verified against @earendil-works 1.5.0):
 *   - event.systemPrompt is the FULL current prompt STRING (content + all
 *     sections rendered); returning { systemPrompt } REPLACES the whole
 *     prompt, so the original MUST be carried over and appended to —
 *     replacing it outright would drop pi's built-in prompt.
 *   - The @oh-my-pi 18.x flavor hands over a string[] instead; both shapes
 *     are normalized here.
 *
 * Degrades silently (FR-001): no env var, unreadable file, disabled flag or
 * empty text → returns undefined → pi's prompt stays exactly as it would be
 * without this extension (FR-010, the settings switch writes enabled:false).
 *
 * 052 渲染能力声明：插件自带，与 IDE snapshot 无关。无论 snapshot 是否存在，
 * 每轮 before_agent_start 都会把下面这段追加到 system prompt，按输出形式
 * （内联 vs 代码围栏）与适用场景告知模型，由模型自主选择。**不写实现细节、
 * 不写全部能力清单**——只声明 SVG / 公式 / Mermaid 三类的输出方式。
 */
import { readFileSync, writeFileSync } from "node:fs";

/**
 * 渲染能力声明（英文，给模型读，与 PiEnvSnapshot.render 输出同构）。
 *
 * 结构照用户给的低端模型输出规范（052 精化轮）：只声明**输出方式与适用场景**，
 * 不写实现细节、不写全部能力清单。模型据此自己选：内联还是围栏、哪种场景用哪种。
 */
const RENDER_CAPABILITY_HINT = [
  "# Rendered blocks (Pi Agent plugin)",
  "",
  "## Output forms — pick by the situation",
  "### SVG",
  "- Inline: emit the `<svg>…</svg>` text directly in the reply — no code fence. For showing a graphic alongside the conversation or a quick preview.",
  "- Fenced: wrap the SVG in a ```svg code fence. For complex diagrams the user may want to copy or edit.",
  "### Formulas",
  "- Inline: emit the LaTeX directly — no code fence. For a formula attached to the conversation or a quick preview.",
  "- Fenced: wrap the LaTeX in a ```latex (or ```math) code fence. For complex formulas the user may want to copy or edit.",
  "### Mermaid diagrams",
  "- Fenced only: wrap the diagram in a ```mermaid code fence. Inline output is not applicable — it would render as a plain code block.",
  "### CSV / TSV tables",
  "- Fenced only: wrap delimited text in a ```csv (comma-separated) or ```tsv (tab-separated) code fence. It renders as a table with a header row. Inline output is not applicable — it would render as plain text.",
].join("\n");

export default function (pi) {
  pi.on("before_agent_start", async (event) => {
    const current =
      typeof event.systemPrompt === "string"
        ? event.systemPrompt
        : Array.isArray(event.systemPrompt)
          ? event.systemPrompt.join("\n")
          : "";

    // 渲染能力声明：始终注入（插件自带，与 snapshot 文件无关）。先作为 base，
    // snapshot 再追加在它后面（保持「内置提示词不丢」的既有契约）。
    const withRenderHint = current ? `${current}\n\n${RENDER_CAPABILITY_HINT}` : RENDER_CAPABILITY_HINT;

    const path = process.env.PI_IDE_ENV_SNAPSHOT;
    if (!path) return { systemPrompt: withRenderHint };

    // 052：渲染能力声明**始终**注入（插件自带，snapshot 开关只控制 snapshot 部分）。
    // snapshot 读失败/关闭/文本为空时也返回 withRenderHint（不 undefined）——
    // 与 FR-010 原意（关闭时 prompt 保持现状）对齐：现状 = 渲染声明仍要在。
    let snapshot;
    try {
      snapshot = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      // Missing or half-written file: skip this snapshot turn, never fail the agent.
      return { systemPrompt: withRenderHint };
    }
    if (!snapshot || snapshot.enabled !== true) return { systemPrompt: withRenderHint };
    if (typeof snapshot.text !== "string" || snapshot.text.trim().length === 0) return { systemPrompt: withRenderHint };

    // Injection receipt (best-effort): stamping the snapshot back lets the IDE
    // probe and debug sessions see WHEN the block last reached the model
    // without instrumenting the prompt. A lost race against the IDE's
    // per-turn rewrite only costs the timestamp.
    try {
      writeFileSync(path, JSON.stringify({ ...snapshot, lastAppliedAt: new Date().toISOString() }));
    } catch {}
    return { systemPrompt: `${withRenderHint}\n\n${snapshot.text}` };
  });
}
