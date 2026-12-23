package dev.pi.agent.manage

import dev.pi.agent.process.PiJetbrainsMcpExtension
import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The 0.5.12 release fixes on the JetBrains MCP side (2026-12-20).
 *
 * Four separate defects, each pinned here:
 *
 *  - Edge E: a failed extraction of the bundled registration extension left
 *    the manage row at "pending" forever. It must read as a broken row
 *    instead — the user has to be able to tell a slow start from a dead one.
 *  - #9: when the IDE republishes its endpoint on a new port, the running
 *    pi session still holds the old one. The settings page must say so
 *    ("the port changed, restart pi") — the behaviour itself stays.
 *  - #12: an IDE that died without a clean shutdown leaves its pid-named
 *    session files and discovery record behind. They are swept, but ONLY
 *    when the pid in the name is provably gone.
 *  - #5: the old default names are ordinary typed names now: a name that
 *    was typed is kept, including `jetbrains-mcp`.
 */
class JetBrainsMcpReleaseFixesTest {

    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File =
        Files.createTempDirectory("pi-jb-mcp-fixes").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    // -- Edge E: a failed extension extraction is an error, not "pending" --

    @Test
    fun `a failed extension extraction is reported as an error, not a pending row`() {
        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            extensionFailure = "the bundled extension resource is missing",
        )
        assertNotNull(entry)
        assertEquals("error", entry["state"]?.toString()?.trim('"'))
        // The reason reaches the panel as a KEY it can translate — a Chinese
        // IDE must not be shown an English sentence.
        assertEquals(
            "settings.jetbrainsMcp.extensionFailed",
            entry["hint"]?.toString()?.trim('"'),
        )
        // No raw sentence goes into the row.
        assertNull(entry["error"])
    }

    @Test
    fun `the extension failure outranks the no-port hint`() {
        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            extensionFailure = "the bundled extension resource is missing",
            hintKey = "settings.jetbrainsMcp.enabledPortUnknown",
        )
        assertNotNull(entry)
        // A broken extension does not recover by itself when the port shows
        // up, so it must not be reported as "waiting for the port".
        assertEquals(
            "settings.jetbrainsMcp.extensionFailed",
            entry["hint"]?.toString()?.trim('"'),
        )
    }

    @Test
    fun `a healthy session with no marker is still pending`() {
        val entry = JetBrainsMcpServer.sessionEntry(enabled = true)
        assertNotNull(entry)
        assertEquals("pending", entry["state"]?.toString()?.trim('"'))
        // No extension failure → no error message.
        assertNull(entry["error"])
    }

    @Test
    fun `the extension failure reason is recorded and cleared by a later success`() {
        val dir = tempDir()
        // The failure is recorded next to the extension, in the plugin's own
        // config dir.
        PiJetbrainsMcpExtension.recordFailure("the bundled extension resource is missing", dir)
        assertEquals("the bundled extension resource is missing", PiJetbrainsMcpExtension.readFailure(dir))
        // A later successful extraction clears it — a fixed failure must not
        // keep being reported.
        PiJetbrainsMcpExtension.clearFailure(dir)
        assertNull(PiJetbrainsMcpExtension.readFailure(dir))
    }

    @Test
    fun `no recorded failure means no failure to report`() {
        assertNull(PiJetbrainsMcpExtension.readFailure(tempDir()))
    }

    // -- #9: the port changed under a running session ---------------------

    @Test
    fun `a changed port is reported so the user restarts pi`() {
        assertEquals(
            "settings.jetbrainsMcp.portChanged",
            JetBrainsMcpServer.portChangedHintKey(
                registeredUrl = "http://127.0.0.1:64342/stream",
                liveUrl = "http://127.0.0.1:65123/stream",
            ),
        )
    }

    @Test
    fun `an unchanged port is not a port change`() {
        assertNull(
            JetBrainsMcpServer.portChangedHintKey(
                registeredUrl = "http://127.0.0.1:64342/stream",
                liveUrl = "http://127.0.0.1:64342/stream",
            ),
        )
    }

    @Test
    fun `nothing registered yet is not a port change`() {
        // No registration: there is no old port to have gone stale.
        assertNull(JetBrainsMcpServer.portChangedHintKey(registeredUrl = "", liveUrl = "http://127.0.0.1:64342/stream"))
        assertNull(JetBrainsMcpServer.portChangedHintKey(registeredUrl = null, liveUrl = "http://127.0.0.1:64342/stream"))
    }

    @Test
    fun `no live endpoint is not a port change`() {
        // The IDE has not published an endpoint: there is no new port either.
        assertNull(JetBrainsMcpServer.portChangedHintKey(registeredUrl = "http://127.0.0.1:64342/stream", liveUrl = ""))
        assertNull(JetBrainsMcpServer.portChangedHintKey(registeredUrl = "http://127.0.0.1:64342/stream", liveUrl = null))
    }

    // -- #12: orphan temp file cleanup -------------------------------------

    @Test
    fun `the pid is read out of a session file name`() {
        assertEquals(4242L, JetBrainsMcpServer.sessionFilePid("pi-jetbrains-mcp-IU-4242.json"))
        assertEquals(4242L, JetBrainsMcpServer.sessionFilePid("pi-jetbrains-mcp-IU-4242.marker.json"))
        // A product code with a dash must not confuse the pid.
        assertEquals(7L, JetBrainsMcpServer.sessionFilePid("pi-jetbrains-mcp-my-ide-7.json"))
    }

    @Test
    fun `a file that is not ours has no pid`() {
        assertNull(JetBrainsMcpServer.sessionFilePid("some-other-file.json"))
        assertNull(JetBrainsMcpServer.sessionFilePid("pi-jetbrains-mcp-IU.json"))
        assertNull(JetBrainsMcpServer.sessionFilePid("pi-jetbrains-mcp-IU-notapid.json"))
    }

    @Test
    fun `the pid is read out of a discovery record name`() {
        assertEquals(31808L, JetBrainsMcpServer.discoveryFilePid("31808-ide-instance.json"))
        assertNull(JetBrainsMcpServer.discoveryFilePid("31808.json"))
    }

    @Test
    fun `files of a dead process are swept`() {
        val temp = tempDir()
        val discovery = tempDir()
        val deadSession = File(temp, "pi-jetbrains-mcp-IU-4242.json").apply { writeText("{}") }
        val deadMarker = File(temp, "pi-jetbrains-mcp-IU-4242.marker.json").apply { writeText("{}") }
        val deadDiscovery = File(discovery, "4242-ide-instance.json").apply { writeText("{}") }

        val removed = JetBrainsMcpServer.sweepOrphanFiles(
            tempDir = temp,
            discoveryDir = discovery,
            currentPid = 999L,
            isAlive = { false },
        )

        assertEquals(3, removed.size)
        assertFalse(deadSession.exists())
        assertFalse(deadMarker.exists())
        assertFalse(deadDiscovery.exists())
    }

    @Test
    fun `files of a live process are kept`() {
        val temp = tempDir()
        val discovery = tempDir()
        val liveSession = File(temp, "pi-jetbrains-mcp-IU-4242.json").apply { writeText("{}") }
        val liveDiscovery = File(discovery, "4242-ide-instance.json").apply { writeText("{}") }

        val removed = JetBrainsMcpServer.sweepOrphanFiles(
            tempDir = temp,
            discoveryDir = discovery,
            currentPid = 999L,
            isAlive = { true },
        )

        assertTrue(removed.isEmpty())
        assertTrue(liveSession.exists())
        assertTrue(liveDiscovery.exists())
    }

    @Test
    fun `the current process's own files are never swept`() {
        val temp = tempDir()
        val ownSession = File(temp, "pi-jetbrains-mcp-IU-999.json").apply { writeText("{}") }
        val ownMarker = File(temp, "pi-jetbrains-mcp-IU-999.marker.json").apply { writeText("{}") }

        // Even a liveness check that wrongly says "dead" must not delete the
        // current process's own files.
        val removed = JetBrainsMcpServer.sweepOrphanFiles(
            tempDir = temp,
            discoveryDir = tempDir(),
            currentPid = 999L,
            isAlive = { false },
        )

        assertTrue(removed.isEmpty())
        assertTrue(ownSession.exists())
        assertTrue(ownMarker.exists())
    }

    @Test
    fun `files that are not ours are left alone`() {
        val temp = tempDir()
        val foreign = File(temp, "someone-elses-file.json").apply { writeText("{}") }

        val removed = JetBrainsMcpServer.sweepOrphanFiles(
            tempDir = temp,
            discoveryDir = tempDir(),
            currentPid = 999L,
            isAlive = { false },
        )

        assertTrue(removed.isEmpty())
        assertTrue(foreign.exists())
    }

    // -- #5: the old default names are ordinary typed names ---------------

    @Test
    fun `the old default name is kept as the user typed it`() {
        assertEquals("jetbrains-mcp", JetBrainsMcpServer.resolveServerName("jetbrains-mcp"))
    }

    @Test
    fun `the old default name with the product code is kept as the user typed it`() {
        assertEquals(
            "jetbrains-mcp-iu",
            JetBrainsMcpServer.resolveServerName("jetbrains-mcp-iu", "IU"),
        )
    }

    @Test
    fun `a blank name still falls back to the default`() {
        assertEquals("jetbrains", JetBrainsMcpServer.resolveServerName(null))
        assertEquals("jetbrains", JetBrainsMcpServer.resolveServerName(""))
        assertEquals("jetbrains", JetBrainsMcpServer.resolveServerName("   "))
    }

    @Test
    fun `an ordinary typed name is kept untouched`() {
        assertEquals("my-ide-tools", JetBrainsMcpServer.resolveServerName("my-ide-tools"))
        // Another product's old default is the user's too.
        assertEquals("jetbrains-mcp-ws", JetBrainsMcpServer.resolveServerName("jetbrains-mcp-ws", "IU"))
    }
}
