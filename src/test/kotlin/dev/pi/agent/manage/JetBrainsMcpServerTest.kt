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
 * Two things are pinned here: how the IDE's port is read out of the IDE's
 * own settings file (the only place it is written down), and the payload
 * that registers the endpoint with pi - notably the exposure, which is
 * `direct` so the model can call the IDE's tools itself.
 */
class JetBrainsMcpServerTest {

    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File =
        Files.createTempDirectory("pi-jetbrains-mcp-test").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    @Test
    fun `the port is read out of the IDE settings file`() {
        val root = tempDir()
        File(root, "options").mkdirs()
        File(root, "options/mcpServer.xml").writeText(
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
    fun `a config root without the file yields no endpoint`() {
        assertNull(JetBrainsMcpServer.detectEndpoint(listOf(tempDir())))
    }

    @Test
    fun `a file without the port option yields no endpoint`() {
        val root = tempDir()
        File(root, "options").mkdirs()
        File(root, "options/mcpServer.xml").writeText("<application/>")

        assertNull(JetBrainsMcpServer.detectEndpoint(listOf(root)))
    }

    @Test
    fun `the default endpoint is the streamable http route and says it is a guess`() {
        val endpoint = JetBrainsMcpServer.Endpoint(
            url = "http://127.0.0.1:64342/stream",
            port = 64342,
            path = "/stream",
            detected = false,
        )

        assertFalse(endpoint.detected)
        assertEquals("/stream", endpoint.path)
    }

    @Test
    fun `the payload registers the endpoint as a url server with direct exposure`() {
        val params = PiAgentSettingsJetBrainsMcp.buildParams(
            "",
            "http://127.0.0.1:64342/stream",
        )

        assertEquals(JetBrainsMcpServer.SERVER_NAME, params["name"]!!.jsonPrimitive.content)
        assertEquals("http://127.0.0.1:64342/stream", params["url"]!!.jsonPrimitive.content)
        assertEquals("direct", params["exposure"]!!.jsonPrimitive.content)
    }

    @Test
    fun `a blank name falls back to the default server name`() {
        val params = PiAgentSettingsJetBrainsMcp.buildParams("  ", "http://x/stream")

        assertEquals(JetBrainsMcpServer.SERVER_NAME, params["name"]!!.jsonPrimitive.content)
    }

    @Test
    fun `the exposure checkbox maps to direct and deferred`() {
        assertEquals("direct", PiAgentSettingsJetBrainsMcp.exposureFor(true))
        assertEquals("deferred", PiAgentSettingsJetBrainsMcp.exposureFor(false))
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
        assertEquals("direct", server["exposure"]!!.jsonPrimitive.content)
        assertTrue(JetBrainsMcpServer.isConfigured(agent))
    }
}