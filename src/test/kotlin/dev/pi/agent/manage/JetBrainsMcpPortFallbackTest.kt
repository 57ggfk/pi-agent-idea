package dev.pi.agent.manage

import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Issue #49: manual port fallback + verified local probe parsers + session
 * card manual switch gates (cannot enable when the IDE's own MCP server is off).
 */
class JetBrainsMcpPortFallbackTest {

    @field:TempDir
    lateinit var root: File

    @Test
    fun `manualPortFromText accepts only whole ports from 1 to 65535`() {
        assertEquals(64542, JetBrainsMcpServer.manualPortFromText("64542"))
        assertEquals(64542, JetBrainsMcpServer.manualPortFromText(" 64542 "))
        assertEquals(1, JetBrainsMcpServer.manualPortFromText("1"))
        assertEquals(65535, JetBrainsMcpServer.manualPortFromText("65535"))
        assertNull(JetBrainsMcpServer.manualPortFromText(null))
        assertNull(JetBrainsMcpServer.manualPortFromText(""))
        assertNull(JetBrainsMcpServer.manualPortFromText("   "))
        assertNull(JetBrainsMcpServer.manualPortFromText("0"))
        assertNull(JetBrainsMcpServer.manualPortFromText("65536"))
        assertNull(JetBrainsMcpServer.manualPortFromText("64542a"))
        assertNull(JetBrainsMcpServer.manualPortFromText("-1"))
    }

    @Test
    fun `effectiveEndpoint prefers a manual port and otherwise uses auto-detection`() {
        val auto = JetBrainsMcpServer.Endpoint(
            url = "http://127.0.0.1:64342/stream",
            port = 64342,
            path = "/stream",
            source = JetBrainsMcpServer.SOURCE_RUNNING,
        )
        val state = JetBrainsMcpServer.IdeState(enabled = true, endpoint = auto)

        assertEquals(64342, JetBrainsMcpServer.effectiveEndpoint(state, null)?.port)
        val manual = JetBrainsMcpServer.effectiveEndpoint(state, 64542)!!
        assertEquals(64542, manual.port)
        assertEquals("http://127.0.0.1:64542/stream", manual.url)
        assertEquals(JetBrainsMcpServer.SOURCE_MANUAL, manual.source)
    }

    @Test
    fun `the WebStorm case writes session config with a manual port when discovery lacks mcpServerUrl`() {
        val configDir = File(root, "config").apply { mkdirs() }
        File(configDir, "options").mkdirs()
        File(configDir, "options/mcpServer.xml").writeText(
            """<application><component name="McpServerSettings"><option name="enableMcpServer" value="true" /></component></application>""",
        )
        // WebStorm wrote discovery before Ktor bound 64542 — no mcpServerUrl key.
        val discoveryDir = File(root, "discovery").apply { mkdirs() }
        File(discoveryDir, "4242-ide-instance.json").writeText(
            """{"pid":4242,"url":"http://127.0.0.1:63342","properties":{"openProjectPaths":["C:/p"]}}""",
        )
        val tempDir = File(root, "tmp").apply { mkdirs() }

        val before = JetBrainsMcpServer.currentIdeEndpoint(configDir, discoveryDir, 4242)
        assertTrue(before.enabled, "mcpServer.xml says enabled=true")
        assertNull(before.endpoint, "neither XML nor discovery carries a port")

        // Without a manual port and without probe cache nothing is registered.
        val (noneWritten, none) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = true,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discoveryDir,
            pid = 4242,
            tempDir = tempDir,
            ideCode = "WS",
        )
        assertFalse(noneWritten)
        assertNull(none)

        // With the manual fallback port the session config is written.
        val (written, used) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = true,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discoveryDir,
            pid = 4242,
            tempDir = tempDir,
            ideCode = "WS",
            manualPort = 64542,
        )
        assertTrue(written)
        assertEquals("http://127.0.0.1:64542/stream", used!!.url)
        val saved = JetBrainsMcpServer.readSessionConfig(
            JetBrainsMcpServer.sessionConfigFile("WS", 4242, tempDir),
        )!!
        assertEquals("http://127.0.0.1:64542/stream", saved.url)
    }

    @Test
    fun `mcpServer xml explicitly off blocks stale probe cache from making it enabled`() {
        val configDir = File(root, "offconfig").apply { mkdirs() }
        File(configDir, "options").mkdirs()
        File(configDir, "options/mcpServer.xml").writeText(
            """<application><component name="McpServerSettings"><option name="enableMcpServer" value="false" /></component></application>""",
        )
        val state = JetBrainsMcpServer.currentIdeEndpoint(configDir, File(root, "emptydisc"), 999999)
        assertFalse(state.enabled)
        assertNull(state.endpoint)
    }

    @Test
    fun `parseNetstatListenPorts keeps only LISTENING lines of this pid`() {
        val sample = """
          Active Connections
            Proto  Local Address          Foreign Address        State           PID
            TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       500
            TCP    127.0.0.1:63342        0.0.0.0:0              LISTENING       12900
            TCP    127.0.0.1:64542        0.0.0.0:0              LISTENING       12900
            TCP    127.0.0.1:64542        127.0.0.1:50001         TIME_WAIT       12900
            TCP    [::1]:64643            [::]:0                 LISTENING       12900
            TCP    127.0.0.1:5040         0.0.0.0:0              LISTENING       777
        """.trimIndent()
        assertEquals(listOf(63342, 64542, 64643), JetBrainsMcpServer.parseNetstatListenPorts(sample, 12900))
    }

    @Test
    fun `parseLsofListenPorts parses lsof field output`() {
        val sample = """
          p12900
          n*:64542
          n127.0.0.1:63342
        """.trimIndent()
        assertEquals(listOf(63342, 64542), JetBrainsMcpServer.parseLsofListenPorts(sample))
    }

    @Test
    fun `isMcpInitializeResponse accepts only a real MCP server handshake`() {
        val ok = """{"id":1,"result":{"protocolVersion":"2024-11-05","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"WebStorm MCP Server","version":"2026.2.3"}},"jsonrpc":"2.0"}"""
        assertTrue(JetBrainsMcpServer.isMcpInitializeResponse(ok))
        assertFalse(JetBrainsMcpServer.isMcpInitializeResponse("<html>404 Not Found</html>"))
        assertFalse(JetBrainsMcpServer.isMcpInitializeResponse("""{"result":{"serverInfo":{"name":"Other Service"}}}"""))
        assertFalse(JetBrainsMcpServer.isMcpInitializeResponse("""{"jsonrpc":"2.0","id":1,"error":{"code":-32601}}"""))
    }

    @Test
    fun `sessionToggleRefusalKey blocks enabling while IDE MCP server is off, never blocks turning off`() {
        assertEquals(
            "settings.jetbrainsMcp.notDetected",
            PiManage.sessionToggleRefusalKey(enabled = true, capable = true, ideServerOn = false),
        )
        assertNull(PiManage.sessionToggleRefusalKey(enabled = true, capable = true, ideServerOn = true))
        assertNull(PiManage.sessionToggleRefusalKey(enabled = false, capable = true, ideServerOn = false))
        assertEquals(
            "settings.jetbrainsMcp.unsupported",
            PiManage.sessionToggleRefusalKey(enabled = true, capable = false, ideServerOn = true),
        )
    }

    @Test
    fun `mcpSetSessionEnabled does not touch settings or sync when refused`() {
        var applied: Boolean? = null
        var synced = 0
        val result = PiManage.mcpSetSessionEnabled(
            enabled = true,
            capable = true,
            liveState = JetBrainsMcpServer.IdeState(enabled = false, endpoint = null),
            applyMasterSwitch = { applied = it },
            syncNow = { synced++ },
        )
        assertFalse(result["ok"]!!.jsonPrimitive.content.toBooleanStrictOrNull()!!)
        assertNull(applied)
        assertEquals(0, synced)
        assertTrue((result["error"]!!.jsonPrimitive.content).isNotBlank())
    }

    @Test
    fun `mcpSetSessionEnabled applies the master switch and syncs immediately when allowed`() {
        var applied: Boolean? = null
        var synced = 0
        val result = PiManage.mcpSetSessionEnabled(
            enabled = false,
            capable = true,
            liveState = JetBrainsMcpServer.IdeState(enabled = false, endpoint = null),
            applyMasterSwitch = { applied = it },
            syncNow = { synced++ },
            storedName = null,
        )
        assertTrue(result["ok"]!!.jsonPrimitive.content.toBooleanStrictOrNull()!!)
        assertEquals(false, applied)
        assertEquals(1, synced)
        assertEquals("jetbrains", result["name"]!!.jsonPrimitive.content)
    }

    @Test
    fun `IDEA off xml omits enableMcpServer but keeps port and stale discovery url never counts as on`() {
        val configDir = File(root, "ideaoff").apply { mkdirs() }
        File(configDir, "options").mkdirs()
        // Captured verbatim shape from IntelliJIdea2026.2 after turning MCP off:
        // enableMcpServer omitted (default false), last port kept in XML.
        File(configDir, "options/mcpServer.xml").writeText(
            """
            <application>
              <component name="McpServerSettings">
                <option name="enableBraveMode" value="true" />
                <option name="mcpServerPort" value="64610" />
              </component>
            </application>
            """.trimIndent(),
        )
        val discoveryDir = File(root, "ideaoffdisc").apply { mkdirs() }
        File(discoveryDir, "4242-ide-instance.json").writeText(
            """{"pid":4242,"properties":{"mcpServerUrl":"http://127.0.0.1:64610/stream"}}""",
        )
        val tempDir = File(root, "ideaofftmp").apply { mkdirs() }

        val state = JetBrainsMcpServer.currentIdeEndpoint(configDir, discoveryDir, 4242)
        assertFalse(state.enabled, "enableMcpServer absent means OFF (default false)")
        assertNull(state.endpoint, "endpoint must be null when IDE MCP server is off")
        assertEquals(64610, state.lastKnownPort, "last port still available for prefill")

        // Manual port must not bypass the IDE's off switch either.
        val (written, used) = JetBrainsMcpServer.refreshSessionConfig(
            enabled = true,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discoveryDir,
            pid = 4242,
            tempDir = tempDir,
            ideCode = "IU",
            manualPort = 64610,
        )
        assertFalse(written)
        assertNull(used)

        // Even when the card entry is built with a manual endpointUrl, hint must explain why.
        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            mcpAvailable = false,
            endpointUrl = "http://127.0.0.1:64610/stream",
            hintKey = null,
        )!!
        assertEquals("unavailable", entry["state"]!!.jsonPrimitive.content)
        assertEquals("false", entry["ideAvailable"]!!.jsonPrimitive.content)
        assertEquals("settings.jetbrainsMcp.notDetected", entry["hint"]!!.jsonPrimitive.content)
    }

    @Test
    fun `isEnabled accepts attribute order variants and rejects brave-mode-only xml`() {
        assertTrue(JetBrainsMcpServer.isEnabled("""<option value="true" name="enableMcpServer"/>"""))
        assertFalse(JetBrainsMcpServer.isEnabled("""<option name="enableBraveMode" value="true" />"""))
    }

    @Test
    fun `live in-memory enableMcpServer beats stale XML and stale discovery URL`() {
        val running = JetBrainsMcpServer.endpointFromUrl("http://127.0.0.1:64542/stream")!!
        // XML still says enableMcpServer=true and discovery still has mcpServerUrl,
        // but user just unchecked the floating MCP panel -> memory says false.
        val off = JetBrainsMcpServer.composeCurrentIdeState(
            xmlPresent = true, xmlEnabled = true,
            fromConfig = null, fromRunning = running, probed = null,
            liveEnabled = false, livePort = 64542,
        )
        assertFalse(off.enabled)
        assertNull(off.endpoint)
        assertEquals(64542, off.lastKnownPort)

        // User re-checked the floating panel -> memory says true even before XML is saved
        // (XML still omits enableMcpServer, port 64542 default omitted from XML too).
        val on = JetBrainsMcpServer.composeCurrentIdeState(
            xmlPresent = true, xmlEnabled = false,
            fromConfig = null, fromRunning = null, probed = null,
            liveEnabled = true, livePort = 64542,
        )
        assertTrue(on.enabled)
        assertEquals(64542, on.endpoint?.port)
    }
}
