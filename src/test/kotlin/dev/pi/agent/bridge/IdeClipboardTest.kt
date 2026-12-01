package dev.pi.agent.bridge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * 031: matching a pasted file's name against the system clipboard.
 *
 * The clipboard itself needs a running desktop (manual test), but the
 * matching is a plain function — and it is where the dangerous mistake
 * lives: pointing the agent at the WRONG file is worse than pointing it at
 * none.
 */
class IdeClipboardTest {

    @Test
    fun `a name that matches one clipboard file is paired with it`() {
        val matches = IdeClipboard.match(
            listOf("notes.txt"),
            listOf("C:\\work\\docs\\notes.txt"),
        )
        assertEquals(1, matches.size)
        assertEquals("notes.txt" to "C:\\work\\docs\\notes.txt", matches[0])
    }

    @Test
    fun `a name that matches nothing is left out`() {
        val matches = IdeClipboard.match(
            listOf("notes.txt"),
            listOf("C:\\work\\other.txt"),
        )
        assertTrue(matches.isEmpty(), "an unknown name is not paired")
    }

    @Test
    fun `a name that matches several files is left out`() {
        // Two notes.txt in different directories: picking one of them would
        // be a guess, and a wrong guess sends the agent to the wrong file.
        val matches = IdeClipboard.match(
            listOf("notes.txt"),
            listOf("C:\\a\\notes.txt", "C:\\b\\notes.txt"),
        )
        assertTrue(matches.isEmpty(), "an ambiguous name is not paired")
    }

    @Test
    fun `the pairing ignores case, like the file system does on Windows`() {
        val matches = IdeClipboard.match(
            listOf("Notes.TXT"),
            listOf("C:\\work\\notes.txt"),
        )
        assertEquals(1, matches.size)
    }

    @Test
    fun `each name is paired on its own`() {
        val matches = IdeClipboard.match(
            listOf("a.txt", "b.txt"),
            listOf("C:\\w\\b.txt", "C:\\w\\a.txt"),
        )
        assertEquals(2, matches.size)
        assertEquals("a.txt" to "C:\\w\\a.txt", matches[0])
        assertEquals("b.txt" to "C:\\w\\b.txt", matches[1])
    }

    @Test
    fun `the file name of a path is its last segment`() {
        assertEquals("notes.txt", IdeClipboard.fileNameOf("C:\\work\\docs\\notes.txt"))
        assertEquals("notes.txt", IdeClipboard.fileNameOf("C:/work/docs/notes.txt"))
        assertEquals("notes.txt", IdeClipboard.fileNameOf("notes.txt"))
    }
}
