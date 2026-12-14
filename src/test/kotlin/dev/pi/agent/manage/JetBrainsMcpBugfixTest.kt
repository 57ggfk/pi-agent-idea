package dev.pi.agent.manage

import kotlinx.serialization.json.jsonPrimitive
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
 * The JetBrains-MCP integration bug fixes shipped in 0.5.12:
 *  - #5/#6: turning the IDE's MCP server off marks the session row
 *    unavailable (reason "MCP is off") WITHOUT unregistering; turning it
 *    back on restores the row automatically.
 *  - #8: a pi restart that finds no endpoint must not leave a stale marker
 *    claiming "connected".
 *  - #11: the settings hint must branch on the IDE's enable flag.
 *  - #15/#16: old IDEs without the MCP Server capability must not build the
 *    block or attempt a registration.
 *
 * Cases #4 (re-detect on settings activation) is covered by the pure helper
 * [JetBrainsMcpServer.isMcpCapable] plus the settings-page wiring; the
 * "detected" value is now re-read on each refresh.
 */
class JetBrainsMcpBugfixTest {
    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File = Files.createTempDirectory("pi-jetbrains-mcp-bugfix").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    private fun writeInstance(dir: File, pid: Int, mcpUrl: String?) {
        dir.mkdirs()
        val props = if (mcpUrl != null) """{"mcpServerUrl":"$mcpUrl"}""" else "{}"
        File(dir, "$pid-ide-instance.json").writeText("""{"pid":$pid,"properties":$props}""")
    }

    private fun writeConfigFile(root: File, enabled: Boolean) {
        File(root, "options").mkdirs()
        File(root, "options/mcpServer.xml").writeText(
            """<application><component name="McpServerSettings"><option name="enableMcpServer" value="$enabled" /></component></application>""",
        )
    }

    private fun writeMarker(file: File, ok: Boolean, url: String, message: String = "") {
        file.writeText("""{"ok":$ok,"serverName":"jetbrains","url":"$url","exposure":"deferred","message":"$message"}""")
    }

    private fun writeConfig(file: File, url: String) {
        file.writeText("""{"serverName":"jetbrains","url":"$url","exposure":"deferred"}""")
    }

    // -- #5/#6: MCP off -> unavailable (not unregistered) -> auto recovery --

    @Test
    fun `turning the IDE MCP server off marks the row unavailable but keeps the registration`() {
        val temp = tempDir()
        val config = File(temp, "config.json")
        val marker = File(temp, "marker.json")
        writeConfig(config, "http://127.0.0.1:64342/stream")
        writeMarker(marker, true, "http://127.0.0.1:64342/stream")

        // The IDE's own switch is off: no endpoint, config flag false.
        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            configFile = config,
            markerFile = marker,
            mcpAvailable = false,
        )!!

        assertEquals("unavailable", entry["state"]!!.jsonPrimitive.content)
        assertEquals(
            JetBrainsMcpServer.MCP_OFF_REASON,
            entry["error"]!!.jsonPrimitive.content,
        )
        // The registration itself is NOT touched: the files are still there.
        assertTrue(config.isFile)
        assertTrue(marker.isFile)
    }

    @Test
    fun `turning the IDE MCP server back on restores the row automatically`() {
        val temp = tempDir()
        val config = File(temp, "config.json")
        val marker = File(temp, "marker.json")
        writeConfig(config, "http://127.0.0.1:64342/stream")
        writeMarker(marker, true, "http://127.0.0.1:64342/stream")

        // No reload, no re-registration: availability is derived from the
        // current IDE state each time the row is built.
        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            configFile = config,
            markerFile = marker,
            mcpAvailable = true,
        )!!

        assertEquals("connected", entry["state"]!!.jsonPrimitive.content)
    }

    // -- #8: a restart that finds no endpoint must not leave a stale marker --

    @Test
    fun `syncing with no endpoint removes the stale marker too`() {
        val temp = tempDir()
        val configDir = tempDir()
        val discovery = tempDir()
        val code = JetBrainsMcpServer.ideCodeOrUnknown()
        val config = JetBrainsMcpServer.sessionConfigFile(code, 4242, temp)
        val marker = JetBrainsMcpServer.sessionMarkerFile(code, 4242, temp)
        writeConfig(config, "http://127.0.0.1:64342/stream")
        writeMarker(marker, true, "http://127.0.0.1:64342/stream")

        val (written, endpoint) = JetBrainsMcpServer.syncSessionConfig(
            enabled = true,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discovery,
            pid = 4242,
            tempDir = temp,
        )

        assertFalse(written)
        assertNull(endpoint)
        assertFalse(config.isFile)
        // The bug this fixes: only the config was deleted, the marker survived
        // and the manage row kept reporting "connected" on a dead session.
        assertFalse(marker.isFile)
    }

    // -- #11: the hint must branch on the IDE's enable flag --

    @Test
    fun `the hint text is chosen by the IDE enable flag`() {
        assertTrue(JetBrainsMcpServer.hintKey(enabled = true, endpoint = null) == "settings.jetbrainsMcp.enabledPortUnknown")
        assertTrue(JetBrainsMcpServer.hintKey(enabled = false, endpoint = null) == "settings.jetbrainsMcp.notDetected")
        assertNull(JetBrainsMcpServer.hintKey(enabled = true, endpoint = "http://127.0.0.1:64342/stream"))
    }

    // -- #15/#16: old IDE capability gate (no API dependency, 233-safe) --

    @Test
    fun `an IDE older than the MCP baseline is reported as not capable`() {
        assertFalse(JetBrainsMcpServer.isMcpCapable(null))
        assertFalse(JetBrainsMcpServer.isMcpCapable("2024.3.1"))
        assertFalse(JetBrainsMcpServer.isMcpCapable("251.1000"))
        assertTrue(JetBrainsMcpServer.isMcpCapable("252.1"))
        assertTrue(JetBrainsMcpServer.isMcpCapable("2026.2.3"))
        assertTrue(JetBrainsMcpServer.isMcpCapable("261.1"))
    }

    @Test
    fun `an MCP-capable IDE with no endpoint still reports not detected`() {
        // Capability only gates the section; it never guesses a port.
        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(tempDir()),
            discoveryDir = tempDir(),
        )
        assertNull(state.endpoint)
        assertFalse(state.enabled)
    }
}
