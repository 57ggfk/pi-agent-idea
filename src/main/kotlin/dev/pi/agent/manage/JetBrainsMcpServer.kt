package dev.pi.agent.manage

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import java.io.File

/**
 * The IntelliJ Platform's own MCP server, as seen from this plugin.
 *
 * The IDE ships an "MCP Server" bundled plugin (id com.intellij.mcpServer)
 * since 2025.2: Settings | Tools | MCP Server. When enabled, the IDE serves
 * an MCP endpoint over streamable HTTP on http://127.0.0.1:<port>/stream
 * (the older SSE route is /sse).
 *
 * Two hard facts shape this file:
 *
 *  1. The IDE's server classes live in a bundled plugin, not in the
 *     platform, and that plugin does not exist in the 2024.3.1 release this
 *     plugin compiles against (nor in 2023.3, our floor). So there is no
 *     API to ask the running IDE for its port - the endpoint has to be
 *     discovered from the IDE's own settings file or configured by hand.
 *  2. The port is not fixed: the IDE computes it from a base (64342) plus
 *     a per-product offset, so two IDEs can listen on different ports at
 *     the same time.
 *
 * So the settings page offers the endpoint as a detected best guess with
 * an editable port and path, and never pretends to know more than it does.
 */
object JetBrainsMcpServer {

    /** The name the IDE's server is registered under in pi's mcp.json. */
    const val SERVER_NAME = "jetbrains-mcp"

    /** The base port the IDE derives its port from (product offset aside). */
    const val DEFAULT_PORT = 64342

    /** The streamable-HTTP route the IDE serves (the SSE route is /sse). */
    const val DEFAULT_PATH = "/stream"

    /**
     * "The model calls it directly" - pi's direct exposure declares the
     * server's tools to the model like built-in tools (pi docs/mcp.md).
     * The IDE's tool set is large, so this is a deliberate trade-off and
     * is spelled out in the settings UI.
     */
    const val DIRECT_EXPOSURE = "direct"

    /** What the settings page shows and writes: where the IDE's server is. */
    data class Endpoint(
        val url: String,
        val port: Int,
        val path: String,
        /** False when the port is the guessed default rather than detected. */
        val detected: Boolean = true,
    ) {
        /** The endpoint as pi's mcp.json wants it. */
        fun asServerEntry(exposure: String = DIRECT_EXPOSURE): JsonObject = buildJsonObject {
            put("name", JsonPrimitive(SERVER_NAME))
            put("url", JsonPrimitive(url))
            put("exposure", JsonPrimitive(exposure))
            put("description", JsonPrimitive("IntelliJ IDEA MCP server"))
        }
    }

    /**
     * The endpoint of the running IDE, or null when it cannot be told.
     *
     * The IDE persists its port in <config>/options/mcpServer.xml; that
     * file is the only place the port is written down, so it is read from
     * there. A missing file means the server was never enabled (or the
     * config lives elsewhere) - the caller then falls back to the default
     * port and says so.
     */
    fun detectEndpoint(configRoots: List<File> = ideConfigRoots()): Endpoint? {
        for (root in configRoots) {
            val file = File(root, "options/mcpServer.xml")
            if (!file.isFile) continue
            val port = readPort(file.readText()) ?: continue
            return Endpoint("http://127.0.0.1:$port$DEFAULT_PATH", port, DEFAULT_PATH)
        }
        return null
    }

    /**
     * Reads mcpServerPort out of the IDE's settings XML.
     *
     * The file is the IDE's own, so this is a narrow read of one option -
     * no XML parser, just the one attribute. A file we cannot read is
     * treated as "no port known" rather than an error.
     */
    internal fun readPort(xml: String): Int? {
        for (pattern in PORT_PATTERNS) {
            val match = pattern.find(xml) ?: continue
            val port = match.groupValues[1].toIntOrNull() ?: continue
            return port
        }
        return null
    }

    /**
     * The port option as the IDE writes it.
     *
     * The IDE persists settings as `<option name="mcpServerPort"
     * value="64352" />`, so the attribute form is the one that matters;
     * the plain `mcpServerPort="64352"` form is accepted as well so a
     * hand-written or older config still reads.
     */
    private val PORT_PATTERNS = listOf(
        Regex("name=\"mcpServerPort\"\\s+value=\"(\\d+)\""),
        Regex("mcpServerPort\\s*=\\s*\"(\\d+)\""),
    )

    /**
     * Where the IDE keeps its settings, newest layout first.
     *
     * The IDE writes into <config>/options/<product><version>.xml; the
     * product folder is IntelliJIdea<version> for IDEA and a sibling for
     * the other JetBrains IDEs. The list is built from the config root the
     * IDE itself is using (<APPDATA>/JetBrains), so a machine with
     * several IDEs is scanned rather than guessed at.
     */
    fun ideConfigRoots(): List<File> {
        val appData = System.getenv("APPDATA") ?: return emptyList()
        val jetbrains = File(appData, "JetBrains")
        if (!jetbrains.isDirectory) return emptyList()
        return jetbrains.listFiles()?.filter { it.isDirectory }?.sortedByDescending { it.name } ?: emptyList()
    }

    /**
     * The endpoint the settings page starts from: the detected one when the
     * IDE told us, otherwise the default port with the flag off so the UI
     * can say the value is a guess.
     */
    fun defaultEndpoint(): Endpoint {
        val detected = detectEndpoint()
        if (detected != null) return detected
        return Endpoint(
            url = "http://127.0.0.1:$DEFAULT_PORT$DEFAULT_PATH",
            port = DEFAULT_PORT,
            path = DEFAULT_PATH,
            detected = false,
        )
    }

    /**
     * True when pi already has an entry for the IDE's server. The settings
     * page uses it to show "already configured" instead of offering a
     * duplicate add.
     */
    fun isConfigured(agentDir: File = PiCliRunner.agentDir()): Boolean {
        val file = PiMcpConfig.fileFor(PiMcpConfig.SCOPE_GLOBAL, null, agentDir) ?: return false
        if (!file.isFile) return false
        return runCatching {
            val root = Json.parseToJsonElement(file.readText()) as? JsonObject
            val servers = root?.get("mcpServers") as? JsonObject
            servers?.containsKey(SERVER_NAME) == true
        }.getOrDefault(false)
    }
}