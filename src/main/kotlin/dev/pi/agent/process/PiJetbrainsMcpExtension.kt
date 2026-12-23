package dev.pi.agent.process

import com.intellij.openapi.diagnostic.Logger
import java.io.File

/**
 * Installs the bundled JetBrains MCP session-level registration extension
 * (spec 20260711-104919).
 *
 * The extension calls pi.registerMcpServer() on every agent start — the IDE's
 * MCP endpoint is available to that pi process only (session-scoped, never
 * written to mcp.json). Loaded with `pi --extension <path>`, next to the
 * approval / model-reload / pi-env extensions, so only plugin-launched pi
 * processes are affected.
 *
 * Edge E (2026-12-20): extraction failures used to degrade silently — pi
 * started without the extension and the manage row sat at "pending" forever,
 * so the user could not tell a slow start from a broken one. The failure is
 * now RECORDED in a marker file next to the extension, and the manage row
 * reads it back as an explicit error. The failure still degrades the same way
 * (pi runs without the extension) — what changed is that the user is told.
 */
object PiJetbrainsMcpExtension {
    private val LOG = Logger.getInstance(PiJetbrainsMcpExtension::class.java)

    // No leading slash: PluginClassLoader resolves root-relative paths.
    private const val EXTENSION_RESOURCE = "pi-jetbrains-mcp/pi-jetbrains-mcp.js"
    private const val EXTENSION_FILE_NAME = "pi-jetbrains-mcp.js"

    /**
     * Where the last extraction failure is recorded. Lives beside the
     * extension in the plugin's own config dir, so it is per-install and
     * never touches anything of the user's.
     */
    private const val FAILURE_FILE_NAME = "pi-jetbrains-mcp.extension-error"

    /**
     * Extracts the extension into the plugin's config dir, overwriting on
     * every start so upgrades propagate. Returns null when extraction failed
     * — pi then starts without it and session registration stays off.
     *
     * On failure the reason is recorded (see [failureFile]) so the manage
     * panel can report it instead of showing "pending" forever.
     */
    fun ensureExtensionInstalled(): File? {
        return try {
            val dir = PiApprovalSupport.agentDir()
            if (!dir.isDirectory && !dir.mkdirs()) {
                val reason = "cannot create the pi-agent config dir"
                LOG.warn("$reason: $dir")
                recordFailure(reason)
                return null
            }
            val out = File(dir, EXTENSION_FILE_NAME)
            val resource = PiJetbrainsMcpExtension::class.java.classLoader.getResourceAsStream(EXTENSION_RESOURCE)
            if (resource == null) {
                val reason = "the bundled extension resource is missing"
                LOG.warn("$reason: $EXTENSION_RESOURCE")
                recordFailure(reason)
                return null
            }
            resource.use { input -> out.outputStream().use { input.copyTo(it) } }
            // The extraction worked: the previous failure (if any) is stale
            // now, and leaving it would keep reporting a fixed failure.
            clearFailure()
            out
        } catch (e: Exception) {
            LOG.warn("failed to install pi-jetbrains-mcp extension", e)
            recordFailure(e.message ?: e::class.java.simpleName)
            null
        }
    }

    /**
     * The file the last extraction failure is recorded in.
     *
     * Exposed so a test can point the implementation at a temp dir; the
     * production path is [failureFile] in the plugin's config dir.
     */
    internal fun failureFile(agentDir: File = PiApprovalSupport.agentDir()): File =
        File(agentDir, FAILURE_FILE_NAME)

    /**
     * The recorded extraction failure, or null when the last extraction
     * worked (or never ran).
     */
    internal fun readFailure(agentDir: File = PiApprovalSupport.agentDir()): String? {
        val file = failureFile(agentDir)
        if (!file.isFile) return null
        return runCatching { file.readText().trim().ifBlank { null } }.getOrNull()
    }

    /** Records the reason of a failed extraction. Best-effort: never throws. */
    internal fun recordFailure(reason: String, agentDir: File = PiApprovalSupport.agentDir()) {
        runCatching { failureFile(agentDir).writeText(reason) }
            .onFailure { LOG.warn("cannot record the pi-jetbrains-mcp extension failure", it) }
    }

    /** Drops a recorded failure — the extraction worked again. */
    internal fun clearFailure(agentDir: File = PiApprovalSupport.agentDir()) {
        runCatching { failureFile(agentDir).delete() }
    }
}
