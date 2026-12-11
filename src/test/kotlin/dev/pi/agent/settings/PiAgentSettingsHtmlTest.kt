package dev.pi.agent.settings

import java.awt.Dimension
import java.awt.EventQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * The wrapping label the Settings page uses for its long explanations.
 *
 * The whole point of the component is that a long sentence grows DOWN at
 * the pinned width instead of forcing the pane wider — a horizontal
 * scrollbar on the settings page is the bug this pins closed. The asserts
 * are geometric: the width stays put, the height grows with the text, and
 * the minimum never demands more than the pinned width.
 */
class PiAgentSettingsHtmlTest {

    /** Runs [block] on the EDT (where Swing sizes are measured) and waits. */
    private fun onEdt(block: () -> Unit) {
        if (EventQueue.isDispatchThread()) {
            block()
            return
        }
        val latch = CountDownLatch(1)
        var failure: Throwable? = null
        EventQueue.invokeLater {
            try {
                block()
            } catch (t: Throwable) {
                failure = t
            } finally {
                latch.countDown()
            }
        }
        assertTrue(latch.await(10, TimeUnit.SECONDS), "EDT block never finished")
        failure?.let { throw it }
    }

    @Test
    fun thePreferredWidthIsPinnedNoMatterHowLongTheTextIs() {
        onEdt {
            val short = PiAgentSettingsHtml.label("short")
            val long = PiAgentSettingsHtml.label(
                "direct mode puts all 59 of the IDE MCP tool descriptions into every conversation, "
                    + "so the context and token cost of every conversation goes up noticeably — "
                    + "the tool descriptions alone are about 23000 tokens.",
            )
            assertTrue(
                short.preferredSize.width == PiAgentSettingsHtml.WRAP_WIDTH,
                "short text: expected the pinned width " + PiAgentSettingsHtml.WRAP_WIDTH + " but got " + short.preferredSize.width,
            )
            assertTrue(
                long.preferredSize.width == PiAgentSettingsHtml.WRAP_WIDTH,
                "long text: expected the pinned width " + PiAgentSettingsHtml.WRAP_WIDTH + " but got " + long.preferredSize.width,
            )
        }
    }

    @Test
    fun aLongTextGrowsTheHeightInsteadOfTheWidth() {
        onEdt {
            val short = PiAgentSettingsHtml.label("short")
            val long = PiAgentSettingsHtml.label(
                "deferred (default, recommended): the tools are not written into every conversation system "
                    + "prompt; the model loads them when it needs them. Cheaper on context and tokens day "
                    + "to day; the cost is that the model has to discover the tools first, so the first "
                    + "call takes one extra round trip.",
            )
            assertTrue(
                long.preferredSize.height > short.preferredSize.height,
                "the long text did not grow the height: short=" + short.preferredSize.height +
                    " long=" + long.preferredSize.height,
            )
        }
    }

    @Test
    fun theMinimumWidthNeverDemandsMoreThanThePinnedWidth() {
        onEdt {
            val long = PiAgentSettingsHtml.label("x".repeat(2000))
            assertTrue(
                long.minimumSize.width <= PiAgentSettingsHtml.WRAP_WIDTH,
                "the minimum width (" + long.minimumSize.width + ") would force the pane wider than the "
                    + "pinned width and bring the horizontal scrollbar back",
            )
        }
    }

    @Test
    fun refreshAfterATextSwapKeepsTheWidthPinnedAndReMeasuresTheHeight() {
        onEdt {
            val label = PiAgentSettingsHtml.label("one line")
            val before = Dimension(label.preferredSize)
            // Long enough that it wraps onto at least three lines at the pinned width.
            label.text = ("the model loads them on demand and that first round trip only happens once ".repeat(4)).trim()
            PiAgentSettingsHtml.refresh(label)
            val after = Dimension(label.preferredSize)
            assertTrue(after.width == before.width, "the width moved after a refresh: " + before + " -> " + after)
            assertTrue(after.height > before.height, "the height did not grow after a longer text: " + before + " -> " + after)
        }
    }
}
