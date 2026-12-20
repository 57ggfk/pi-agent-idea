package dev.pi.agent.manage

import dev.pi.agent.settings.PiAgentSettings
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
 * Automatic registration of this IDE's MCP server (2026-12-14).
 *
 * The user no longer ticks a box: registration happens when the master switch
 * is on AND this IDE has an endpoint. These cases pin the three things that
 * decide it:
 *
 *  - a first install (nothing stored) auto-registers, because the default is on;
 *  - a master switch turned off removes the session config, so a running pi
 *    session unregisters and no later start registers;
 *  - an endpoint that is not known YET never destroys a live registration —
 *    it comes back by itself once the port is published.
 */
class JetBrainsMcpAutoRegisterTest {

    /**
     * The product code the implementation names this process's files after.
     * Read from the same source the code under test uses: a hard-coded "IU"
     * would look for a file the implementation never wrote.
     */
    private val code = JetBrainsMcpServer.ideCodeOrUnknown()

    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File =
        Files.createTempDirectory("pi-jetbrains-mcp-auto").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    private fun writeInstance(dir: File, pid: Int, mcpUrl: String?) {
        dir.mkdirs()
        val props = if (mcpUrl != null) """{"mcpServerUrl":"$mcpUrl"}""" else "{}"
        File(dir, "$pid-ide-instance.json").writeText("""{"pid":$pid,"properties":$props}""")
    }

    // -- the master switch's default -----------------------------------------

    @Test
    fun `a first install with nothing stored has the master switch on`() {
        // The whole point of auto registration: an install that never touched
        // the switch must still register, or the user sees no change at all.
        assertTrue(PiAgentSettings.jetbrainsMcpEnabledFrom(null))
        assertTrue(PiAgentSettings.JETBRAINS_MCP_DEFAULT)
    }

    @Test
    fun `an explicit choice is honoured in both directions`() {
        assertFalse(PiAgentSettings.jetbrainsMcpEnabledFrom("false"))
        assertTrue(PiAgentSettings.jetbrainsMcpEnabledFrom("true"))
        // A stored value that is not a boolean is not a choice: fall back to
        // the default rather than silently reading as "off".
        assertTrue(PiAgentSettings.jetbrainsMcpEnabledFrom(""))
        assertTrue(PiAgentSettings.jetbrainsMcpEnabledFrom("maybe"))
    }

    // -- registering ---------------------------------------------------------

    @Test
    fun `with the master switch on and a port known the session config is written`() {
        val discovery = tempDir()
        writeInstance(discovery, 4242, "http://127.0.0.1:64342/stream")
        val configDir = tempDir()
        val temp = tempDir()

        val (written, endpoint) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = true,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discovery,
            pid = 4242,
            tempDir = temp,
        )

        assertTrue(written)
        assertEquals(64342, endpoint!!.port)
        val config = JetBrainsMcpServer.sessionConfigFile(code, 4242, temp)
        assertTrue(config.isFile)
        assertEquals(
            "http://127.0.0.1:64342/stream",
            JetBrainsMcpServer.readSessionConfig(config)!!.url,
        )
    }

    @Test
    fun `an unchanged config is not rewritten on a timer tick`() {
        val discovery = tempDir()
        writeInstance(discovery, 4242, "http://127.0.0.1:64342/stream")
        val configDir = tempDir()
        val temp = tempDir()

        JetBrainsMcpServer.refreshSessionConfig(
            enabled = true, serverName = "jetbrains", exposure = "deferred",
            configDir = configDir, discoveryDir = discovery, pid = 4242, tempDir = temp,
        )
        val config = JetBrainsMcpServer.sessionConfigFile(code, 4242, temp)
        // A deterministic timestamp: a rewrite would move it, an untouched
        // file keeps it.
        config.setLastModified(1_000_000_000_000L)

        val (written, endpoint) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = true, serverName = "jetbrains", exposure = "deferred",
            configDir = configDir, discoveryDir = discovery, pid = 4242, tempDir = temp,
        )

        assertTrue(written)
        assertNotNull(endpoint)
        assertEquals(1_000_000_000_000L, config.lastModified())
    }

    // -- the master switch turned off ----------------------------------------

    @Test
    fun `turning the master switch off removes the session config and the marker`() {
        val discovery = tempDir()
        writeInstance(discovery, 4242, "http://127.0.0.1:64342/stream")
        val configDir = tempDir()
        val temp = tempDir()
        JetBrainsMcpServer.refreshSessionConfig(
            enabled = true, serverName = "jetbrains", exposure = "deferred",
            configDir = configDir, discoveryDir = discovery, pid = 4242, tempDir = temp,
        )
        val config = JetBrainsMcpServer.sessionConfigFile(code, 4242, temp)
        val marker = JetBrainsMcpServer.sessionMarkerFile(code, 4242, temp)
        marker.writeText("""{"ok":true,"serverName":"jetbrains","url":"http://127.0.0.1:64342/stream","exposure":"deferred","message":""}""")
        assertTrue(config.isFile)

        val (written, endpoint) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = false, serverName = "jetbrains", exposure = "deferred",
            configDir = configDir, discoveryDir = discovery, pid = 4242, tempDir = temp,
        )

        assertFalse(written)
        assertNull(endpoint)
        // The running pi session polls this file: gone means unregister.
        assertFalse(config.isFile)
        assertFalse(marker.isFile)
    }

    @Test
    fun `the master switch stays off even when the port is known`() {
        val discovery = tempDir()
        writeInstance(discovery, 4242, "http://127.0.0.1:64342/stream")
        val temp = tempDir()

        val (written, endpoint) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = false, serverName = "jetbrains", exposure = "deferred",
            configDir = tempDir(), discoveryDir = discovery, pid = 4242, tempDir = temp,
        )

        assertFalse(written)
        assertNull(endpoint)
        assertFalse(JetBrainsMcpServer.sessionConfigFile(code, 4242, temp).isFile)
    }

    // -- an endpoint that is not known yet -----------------------------------

    @Test
    fun `no port yet does not destroy a live registration`() {
        val temp = tempDir()
        val config = JetBrainsMcpServer.sessionConfigFile(code, 4242, temp)
        val marker = JetBrainsMcpServer.sessionMarkerFile(code, 4242, temp)
        config.writeText("""{"serverName":"jetbrains","url":"http://127.0.0.1:64342/stream","exposure":"deferred"}""")
        marker.writeText("""{"ok":true,"serverName":"jetbrains","url":"http://127.0.0.1:64342/stream","exposure":"deferred","message":""}""")
        // The IDE's MCP server blinks: no discovery record carries a port.
        val discovery = tempDir()

        val (written, endpoint) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = true, serverName = "jetbrains", exposure = "deferred",
            configDir = tempDir(), discoveryDir = discovery, pid = 4242, tempDir = temp,
        )

        assertFalse(written)
        assertNull(endpoint)
        // #5/#6 semantics at runtime: off marks the row unavailable, the
        // registration survives, and it comes back with no re-registration.
        assertTrue(config.isFile)
        assertTrue(marker.isFile)
    }

    @Test
    fun `a port that appears later is registered without a restart`() {
        val discovery = tempDir()
        val configDir = tempDir()
        val temp = tempDir()
        val config = JetBrainsMcpServer.sessionConfigFile(code, 4242, temp)

        // pi already started, the IDE had no port yet: nothing written.
        val (before, none) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = true, serverName = "jetbrains", exposure = "deferred",
            configDir = configDir, discoveryDir = discovery, pid = 4242, tempDir = temp,
        )
        assertFalse(before)
        assertNull(none)
        assertFalse(config.isFile)

        // The IDE publishes the port on the next tick: the session config
        // appears and the running session's extension registers it.
        writeInstance(discovery, 4242, "http://127.0.0.1:64542/stream")
        val (after, endpoint) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = true, serverName = "jetbrains", exposure = "deferred",
            configDir = configDir, discoveryDir = discovery, pid = 4242, tempDir = temp,
        )

        assertTrue(after)
        assertEquals(64542, endpoint!!.port)
        assertEquals(
            "http://127.0.0.1:64542/stream",
            JetBrainsMcpServer.readSessionConfig(config)!!.url,
        )
    }

    // -- what the panel shows ------------------------------------------------

    @Test
    fun `the session row says it was registered automatically`() {
        val dir = tempDir()
        val config = File(dir, "config.json")
        val marker = File(dir, "marker.json")
        config.writeText("""{"serverName":"jetbrains","url":"http://127.0.0.1:64342/stream","exposure":"deferred"}""")
        marker.writeText("""{"ok":true,"serverName":"jetbrains","url":"http://127.0.0.1:64342/stream","exposure":"deferred","message":""}""")

        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            configFile = config,
            markerFile = marker,
        )!!

        assertTrue(entry["auto"]!!.jsonPrimitive.content.toBooleanStrictOrNull()!!)
        // The row stays read-only: the lifecycle belongs to the master switch.
        assertTrue(entry["readonly"]!!.jsonPrimitive.content.toBooleanStrictOrNull()!!)
    }

    @Test
    fun `a row that is not live is not announced as automatically connected`() {
        val dir = tempDir()
        val config = File(dir, "config.json")
        config.writeText("""{"serverName":"jetbrains","url":"http://127.0.0.1:64342/stream","exposure":"deferred"}""")

        // No marker: no pi session has reported yet.
        val pending = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            configFile = config,
            markerFile = File(dir, "marker.json"),
        )!!
        assertFalse(pending["auto"]!!.jsonPrimitive.content.toBooleanStrictOrNull()!!)
        assertEquals("pending", pending["state"]!!.jsonPrimitive.content)
    }

    @Test
    fun `no port yet carries the hint that says why`() {
        val dir = tempDir()

        val off = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            configFile = File(dir, "config.json"),
            markerFile = File(dir, "marker.json"),
            mcpAvailable = false,
            hintKey = JetBrainsMcpServer.hintKey(enabled = false, endpoint = null),
        )!!
        assertEquals("settings.jetbrainsMcp.notDetected", off["hint"]!!.jsonPrimitive.content)

        val portUnknown = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            configFile = File(dir, "config.json"),
            markerFile = File(dir, "marker.json"),
            mcpAvailable = true,
            hintKey = JetBrainsMcpServer.hintKey(enabled = true, endpoint = null),
        )!!
        assertEquals(
            "settings.jetbrainsMcp.enabledPortUnknown",
            portUnknown["hint"]!!.jsonPrimitive.content,
        )

        // A known endpoint needs no hint: nothing is missing.
        val live = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            configFile = File(dir, "config.json"),
            markerFile = File(dir, "marker.json"),
            endpointUrl = "http://127.0.0.1:64342/stream",
            hintKey = JetBrainsMcpServer.hintKey(enabled = true, endpoint = "http://127.0.0.1:64342/stream"),
        )!!
        assertNull(live["hint"])
    }
}
