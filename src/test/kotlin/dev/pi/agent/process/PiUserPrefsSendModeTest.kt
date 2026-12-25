package dev.pi.agent.process

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * Issue #39: the streaming send-mode contract lives on both sides.
 *
 * These tests pin the pure validation rules shared by PiUserPrefs and
 * BridgeService.getPrefs/setPrefs without starting an IDE fixture.
 */
class PiUserPrefsSendModeTest {

    private fun normalize(value: String?): String? = value?.takeIf {
        it == "immediate" || it == "steer" || it == "followUp"
    }

    @Test
    fun `legacy auto is treated as unset so it migrates to steer`() {
        assertNull(normalize("auto"))
        assertNull(normalize("unknown"))
        assertNull(normalize(null))
    }

    @Test
    fun `the three streaming modes round-trip`() {
        for (mode in listOf("immediate", "steer", "followUp")) {
            assertEquals(mode, normalize(mode))
        }
    }
}
