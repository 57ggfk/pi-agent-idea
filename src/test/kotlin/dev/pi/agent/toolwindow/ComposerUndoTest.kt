package dev.pi.agent.toolwindow

import java.awt.event.InputEvent
import java.awt.event.KeyEvent
import javax.swing.JPanel
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ComposerUndoTest {
    private val panel = JPanel()
    private val browser = JPanel().also { panel.add(it) }
    private val undo = KeyEvent(browser, KeyEvent.KEY_PRESSED, 0, InputEvent.CTRL_DOWN_MASK, KeyEvent.VK_Z, 'z')

    @Test
    fun `requires the current browser and composer focus and ignores reordered focus messages`() {
        val focus = ComposerFocus()
        assertFalse(focus.owns(panel, browser))
        focus.update(2, true)
        assertTrue(focus.owns(panel, browser))
        assertFalse(focus.owns(panel, JPanel()))
        assertFalse(focus.owns(panel, null))
        focus.update(3, false)
        focus.update(2, true)
        assertFalse(focus.owns(panel, browser))
        focus.update(4, true)
        focus.update(3, false)
        assertTrue(focus.owns(panel, browser))
    }

    @Test
    fun `offscreen delivers the original keystroke once and windowed absorbs the returned key`() {
        val sent = mutableListOf<KeyEvent>()
        val osr = ComposerUndoAction(panel, ComposerFocus(), true, sent::add)
        val windowed = ComposerUndoAction(panel, ComposerFocus(), false, sent::add)
        osr.route(undo)
        assertEquals(listOf(undo), sent)
        windowed.route(undo)
        assertEquals(listOf(undo), sent)
    }
}
