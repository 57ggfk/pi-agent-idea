package dev.pi.agent.manage

import kotlinx.serialization.json.JsonObject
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
 * Spec 20261204-013800-prompt-templates: the four prompt-template bridge
 * operations (list/read/save/delete) over agentDir/prompts and
 * project/.pi/prompts — name validation, front-matter balance, backups,
 * the trust gate and scope routing. All fixtures live in temp dirs.
 */
class PiManagePromptsTest {

    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File =
        Files.createTempDirectory("pi-prompts-test").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    /** Seeds templates as name-to-body pairs inside <agent>/prompts. */
    private fun agentWith(vararg templates: Pair<String, String>): File {
        val agent = tempDir()
        val dir = File(agent, "prompts").apply { mkdirs() }
        templates.forEach { (name, body) -> File(dir, "$name.md").writeText(body) }
        return agent
    }

    private fun params(name: String, scope: String, text: String? = null): JsonObject =
        buildJsonObject {
            put("name", name)
            put("scope", scope)
            if (text != null) put("text", text)
        }

    private fun names(result: JsonObject): Set<String> =
        result["templates"]!!.jsonArray.map { it.jsonObject["name"]!!.jsonPrimitive.content }.toSet()

    private fun scopes(result: JsonObject): Set<String> =
        result["templates"]!!.jsonArray.map { it.jsonObject["scope"]!!.jsonPrimitive.content }.toSet()

    private fun template(result: JsonObject, name: String): JsonObject =
        result["templates"]!!.jsonArray.map { it.jsonObject }
            .single { it["name"]!!.jsonPrimitive.content == name }

    private fun ok(result: JsonObject): Boolean =
        result["ok"]!!.jsonPrimitive.content.toBoolean()

    private fun errorText(result: JsonObject): String =
        result["error"]?.jsonPrimitive?.content ?: ""

    // -- list (T6 / FR-2) ----------------------------------------------------

    @Test
    fun `lists only direct child md files`() {
        val agent = agentWith("review" to "# Review the diff", "keep" to "# Keep")
        File(agent, "prompts/notes.txt").writeText("not a template")
        File(agent, "prompts/old.md.bak").writeText("backup")
        File(agent, "prompts/sub").mkdirs()
        File(agent, "prompts/sub/nested.md").writeText("# Nested")

        val result = PiManage.promptsList(null, agent)

        assertTrue(ok(result))
        assertEquals(File(agent, "prompts").absolutePath, result["userDir"]!!.jsonPrimitive.content)
        assertEquals(setOf("review", "keep"), names(result))
    }

    @Test
    fun `merges user and project templates with their scopes`() {
        val agent = agentWith("review" to "# Review")
        val project = tempDir()
        File(project, ".pi/prompts").mkdirs()
        File(project, ".pi/prompts/release.md").writeText("# Release")

        val result = PiManage.promptsList(project.absolutePath, agent)

        assertEquals(setOf("user", "project"), scopes(result))
        assertEquals("user", template(result, "review")["scope"]!!.jsonPrimitive.content)
        val release = template(result, "release")
        assertEquals("project", release["scope"]!!.jsonPrimitive.content)
        assertEquals(
            File(project, ".pi/prompts/release.md").absolutePath,
            release["path"]!!.jsonPrimitive.content,
        )
    }

    @Test
    fun `without a project base there is no project group`() {
        val agent = agentWith("review" to "# Review")

        val result = PiManage.promptsList(null, agent)

        assertFalse(result.containsKey("projectDir"))
        assertTrue(result["homeDir"]!!.jsonPrimitive.content.isNotBlank())
        assertEquals(setOf("user"), scopes(result))
        assertEquals(setOf("review"), names(result))
    }

    @Test
    fun `reads description and argument-hint from front-matter`() {
        val body = "---\ndescription: Review the diff\nargument-hint: <files>\n---\n# Body\n"
        val agent = agentWith("review" to body)

        val row = template(PiManage.promptsList(null, agent), "review")

        assertEquals("Review the diff", row["description"]!!.jsonPrimitive.content)
        assertEquals("<files>", row["argumentHint"]!!.jsonPrimitive.content)
    }

    @Test
    fun `falls back to the first body line without front-matter`() {
        val agent = agentWith("notes" to "# My notes\n\nbody text")

        val row = template(PiManage.promptsList(null, agent), "notes")

        assertEquals("My notes", row["description"]!!.jsonPrimitive.content)
        assertFalse(row.containsKey("argumentHint"))
    }

    // -- save / read / delete (T6 / FR-4、FR-5) --------------------------------

    @Test
    fun `save writes the file and read returns it`() {
        val agent = tempDir()
        val body = "# Draft a note\n"

        val save = PiManage.promptSave(params("draft", "user", body), null, trusted = true, agentDir = agent)

        assertTrue(ok(save), "save failed: " + errorText(save))
        assertTrue(save["path"]!!.jsonPrimitive.content.endsWith("draft.md"))
        assertFalse(save.containsKey("backedUp"), "a fresh file has nothing to back up")
        assertEquals(body, File(agent, "prompts/draft.md").readText())

        val read = PiManage.promptRead(params("draft", "user"), null, agentDir = agent)
        assertTrue(ok(read))
        assertEquals(body, read["text"]!!.jsonPrimitive.content)
        assertTrue(read["path"]!!.jsonPrimitive.content.endsWith("draft.md"))
    }

    @Test
    fun `overwriting backs up the previous file`() {
        val agent = agentWith("review" to "OLD CONTENT")

        val save = PiManage.promptSave(params("review", "user", "NEW CONTENT"), null, trusted = true, agentDir = agent)

        assertTrue(ok(save), "save failed: " + errorText(save))
        assertEquals("true", save["backedUp"]!!.jsonPrimitive.content)
        assertEquals("OLD CONTENT", File(agent, "prompts/review.md.bak").readText())
        assertEquals("NEW CONTENT", File(agent, "prompts/review.md").readText())
    }

    @Test
    fun `rejects illegal names without writing anything`() {
        val agent = tempDir()
        val illegal = listOf(
            "../evil", "..", "a/b", "a\\b", "Bad_Name", "a b", "",
            "a".repeat(65), "-lead", "trail-",
        )

        for (name in illegal) {
            val result = PiManage.promptSave(params(name, "user", "# x"), null, trusted = true, agentDir = agent)
            assertEquals("false", result["ok"]!!.jsonPrimitive.content, "name [" + name + "] must be rejected")
            assertTrue(result["error"] != null, "name [" + name + "] must carry an error")
        }

        val dir = File(agent, "prompts")
        assertFalse(dir.exists() && dir.listFiles()?.isNotEmpty() == true, "no file may land on disk")
    }

    @Test
    fun `accepts a sixty-four char name and a digit-leading name`() {
        val agent = tempDir()
        val long = "a".repeat(64)

        val first = PiManage.promptSave(params(long, "user", "# long"), null, trusted = true, agentDir = agent)
        val second = PiManage.promptSave(params("9g", "user", "# digit"), null, trusted = true, agentDir = agent)

        assertTrue(ok(first), "64 chars must be accepted: " + errorText(first))
        assertTrue(ok(second), "digit-leading names must be accepted: " + errorText(second))
        assertEquals(2, File(agent, "prompts").listFiles()!!.size)
    }

    @Test
    fun `rejects unclosed front-matter and leaves the old file untouched`() {
        val agent = agentWith("broken" to "ORIGINAL")
        val unclosed = "---\ndescription: half open\n"

        val overwrite = PiManage.promptSave(params("broken", "user", unclosed), null, trusted = true, agentDir = agent)
        assertEquals("false", overwrite["ok"]!!.jsonPrimitive.content)
        assertEquals("ORIGINAL", File(agent, "prompts/broken.md").readText())
        assertFalse(File(agent, "prompts/broken.md.bak").exists())

        val fresh = PiManage.promptSave(params("fresh", "user", unclosed), null, trusted = true, agentDir = agent)
        assertEquals("false", fresh["ok"]!!.jsonPrimitive.content)
        assertFalse(File(agent, "prompts/fresh.md").exists())
    }

    @Test
    fun `delete removes the file and refuses a second time`() {
        val agent = agentWith("review" to "# Review")

        val delete = PiManage.promptDelete(params("review", "user"), null, trusted = true, agentDir = agent)
        assertTrue(ok(delete), "delete failed: " + errorText(delete))
        assertFalse(File(agent, "prompts/review.md").exists())

        val again = PiManage.promptDelete(params("review", "user"), null, trusted = true, agentDir = agent)
        assertEquals("false", again["ok"]!!.jsonPrimitive.content)
    }

    // -- trust gate + scope routing (T6 / FR-8) ---------------------------------

    @Test
    fun `project scope writes are gated on trust`() {
        val agent = tempDir()
        val project = tempDir()
        File(project, ".pi/prompts").mkdirs()

        val refused = PiManage.promptSave(params("note", "project", "# x"), project.absolutePath, trusted = false, agentDir = agent)
        assertEquals("false", refused["ok"]!!.jsonPrimitive.content)
        assertEquals("untrusted", refused["code"]!!.jsonPrimitive.content)
        assertFalse(File(project, ".pi/prompts/note.md").exists())

        val allowed = PiManage.promptSave(params("note", "project", "# x"), project.absolutePath, trusted = true, agentDir = agent)
        assertTrue(ok(allowed), "trusted save failed: " + errorText(allowed))
        assertTrue(File(project, ".pi/prompts/note.md").isFile)

        val refusedDelete = PiManage.promptDelete(params("note", "project"), project.absolutePath, trusted = false, agentDir = agent)
        assertEquals("untrusted", refusedDelete["code"]!!.jsonPrimitive.content)
        assertTrue(File(project, ".pi/prompts/note.md").exists(), "an untrusted delete must not remove the file")

        // User scope never needs the project trust bit.
        val userSave = PiManage.promptSave(params("mine", "user", "# x"), null, trusted = false, agentDir = agent)
        assertTrue(ok(userSave), "user scope ignores trust: " + errorText(userSave))
    }

    @Test
    fun `project scope without a project base is refused`() {
        val agent = tempDir()

        val result = PiManage.promptSave(params("note", "project", "# x"), null, trusted = true, agentDir = agent)

        assertEquals("false", result["ok"]!!.jsonPrimitive.content)
        assertTrue(errorText(result).isNotBlank())
        assertFalse(File(agent, "prompts/note.md").exists())
    }
}
