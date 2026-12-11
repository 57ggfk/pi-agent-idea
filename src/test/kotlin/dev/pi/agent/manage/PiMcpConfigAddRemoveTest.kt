package dev.pi.agent.manage

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The settings block's write paths: [PiMcpConfig.addServer] and
 * [PiMcpConfig.remove] edit the files directly (the Settings dialog has no
 * pi process to run CLI commands against). The contract pins the on-disk
 * shape pi 1.7.0's own `pi mcp add` produces, the exposure default, and the
 * refusals that must not look like successes.
 */
class PiMcpConfigAddRemoveTest {

    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File =
        Files.createTempDirectory("pi-mcp-add-test").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    private fun servers(file: File): Map<String, Map<String, kotlinx.serialization.json.JsonElement>> {
        val root = Json.parseToJsonElement(file.readText()) as kotlinx.serialization.json.JsonObject
        return (root["mcpServers"] as kotlinx.serialization.json.JsonObject).mapValues { it.value.jsonObject }
    }

    @Test
    fun `adding a stdio server writes the same shape pi mcp add writes`() {
        val agent = tempDir()

        val outcome = PiMcpConfig.addServer(
            buildJsonObject {
                put("name", "srv")
                put("command", "npx")
                put("args", buildJsonArray { add(JsonPrimitive("-y")); add(JsonPrimitive("pkg")) })
                put("env", buildJsonObject { put("A", "1") })
                put("cwd", "D:/proj")
                put("description", "does things")
            },
            PiMcpConfig.SCOPE_GLOBAL,
            null,
            agent,
        )

        assertTrue(outcome.ok, outcome.error)
        val entry = servers(File(agent, "mcp.json"))["srv"]!!
        assertEquals("npx", entry["command"]!!.jsonPrimitive.content)
        assertEquals(listOf("-y", "pkg"), entry["args"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals("1", entry["env"]!!.jsonObject["A"]!!.jsonPrimitive.content)
        assertEquals("D:/proj", entry["cwd"]!!.jsonPrimitive.content)
        assertEquals("does things", entry["description"]!!.jsonPrimitive.content)
        // The plugin's口径: a new server defaults to deferred (its tool
        // declarations stay out of every system prompt), and exposure is
        // written even when it equals the default so the intent survives.
        assertEquals(PiMcpConfig.DEFAULT_EXPOSURE, entry["exposure"]!!.jsonPrimitive.content)
    }

    @Test
    fun `adding an http server writes url headers and exposure`() {
        val agent = tempDir()

        val outcome = PiMcpConfig.addServer(
            buildJsonObject {
                put("name", "httpdemo")
                put("url", "http://127.0.0.1:64342/sse")
                put("headers", buildJsonObject { put("X-Test", "1") })
            },
            PiMcpConfig.SCOPE_GLOBAL,
            null,
            agent,
        )

        assertTrue(outcome.ok, outcome.error)
        val e = servers(File(agent, "mcp.json"))["httpdemo"]!!
        assertEquals("http://127.0.0.1:64342/sse", e["url"]!!.jsonPrimitive.content)
        assertEquals("1", e["headers"]!!.jsonObject["X-Test"]!!.jsonPrimitive.content)
        assertEquals(PiMcpConfig.DEFAULT_EXPOSURE, e["exposure"]!!.jsonPrimitive.content)
    }

    @Test
    fun `adding replaces a same-named entry without disturbing the others`() {
        val agent = tempDir()
        File(agent, "mcp.json").writeText(
            """
            { "mcpServers": {
                "keep": { "command": "a" },
                "srv": { "command": "old" }
            } }
            """.trimIndent(),
        )

        val outcome = PiMcpConfig.addServer(
            buildJsonObject { put("name", "srv"); put("command", "uvx") },
            PiMcpConfig.SCOPE_GLOBAL,
            null,
            agent,
        )

        assertTrue(outcome.ok, outcome.error)
        val names = servers(File(agent, "mcp.json")).keys.toList()
        assertEquals(listOf("keep", "srv"), names)
        assertEquals("uvx", servers(File(agent, "mcp.json"))["srv"]!!["command"]!!.jsonPrimitive.content)
        assertEquals("a", servers(File(agent, "mcp.json"))["keep"]!!["command"]!!.jsonPrimitive.content)
    }

    @Test
    fun `transports and exposure refusals leave no file behind`() {
        val agent = tempDir()

        val noTransport = PiMcpConfig.addServer(
            buildJsonObject { put("name", "srv") },
            PiMcpConfig.SCOPE_GLOBAL, null, agent,
        )
        assertFalse(noTransport.ok)
        assertTrue(noTransport.error!!.contains("command or a URL"), noTransport.error)

        val both = PiMcpConfig.addServer(
            buildJsonObject { put("name", "srv"); put("command", "npx"); put("url", "http://x") },
            PiMcpConfig.SCOPE_GLOBAL, null, agent,
        )
        assertFalse(both.ok)
        assertTrue(both.error!!.contains("command or a URL"), both.error)

        val badExposure = PiMcpConfig.addServer(
            buildJsonObject { put("name", "srv"); put("command", "npx"); put("exposure", "banana") },
            PiMcpConfig.SCOPE_GLOBAL, null, agent,
        )
        assertFalse(badExposure.ok)
        assertTrue(badExposure.error!!.contains("unknown exposure"), badExposure.error)

        assertFalse(File(agent, "mcp.json").exists())
    }

    @Test
    fun `an invalid env map is refused rather than dropped`() {
        val agent = tempDir()

        val outcome = PiMcpConfig.addServer(
            buildJsonObject {
                put("name", "srv")
                put("command", "npx")
                put("env", buildJsonObject { put("A", 5) })
            },
            PiMcpConfig.SCOPE_GLOBAL, null, agent,
        )

        assertFalse(outcome.ok)
        assertTrue(outcome.error!!.contains("env must be"), outcome.error)
        assertFalse(File(agent, "mcp.json").exists())
    }

    @Test
    fun `a new server name is written even when the file already has others`() {
        val agent = tempDir()
        File(agent, "mcp.json").writeText(
            """
            { "mcpServers": { "keep": { "command": "a" } } }
            """.trimIndent(),
        )

        val outcome = PiMcpConfig.addServer(
            buildJsonObject { put("name", "brand-new"); put("command", "npx") },
            PiMcpConfig.SCOPE_GLOBAL,
            null,
            agent,
        )

        assertTrue(outcome.ok, outcome.error)
        val written = servers(File(agent, "mcp.json"))
        assertEquals(setOf("keep", "brand-new"), written.keys)
        assertEquals("npx", written["brand-new"]!!["command"]!!.jsonPrimitive.content)
        // The pre-existing entry must survive untouched.
        assertEquals("a", written["keep"]!!["command"]!!.jsonPrimitive.content)
    }

    @Test
    fun `a project level add is refused while the project is untrusted`() {
        val agent = tempDir()
        val project = tempDir()
        File(project, ".pi").mkdirs()

        val outcome = PiMcpConfig.addServer(
            buildJsonObject { put("name", "srv"); put("command", "npx") },
            PiMcpConfig.SCOPE_PROJECT,
            project.path,
            agent,
        )

        assertFalse(outcome.ok)
        assertTrue(outcome.error!!.contains("not trusted"), outcome.error)
        assertFalse(File(project, ".pi/mcp.json").exists())
    }

    @Test
    fun `removing a server keeps every other entry`() {
        val agent = tempDir()
        File(agent, "mcp.json").writeText(
            """
            { "mcpServers": {
                "keep": { "command": "a" },
                "github": { "command": "npx" }
            } }
            """.trimIndent(),
        )

        val outcome = PiMcpConfig.remove("github", PiMcpConfig.SCOPE_GLOBAL, null, agent)

        assertTrue(outcome.ok, outcome.error)
        val names = servers(File(agent, "mcp.json")).keys.toList()
        assertEquals(listOf("keep"), names)
    }

    @Test
    fun `an unknown scope is refused for remove`() {
        val agent = tempDir()

        val badScope = PiMcpConfig.remove("github", "nope", null, agent)
        assertFalse(badScope.ok)
        assertTrue(badScope.error!!.contains("unknown scope"), badScope.error)
    }

    @Test
    fun `removing from a missing file is refused, not silently fine`() {
        val agent = tempDir()

        val missing = PiMcpConfig.remove("github", PiMcpConfig.SCOPE_GLOBAL, null, agent)
        assertFalse(missing.ok)
        assertTrue(missing.error!!.contains("does not exist"), missing.error)
    }
}