package dev.pi.agent.manage

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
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
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Editing a saved MCP server (2026-12-12).
 *
 * pi 1.7.0 has no `mcp update`: `pi mcp add` replaces the whole entry, so a
 * CLI-driven edit would drop `enabled`, `toolExposure`, `timeout` and
 * `oauth`. The edit is therefore an in-place rewrite of the entry in the file
 * that defines it. These tests pin what must survive that rewrite and what
 * must be refused instead of half-written.
 */
class PiMcpConfigUpdateTest {

    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File =
        Files.createTempDirectory("pi-mcp-update-test").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    private fun writeMcp(dir: File, text: String): File =
        File(dir, "mcp.json").apply { writeText(text.trimIndent()) }

    private fun trusted(agentDir: File, project: File) {
        File(agentDir, "trust.json").writeText(
            buildJsonObject { put(project.canonicalPath, JsonPrimitive(true)) }.toString(),
        )
    }

    private fun servers(file: File): Map<String, JsonObject> {
        val root = Json.parseToJsonElement(file.readText()) as JsonObject
        return (root["mcpServers"] as JsonObject).mapValues { it.value.jsonObject }
    }

    private fun edit(params: JsonObject, scope: String = PiMcpConfig.SCOPE_GLOBAL, projectPath: String? = null, agent: File) =
        PiMcpConfig.updateServer(params, scope, projectPath, agent)

    private val stdioWithExtras = """
        {
          "mcpServers": {
            "keep": { "command": "a" },
            "github": {
              "command": "npx",
              "args": ["-y", "@modelcontextprotocol/server-github"],
              "env": { "GITHUB_TOKEN": "ghp_value" },
              "cwd": "D:/proj",
              "description": "Issues and PRs",
              "exposure": "deferred",
              "enabled": false,
              "timeout": 30,
              "toolExposure": { "search_code": "direct" }
            }
          }
        }
    """

    @Test
    fun `editing a stdio server rewrites the form fields and keeps everything else`() {
        val agent = tempDir()
        val file = writeMcp(agent, stdioWithExtras)

        val outcome = edit(
            buildJsonObject {
                put("name", "github")
                put("command", "uvx")
                put("args", buildJsonArray { add(JsonPrimitive("tools-mcp")) })
                put("env", buildJsonObject { put("TOKEN", "abc") })
                put("cwd", "D:/other")
                put("description", "new text")
                put("exposure", "direct")
            },
            agent = agent,
        )

        assertTrue(outcome.ok, outcome.error)
        val entry = servers(file)["github"]!!
        assertEquals("uvx", entry["command"]!!.jsonPrimitive.content)
        assertEquals(listOf("tools-mcp"), entry["args"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals("abc", entry["env"]!!.jsonObject["TOKEN"]!!.jsonPrimitive.content)
        assertEquals("D:/other", entry["cwd"]!!.jsonPrimitive.content)
        assertEquals("new text", entry["description"]!!.jsonPrimitive.content)
        assertEquals("direct", entry["exposure"]!!.jsonPrimitive.content)
        // What the form does not own must survive byte-for-byte.
        assertEquals(false, entry["enabled"]!!.jsonPrimitive.content.toBoolean())
        assertEquals(30, entry["timeout"]!!.jsonPrimitive.content.toInt())
        assertEquals("direct", entry["toolExposure"]!!.jsonObject["search_code"]!!.jsonPrimitive.content)
    }

    @Test
    fun `the edited entry keeps its place in the file`() {
        val agent = tempDir()
        val file = writeMcp(agent, stdioWithExtras)

        assertTrue(edit(buildJsonObject { put("name", "github"); put("command", "uvx") }, agent = agent).ok)

        assertEquals(listOf("keep", "github"), servers(file).keys.toList())
        assertEquals("a", servers(file)["keep"]!!["command"]!!.jsonPrimitive.content)
    }

    @Test
    fun `editing an http server keeps its oauth block`() {
        val agent = tempDir()
        val file = writeMcp(
            agent,
            """
            { "mcpServers": { "sentry": {
                "url": "https://mcp.sentry.dev/mcp",
                "headers": { "X-Test": "1" },
                "oauth": { "clientId": "my-client", "clientSecret": "s3cret-value" }
            } } }
            """,
        )

        val outcome = edit(
            buildJsonObject {
                put("name", "sentry")
                put("url", "https://mcp.sentry.dev/mcp/v2")
                put("headers", buildJsonObject { put("X-New", "2") })
                put("exposure", "deferred")
            },
            agent = agent,
        )

        assertTrue(outcome.ok, outcome.error)
        val entry = servers(file)["sentry"]!!
        assertEquals("https://mcp.sentry.dev/mcp/v2", entry["url"]!!.jsonPrimitive.content)
        assertEquals("2", entry["headers"]!!.jsonObject["X-New"]!!.jsonPrimitive.content)
        // The credentials the form never sees stay exactly as the user wrote them.
        assertEquals("my-client", entry["oauth"]!!.jsonObject["clientId"]!!.jsonPrimitive.content)
        assertEquals("s3cret-value", entry["oauth"]!!.jsonObject["clientSecret"]!!.jsonPrimitive.content)
    }

    @Test
    fun `an omitted optional field is removed from the entry`() {
        val agent = tempDir()
        val file = writeMcp(agent, stdioWithExtras)

        // The form sends no args/env/cwd/description when the user cleared them.
        val outcome = edit(buildJsonObject { put("name", "github"); put("command", "uvx") }, agent = agent)

        assertTrue(outcome.ok, outcome.error)
        val entry = servers(file)["github"]!!
        assertNull(entry["args"])
        assertNull(entry["env"])
        assertNull(entry["cwd"])
        assertNull(entry["description"])
    }

    @Test
    fun `an omitted exposure leaves the saved one alone`() {
        val agent = tempDir()
        val file = writeMcp(agent, stdioWithExtras)

        assertTrue(edit(buildJsonObject { put("name", "github"); put("command", "uvx") }, agent = agent).ok)

        assertEquals("deferred", servers(file)["github"]!!["exposure"]!!.jsonPrimitive.content)
    }

    @Test
    fun `switching transport drops the old transport's keys`() {
        val agent = tempDir()
        val file = writeMcp(agent, stdioWithExtras)

        val outcome = edit(
            buildJsonObject {
                put("name", "github")
                put("url", "https://example.com/mcp")
                put("headers", buildJsonObject { put("Authorization", "Bearer x") })
            },
            agent = agent,
        )

        assertTrue(outcome.ok, outcome.error)
        val entry = servers(file)["github"]!!
        assertEquals("https://example.com/mcp", entry["url"]!!.jsonPrimitive.content)
        assertNull(entry["command"])
        assertNull(entry["args"])
        assertNull(entry["env"])
        assertNull(entry["cwd"])
    }

    @Test
    fun `a declared type follows the new transport`() {
        val agent = tempDir()
        val file = writeMcp(
            agent,
            """
            { "mcpServers": { "srv": { "type": "stdio", "command": "npx" } } }
            """,
        )

        val outcome = edit(
            buildJsonObject { put("name", "srv"); put("url", "https://example.com/mcp") },
            agent = agent,
        )

        assertTrue(outcome.ok, outcome.error)
        // pi rejects a url entry that still says type: stdio.
        assertEquals("http", servers(file)["srv"]!!["type"]!!.jsonPrimitive.content)
    }

    @Test
    fun `a server that does not exist is refused and the file is untouched`() {
        val agent = tempDir()
        val file = writeMcp(agent, stdioWithExtras)
        val before = file.readText()

        val outcome = edit(buildJsonObject { put("name", "nope"); put("command", "uvx") }, agent = agent)

        assertFalse(outcome.ok)
        assertTrue(outcome.error!!.contains("no MCP server named"), outcome.error)
        assertEquals(before, file.readText())
    }

    @Test
    fun `a project override row is refused — it defines no server to edit`() {
        val agent = tempDir()
        val project = tempDir()
        trusted(agent, project)
        File(project, ".pi").mkdirs()
        val file = File(project, ".pi/mcp.json").apply {
            writeText("""{ "mcpServers": { "github": { "enabled": false } } }""")
        }
        val before = file.readText()

        val outcome = edit(
            buildJsonObject { put("name", "github"); put("command", "uvx") },
            PiMcpConfig.SCOPE_PROJECT,
            project.path,
            agent,
        )

        assertFalse(outcome.ok)
        assertTrue(outcome.error!!.contains("override"), outcome.error)
        assertEquals(before, file.readText())
    }

    @Test
    fun `a refusal leaves the file byte-identical`() {
        val agent = tempDir()
        val file = writeMcp(agent, stdioWithExtras)
        val before = file.readText()

        val both = edit(
            buildJsonObject { put("name", "github"); put("command", "uvx"); put("url", "http://x") },
            agent = agent,
        )
        assertFalse(both.ok)
        assertTrue(both.error!!.contains("command or a URL"), both.error)

        val noTransport = edit(buildJsonObject { put("name", "github") }, agent = agent)
        assertFalse(noTransport.ok)

        val badExposure = edit(
            buildJsonObject { put("name", "github"); put("command", "uvx"); put("exposure", "banana") },
            agent = agent,
        )
        assertFalse(badExposure.ok)
        assertTrue(badExposure.error!!.contains("unknown exposure"), badExposure.error)

        val badEnv = edit(
            buildJsonObject {
                put("name", "github")
                put("command", "uvx")
                put("env", buildJsonObject { put("A", 5) })
            },
            agent = agent,
        )
        assertFalse(badEnv.ok)
        assertTrue(badEnv.error!!.contains("env must be"), badEnv.error)

        assertEquals(before, file.readText())
    }

    @Test
    fun `a broken mcp json file is refused instead of overwritten`() {
        val agent = tempDir()
        val file = writeMcp(agent, """{ "mcpServers": { """)

        val outcome = edit(buildJsonObject { put("name", "github"); put("command", "uvx") }, agent = agent)

        assertFalse(outcome.ok)
        assertTrue(outcome.error!!.contains("not valid JSON"), outcome.error)
    }

    @Test
    fun `a project level edit is refused while the project is untrusted`() {
        val agent = tempDir()
        val project = tempDir()
        File(project, ".pi").mkdirs()
        File(project, ".pi/mcp.json").writeText("""{ "mcpServers": { "srv": { "command": "npx" } } }""")

        val outcome = edit(
            buildJsonObject { put("name", "srv"); put("command", "uvx") },
            PiMcpConfig.SCOPE_PROJECT,
            project.path,
            agent,
        )

        assertFalse(outcome.ok)
        assertTrue(outcome.error!!.contains("not trusted"), outcome.error)
    }

    @Test
    fun `the form entry carries only the fields the form owns`() {
        val agent = tempDir()
        writeMcp(agent, stdioWithExtras)

        val entry = PiMcpConfig.formEntry("github", PiMcpConfig.SCOPE_GLOBAL, null, agent)!!

        assertEquals("github", entry["name"]!!.jsonPrimitive.content)
        assertEquals(PiMcpConfig.SCOPE_GLOBAL, entry["scope"]!!.jsonPrimitive.content)
        assertEquals("npx", entry["command"]!!.jsonPrimitive.content)
        assertEquals(listOf("-y", "@modelcontextprotocol/server-github"), entry["args"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals("ghp_value", entry["env"]!!.jsonObject["GITHUB_TOKEN"]!!.jsonPrimitive.content)
        assertEquals("deferred", entry["exposure"]!!.jsonPrimitive.content)
        assertEquals(false, entry["enabled"]!!.jsonPrimitive.content.toBoolean())
        // Credentials and per-tool exposure never cross the bridge.
        assertNull(entry["toolExposure"])
        assertNull(entry["oauth"])
        assertNull(entry["timeout"])
    }

    @Test
    fun `an override row reports that it defines no server`() {
        val agent = tempDir()
        val project = tempDir()
        trusted(agent, project)
        File(project, ".pi").mkdirs()
        File(project, ".pi/mcp.json").writeText("""{ "mcpServers": { "github": { "enabled": false } } }""")

        val entry = PiMcpConfig.formEntry("github", PiMcpConfig.SCOPE_PROJECT, project.path, agent)!!

        assertEquals(false, entry["definesServer"]!!.jsonPrimitive.content.toBoolean())
        assertNull(entry["command"])
        assertNull(entry["url"])
    }

    @Test
    fun `a server that is not in the file has no form entry`() {
        val agent = tempDir()
        writeMcp(agent, stdioWithExtras)

        assertNull(PiMcpConfig.formEntry("nope", PiMcpConfig.SCOPE_GLOBAL, null, agent))
    }
}
