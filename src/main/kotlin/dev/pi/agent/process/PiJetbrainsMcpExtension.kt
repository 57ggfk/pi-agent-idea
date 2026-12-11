package dev.pi.agent.process

import com.intellij.openapi.diagnostic.Logger
import java.io.File

/**
 * Installs the bundled JetBrains MCP session-level registration extension
 * (spec 20261211-104919).
 *
 * The extension calls pi.registerMcpServer() on every agent start — the IDE's
 * MCP endpoint is available to that pi process only (session-scoped, never
 * written to mcp.json). Loaded with `pi --extension <path>`, next to the
 * approval / model-reload / pi-env extensions, so only plugin-launched pi
 * processes are affected. Extraction failures degrade: pi runs without the
 * extension and session registration simply stays off (FR-001).
 */
object PiJetbrainsMcpExtension {
    private val LOG = Logger.getInstance(PiJetbrainsMcpExtension::class.java)

    // No leading slash: PluginClassLoader resolves root-relative paths.
    private const val EXTENSION_RESOURCE = "pi-jetbrains-mcp/pi-jetbrains-mcp.js"
    private const val EXTENSION_FILE_NAME = "pi-jetbrains-mcp.js"

    /**
     * Extracts the extension into the plugin's config dir, overwriting on
     * every start so upgrades propagate. Returns null when extraction failed
     * — pi then starts without it and session registration stays off.
     */
    fun ensureExtensionInstalled(): File? {
        return try {
            val dir = PiApprovalSupport.agentDir()
            if (!dir.isDirectory && !dir.mkdirs()) {
                LOG.warn("cannot create pi-agent config dir: $dir")
                return null
            }
            val out = File(dir, EXTENSION_FILE_NAME)
            val resource = PiJetbrainsMcpExtension::class.java.classLoader.getResourceAsStream(EXTENSION_RESOURCE)
            if (resource == null) {
                LOG.warn("pi-jetbrains-mcp extension resource missing: $EXTENSION_RESOURCE")
                return null
            }
            resource.use { input -> out.outputStream().use { input.copyTo(it) } }
            out
        } catch (e: Exception) {
            LOG.warn("failed to install pi-jetbrains-mcp extension", e)
            null
        }
    }
}
