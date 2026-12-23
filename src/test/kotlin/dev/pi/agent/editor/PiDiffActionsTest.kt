package dev.pi.agent.editor

import com.intellij.diff.util.LineRange
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The diff action's prompt assembly.
 *
 * The action itself needs a live diff viewer, so what is pinned here is
 * the part that decides what pi receives: the framing sentence, the fenced
 * diff block, and the file path that rides along as a reference chip.
 */
class PiDiffActionsTest {

    @Test
    fun `the prompt carries the framing line and the diff block`() {
        val text = AddDiffToPi.promptFor(
            path = "src/Main.kt",
            startLine = 42,
            hunk = "- old line" + "\n" + "+ new line",
        )

        assertTrue(text.contains("src/Main.kt:42"), text)
        assertTrue(text.contains("```diff"), text)
        assertTrue(text.contains("+ new line"), text)
    }

    @Test
    fun `an empty hunk still names the file`() {
        val text = AddDiffToPi.promptFor("src/Main.kt", 1, "")

        assertTrue(text.contains("src/Main.kt"), text)
        assertTrue(!text.contains("```diff"), text)
    }

    @Test
    fun `the line range maps to a one-based start line`() {
        // The platform's LineRange is 0-based; pi is told line 1 for row 0.
        assertEquals(1, AddDiffToPi.startLine(LineRange(0, 3)))
        assertEquals(43, AddDiffToPi.startLine(LineRange(42, 50)))
    }
}