package dev.pi.agent.bridge

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Contract tests for Issue #40's context blocks (specs/20261226-021734-context-collection).
 * Pure logic: no IDE runtime is needed, so these pin the Kotlin ↔ web wire
 * format, source labels, and truncation limits before any action is wired.
 */
class ContextBlocksTest {

    @Test
    fun `terminal selection wins over full text and marks source`() {
        val block = ContextBlocks.terminal(
            selected = "FAIL: expected 1 but was 2",
            fullText = List(500) { "line $it" }.joinToString("\n"),
            source = "Terminal — build",
        )
        assertEquals("terminal", block.kind)
        assertEquals("Terminal — build", block.source)
        assertEquals("FAIL: expected 1 but was 2", block.content)
        assertFalse(block.truncated)
        assertEquals(1, block.itemCount)
    }

    @Test
    fun `terminal without selection keeps the last 200 lines and marks truncation`() {
        val lines = List(350) { "log line $it" }
        val block = ContextBlocks.terminal(selected = null, fullText = lines.joinToString("\n"), source = "Run: app")
        assertEquals(200, block.itemCount)
        assertTrue(block.truncated)
        assertTrue(block.note.orEmpty().contains("200"))
        assertTrue(block.note.orEmpty().contains("350"))
        val kept = block.content.lines()
        assertEquals(200, kept.size)
        assertEquals("log line 150", kept.first())
        assertEquals("log line 349", kept.last())
        assertTrue(block.content.length <= ContextBlocks.TERMINAL_MAX_CHARS)
    }

    @Test
    fun `terminal honours the character cap on the tail`() {
        val huge = (1..100).joinToString("\n") { "x".repeat(500) }
        val block = ContextBlocks.terminal(selected = null, fullText = huge, source = "Terminal")
        assertTrue(block.content.length <= ContextBlocks.TERMINAL_MAX_CHARS)
        assertTrue(block.truncated)
        assertTrue(block.note.orEmpty().contains("${ContextBlocks.TERMINAL_MAX_CHARS}"))
    }

    @Test
    fun `problems entries carry severity message path line column and inspection id`() {
        val entry = ContextBlocks.ProblemEntry(
            severity = "ERROR",
            message = "Unresolved reference: foo",
            path = "src/Main.kt",
            line = 12,
            column = 5,
            inspectionId = "KotlinUnresolvedReferenceInspection",
        )
        val block = ContextBlocks.problems(listOf(entry), source = "src/Main.kt")!!
        assertEquals("problems", block.kind)
        assertEquals("src/Main.kt", block.source)
        assertEquals(1, block.itemCount)
        assertFalse(block.truncated)
        for (part in listOf("ERROR", "Unresolved reference: foo", "src/Main.kt:12:5", "KotlinUnresolvedReferenceInspection")) {
            assertTrue(block.content.contains(part), "missing $part in ${block.content}")
        }
    }

    @Test
    fun `problems caps item count and reports truncation`() {
        val entries = List(120) { index ->
            ContextBlocks.ProblemEntry("WARNING", "warning $index", "src/File.kt", index + 1, 1, "Inspection$index")
        }
        val block = ContextBlocks.problems(entries, source = "src/File.kt")!!
        assertEquals(ContextBlocks.PROBLEMS_MAX_ITEMS, block.itemCount)
        assertTrue(block.truncated)
        assertTrue(block.note.orEmpty().contains("120"))
        assertTrue(block.note.orEmpty().contains("${ContextBlocks.PROBLEMS_MAX_ITEMS}"))
        assertTrue(block.content.length <= ContextBlocks.PROBLEMS_MAX_CHARS)
        assertTrue(ContextBlocks.estimateTokens(block.content.length) <= ContextBlocks.PROBLEMS_MAX_TOKENS)
    }

    @Test
    fun `problems caps characters and tokens`() {
        val entries = List(80) { index ->
            ContextBlocks.ProblemEntry("ERROR", "m".repeat(400) + index, "src/Long.kt", index + 1, 1, "LongInspection")
        }
        val block = ContextBlocks.problems(entries, source = "src/Long.kt")!!
        assertTrue(block.content.length <= ContextBlocks.PROBLEMS_MAX_CHARS)
        assertTrue(ContextBlocks.estimateTokens(block.content.length) <= ContextBlocks.PROBLEMS_MAX_TOKENS)
        assertTrue(block.truncated)
        assertTrue(block.note.orEmpty().isNotBlank())
    }

    @Test
    fun `empty problems produce no block`() {
        assertEquals(null, ContextBlocks.problems(emptyList(), source = "src/Main.kt"))
    }

    @Test
    fun `wire json matches the web contract`() {
        val block = ContextBlocks.terminal("error output", null, "Terminal — test")
        val json = Json.parseToJsonElement(ContextBlocks.ideEventJson(listOf(block))).jsonObject
        assertEquals("event", json["t"]?.jsonPrimitive?.content)
        assertEquals("ide", json["name"]?.jsonPrimitive?.content)
        val data = json["data"]!!.jsonObject
        assertEquals("context", data["kind"]?.jsonPrimitive?.content)
        val arr = data["blocks"]!!.jsonArray
        assertEquals(1, arr.size)
        val obj = arr[0].jsonObject
        assertEquals(block.id, obj["id"]?.jsonPrimitive?.content)
        assertEquals("terminal", obj["kind"]?.jsonPrimitive?.content)
        assertEquals("Terminal — test", obj["source"]?.jsonPrimitive?.content)
        assertEquals("error output", obj["content"]?.jsonPrimitive?.content)
        assertEquals(false, obj["truncated"]?.jsonPrimitive?.boolean)
    }
}
