package dev.pi.agent.suggestion

import java.io.File
import org.junit.jupiter.api.condition.EnabledOnOs
import org.junit.jupiter.api.condition.OS
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class PiSuggestionGeneratorTest {

    @Test
    fun `command is ephemeral toolless and uses the current provider and model`() {
        val cmd = PiSuggestionGenerator.buildCommand("/pi", "openrouter", "openrouter/free")
        assertTrue(cmd.contains("--no-session"), cmd.toString())
        assertTrue(cmd.contains("--no-tools"), cmd.toString())
        assertTrue(cmd.contains("--no-extensions"), cmd.toString())
        assertTrue(cmd.contains("--no-mcp"), cmd.toString())
        assertTrue(cmd.contains("-p"), cmd.toString())
        assertTrue(cmd.contains("--provider") && cmd.contains("openrouter"), cmd.toString())
        assertTrue(cmd.contains("--model") && cmd.contains("openrouter/free"), cmd.toString())
        val at = cmd.indexOf("--system-prompt")
        assertTrue(at >= 0 && cmd[at + 1].contains("suggestion", ignoreCase = true), cmd.toString())
        for (arg in cmd) {
            assertTrue(!arg.contains('\n') && !arg.contains('\r'), "newline in argv: $arg")
            assertTrue(!arg.contains('"'), "quote in argv: $arg")
            assertTrue(!arg.contains('%'), "percent in argv: $arg")
        }
    }

    @Test
    fun `provider and model ride along only when both are known`() {
        val half = PiSuggestionGenerator.buildCommand("/pi", "openrouter", null)
        assertTrue(!half.contains("--provider"), half.toString())
    }

    @Test
    fun `stdin carries clipped context and status clues, never argv`() {
        val prompt = PiSuggestionGenerator.prompt(
            user = "修".repeat(2000),
            assistant = "回".repeat(2000),
            status = "429 rate limit exceeded",
        )
        assertEquals(600, prompt.substringAfter("User: ").substringBefore("\n\nAssistant: ").length)
        assertEquals(400, prompt.substringAfter("Assistant: ").substringBefore("\n\nStatus: ").length)
        assertTrue(prompt.contains("Status: 429 rate limit exceeded"), prompt)
        assertTrue(prompt.endsWith("\n"))
    }

    @Test
    fun `cleanOutput returns a single short line without quotes or chatter`() {
        assertEquals("Add a regression test", PiSuggestionGenerator.cleanOutput("\n\n  \"Add a regression test\" \n\nextra"))
        assertEquals("补充单元测试", PiSuggestionGenerator.cleanOutput("「补充单元测试」"))
        assertEquals(null, PiSuggestionGenerator.cleanOutput("  \n "))
        assertEquals(null, PiSuggestionGenerator.cleanOutput("```\ncode\n```"))
        assertEquals(120, PiSuggestionGenerator.cleanOutput("词".repeat(300))?.length)
    }

    @Test
    fun `blank context is refused without spawning pi`() {
        val result = PiSuggestionGenerator.generate("/nonexistent-pi", "", "", "", null, null)
        assertTrue(result["error"] != null, result.toString())
    }

    private fun fakePi(body: String): File =
        File(System.getProperty("java.io.tmpdir"), "fake-pi-suggest-${System.nanoTime()}").apply {
            writeText("#!/bin/sh\n$body\n")
            setExecutable(true)
            deleteOnExit()
        }

    @Test
    @EnabledOnOs(OS.MAC, OS.LINUX)
    fun `a happy one-shot returns the cleaned suggestion`() {
        val result = PiSuggestionGenerator.generate(
            fakePi("echo '\"Add a regression test\"'").path,
            "fix login",
            "fixed",
            "idle",
            null,
            null,
        )
        assertEquals("Add a regression test", result["suggestion"]?.toString()?.trim('"'))
    }

    @Test
    @EnabledOnOs(OS.MAC, OS.LINUX)
    fun `a non-zero exit becomes an error entry never a suggestion`() {
        val result = PiSuggestionGenerator.generate(
            fakePi("echo 'API key not found' >&2; exit 1").path,
            "fix login",
            "fixed",
            "idle",
            null,
            null,
        )
        assertNotNull(result["error"], result.toString())
        assertEquals(null, result["suggestion"], result.toString())
    }
}
