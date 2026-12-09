package dev.pi.agent.manage

import dev.pi.agent.settings.PiAgentSettingsJetBrainsMcp
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The JetBrains-side MCP server registration.
 *
 * Four things are pinned here: that the IDE's "server is on" flag is read
 * from the IDE's own settings file, that the port is NEVER guessed when the
 * file does not carry one (the IDE does not persist its port on 2026.2.3),
 * that a typed port wins over anything else, and that the exposure defaults
 * to deferred.
 */
class JetBrainsMcpServerTest {

    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File =
        Files.createTempDirectory("pi-jetbrains-mcp-test").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    /** Writes an mcpServer.xml the way the IDE writes one. */
    private fun writeIdeConfig(root: File, xml: String) {
        File(root, "options").mkdirs()
        File(root, "options/mcpServer.xml").writeText(xml)
    }

    @Test
    fun `the IDE's enabled flag is read out of its settings file`() {
        val root = tempDir()
        writeIdeConfig(
            root,
            """
            <application>
              <component name="McpServerSettings">
                <option name="enableMcpServer" value="true" />
              </component>
            </application>
            """.trimIndent(),
        )

        val state = JetBrainsMcpServer.readIdeState(listOf(root))

        assertTrue(state.enabled)
        // 2026.2.3 does not persist the port, so there is no endpoint yet.
        assertNull(state.port)
        assertNull(state.endpoint)
    }

    @Test
    fun `an IDE with the server off is reported as off`() {
        val root = tempDir()
        writeIdeConfig(
            root,
            """
            <application>
              <component name="McpServerSettings">
                <option name="enableMcpServer" value="false" />
              </component>
            </application>
            """.trimIndent(),
        )

        val state = JetBrainsMcpServer.readIdeState(listOf(root))

        assertFalse(state.enabled)
        assertNull(state.endpoint)
    }

    @Test
    fun `a config file without the flag counts as off`() {
        val root = tempDir()
        writeIdeConfig(root, "<application/>")

        assertFalse(JetBrainsMcpServer.readIdeState(listOf(root)).enabled)
    }

    @Test
    fun `a config root without the file yields no state`() {
        val state = JetBrainsMcpServer.readIdeState(listOf(tempDir()))

        assertFalse(state.enabled)
        assertNull(state.endpoint)
    }

    @Test
    fun `a port written in the settings file is used`() {
        val root = tempDir()
        writeIdeConfig(
            root,
            """
            <application>
              <component name="McpServerSettings">
                <option name="enableMcpServer" value="true" />
                <option name="mcpServerPort" value="64352" />
              </component>
            </application>
            """.trimIndent(),
        )

        val endpoint = JetBrainsMcpServer.detectEndpoint(listOf(root))

        assertEquals(64352, endpoint!!.port)
        assertEquals("http://127.0.0.1:64352/stream", endpoint.url)
        assertTrue(endpoint.detected)
    }

    @Test
    fun `the port is never guessed when the config file is absent`() {
        // No fallback to 64342: a wrong port would silently point at
        // nothing (or at another IDE's server).
        assertNull(JetBrainsMcpServer.detectEndpoint(listOf(tempDir())))
    }

    @Test
    fun `a typed port wins over the detected one`() {
        val detected = JetBrainsMcpServer.Endpoint(
            url = "http://127.0.0.1:64342/stream",
            port = 64342,
            path = "/stream",
        )

        val endpoint = PiAgentSettingsJetBrainsMcp.resolveEndpoint(detected, 70000)

        assertEquals(70000, endpoint!!.port)
        assertEquals("http://127.0.0.1:70000/stream", endpoint.url)
        assertFalse(endpoint.detected)
    }

    @Test
    fun `without a typed port the detected one is used`() {
        val detected = JetBrainsMcpServer.Endpoint(
            url = "http://127.0.0.1:64342/stream",
            port = 64342,
            path = "/stream",
        )

        assertEquals(64342, PiAgentSettingsJetBrainsMcp.resolveEndpoint(detected, null)!!.port)
        // A zero port is not a port.
        assertEquals(64342, PiAgentSettingsJetBrainsMcp.resolveEndpoint(detected, 0)!!.port)
    }

    @Test
    fun `with neither a detected nor a typed port there is no endpoint`() {
        assertNull(PiAgentSettingsJetBrainsMcp.resolveEndpoint(null, null))
    }

    @Test
    fun `the payload registers the endpoint as a url server`() {
        val params = PiAgentSettingsJetBrainsMcp.buildParams(
            "",
            "http://127.0.0.1:64342/stream",
        )

        assertEquals(JetBrainsMcpServer.SERVER_NAME, params["name"]!!.jsonPrimitive.content)
        assertEquals("http://127.0.0.1:64342/stream", params["url"]!!.jsonPrimitive.content)
        // The default is deferred: the IDE's tool declarations must not
        // ride along in every system prompt unless the user asks for it.
        assertEquals("deferred", params["exposure"]!!.jsonPrimitive.content)
    }

    @Test
    fun `the exposure the user picks is what gets written`() {
        val params = PiAgentSettingsJetBrainsMcp.buildParams(
            "jetbrains-mcp",
            "http://127.0.0.1:64342/stream",
            "direct",
        )

        assertEquals("direct", params["exposure"]!!.jsonPrimitive.content)
    }

    @Test
    fun `a blank name falls back to the default server name`() {
        val params = PiAgentSettingsJetBrainsMcp.buildParams("  ", "http://x/stream")

        assertEquals(JetBrainsMcpServer.SERVER_NAME, params["name"]!!.jsonPrimitive.content)
    }

    @Test
    fun `the endpoint writes into pi's mcp json as a url server`() {
        val agent = tempDir()
        val entry = JetBrainsMcpServer.Endpoint(
            url = "http://127.0.0.1:64342/stream",
            port = 64342,
            path = "/stream",
        ).asServerEntry()

        val written = PiMcpConfig.addServer(
            entry,
            PiMcpConfig.SCOPE_GLOBAL,
            null,
            agent,
        )

        assertTrue(written.ok, written.error)
        val root = kotlinx.serialization.json.Json.parseToJsonElement(
            File(agent, "mcp.json").readText(),
        ).jsonObject
        val servers = root["mcpServers"]!!.jsonObject
        val server = servers["jetbrains-mcp"]!!.jsonObject
        assertEquals("http://127.0.0.1:64342/stream", server["url"]!!.jsonPrimitive.content)
        assertEquals("deferred", server["exposure"]!!.jsonPrimitive.content)
        assertTrue(JetBrainsMcpServer.isConfigured(agent))
    }
}