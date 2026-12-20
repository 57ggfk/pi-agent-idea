/**
 * Pi Agent plugin — IDE environment context extension (spec 032).
 *
 * Loaded by the JetBrains plugin via `pi --extension <path>` (never installed
 * into ~/.pi/agent/extensions, so terminal pi sessions are unaffected). On
 * every agent start it contributes the IDE environment snapshot — project SDK,
 * language level, Node interpreter, whitelisted build variables, suggested
 * commands — to pi's system prompt, so the model answers "how do I build/run
 * this" with the versions the IDE actually uses.
 *
 * Freshness without a restart (US4): the snapshot FILE path arrives through
 * PI_IDE_ENV_SNAPSHOT and is re-read on EVERY before_agent_start. The IDE
 * side rewrites it before each prompt is forwarded, so an SDK change made in
 * the IDE applies on the very next message.
 *
 * 2026-12-20：注入方式改为 **section**，不再每条消息强制整段提示词。
 *
 * Before, the handler returned { systemPrompt } — a FORCED prompt. pi sends
 * a forced prompt as the request's leading system prompt on EVERY turn and
 * records only the structured sections in the transcript, so the ~700
 * characters of the render-capability declaration were re-sent (and the
 * cached prefix invalidated) on every single message.
 *
 * Now the two blocks go into `event.systemPromptOptions.sections`:
 *
 *   - `render_capabilities` — the static render-capability declaration.
 *     pi diffs the sections against what the transcript already holds and
 *     appends ONE system message for the changed sections only. The
 *     declaration is therefore written into the session ONCE (at its first
 *     agent start) and rides along in the transcript from then on. A new
 *     session starts a new transcript, so it is declared again there.
 *   - `ide_environment` — the snapshot. Re-read every turn (US4), but the
 *     section only changes when the snapshot's TEXT changes, so an unchanged
 *     environment costs nothing.
 *
 * Both are also kept in the session transcript, so a compaction or a switch
 * to another provider still carries them — which the forced-prompt shape did
 * not guarantee.
 *
 * Runtime shapes:
 *   - Modern pi (verified against @earendil-works 1.10.0) hands over
 *     `event.systemPromptOptions` with a mutable `sections` map. That is
 *     the path taken below.
 *   - Older pi may not have it (the plugin's floor is verified against
 *     @earendil-works 1.5.0). Then the handler falls back to the legacy
 *     shape: `event.systemPrompt` is the FULL current prompt STRING
 *     (content + all sections rendered); returning { systemPrompt } REPLACES
 *     the whole prompt, so the original MUST be carried over and appended
 *     to — replacing it outright would drop pi's built-in prompt. The
 *     @oh-my-pi 18.x flavor hands over a string[] instead; both shapes are
 *     normalized here.
 *
 * Degrades silently (FR-001): no env var, unreadable file, disabled flag or
 * empty text → the snapshot section is simply absent → pi's prompt stays
 * exactly as it would be without this extension (FR-010, the settings switch
 * writes enabled:false).
 *
 * 052 渲染能力声明：插件自带，与 IDE snapshot 无关。无论 snapshot 是否存在，
 * 声明都要在（建会话时注入一次），按输出形式（内联 vs 代码围栏）与适用场景
 * 告知模型，由模型自主选择。**不写实现细节、不写全部能力清单**——只声明
 * SVG / 公式 / Mermaid / CSV / TSV 的输出方式。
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

/** The section name pi records the render-capability declaration under. */
const RENDER_SECTION = "render_capabilities";

/** The section name pi records the IDE environment snapshot under. */
const ENV_SECTION = "ide_environment";

/**
 * Reads the IDE environment snapshot, or null when there is none to inject.
 *
 * Null covers every "nothing to say" case: no path configured, an unreadable
 * or half-written file, the switch being off, and an empty body.
 */
function readSnapshot() {
  const file = process.env.PI_IDE_ENV_SNAPSHOT;
  if (!file) return null;
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // Missing or half-written file: skip this snapshot turn, never fail the agent.
    return null;
  }
  if (!snapshot || snapshot.enabled !== true) return null;
  if (typeof snapshot.text !== "string" || snapshot.text.trim().length === 0) return null;
  return snapshot;
}

/**
 * Injection receipt (best-effort): stamping the snapshot back lets the IDE
 * probe and debug sessions see WHEN the block last reached the model
 * without instrumenting the prompt. A lost race against the IDE's
 * per-turn rewrite only costs the timestamp.
 */
function stampApplied(snapshot) {
  const file = process.env.PI_IDE_ENV_SNAPSHOT;
  if (!file) return;
  try {
    writeFileSync(file, JSON.stringify({ ...snapshot, lastAppliedAt: new Date().toISOString() }));
  } catch {}
}

export default function (pi) {
  pi.on("before_agent_start", async (event) => {
    const snapshot = readSnapshot();

    // The modern shape: pi hands over the structured prompt options. Writing
    // into `sections` makes pi diff the sections against the transcript and
    // append ONE system message for the changed ones — so the render
    // declaration is injected once per session instead of once per message.
    const options = event.systemPromptOptions;
    if (options && typeof options.sections === "object" && options.sections !== null) {
      // The render declaration is plugin-owned and never empty: it is always
      // declared, whether or not a snapshot exists.
      options.sections[RENDER_SECTION] = RENDER_CAPABILITY_HINT;
      if (snapshot) {
        options.sections[ENV_SECTION] = snapshot.text;
        stampApplied(snapshot);
      } else {
        // The switch was turned off (or the file vanished): the section must
        // GO AWAY, not merely stop being refreshed — otherwise the old
        // snapshot would stay in the transcript forever.
        delete options.sections[ENV_SECTION];
      }
      return;
    }

    // The legacy shape: pi only hands over the rendered prompt string, and
    // returning { systemPrompt } REPLACES the whole prompt for the run.
    const current =
      typeof event.systemPrompt === "string"
        ? event.systemPrompt
        : Array.isArray(event.systemPrompt)
          ? event.systemPrompt.join("\n")
          : "";

    // The render declaration comes first, the snapshot after it (the
    // "built-in prompt is never lost" contract).
    const withRenderHint = current ? `${current}\n\n${RENDER_CAPABILITY_HINT}` : RENDER_CAPABILITY_HINT;
    if (!snapshot) return { systemPrompt: withRenderHint };
    stampApplied(snapshot);
    return { systemPrompt: `${withRenderHint}\n\n${snapshot.text}` };
  });
}
