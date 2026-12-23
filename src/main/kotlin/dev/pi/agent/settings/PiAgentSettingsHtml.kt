package dev.pi.agent.settings

import java.awt.Dimension
import java.awt.Insets
import javax.swing.JComponent
import javax.swing.JTextArea
import javax.swing.UIManager
import javax.swing.text.View

/**
 * Wrapping notes for the Settings page.
 *
 * The settings content pane is narrower than the sentences the MCP blocks
 * want to say. A single-line component reports a preferred width equal to its
 * whole unwrapped text, so the layout column stretches to it and the scroll
 * pane IntelliJ puts around the configurable grows a horizontal scrollbar
 * that runs across the entire page. That scrollbar is the bug.
 *
 * The first attempt here was a JLabel with HTML text plus the "html.width"
 * client property. On the real machine it did not hold: the label kept
 * reporting its full single-line preferred width, so the column widened
 * anyway and the scrollbar stayed. These notes are therefore rendered by a
 * word-wrapping JTextArea ([WrapNote]) instead: it wraps at a pinned width,
 * grows downward, and reports that pinned width — never more — as its
 * preferred width, so it cannot be the thing that widens the pane. It is
 * non-editable and not focusable, so it reads and behaves like a label.
 */
internal object PiAgentSettingsHtml {

    /**
     * The width the wrapped notes are laid out for, in pixels.
     *
     * The settings content pane measured about 670 px wide on a 900 px
     * dialog, and the full-width notes span both form columns, so they are
     * pinned a little under that. Staying under the pane width is what keeps
     * the page from growing a horizontal scrollbar.
     */
    const val WRAP_WIDTH = 600

    /**
     * How far below [WRAP_WIDTH] a note may be squeezed before it stops
     * shrinking, in pixels.
     *
     * A note never asks for MORE width than it was given, so a narrow dialog
     * wraps it onto extra lines instead of pushing the pane out sideways.
     * This floor only keeps a note from being crushed under one short word.
     */
    const val MIN_WRAP_WIDTH = 240

    /**
     * A note whose text wraps at [width] instead of running off the pane.
     *
     * Typed as a plain [JTextArea] so callers can set .text and hand it back
     * to [refresh] without naming the internal view class.
     */
    fun label(text: String, width: Int = WRAP_WIDTH): JTextArea = WrapNote(text, width)

    /**
     * Re-measures a wrapping note after its text changed.
     *
     * The notes whose text changes at runtime (the exposure explanation, the
     * direct-mode warning, the port provenance, the result line) need this:
     * the layout caches the size it was last given, so without a fresh pass a
     * longer text keeps the old, shorter height and its last line is clipped.
     * [WrapNote] recomputes its preferred size from the current text, so
     * asking the layout to revalidate is all that is needed once the caller
     * has swapped the text.
     */
    fun refresh(note: JComponent, width: Int = WRAP_WIDTH) {
        if (note is WrapNote && note.wrapWidth != width) {
            note.wrapWidth = width
        }
        note.revalidate()
        note.repaint()
    }

    /**
     * A word-wrapping text area whose reported width is pinned and whose
     * reported height is measured for that width, so long text grows downward
     * instead of widening the pane it sits in.
     */
    private class WrapNote(text: String, wrapWidth: Int) : JTextArea(text) {

        /** The width the note is laid out for; changing it re-measures. */
        var wrapWidth: Int = wrapWidth
            set(value) {
                if (field != value) {
                    field = value
                    revalidate()
                    repaint()
                }
            }

        init {
            // Read like a label, not a field: no typing, no tab focus.
            isEditable = false
            isFocusable = false
            // Wrap on the laid-out width, breaking between words.
            lineWrap = true
            wrapStyleWord = true
            // Let the panel background show through, and take the themed label
            // colours: a JTextArea defaults to black on white, which vanishes on
            // a dark look and feel.
            isOpaque = false
            UIManager.getFont("Label.font")?.let { font = it }
            UIManager.getColor("Label.foreground")?.let { foreground = it }
            border = null
            margin = Insets(0, 0, 0, 0)
        }

        override fun getPreferredSize(): Dimension = sizeAt(targetWidth())

        /**
         * Never asks for more width than the pinned value, and holds the
         * height the text needs at the width it reports, so a squeezed pane
         * wraps the note onto more lines instead of growing a horizontal
         * scrollbar.
         */
        override fun getMinimumSize(): Dimension = sizeAt(minimumTargetWidth())

        override fun getMaximumSize(): Dimension = Dimension(wrapWidth, Int.MAX_VALUE)

        /**
         * Keeps the height honest when the layout hands this note a width
         * other than the one it measured: a narrower cell needs more lines,
         * and being given less height than that clips the last line.
         *
         * Only ever grows the height here, so a layout pass that measured
         * correctly is left alone.
         */
        override fun setBounds(x: Int, y: Int, width: Int, height: Int) {
            if (width > 0) {
                val needed = sizeAt(width).height
                super.setBounds(x, y, width, if (needed > height) needed else height)
            } else {
                super.setBounds(x, y, width, height)
            }
        }

        /** Preferred size for a note laid out [width] pixels wide. */
        private fun sizeAt(width: Int): Dimension =
            Dimension(width, measuredHeight(text ?: "", width) + insets.top + insets.bottom)

        /**
         * The width this note should be laid out at.
         *
         * The pinned [wrapWidth] is the ceiling. Once the note sits inside a
         * scroll pane, the viewport's own width wins when it is smaller: the
         * note then wraps onto more lines rather than forcing the view wider
         * than the viewport, which is what would bring the horizontal
         * scrollbar back on a narrow dialog.
         */
        private fun targetWidth(): Int {
            val pane = viewportWidth()
            val ceiling = wrapWidth
            val base = if (pane in 1 until ceiling) pane else ceiling
            return base.coerceAtLeast(minimumTargetWidth())
        }

        private fun minimumTargetWidth(): Int = MIN_WRAP_WIDTH.coerceAtMost(wrapWidth)

        /** The width of the scroll pane viewport this note sits in, or 0. */
        private fun viewportWidth(): Int {
            var parent = parent
            while (parent != null) {
                if (parent is javax.swing.JViewport) return parent.extentSize.width
                parent = parent.parent
            }
            return 0
        }

        /**
         * The height [text] needs at [width] pixels.
         *
         * Measured through the very same view tree the text area uses to lay
         * its text out, so the count matches the wrapped lines exactly —
         * including CJK, which wraps per character rather than per space. A
         * hand-rolled word-count estimate gets Chinese wrong, and a clipped
         * last line is the exact failure this whole file exists to avoid.
         */
        private fun measuredHeight(text: String, width: Int): Int {
            val inner = width - insets.left - insets.right
            if (inner <= 0) return lineHeight(1)
            val span = runCatching {
                val root: View = getUI().getRootView(this)
                // Give the view the width it will be laid out at, unlimited
                // height, then read the height it wants for that width.
                root.setSize(inner.toFloat(), Short.MAX_VALUE.toFloat())
                root.getPreferredSpan(View.Y_AXIS)
            }.getOrNull()
            if (span != null && span.isFinite() && span > 0f) return span.toInt() + 1
            return lineHeight(estimateLines(text, inner))
        }

        /**
         * Rough line count, only used when the view tree cannot be asked
         * (a look and feel without a view, or a measurement that threw).
         */
        private fun estimateLines(text: String, maxWidth: Int): Int {
            val metrics = getFontMetrics(font)
            var lines = 0
            for (paragraph in text.split("\n")) {
                lines += if (paragraph.isEmpty()) 1 else {
                    ((metrics.stringWidth(paragraph) - 1) / maxWidth.coerceAtLeast(1)) + 1
                }
            }
            return lines.coerceAtLeast(1)
        }

        private fun lineHeight(rows: Int): Int = rows.coerceAtLeast(1) * getFontMetrics(font).height + 1
    }
}
