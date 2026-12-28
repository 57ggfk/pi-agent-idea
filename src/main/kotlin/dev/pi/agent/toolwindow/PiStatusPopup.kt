package dev.pi.agent.toolwindow

import com.intellij.icons.AllIcons
import com.intellij.ui.JBColor
import com.intellij.ui.components.IconLabelButton
import com.intellij.ui.components.JBLabel
import com.intellij.util.ui.JBFont
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import java.awt.Insets
import javax.swing.JButton
import javax.swing.JComponent
import javax.swing.JPanel
import javax.swing.JSeparator

internal data class PiIntRect(
    val x: Int,
    val y: Int,
    val width: Int,
    val height: Int,
) {
    val right: Int get() = x + width
    val bottom: Int get() = y + height

    fun intersect(other: PiIntRect): PiIntRect? {
        val left = maxOf(x, other.x)
        val top = maxOf(y, other.y)
        val rightEdge = minOf(right, other.right)
        val bottomEdge = minOf(bottom, other.bottom)
        if (rightEdge <= left || bottomEdge <= top) return null
        return PiIntRect(left, top, rightEdge - left, bottomEdge - top)
    }
}

internal data class PiPopupPlacement(
    val x: Int,
    val y: Int,
    val width: Int,
    val height: Int,
) {
    companion object {

        /**
         * Places the popup above the anchor, right-aligned, and clamps it to the
         * intersection of the IDE window and its screen. A narrow window shrinks
         * the popup instead of letting it spill past the IDE edge.
         */
        fun place(
            anchor: PiIntRect,
            preferred: PiIntRect,
            ideBounds: PiIntRect,
            screenBounds: PiIntRect,
            gap: Int = 4,
            margin: Int = 4,
        ): PiPopupPlacement {
            val bounds = ideBounds.intersect(screenBounds) ?: screenBounds
            val maxWidth = (bounds.width - margin * 2).coerceAtLeast(1)
            val maxHeight = (bounds.height - margin * 2).coerceAtLeast(1)
            val width = preferred.width.coerceIn(1, maxWidth)
            val height = preferred.height.coerceIn(1, maxHeight)
            val minX = bounds.x + margin
            val maxX = (bounds.right - margin - width).coerceAtLeast(minX)
            val x = (anchor.right - width).coerceIn(minX, maxX)
            val minY = bounds.y + margin
            val maxY = (bounds.bottom - margin - height).coerceAtLeast(minY)
            val above = anchor.y - gap - height
            val below = anchor.bottom + gap
            val y = when {
                above >= minY -> above
                below <= maxY -> below
                else -> above.coerceIn(minY, maxY)
            }
            return PiPopupPlacement(x = x, y = y, width = width, height = height)
        }
    }
}

internal data class PiStatusPopupConfig(
    val cancelOnClickOutside: Boolean,
    val cancelKeyEnabled: Boolean,
    val cancelOnOtherWindowOpen: Boolean,
    val focusable: Boolean,
    val requestFocus: Boolean,
    val locateWithinScreenBounds: Boolean,
    val resizable: Boolean,
    val movable: Boolean,
    val showBorder: Boolean,
)

internal val PiStatusPopupBehavior = PiStatusPopupConfig(
    cancelOnClickOutside = true,
    cancelKeyEnabled = true,
    cancelOnOtherWindowOpen = true,
    focusable = true,
    requestFocus = true,
    locateWithinScreenBounds = true,
    resizable = false,
    movable = false,
    showBorder = false,
)

/**
 * Plain Swing popup content: labels only for state, with exactly two actions —
 * the top-right gear and the bottom "Open Pi Agent" button.
 */
internal class PiStatusPopupPanel(
    private val onOpenSettings: () -> Unit,
    private val onOpenPiAgent: () -> Unit,
    initialView: PiStatusPopupView,
) : JPanel(BorderLayout()) {

    private val content = JPanel(BorderLayout())

    init {
        background = JBColor.PanelBackground
        border = JBUI.Borders.empty(12)
        isOpaque = true
        content.isOpaque = false
        add(content, BorderLayout.CENTER)
        updateView(initialView)
    }

    fun updateView(view: PiStatusPopupView) {
        content.removeAll()
        content.add(buildContent(view), BorderLayout.CENTER)
        content.revalidate()
        content.repaint()
        revalidate()
        repaint()
    }

    private fun buildContent(view: PiStatusPopupView): JComponent {
        val root = JPanel(BorderLayout(0, JBUI.scale(8)))
        root.isOpaque = false
        root.add(buildHeader(view), BorderLayout.NORTH)
        root.add(buildRows(view), BorderLayout.CENTER)
        root.add(buildFooter(view), BorderLayout.SOUTH)
        val preferredHeight = root.preferredSize.height
        root.preferredSize = Dimension(JBUI.scale(320), preferredHeight)
        root.minimumSize = Dimension(JBUI.scale(220), preferredHeight)
        return root
    }

    private fun buildHeader(view: PiStatusPopupView): JComponent {
        val header = JPanel(BorderLayout())
        header.isOpaque = false
        val title = JBLabel(view.title).apply {
            font = JBFont.label().asBold()
        }
        val gear = IconLabelButton(AllIcons.General.Gear) { _ -> onOpenSettings() }.apply {
            toolTipText = view.settingsTooltip
            border = JBUI.Borders.empty(2)
            isOpaque = false
            accessibleContext.accessibleName = view.settingsTooltip
        }
        header.add(title, BorderLayout.WEST)
        header.add(gear, BorderLayout.EAST)
        return header
    }

    private fun buildRows(view: PiStatusPopupView): JComponent {
        val grid = JPanel(GridBagLayout())
        grid.isOpaque = false
        val constraints = GridBagConstraints()
        constraints.anchor = GridBagConstraints.WEST
        constraints.fill = GridBagConstraints.HORIZONTAL
        constraints.insets = Insets(JBUI.scale(3), 0, JBUI.scale(3), JBUI.scale(12))
        var row = 0

        fun addRow(label: String, value: String, boldValue: Boolean = false) {
            constraints.gridx = 0
            constraints.gridy = row
            constraints.weightx = 0.0
            grid.add(
                JBLabel(label).apply {
                    foreground = JBColor.GRAY
                    font = JBFont.small()
                },
                constraints,
            )
            constraints.gridx = 1
            constraints.weightx = 1.0
            grid.add(
                JBLabel(value).apply {
                    font = if (boldValue) JBFont.label().asBold() else JBFont.label()
                    toolTipText = value
                },
                constraints,
            )
            row++
        }

        addRow(view.status.label, view.status.value, boldValue = true)
        addRow(view.version.label, view.version.value)
        addRow(view.instance.label, view.instance.value)
        addRow(view.model.label, view.model.value)

        constraints.gridx = 0
        constraints.gridy = row++
        constraints.gridwidth = 2
        constraints.weightx = 1.0
        constraints.insets = Insets(JBUI.scale(6), 0, JBUI.scale(6), 0)
        grid.add(JSeparator(), constraints)

        fun addSectionTitle(title: String) {
            constraints.gridwidth = 1
            constraints.insets = Insets(JBUI.scale(3), 0, JBUI.scale(3), JBUI.scale(12))
            constraints.gridx = 0
            constraints.gridy = row++
            constraints.weightx = 1.0
            grid.add(
                JBLabel(title).apply {
                    foreground = JBColor.GRAY
                    font = JBFont.small()
                },
                constraints,
            )
        }

        constraints.gridwidth = 1
        constraints.insets = Insets(JBUI.scale(3), 0, JBUI.scale(3), JBUI.scale(12))
        constraints.gridx = 0
        constraints.gridy = row++
        constraints.weightx = 1.0
        grid.add(
            JBLabel(view.optionsTitle).apply {
                foreground = JBColor.GRAY
                font = JBFont.small()
            },
            constraints,
        )

        view.options.forEach { option -> addRow(option.label, option.value) }

        if (view.ideSettings.isNotEmpty()) {
            constraints.gridx = 0
            constraints.gridy = row++
            constraints.gridwidth = 2
            constraints.weightx = 1.0
            constraints.insets = Insets(JBUI.scale(6), 0, JBUI.scale(6), 0)
            grid.add(JSeparator(), constraints)
            addSectionTitle(view.ideSettingsTitle)
            view.ideSettings.forEach { rowItem -> addRow(rowItem.label, rowItem.value) }
        }
        return grid
    }

    private fun buildFooter(view: PiStatusPopupView): JComponent {
        val footer = JPanel(BorderLayout())
        footer.isOpaque = false
        val open = JButton(view.openPiAgent).apply {
            addActionListener { onOpenPiAgent() }
        }
        footer.add(open, BorderLayout.CENTER)
        return footer
    }
}
