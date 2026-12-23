package dev.pi.agent.manage

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Project-level skills used to be scanned through `File(".pi/skills")`, i.e.
 * relative to the IDE process working directory. Two project windows would
 * therefore see the same (wrong) directory. These tests pin the basePath.
 */
class PiManageTest {

    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File =
        Files.createTempDirectory("pi-manage-test").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    private fun writeSkill(project: File, dir: String, name: String) {
        val skillDir = File(project, "$dir/$name")
        skillDir.mkdirs()
        File(skillDir, "SKILL.md").writeText("---\nname: $name\ndescription: $name skill\n---\n")
    }

    private fun skills(result: JsonObject): List<JsonObject> =
        result["skills"]!!.jsonArray.map { it.jsonObject }

    private fun JsonObject.text(key: String): String = this[key]!!.jsonPrimitive.content

    @Test
    fun `skillsList reports the agent dir that holds the user-level pi skills`() {
        val json = PiManage.skillsList(null)

        val reported = json["agentDir"]?.jsonPrimitive?.content
        assertTrue(!reported.isNullOrBlank(), "skillsList must report the agent dir")
        assertEquals(
            PiCliRunner.agentDir().absolutePath.replace('\\', '/'),
            reported!!.replace('\\', '/'),
        )
    }

    @Test
    fun `each project lists only its own project-level skills`() {
        val projectA = tempDir()
        val projectB = tempDir()
        writeSkill(projectA, ".pi/skills", "alpha")
        writeSkill(projectB, ".pi/skills", "beta")

        val a = skills(PiManage.skillsList(projectA.absolutePath)).filter { it.text("scope") == "project" }
        val b = skills(PiManage.skillsList(projectB.absolutePath)).filter { it.text("scope") == "project" }

        assertEquals(listOf("alpha"), a.map { it.text("name") })
        assertEquals(listOf("beta"), b.map { it.text("name") })
        assertTrue(a.single().text("path").startsWith(projectA.canonicalPath.replace('\\', '/')) ||
            a.single().text("path").startsWith(projectA.absolutePath),
            "paths must be absolute and inside the project")
    }

    @Test
    fun `agents skills are scanned too and tagged project scope`() {
        val project = tempDir()
        writeSkill(project, ".agents/skills", "from-agents")

        val projectSkills = skills(PiManage.skillsList(project.absolutePath))
            .filter { it.text("scope") == "project" }

        assertEquals(listOf("from-agents"), projectSkills.map { it.text("name") })
    }

    @Test
    fun `same skill name in two project dirs stays two entries`() {
        val project = tempDir()
        writeSkill(project, ".pi/skills", "dup")
        writeSkill(project, ".agents/skills", "dup")

        val projectSkills = skills(PiManage.skillsList(project.absolutePath))
            .filter { it.text("scope") == "project" && it.text("name") == "dup" }

        // Dedupe keys on the resolved SKILL.md: two distinct files are two
        // distinct skills even when they share a name.
        assertEquals(2, projectSkills.size)
        assertEquals(2, projectSkills.map { it.text("path") }.distinct().size)
    }

    @Test
    fun `no base path yields no project-level skills`() {
        val project = tempDir()
        writeSkill(project, ".pi/skills", "hidden")

        val all = skills(PiManage.skillsList(null))
        assertTrue(all.none { it.text("scope") == "project" })
        val blank = skills(PiManage.skillsList("   "))
        assertTrue(blank.none { it.text("scope") == "project" })
    }

    @Test
    fun `entries always carry a scope`() {
        val project = tempDir()
        writeSkill(project, ".pi/skills", "scoped")
        val all = skills(PiManage.skillsList(project.absolutePath))
        assertTrue(all.isNotEmpty())
        assertTrue(all.all { it["scope"] != null }, "every entry must declare user vs project scope")
    }

    // -- mcpAdd argv ordering (spec 20261209-110300 Phase 2) -----------------
    //
    // pi's grammar is `pi mcp add <server> [options] -- <command> [args…]`.
    // Everything after `--` is the server's own argv, so every option has to
    // be emitted BEFORE it. A real-machine save put --exposure/--cwd/--env
    // after the command and they landed inside the entry's args array. These
    // tests pin the ordering so the form's advanced fields reach mcp.json as
    // options, not as command arguments.

    private fun addArgs(params: kotlinx.serialization.json.JsonObject): List<String> {
        var captured: List<String> = emptyList()
        // `existingEntry` is injected so these ordering tests never read the
        // machine's own ~/.pi/agent/mcp.json: a server named "srv" there would
        // make them fail for a reason that has nothing to do with argv.
        PiManage.mcpAdd(
            params,
            runner = { a, _ ->
                captured = a
                CliResult(0, "added", "")
            },
            existingEntry = { _, _, _ -> null },
        )
        return captured
    }

    // -- mcpAdd refuses a name the target file already defines ----------------
    //
    // `pi mcp add` replaces the whole entry, so adding an existing name would
    // silently drop the saved OAuth credentials, the enabled state, `timeout`
    // and `toolExposure`.

    private fun addWithExisting(
        params: kotlinx.serialization.json.JsonObject,
        existing: (String, String, String?) -> kotlinx.serialization.json.JsonObject?,
    ): Pair<kotlinx.serialization.json.JsonObject, Int> {
        var runs = 0
        val result = PiManage.mcpAdd(
            params,
            runner = { _, _ ->
                runs++
                CliResult(0, "added", "")
            },
            existingEntry = existing,
        )
        return result to runs
    }

    @Test
    fun `mcpAdd refuses a name the user-level file already defines`() {
        val (result, runs) = addWithExisting(
            kotlinx.serialization.json.buildJsonObject {
                put("name", kotlinx.serialization.json.JsonPrimitive("srv"))
                put("command", kotlinx.serialization.json.JsonPrimitive("node"))
            },
        ) { _, _, _ -> kotlinx.serialization.json.buildJsonObject { put("url", kotlinx.serialization.json.JsonPrimitive("http://x")) } }

        assertEquals(false, result["ok"]?.jsonPrimitive?.content?.toBoolean())
        assertTrue(result["error"]!!.jsonPrimitive.content.contains("srv"), "the refusal must name the server")
        assertEquals(0, runs, "nothing may be spawned once the name is taken")
    }

    @Test
    fun `mcpAdd checks the user-level file by default`() {
        // One string per lookup (name | scope | project path): a nullable third
        // component left assertEquals' type parameter uninferable.
        val seen = mutableListOf<String>()
        addWithExisting(
            kotlinx.serialization.json.buildJsonObject {
                put("name", kotlinx.serialization.json.JsonPrimitive("srv"))
                put("command", kotlinx.serialization.json.JsonPrimitive("node"))
            },
        ) { n, s, p ->
            seen += "$n|$s|$p"
            null
        }

        assertEquals(listOf("srv|${PiMcpConfig.SCOPE_GLOBAL}|null"), seen)
    }

    @Test
    fun `a local add checks the project file`() {
        val seen = mutableListOf<String>()
        addWithExisting(
            kotlinx.serialization.json.buildJsonObject {
                put("name", kotlinx.serialization.json.JsonPrimitive("srv"))
                put("command", kotlinx.serialization.json.JsonPrimitive("node"))
                put("local", kotlinx.serialization.json.JsonPrimitive(true))
                put("projectPath", kotlinx.serialization.json.JsonPrimitive("D:/proj"))
            },
        ) { n, s, p ->
            seen += "$n|$s|$p"
            null
        }

        assertEquals(listOf("srv|${PiMcpConfig.SCOPE_PROJECT}|D:/proj"), seen)
    }

    @Test
    fun `a free name still reaches the CLI`() {
        val (result, runs) = addWithExisting(
            kotlinx.serialization.json.buildJsonObject {
                put("name", kotlinx.serialization.json.JsonPrimitive("srv"))
                put("command", kotlinx.serialization.json.JsonPrimitive("node"))
            },
        ) { _, _, _ -> null }

        assertEquals(1, runs, "a free name must be added")
        assertEquals(true, result["ok"]?.jsonPrimitive?.content?.toBoolean())
    }

    @Test
    fun `mcpAdd stdio puts options before the command separator`() {
        val argv = addArgs(
            kotlinx.serialization.json.buildJsonObject {
                put("name", kotlinx.serialization.json.JsonPrimitive("srv"))
                put("command", kotlinx.serialization.json.JsonPrimitive("node"))
                put(
                    "args",
                    kotlinx.serialization.json.buildJsonArray { add(kotlinx.serialization.json.JsonPrimitive("server.cjs")) },
                )
                put("cwd", kotlinx.serialization.json.JsonPrimitive("D:/proj"))
                put("exposure", kotlinx.serialization.json.JsonPrimitive("deferred"))
                put(
                    "env",
                    kotlinx.serialization.json.buildJsonObject { put("TOKEN", kotlinx.serialization.json.JsonPrimitive("abc")) },
                )
            },
        )
        val sep = argv.indexOf("--")
        assertTrue(sep >= 0, "stdio add must carry the -- separator, got $argv")
        // The command and its argv come after --; options come before it.
        assertEquals("node", argv[sep + 1])
        assertEquals("server.cjs", argv[sep + 2])
        val before = argv.subList(0, sep)
        assertTrue(before.contains("--exposure"), "--exposure must precede --, got $argv")
        assertTrue(before.contains("--cwd"), "--cwd must precede --, got $argv")
        assertTrue(before.contains("--env"), "--env must precede --, got $argv")
        // And crucially, none of the option VALUES may sit in the argv tail.
        val after = argv.subList(sep, argv.size)
        assertTrue(!after.contains("deferred"), "exposure value leaked into command argv: $after")
        assertTrue(!after.contains("D:/proj"), "cwd value leaked into command argv: $after")
    }

    @Test
    fun `mcpAdd http uses --url and keeps options first`() {
        val argv = addArgs(
            kotlinx.serialization.json.buildJsonObject {
                put("name", kotlinx.serialization.json.JsonPrimitive("srv"))
                put("url", kotlinx.serialization.json.JsonPrimitive("http://127.0.0.1:64342/stream"))
                put("exposure", kotlinx.serialization.json.JsonPrimitive("direct"))
                put(
                    "headers",
                    kotlinx.serialization.json.buildJsonObject { put("X-Test", kotlinx.serialization.json.JsonPrimitive("1")) },
                )
            },
        )
        val urlIdx = argv.indexOf("--url")
        assertTrue(urlIdx >= 0, "http add must carry --url, got $argv")
        assertEquals("http://127.0.0.1:64342/stream", argv[urlIdx + 1])
        // No -- command separator for a URL server.
        assertTrue(!argv.contains("--"), "http add must not emit the -- separator, got $argv")
        val exposureIdx = argv.indexOf("--exposure")
        assertTrue(exposureIdx in 0 until urlIdx, "--exposure must precede --url, got $argv")
    }
}
