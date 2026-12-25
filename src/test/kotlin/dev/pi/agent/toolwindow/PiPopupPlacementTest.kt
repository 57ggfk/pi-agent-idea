package dev.pi.agent.toolwindow

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class PiPopupPlacementTest {

    @Test
    fun `popup opens above the anchor and clamps to the IDE right edge`() {
        val placed = PiPopupPlacement.place(
            anchor = PiIntRect(x = 1200, y = 900, width = 120, height = 24),
            preferred = PiIntRect(x = 0, y = 0, width = 320, height = 260),
            ideBounds = PiIntRect(x = 0, y = 0, width = 1280, height = 960),
            screenBounds = PiIntRect(x = 0, y = 0, width = 1920, height = 1080),
        )

        assertEquals(1280 - 4 - 320, placed.x)
        assertEquals(900 - 4 - 260, placed.y)
        assertEquals(320, placed.width)
        assertEquals(260, placed.height)
        assertInside(placed, PiIntRect(x = 0, y = 0, width = 1280, height = 960), margin = 4)
    }

    @Test
    fun `narrow IDE shrinks the popup width instead of overflowing`() {
        val ide = PiIntRect(x = 100, y = 100, width = 280, height = 500)
        val placed = PiPopupPlacement.place(
            anchor = PiIntRect(x = 200, y = 450, width = 80, height = 24),
            preferred = PiIntRect(x = 0, y = 0, width = 320, height = 260),
            ideBounds = ide,
            screenBounds = PiIntRect(x = 0, y = 0, width = 1920, height = 1080),
        )

        assertEquals(272, placed.width)
        assertEquals(104, placed.x)
        assertEquals(186, placed.y)
        assertInside(placed, ide, margin = 4)
    }

    @Test
    fun `anchor near the top places the popup below it`() {
        val ide = PiIntRect(x = 0, y = 0, width = 1280, height = 960)
        val placed = PiPopupPlacement.place(
            anchor = PiIntRect(x = 400, y = 30, width = 100, height = 24),
            preferred = PiIntRect(x = 0, y = 0, width = 320, height = 260),
            ideBounds = ide,
            screenBounds = PiIntRect(x = 0, y = 0, width = 1920, height = 1080),
        )

        assertEquals(30 + 24 + 4, placed.y)
        assertInside(placed, ide, margin = 4)
    }

    @Test
    fun `screen bounds are intersected with IDE bounds`() {
        val placed = PiPopupPlacement.place(
            anchor = PiIntRect(x = 760, y = 560, width = 32, height = 20),
            preferred = PiIntRect(x = 0, y = 0, width = 320, height = 260),
            ideBounds = PiIntRect(x = 0, y = 0, width = 2000, height = 1200),
            screenBounds = PiIntRect(x = 0, y = 0, width = 800, height = 600),
        )

        assertInside(placed, PiIntRect(x = 0, y = 0, width = 800, height = 600), margin = 4)
        assertEquals(472, placed.x)
        assertEquals(296, placed.y)
    }

    @Test
    fun `tiny IDE height clamps both height and vertical position`() {
        val ide = PiIntRect(x = 0, y = 0, width = 800, height = 200)
        val placed = PiPopupPlacement.place(
            anchor = PiIntRect(x = 0, y = 150, width = 100, height = 20),
            preferred = PiIntRect(x = 0, y = 0, width = 320, height = 260),
            ideBounds = ide,
            screenBounds = PiIntRect(x = 0, y = 0, width = 1920, height = 1080),
        )

        assertEquals(192, placed.height)
        assertEquals(4, placed.y)
        assertInside(placed, ide, margin = 4)
    }

    @Test
    fun `popup behavior flags close on escape outside click and other windows`() {
        val behavior = PiStatusPopupBehavior
        assertTrue(behavior.cancelOnClickOutside)
        assertTrue(behavior.cancelKeyEnabled)
        assertTrue(behavior.cancelOnOtherWindowOpen)
        assertTrue(behavior.focusable)
        assertTrue(behavior.requestFocus)
        assertTrue(behavior.locateWithinScreenBounds)
        assertFalse(behavior.resizable)
        assertFalse(behavior.movable)
    }

    private fun assertInside(placed: PiPopupPlacement, bounds: PiIntRect, margin: Int) {
        assertTrue(placed.x >= bounds.x + margin, "left edge escaped: $placed in $bounds")
        assertTrue(placed.y >= bounds.y + margin, "top edge escaped: $placed in $bounds")
        assertTrue(placed.x + placed.width <= bounds.x + bounds.width - margin, "right edge escaped: $placed in $bounds")
        assertTrue(placed.y + placed.height <= bounds.y + bounds.height - margin, "bottom edge escaped: $placed in $bounds")
    }
}
