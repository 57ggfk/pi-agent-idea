package dev.pi.agent.process

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The installation snapshot a start is allowed to report (2026-12-13).
 *
 * `PiLocator` caches the path and the version it probed when the plugin first
 * found pi. Reusing that cache for a new process is what made the running
 * version stick to the old number after an external upgrade, so the "restart
 * pi to upgrade" notice never went away.
 *
 * The real locator reads the machine (an env var, `where pi`, `pi --version`),
 * which a unit test cannot steer, so the contract is pinned on the seam
 * `resolveInstallation` calls: a start always asks for a fresh probe.
 */
class PiInstallationRefreshTest {

    /** A stand-in for [PiLocator]: caches like the real one until forced. */
    private class FakeLocator(private var onDisk: String) {
        private var cached: String? = null
        val probes = mutableListOf<Boolean>()

        fun locate(forceRefresh: Boolean): PiInstallation {
            probes += forceRefresh
            if (!forceRefresh) cached?.let { return PiInstallation("/fake/pi", it) }
            cached = onDisk
            return PiInstallation("/fake/pi", onDisk)
        }

        /** The user upgrades pi outside the IDE. */
        fun upgradeTo(version: String) {
            onDisk = version
        }
    }

    @Test
    fun `a start asks the locator for a fresh probe`() {
        val locator = FakeLocator("1.9.0")
        resolveInstallation(locator::locate)
        assertEquals(listOf(true), locator.probes, "a start must not read the cached snapshot")
    }

    @Test
    fun `after an external upgrade a start reports the version the new process runs`() {
        val locator = FakeLocator("1.9.0")
        assertEquals("1.9.0", resolveInstallation(locator::locate)?.version)

        locator.upgradeTo("1.9.1")

        assertEquals("1.9.1", resolveInstallation(locator::locate)?.version)
    }

    @Test
    fun `the cached snapshot would have kept reporting the old version`() {
        // The defect's mechanism, kept as a contrast: without the forced probe
        // the second start answers from the first process's snapshot.
        val locator = FakeLocator("1.9.0")
        locator.locate(false)
        locator.upgradeTo("1.9.1")

        assertEquals("1.9.0", locator.locate(false).version)
        assertTrue(locator.probes.none { it }, "a cached lookup must not probe")
    }
}
