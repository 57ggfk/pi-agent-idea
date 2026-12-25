package dev.pi.agent.suggestion

import com.intellij.openapi.diagnostic.Logger
import dev.pi.agent.process.OsProcess
import dev.pi.agent.process.PiLocator
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Issue #42 — optional one-shot `pi -p` follow-up suggestion, layered on top of
 * the web store's offline local rules.
 *
 * Mirrors [dev.pi.agent.title.TitleGenerator] for the three real-machine
 * lessons that shaped it: Windows `cmd /d /c` is a parser (no newlines, quotes
 * or `%` in argv, so the context travels on stdin), a GUI-launched IDE has no
 * TTY (stdin must be a file with real EOF), and a piped stdout can hang on an
 * orphaned child (output goes to a temp file plus a process-tree kill on
 * timeout). `--no-session --no-tools --no-extensions --no-mcp` keeps the call
 * out of the session list and away from credentials, tools and MCP servers.
 *
 * Best effort by design: every failure returns `{error: …}` and never throws,
 * so the frontend silently keeps the local rule's suggestion.
 */
object PiSuggestionGenerator {
    private val LOG = Logger.getInstance(PiSuggestionGenerator::class.java)

    private const val TIMEOUT_SECONDS = 15L
    private const val USER_CLIP = 600
    private const val ASSISTANT_CLIP = 400
    private const val STATUS_CLIP = 200
    private const val MAX_SUGGESTION_LENGTH = 120

    /** Single line, no `"` and no `%`: it is an argv entry of `cmd /c` on Windows. */
    private val SYSTEM_PROMPT = "You suggest ONE short next step for a coding assistant's user. " +
        "Reply with ONLY that suggestion on a single line: no quotes, no markdown, no bullet, " +
        "no explanation. At most 20 words. Use the same language as the user's message. " +
        "Match the situation: if the run failed or needs approval, suggest the concrete fix or " +
        "response; if it finished, suggest a useful follow-up (e.g. tests, review, edge cases)."

    fun generate(
        piPath: String,
        user: String,
        assistant: String,
        status: String,
        provider: String?,
        modelId: String?,
    ): JsonObject {
        if (user.isBlank() && assistant.isBlank()) {
            return failure("suggestion context is empty")
        }
        val out = run(
            piPath,
            buildCommand(piPath, provider, modelId),
            prompt(user, assistant, status),
        ) ?: return failure("pi one-shot failed or timed out")
        val suggestion = cleanOutput(out) ?: return failure("pi produced no usable suggestion")
        return buildJsonObject { put("suggestion", suggestion) }
    }

    /** Visible for tests: the exact argv a suggestion call spawns. */
    fun buildCommand(
        piPath: String,
        provider: String?,
        modelId: String?,
    ): List<String> {
        val args = mutableListOf(
            "--no-session", "--no-tools", "--no-extensions", "--no-mcp",
            "-p", "--system-prompt", SYSTEM_PROMPT,
        )
        if (!provider.isNullOrBlank() && !modelId.isNullOrBlank()) {
            args += listOf("--provider", provider, "--model", modelId)
        }
        return PiLocator.spawnCommand(piPath, args)
    }

    /** Visible for tests: the clipped context on stdin, never argv. */
    fun prompt(user: String, assistant: String, status: String): String =
        "User: ${clip(user, USER_CLIP)}\n\n" +
            "Assistant: ${clip(assistant, ASSISTANT_CLIP)}\n\n" +
            "Status: ${clip(status, STATUS_CLIP)}\n"

    /** Visible for tests: first non-blank line, unwrapped quotes, flattened and capped. */
    fun cleanOutput(raw: String): String? {
        val line = raw.lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: return null
        // A fenced markdown/code block is not a suggestion: reject the whole
        // output even if the first line alone looks like a bare fence.
        if (line.startsWith("```") || line.contains("```")) return null
        var body = line
        if (body.length >= 2) {
            val pairs = listOf('"' to '"', '\'' to '\'', '`' to '`', '“' to '”', '‘' to '’', '「' to '」', '『' to '』')
            val pair = pairs.firstOrNull { body.first() == it.first && body.last() == it.second }
            if (pair != null) {
                body = body.substring(1, body.length - 1).trim()
            }
        }
        body = body.replace(Regex("\\s+"), " ").trim()
        return clip(body, MAX_SUGGESTION_LENGTH)
    }

    private fun clip(s: String, max: Int): String =
        if (s.codePointCount(0, s.length) <= max) s else s.substring(0, s.offsetByCodePoints(0, max))

    private fun run(piPath: String, command: List<String>, stdinText: String): String? {
        val outFile = File.createTempFile("pi-suggest-", ".txt")
        val inFile = File.createTempFile("pi-suggest-in-", ".txt")
        try {
            inFile.writeText(stdinText, Charsets.UTF_8)
            val pb = ProcessBuilder(command)
                .redirectInput(ProcessBuilder.Redirect.from(inFile))
                .redirectOutput(ProcessBuilder.Redirect.to(outFile))
                .redirectErrorStream(true)
            OsProcess.augmentPathEnv(pb, listOfNotNull(PiLocator.nodeBinDirFor(piPath)))
            val proc = pb.start()
            val finished = proc.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS)
            if (!finished) {
                proc.descendants().forEach { it.destroyForcibly() }
                proc.destroyForcibly()
                LOG.warn("suggestion.generate: pi one-shot timed out after ${TIMEOUT_SECONDS}s")
                return null
            }
            val out = OsProcess.decodeOutput(outFile.readBytes())
            if (proc.exitValue() != 0) {
                LOG.warn("suggestion.generate: pi exited ${proc.exitValue()}: ${out.take(200)}")
                return null
            }
            return out
        } catch (e: Exception) {
            LOG.warn("suggestion.generate: spawn failed: ${e.message}")
            return null
        } finally {
            outFile.delete()
            inFile.delete()
        }
    }

    private fun failure(message: String): JsonObject = buildJsonObject { put("error", message) }
}
