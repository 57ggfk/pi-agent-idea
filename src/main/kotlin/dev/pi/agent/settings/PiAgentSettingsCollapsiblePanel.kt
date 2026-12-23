package dev.pi.agent.settings

import java.awt.BorderLayout
import javax.swing.JComponent
import javax.swing.JPanel
import javax.swing.JToggleButton

/**
 * A minimal collapsible panel (JToggleButton + content) — the platform's
 * JBCollapsiblePanel is not on the 2024.3 baseline this plugin compiles
 * against, and the Settings page only needs show/hide.
 *
 * Plain Swing on purpose: the IntelliJ wrappers do not expose Kotlin
 * synthetic properties consistently across the supported IDE range.
 *
 * [startExpanded] decides whether the content is visible when the panel is
 * first shown; the toggle always shows the current state, so a collapsed
 * panel never hides the fact that there is something inside.
 */
internal class MutableCollapsiblePanel(
    content: JComponent,
    title: String,
    startExpanded: Boolean = false,
) : JPanel(BorderLayout()) {

    private val header: JToggleButton = JToggleButton(title, startExpanded)
    private val body: JComponent = content

    var isContentVisible: Boolean
        get() = body.parent === this
        set(value) {
            if (value == (body.parent === this)) return
            if (value) {
                add(body, BorderLayout.CENTER)
            } else if (body.parent === this) {
                remove(body)
            }
            revalidate()
            repaint()
        }

    init {
        add(header, BorderLayout.NORTH)
        header.addActionListener {
            isContentVisible = header.isSelected
        }
        if (startExpanded) {
            add(body, BorderLayout.CENTER)
        }
    }
}