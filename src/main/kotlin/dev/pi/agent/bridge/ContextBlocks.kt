package dev.pi.agent.bridge

import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Context blocks for Issue #40 (specs/20261226-021734-context-collection):
 * terminal / run-console and IDE Problems content added to the pi composer as
 * removable, source-labelled blocks. The wire shape is the single source of
 * truth shared with `web/src/store/types.ts`.
 *
 * Pure logic only: no IDE runtime is needed, so the truncation / format /
 * JSON contract is pinned by [ContextBlocksTest] before any action is wired.
 */
object ContextBlocks {

    const val TERMINAL_MAX_LINES = 200
    const val TERMINAL_MAX_CHARS = 16_000
    const val PROBLEMS_MAX_ITEMS = 50
    const val PROBLEMS_MAX_CHARS = 12_000
    const val PROBLEMS_MAX_TOKENS = 3_000

    /** One IDE diagnostic entry (Problems tool window / editor inspection). */
    data class ProblemEntry(
        val severity: String,
        val message: String,
        val path: String,
        val line: Int,
        val column: Int,
        val inspectionId: String,
    )

    /** A collected, formatted, truncated context block (mirrors web ContextBlock). */
    data class Block(
        val id: String,
        val kind: String,
        val source: String,
        val content: String,
        val truncated: Boolean,
        val note: String? = null,
        val itemCount: Int? = null,
    )

    /** Conservative token estimate: 4 chars per token. */
    fun estimateTokens(chars: Int): Int = (chars + 3) / 4

    /**
     * Terminal / run-console snapshot. A non-blank selection wins; otherwise the
     * last [TERMINAL_MAX_LINES] lines of the full text are kept, then the
     * character cap is applied to the tail. [source] labels where it came from.
     */
    fun terminal(selected: String?, fullText: String?, source: String): Block {
        val sel = selected?.trim()
        if (!sel.isNullOrEmpty()) {
            return Block(id = newId("terminal"), kind = "terminal", source = source, content = sel, truncated = false, itemCount = 1)
        }
        val text = fullText ?: ""
        val allLines = text.split("\n")
        val kept = allLines.takeLast(TERMINAL_MAX_LINES)
        var content = kept.joinToString("\n")
        var truncated = allLines.size > kept.size
        var note: String? = null
        if (truncated) {
            note = "已截断：仅保留最近 ${kept.size} 行（共 ${allLines.size} 行）"
        }
        if (content.length > TERMINAL_MAX_CHARS) {
            content = content.takeLast(TERMINAL_MAX_CHARS)
            truncated = true
            note = (note ?: "") + "；字符上限 ${TERMINAL_MAX_CHARS}"
        }
        return Block(
            id = newId("terminal"),
            kind = "terminal",
            source = source,
            content = content,
            truncated = truncated,
            note = note?.takeIf { it.isNotBlank() },
            itemCount = kept.size,
        )
    }

    /**
     * Problems snapshot. Formats each entry, caps item count then characters /
     * tokens, and returns null when there is nothing to add. [source] is the
     * current file path (or "Problems").
     */
    fun problems(entries: List<ProblemEntry>, source: String): Block? {
        if (entries.isEmpty()) return null
        val formatted = entries.map { formatProblem(it) }
        val kept = formatted.take(PROBLEMS_MAX_ITEMS)
        var truncated = formatted.size > kept.size
        var note: String? = null
        if (truncated) {
            note = "已截断：共 ${formatted.size} 条，仅包含前 ${kept.size} 条"
        }
        var content = kept.joinToString("\n")
        if (content.length > PROBLEMS_MAX_CHARS) {
            content = content.take(PROBLEMS_MAX_CHARS)
            truncated = true
            note = (note ?: "") + "；字符上限 ${PROBLEMS_MAX_CHARS}"
        }
        if (estimateTokens(content.length) > PROBLEMS_MAX_TOKENS) {
            // PROBLEMS_MAX_CHARS already keeps us under the token cap; this is a
            // defensive second guard so a future char change cannot overshoot.
            content = content.takeLast(PROBLEMS_MAX_CHARS)
            truncated = true
            note = (note ?: "") + "；token 上限 ${PROBLEMS_MAX_TOKENS}"
        }
        return Block(
            id = newId("problems"),
            kind = "problems",
            source = source,
            content = content,
            truncated = truncated,
            note = note?.takeIf { it.isNotBlank() },
            itemCount = kept.size,
        )
    }

    private fun formatProblem(e: ProblemEntry): String =
        "- [${e.severity}] ${e.message} (${e.path}:${e.line}:${e.column}, inspection=${e.inspectionId})"

    /**
     * Serializes blocks as the `ide` event the web side parses:
     * `{ t: "event", name: "ide", data: { kind: "context", blocks: [...] } }`.
     */
    fun ideEventJson(blocks: List<Block>): String {
        val array = buildJsonArray {
            blocks.forEach { b ->
                add(
                    buildJsonObject {
                        put("id", b.id)
                        put("kind", b.kind)
                        put("source", b.source)
                        put("content", b.content)
                        put("truncated", b.truncated)
                        if (b.note != null) put("note", b.note)
                        if (b.itemCount != null) put("itemCount", b.itemCount)
                    },
                )
            }
        }
        return buildJsonObject {
            put("t", "event")
            put("name", "ide")
            put("data", buildJsonObject {
                put("kind", "context")
                put("blocks", array)
            })
        }.toString()
    }

    private var seq = 0
    private fun newId(kind: String): String {
        seq += 1
        return "ctx-$kind-$seq"
    }
}
