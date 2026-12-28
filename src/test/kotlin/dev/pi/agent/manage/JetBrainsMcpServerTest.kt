package dev.pi.agent.manage

import dev.pi.agent.settings.PiAgentSettingsJetBrainsMcp
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The JetBrains-side MCP server registration.
 *
 * The port has three possible sources and the plugin must find the right
 * one in each case:
 *
 *  - the IDE's own settings file (`options/mcpServer.xml`),
 *  - a running IDE's discovery record (`discovery/<pid>-ide-instance.json`,
 *    whose `properties.mcpServerUrl` carries the endpoint),
 *  - what the user typed, which always wins.
 *
 * Plus: the IDE's "server is on" flag, that a running IDE without the MCP
 * server is not mistaken for one with it, and that the exposure defaults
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

    /** Writes a discovery record the way a running IDE writes one. */
    private fun writeInstance(dir: File, pid: Int, mcpUrl: String?, openProject: String? = null) {
        dir.mkdirs()
        val props = buildJsonObject {
            if (openProject != null) {
                put(
                    "openProjectPaths",
                    buildJsonArray { add(JsonPrimitive(openProject)) },
                )
            }
            if (mcpUrl != null) put("mcpServerUrl", JsonPrimitive(mcpUrl))
        }.toString()
        val body = buildString {
            appendLine("{")
            appendLine("""  "pid" : $pid,""")
            appendLine("""  "paths" : { "config" : "C:/x" },""")
            appendLine("""  "properties" : $props""")
            appendLine("}")
        }
        File(dir, "$pid-ide-instance.json").writeText(body)
    }




    // -- source 1: the IDE's settings file -------------------------------

    @Test
    fun `a port in the settings file is used and says so`() {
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

        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(root),
            discoveryDir = File(root, "no-discovery"),
        )

        assertTrue(state.enabled)
        assertEquals(64352, state.endpoint!!.port)
        assertEquals("http://127.0.0.1:64352/stream", state.endpoint!!.url)
        assertEquals(JetBrainsMcpServer.SOURCE_CONFIG, state.endpoint!!.source)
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

        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(root),
            discoveryDir = File(root, "no-discovery"),
        )

        assertFalse(state.enabled)
        assertNull(state.endpoint)
    }

    @Test
    fun `a config file without the flag counts as off`() {
        val root = tempDir()
        writeIdeConfig(root, "<application/>")

        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(root),
            discoveryDir = File(root, "no-discovery"),
        )

        assertFalse(state.enabled)
    }

    // -- source 2: a running IDE's discovery record ----------------------

    @Test
    fun `the port comes from the running IDE's discovery record`() {
        val root = tempDir()
        val discovery = File(root, "discovery")
        writeInstance(discovery, 8264, "http://127.0.0.1:64342/stream")

        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(File(root, "no-config")),
            discoveryDir = discovery,
        )

        assertTrue(state.enabled)
        assertEquals(64342, state.endpoint!!.port)
        assertEquals("http://127.0.0.1:64342/stream", state.endpoint!!.url)
        assertEquals(JetBrainsMcpServer.SOURCE_RUNNING, state.endpoint!!.source)
    }

    @Test
    fun `an IDE without an MCP server is not mistaken for one with it`() {
        // PyCharm's record carries no mcpServerUrl: the MCP server is off
        // there, so it must not contribute a candidate.
        val root = tempDir()
        val discovery = File(root, "discovery")
        writeInstance(discovery, 7908, null, "C:/Users/Administrator/IdeaProjects/untitled")

        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(File(root, "no-config")),
            discoveryDir = discovery,
        )

        assertNull(state.endpoint)
        assertTrue(state.candidates.isEmpty())
    }

    @Test
    fun `the IDE that has the project open comes first`() {
        val root = tempDir()
        val discovery = File(root, "discovery")
        // Two IDEs with an MCP server; only one has the project open.
        writeInstance(discovery, 7908, "http://127.0.0.1:64400/stream", "C:/other/project")
        writeInstance(discovery, 8264, "http://127.0.0.1:64342/stream", "C:/Users/Administrator/IdeaProjects/untitled")

        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(File(root, "no-config")),
            discoveryDir = discovery,
            projectPath = "C:/Users/Administrator/IdeaProjects/untitled",
        )

        assertEquals(64342, state.endpoint!!.port)
        // Both are candidates, so the UI can offer the choice.
        assertEquals(2, state.candidates.size)
        assertTrue(state.candidates.any { it.port == 64400 })
    }

    @Test
    fun `every running IDE with an MCP server is a candidate`() {
        val root = tempDir()
        val discovery = File(root, "discovery")
        writeInstance(discovery, 7908, "http://127.0.0.1:64400/stream")
        writeInstance(discovery, 8264, "http://127.0.0.1:64342/stream")

        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(File(root, "no-config")),
            discoveryDir = discovery,
        )

        assertEquals(2, state.candidates.size)
    }

    @Test
    fun `a broken discovery file is skipped, not fatal`() {
        val root = tempDir()
        val discovery = File(root, "discovery")
        discovery.mkdirs()
        File(discovery, "1234-ide-instance.json").writeText("{not json")
        writeInstance(discovery, 8264, "http://127.0.0.1:64342/stream")

        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(File(root, "no-config")),
            discoveryDir = discovery,
        )

        assertEquals(64342, state.endpoint!!.port)
    }

    // -- source 3: the user's own port -----------------------------------

    @Test
    fun `the detected endpoint is used as it is`() {
        // FR-010: the port is never typed any more. Whatever this IDE
        // reports is what the block works with - unchanged.
        val detected = JetBrainsMcpServer.Endpoint(
            url = "http://127.0.0.1:64342/stream",
            port = 64342,
            path = "/stream",
        )

        val endpoint = PiAgentSettingsJetBrainsMcp.resolveEndpoint(detected)

        assertEquals(64342, endpoint!!.port)
        assertEquals("http://127.0.0.1:64342/stream", endpoint.url)
        assertEquals(JetBrainsMcpServer.SOURCE_RUNNING, endpoint.source)
    }

    @Test
    fun `without a detected endpoint there is none`() {
        // The IDE's MCP server is off: no endpoint, so the switch stays
        // off and disabled instead of guessing a port.
        assertNull(PiAgentSettingsJetBrainsMcp.resolveEndpoint(null))
    }

    @Test
    fun `the port is never guessed when nothing can be found`() {
        val root = tempDir()
        val state = JetBrainsMcpServer.readIdeState(
            configRoots = listOf(File(root, "no-config")),
            discoveryDir = File(root, "no-discovery"),
        )

        assertNull(state.endpoint)
    }

    @Test
    fun `an mcp url that is not one is refused`() {
        assertNull(JetBrainsMcpServer.endpointFromUrl("http://example.com/x"))
        assertNull(JetBrainsMcpServer.endpointFromUrl("not a url"))
        val ok = JetBrainsMcpServer.endpointFromUrl("http://127.0.0.1:64342/stream")
        assertEquals(64342, ok!!.port)
        assertEquals("/stream", ok.path)
    }

    // -- the exposure ----------------------------------------------------

    @Test
    fun `the payload registers the endpoint as a url server`() {
        val params = PiAgentSettingsJetBrainsMcp.buildParams(
            "",
            "http://127.0.0.1:64342/stream",
        )

        assertEquals("jetbrains", params["name"]!!.jsonPrimitive.content)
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

        assertEquals("jetbrains", params["name"]!!.jsonPrimitive.content)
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

    // -- the re-register state (registeredEntry) ----------------------------

    @Test
    fun `registeredEntry reads back what pi has for the IDE server`() {
        val agent = tempDir()
        val written = PiMcpConfig.addServer(
            JetBrainsMcpServer.Endpoint(
                "http://127.0.0.1:64342/stream", 64342, "/stream",
            ).asServerEntry(JetBrainsMcpServer.DEFERRED_EXPOSURE),
            PiMcpConfig.SCOPE_GLOBAL,
            null,
            agent,
        )

        assertTrue(written.ok, written.error)
        val entry = JetBrainsMcpServer.registeredEntry(agent)

        assertEquals("jetbrains-mcp", entry!!.name)
        assertEquals("http://127.0.0.1:64342/stream", entry.url)
        assertEquals("deferred", entry.exposure)
    }

    @Test
    fun `registeredEntry is null while nothing is registered`() {
        assertNull(JetBrainsMcpServer.registeredEntry(tempDir()))
    }

    @Test
    fun `a changed port comes back as a different entry`() {
        val agent = tempDir()
        val first = PiMcpConfig.addServer(
            JetBrainsMcpServer.Endpoint(
                "http://127.0.0.1:64342/stream", 64342, "/stream",
            ).asServerEntry(JetBrainsMcpServer.DEFERRED_EXPOSURE),
            PiMcpConfig.SCOPE_GLOBAL,
            null,
            agent,
        )
        assertTrue(first.ok, first.error)
        val second = PiMcpConfig.addServer(
            JetBrainsMcpServer.Endpoint(
                "http://127.0.0.1:70000/stream", 70000, "/stream",
            ).asServerEntry(JetBrainsMcpServer.DEFERRED_EXPOSURE),
            PiMcpConfig.SCOPE_GLOBAL,
            null,
            agent,
        )
        assertTrue(second.ok, second.error)

        assertEquals(
            "http://127.0.0.1:70000/stream",
            JetBrainsMcpServer.registeredEntry(agent)!!.url,
        )
    }

    // -- session-level registration (spec 20261211-104919) -------------------

    @Test
    fun `the default server name carries no product code`() {
        // 2026-12-12: the default is plain `jetbrains` — no `-mcp`, no
        // product code. Each IDE owns its own pi process and therefore its
        // own in-memory registry, so equal names never collide; a name the
        // user typed in Settings still wins over this default.
        assertEquals("jetbrains", JetBrainsMcpServer.SERVER_NAME)
        assertEquals("jetbrains", JetBrainsMcpServer.serverName())
    }

    @Test
    fun `a name the user typed still wins over the default`() {
        assertEquals("my-ide", JetBrainsMcpServer.resolveServerName("my-ide", "IU"))
        // The new default itself is a normal value, not a legacy one.
        assertEquals("jetbrains", JetBrainsMcpServer.resolveServerName("jetbrains", "IU"))
        // A typed name that merely LOOKS like the old prefix is still the
        // user's — and since 2026-12-20 so is the old default itself.
        assertEquals(
            "jetbrains-mcp-myide",
            JetBrainsMcpServer.resolveServerName("jetbrains-mcp-myide", "IU"),
        )
    }

    @Test
    fun `a stored old default is kept as a typed name`() {
        // 2026-12-20: the old automatic rewrite is gone. Older builds
        // pre-filled the field with their own default and saved it whenever
        // the switch was toggled, so an install that was ever switched on
        // carries `jetbrains-mcp-iu` — but the user has decided those two
        // are ordinary typed names now, so they are kept.
        assertEquals("jetbrains-mcp-iu", JetBrainsMcpServer.resolveServerName("jetbrains-mcp-iu", "IU"))
        assertEquals("jetbrains-mcp", JetBrainsMcpServer.resolveServerName("jetbrains-mcp", "IU"))
        // Only a BLANK field still falls back to the default.
        assertEquals("jetbrains", JetBrainsMcpServer.resolveServerName("  ", "IU"))
        assertEquals("jetbrains", JetBrainsMcpServer.resolveServerName(null, "IU"))
        // Another product's old default was never rewritten either: keep it.
        assertEquals(
            "jetbrains-mcp-ws",
            JetBrainsMcpServer.resolveServerName("jetbrains-mcp-ws", "IU"),
        )
    }

    @Test
    fun `the session files are named after this IDE process`() {
        val dir = tempDir()

        // The product code alone is not enough: two instances of the same
        // product (two IDEAs, or two versions of one IDE) used to share one
        // pair of files and overwrite each other.
        assertEquals(
            "pi-jetbrains-mcp-IU-4242.json",
            JetBrainsMcpServer.sessionConfigFile("IU", 4242, dir).name,
        )
        assertEquals(
            "pi-jetbrains-mcp-IU-4242.marker.json",
            JetBrainsMcpServer.sessionMarkerFile("IU", 4242, dir).name,
        )
    }

    @Test
    fun `session registration matches only the same url`() {
        val ok = JetBrainsMcpServer.SessionRegistration(
            true, "jetbrains", "http://127.0.0.1:64342/stream", "deferred", "",
        )
        assertTrue(ok.matches("http://127.0.0.1:64342/stream", "deferred"))
        assertFalse(ok.matches("http://127.0.0.1:70000/stream", "deferred"))
        assertTrue(
            PiAgentSettingsJetBrainsMcp.matchesRegistered(
                JetBrainsMcpServer.endpointForPort(64342), "deferred", ok,
            ),
        )
        assertFalse(
            PiAgentSettingsJetBrainsMcp.matchesRegistered(
                JetBrainsMcpServer.endpointForPort(70000), "deferred", ok,
            ),
        )
        val failed = JetBrainsMcpServer.SessionRegistration(
            false, "jetbrains", "http://127.0.0.1:64342/stream", "deferred", "unsupported",
        )
        assertFalse(failed.matches("http://127.0.0.1:64342/stream", "deferred"))
    }

    @Test
    fun `legacy global entries are removed but unrelated servers survive`() {
        val agent = tempDir()
        File(agent, "mcp.json").writeText(
            """
            { "mcpServers": {
                "keep": { "command": "a" },
                "jetbrains-mcp": { "url": "http://127.0.0.1:64342/stream" },
                "jetbrains-mcp-idea": { "url": "http://127.0.0.1:64342/stream" },
                "jetbrains-mcp-ws": { "url": "http://127.0.0.1:64342/stream" }
            } }
            """.trimIndent(),
        )
        val outcome = PiMcpConfig.removeLegacyJetbrainsEntries(agent)
        assertTrue(outcome.ok, outcome.error)
        val names = Json.parseToJsonElement(File(agent, "mcp.json").readText())
            .jsonObject["mcpServers"]!!.jsonObject.keys.toList()
        assertEquals(listOf("keep"), names)
        // A backup was made before editing (constitution IV).
        assertTrue(File(agent, "mcp.json.bak").isFile)
    }

    // -- current-IDE detection (FR-010) -------------------------------------

    @Test
    fun `only this IDE's own discovery record is used`() {
        val discovery = tempDir()
        // This IDE's record (pid 4242) plus another IDE's record.
        File(discovery, "4242-ide-instance.json").writeText(
            """{ "pid": 4242, "properties": { "mcpServerUrl": "http://127.0.0.1:64342/stream" } }""",
        )
        File(discovery, "5151-ide-instance.json").writeText(
            """{ "pid": 5151, "properties": { "mcpServerUrl": "http://127.0.0.1:64542/stream" } }""",
        )
        val configDir = tempDir()

        val state = JetBrainsMcpServer.currentIdeEndpoint(
            configDir = configDir,
            discoveryDir = discovery,
            pid = 4242,
        )

        assertEquals(64342, state.endpoint!!.port)
        assertEquals("http://127.0.0.1:64342/stream", state.endpoint!!.url)
        // The other IDE's port is never a candidate.
        assertEquals(1, state.candidates.size)
    }

    @Test
    fun `an IDE without an MCP server has no endpoint`() {
        val discovery = tempDir()
        // The record exists but carries no mcpServerUrl: the server is off.
        File(discovery, "4242-ide-instance.json").writeText("""{ "pid": 4242 }""")
        val configDir = tempDir()
        File(configDir, "options").mkdirs()
        File(configDir, "options/mcpServer.xml").writeText(
            """<application><component name="McpServerSettings"><option name="enableMcpServer" value="true" /></component></application>""",
        )

        val state = JetBrainsMcpServer.currentIdeEndpoint(
            configDir = configDir,
            discoveryDir = discovery,
            pid = 4242,
        )

        assertNull(state.endpoint)
        // The server IS switched on — only its port is unknown.
        assertTrue(state.enabled)
    }

    @Test
    fun `syncing the session config writes this process's own file and removing it clears that one`() {
        val discovery = tempDir()
        File(discovery, "4242-ide-instance.json").writeText(
            """{ "pid": 4242, "properties": { "mcpServerUrl": "http://127.0.0.1:64342/stream" } }""",
        )
        val configDir = tempDir()
        val temp = tempDir()
        // ideCodeOrUnknown() is the running IDE's code; the pid is what
        // separates two instances of the same product.
        val code = JetBrainsMcpServer.ideCodeOrUnknown()

        val (ok, endpoint) = JetBrainsMcpServer.syncSessionConfig(
            enabled = true,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discovery,
            pid = 4242,
            tempDir = temp,
        )
        assertTrue(ok)
        assertEquals(64342, endpoint!!.port)

        val config = JetBrainsMcpServer.sessionConfigFile(code, 4242, temp)
        val marker = JetBrainsMcpServer.sessionMarkerFile(code, 4242, temp)
        assertEquals("pi-jetbrains-mcp-$code-4242.json", config.name)
        assertTrue(config.isFile)
        val written = Json.parseToJsonElement(config.readText()).jsonObject
        assertEquals("jetbrains", written["serverName"]!!.jsonPrimitive.content)
        assertEquals("http://127.0.0.1:64342/stream", written["url"]!!.jsonPrimitive.content)
        // The extension reports back into THIS process's marker, not a
        // product-wide one another instance could overwrite.
        assertEquals(marker.absolutePath, written["markerPath"]!!.jsonPrimitive.content)

        val (off, none) = JetBrainsMcpServer.syncSessionConfig(
            enabled = false,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discovery,
            pid = 4242,
            tempDir = temp,
        )
        assertFalse(off)
        assertNull(none)
        assertFalse(config.isFile)
        assertFalse(marker.isFile)
    }

    @Test
    fun `two IDEs with the same product code keep their own session files`() {
        val discovery = tempDir()
        writeInstance(discovery, 4242, "http://127.0.0.1:64342/stream")
        writeInstance(discovery, 5151, "http://127.0.0.1:64542/stream")
        val configDir = tempDir()
        val temp = tempDir()
        val code = JetBrainsMcpServer.ideCodeOrUnknown()

        val (okA, endpointA) = JetBrainsMcpServer.syncSessionConfig(
            enabled = true,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discovery,
            pid = 4242,
            tempDir = temp,
        )
        val (okB, endpointB) = JetBrainsMcpServer.syncSessionConfig(
            enabled = true,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discovery,
            pid = 5151,
            tempDir = temp,
        )
        assertTrue(okA)
        assertTrue(okB)
        // Each one found its OWN endpoint: detection is keyed by pid already.
        assertEquals(64342, endpointA!!.port)
        assertEquals(64542, endpointB!!.port)

        val fileA = JetBrainsMcpServer.sessionConfigFile(code, 4242, temp)
        val fileB = JetBrainsMcpServer.sessionConfigFile(code, 5151, temp)
        assertNotEquals(fileA.absolutePath, fileB.absolutePath)
        // The later start must not overwrite the earlier one's file — the
        // bug this fixes: A used to read B's URL and drive B's IDE.
        assertEquals(
            "http://127.0.0.1:64342/stream",
            JetBrainsMcpServer.readSessionConfig(fileA)!!.url,
        )
        assertEquals(
            "http://127.0.0.1:64542/stream",
            JetBrainsMcpServer.readSessionConfig(fileB)!!.url,
        )

        // Switching A off removes A's pair only; B keeps its own.
        JetBrainsMcpServer.syncSessionConfig(
            enabled = false,
            serverName = "jetbrains",
            exposure = "deferred",
            configDir = configDir,
            discoveryDir = discovery,
            pid = 4242,
            tempDir = temp,
        )
        assertFalse(fileA.isFile)
        assertTrue(fileB.isFile)
        assertEquals(
            "http://127.0.0.1:64542/stream",
            JetBrainsMcpServer.readSessionConfig(fileB)!!.url,
        )
    }

    @Test
    fun `the panel row reads only this process's own session files`() {
        val temp = tempDir()
        val code = "IU"
        // Another instance of the same product (pid 5151) left its own pair.
        writeSessionConfig(
            JetBrainsMcpServer.sessionConfigFile(code, 5151, temp),
            "jetbrains", "http://127.0.0.1:64542/stream", "deferred",
        )
        writeMarker(
            JetBrainsMcpServer.sessionMarkerFile(code, 5151, temp),
            true, "jetbrains", "http://127.0.0.1:64542/stream",
        )
        // Files named after the product code alone (what an older build
        // wrote): never read as this process's, or the row would point at
        // whichever instance wrote them last.
        writeSessionConfig(
            File(temp, "pi-jetbrains-mcp-$code.json"),
            "jetbrains-mcp-iu", "http://127.0.0.1:60000/stream", "deferred",
        )
        writeMarker(
            File(temp, "pi-jetbrains-mcp-$code.marker.json"),
            true, "jetbrains-mcp-iu", "http://127.0.0.1:60000/stream",
        )

        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            ideCode = code,
            pid = 4242,
            tempDir = temp,
            endpointUrl = "http://127.0.0.1:64342/stream",
        )!!

        // No marker of this process's own: pending, never "connected" on
        // another instance's word.
        assertEquals("pending", entry["state"]!!.jsonPrimitive.content)
        assertEquals("jetbrains", entry["name"]!!.jsonPrimitive.content)
        assertEquals("http://127.0.0.1:64342/stream", entry["url"]!!.jsonPrimitive.content)
    }

    @Test
    fun `the new default name is not mistaken for a legacy entry`() {
        val agent = tempDir()
        File(agent, "mcp.json").writeText(
            """
            { "mcpServers": {
                "jetbrains": { "url": "http://127.0.0.1:64342/stream" },
                "jetbrains-mcp": { "url": "http://127.0.0.1:64342/stream" },
                "jetbrains-mcp-iu": { "url": "http://127.0.0.1:64342/stream" }
            } }
            """.trimIndent(),
        )

        val outcome = PiMcpConfig.removeLegacyJetbrainsEntries(agent)

        assertTrue(outcome.ok, outcome.error)
        val names = Json.parseToJsonElement(File(agent, "mcp.json").readText())
            .jsonObject["mcpServers"]!!.jsonObject.keys.toList()
        // Only the OLD prefix is cleaned up; widening it to the new default
        // name would delete an entry the user may have written on purpose.
        assertEquals(listOf("jetbrains"), names)
    }

    @Test
    fun `a live registration matches the current endpoint and exposure`() {
        val endpoint = JetBrainsMcpServer.endpointForPort(64342)
        val registered = JetBrainsMcpServer.SessionRegistration(
            ok = true,
            serverName = "jetbrains",
            url = "http://127.0.0.1:64342/stream",
            exposure = "deferred",
            message = "",
        )

        // Same port + same exposure -> this is what the pi session carries.
        assertTrue(
            PiAgentSettingsJetBrainsMcp.matchesRegistered(endpoint, "deferred", registered),
        )
        // A changed port breaks the match.
        assertFalse(
            PiAgentSettingsJetBrainsMcp.matchesRegistered(
                JetBrainsMcpServer.endpointForPort(70000), "deferred", registered,
            ),
        )
        // A changed exposure breaks it too.
        assertFalse(
            PiAgentSettingsJetBrainsMcp.matchesRegistered(endpoint, "direct", registered),
        )
        // Nothing registered yet -> no match.
        assertFalse(
            PiAgentSettingsJetBrainsMcp.matchesRegistered(endpoint, "deferred", null),
        )
        // No endpoint at all -> never a match.
        assertFalse(
            PiAgentSettingsJetBrainsMcp.matchesRegistered(null, "deferred", registered),
        )
        // A failed registration (old pi) never matches either.
        assertFalse(
            PiAgentSettingsJetBrainsMcp.matchesRegistered(
                endpoint, "deferred",
                JetBrainsMcpServer.SessionRegistration(
                    false, "jetbrains", "http://127.0.0.1:64342/stream", "deferred", "unsupported",
                ),
            ),
        )
    }
    // -- the manage panel row (spec 20261211-145322) -------------------------

    /** Writes the session config the extension reads. */
    private fun writeSessionConfig(file: File, serverName: String, url: String, exposure: String) {
        file.writeText(
            """{"serverName":"$serverName","url":"$url","exposure":"$exposure","markerPath":"${file.absolutePath}.marker"}"""
        )
    }

    /** Writes the marker the extension reports back. */
    private fun writeMarker(file: File, ok: Boolean, serverName: String, url: String, message: String = "") {
        file.writeText(
            """{"ok":$ok,"serverName":"$serverName","url":"$url","exposure":"deferred","message":"$message"}"""
        )
    }

    @Test
    fun `a master-switch-off row stays visible and disabled so it can be turned back on`() {
        val dir = tempDir()

        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = false,
            ideCode = "IU",
            configFile = File(dir, "config.json"),
            markerFile = File(dir, "marker.json"),
            mcpAvailable = false,
        )!!

        // Issue #49: hiding the row left no card switch to turn back on.
        assertEquals("false", entry["enabled"]!!.jsonPrimitive.content)
        assertEquals("disabled", entry["state"]!!.jsonPrimitive.content)
        assertEquals("false", entry["auto"]!!.jsonPrimitive.content)
        assertEquals("false", entry["ideAvailable"]!!.jsonPrimitive.content)
    }

    @Test
    fun `the session entry is a read-only row for this IDE`() {
        val dir = tempDir()
        writeSessionConfig(File(dir, "config.json"), "jetbrains", "http://127.0.0.1:64342/stream", "deferred")
        writeMarker(File(dir, "marker.json"), true, "jetbrains", "http://127.0.0.1:64342/stream")

        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            ideCode = "IU",
            configFile = File(dir, "config.json"),
            markerFile = File(dir, "marker.json"),
        )!!

        assertEquals("jetbrains", entry["name"]!!.jsonPrimitive.content)
        // Its own scope — it is in no config file.
        assertEquals(JetBrainsMcpServer.SCOPE_SESSION, entry["scope"]!!.jsonPrimitive.content)
        // Read-only: the panel may not remove, disable or sign in to it.
        assertTrue(entry["readonly"]!!.jsonPrimitive.content.toBooleanStrictOrNull()!!)
        assertEquals("http://127.0.0.1:64342/stream", entry["url"]!!.jsonPrimitive.content)
        assertEquals("deferred", entry["exposure"]!!.jsonPrimitive.content)
        assertEquals("connected", entry["state"]!!.jsonPrimitive.content)
    }

    @Test
    fun `a session without a marker is pending, not connected`() {
        val dir = tempDir()
        writeSessionConfig(File(dir, "config.json"), "jetbrains", "http://127.0.0.1:64342/stream", "deferred")

        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            ideCode = "IU",
            configFile = File(dir, "config.json"),
            markerFile = File(dir, "marker.json"),
        )!!

        // No pi session has reported yet: claiming a connection would be a lie.
        assertEquals("pending", entry["state"]!!.jsonPrimitive.content)
    }

    @Test
    fun `a failed registration is shown with its reason`() {
        val dir = tempDir()
        writeSessionConfig(File(dir, "config.json"), "jetbrains", "http://127.0.0.1:64342/stream", "deferred")
        writeMarker(File(dir, "marker.json"), false, "jetbrains", "http://127.0.0.1:64342/stream", "unsupported pi version")

        val entry = JetBrainsMcpServer.sessionEntry(
            enabled = true,
            ideCode = "IU",
            configFile = File(dir, "config.json"),
            markerFile = File(dir, "marker.json"),
        )!!

        assertEquals("error", entry["state"]!!.jsonPrimitive.content)
        assertEquals("unsupported pi version", entry["error"]!!.jsonPrimitive.content)
    }
}
