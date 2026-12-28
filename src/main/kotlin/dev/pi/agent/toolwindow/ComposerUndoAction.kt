package dev.pi.agent.toolwindow

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CustomShortcutSet
import com.intellij.openapi.project.DumbAwareAction
import java.awt.Component
import java.awt.KeyboardFocusManager
import java.awt.Toolkit
import java.awt.event.KeyEvent
import java.util.UUID
import javax.swing.JComponent
import javax.swing.KeyStroke
import javax.swing.SwingUtilities

/** One browser mount. HTTP focus and blur messages can arrive out of order. */
internal class ComposerFocus {
    val viewId = UUID.randomUUID().toString()
    private var lastStamp = 0L
    @Volatile private var focused = false

    @Synchronized
    fun update(stamp: Long, focused: Boolean) {
        if (stamp <= lastStamp) return
        lastStamp = stamp
        this.focused = focused
    }

    fun owns(panel: JComponent, owner: Component?): Boolean =
        focused && owner != null && SwingUtilities.isDescendingFrom(owner, panel)
}

/** Component-local shortcut, considered before the IDE's global Undo action. */
internal class ComposerUndoAction(
    private val panel: JComponent,
    private val focus: ComposerFocus,
    private val offScreen: Boolean,
    private val sendKey: (KeyEvent) -> Unit,
) : DumbAwareAction() {
    fun install() {
        val undo = KeyStroke.getKeyStroke(KeyEvent.VK_Z, Toolkit.getDefaultToolkit().menuShortcutKeyMaskEx)
        registerCustomShortcutSet(CustomShortcutSet(undo), panel)
    }

    override fun getActionUpdateThread() = ActionUpdateThread.EDT

    private fun ownsFocus() = focus.owns(panel, KeyboardFocusManager.getCurrentKeyboardFocusManager().focusOwner)

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = ownsFocus()
    }

    override fun actionPerformed(e: AnActionEvent) {
        val key = e.inputEvent as? KeyEvent ?: return
        if (ownsFocus()) route(key)
    }

    fun route(key: KeyEvent) {
        // OSR's Swing component would normally send this press to Chromium.
        // In windowed mode JBCefBrowserBase already got it back from Chromium.
        if (offScreen) sendKey(key)
    }
}
