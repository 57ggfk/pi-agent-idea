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
 *     API to ask the running IDE for its port.
 *  2. The port is not fixed AND not persisted: the IDE computes it from a
 *     base (64342) plus a per-product offset, and on 2026.2.3 the
 *     `<config>/options/mcpServer.xml` it writes carries only
 *     `enableMcpServer` — the port it settled on is not written down
 *     anywhere in the config directory.
 *
 * So the settings page can tell the user WHETHER the IDE's server is
 * switched on (read from that file), but it cannot know the port: the
 * feature stays disabled until the user types the port, which they can
 * read off the IDE's own settings page. The port is never guessed.
 */
object JetBrainsMcpServer {

    /** The name the IDE's server is registered under in pi's mcp.json. */
    const val SERVER_NAME = "jetbrains-mcp"

    /** The streamable-HTTP route the IDE serves (the SSE route is /sse). */
    const val DEFAULT_PATH = "/stream"

    /**
     * pi's `deferred` exposure: the tools are not written into every
     * system prompt; the model loads them when it needs them.
     */
    const val DEFERRED_EXPOSURE = "deferred"

    /**
     * pi's `direct` exposure: every tool is declared to the model like a
     * built-in tool. Fastest, but the declarations ride along in every
     * conversation.
     */
    const val DIRECT_EXPOSURE = "direct"

    /**
     * The exposure the plugin writes when the user has not chosen one.
     *
     * `deferred` is the default: the IDE's tool set is large, and its
     * declarations would otherwise be paid for in every conversation.
     */
    const val DEFAULT_EXPOSURE = DEFERRED_EXPOSURE

    /**
     * How much of the prompt the IDE's tool declarations cost, measured.
     *
     * Measured on IntelliJ IDEA 2026.2.3 against its own MCP server: 59
     * tools, whose name + description + inputSchema together are 92,658
     * characters. At roughly 4 characters per token that is about 23,000
     * tokens of tool documentation — which is why `deferred` is the
     * default and why `direct` carries a warning in the settings UI.
     */
    const val TOOL_COUNT = 59

    /** The measured size of the tool declarations, in tokens (estimated). */
    const val DIRECT_TOKEN_COST = 23000

    /** What the settings page shows and writes: where the IDE's server is. */
    data class Endpoint(
        val url: String,
        val port: Int,
        val path: String,
        /** False when the port was typed by the user rather than detected. */
        val detected: Boolean = true,
    ) {
        /** The endpoint as pi's mcp.json wants it. */
        fun asServerEntry(exposure: String = DEFAULT_EXPOSURE): JsonObject = buildJsonObject {
            put("name", JsonPrimitive(SERVER_NAME))
            put("url", JsonPrimitive(url))
            put("exposure", JsonPrimitive(exposure))
            put("description", JsonPrimitive("IntelliJ IDEA MCP server"))
        }
    }

    /**
     * What the IDE's own settings file says about its MCP server.
     *
     * `enabled` is read from `enableMcpServer` — that IS written down,
     * so the settings page can tell the user whether the switch in the IDE
     * is on. `port` is whatever the file happens to carry: on 2026.2.3 it
     * carries none, so the port stays unknown and the user types it.
     */
    data class IdeState(
        /** True when the IDE's MCP server is switched on. */
        val enabled: Boolean = false,
        /** The port, when the file happens to record one. */
        val port: Int? = null,
    ) {
        /** The endpoint, or null when the port is not known. */
        val endpoint: Endpoint?
            get() = port?.let { Endpoint("http://127.0.0.1:$it$DEFAULT_PATH", it, DEFAULT_PATH) }
    }

    /**
     * Reads the IDE's MCP server state from its own settings file.
     *
     * The file lives in <config>/options/mcpServer.xml. A missing file
     * means the server was never enabled — that is the normal state, not
     * an error.
     */
    fun readIdeState(configRoots: List<File> = ideConfigRoots()): IdeState {
        for (root in configRoots) {
            val file = File(root, "options/mcpServer.xml")
            if (!file.isFile) continue
            val xml = file.readText()
            return IdeState(
                enabled = isEnabled(xml),
                port = readPort(xml),
            )
        }
        return IdeState()
    }

    /**
     * The endpoint of the running IDE, or null when the port is not known.
     *
     * There is deliberately NO fallback to a default port: the IDE derives
     * its port from a base plus a per-product offset and does not record it,
     * so a guessed port would silently point at the wrong server (or at
     * nothing). The caller disables the feature instead and lets the user
     * type the port they can read off the IDE's settings page.
     */
    fun detectEndpoint(configRoots: List<File> = ideConfigRoots()): Endpoint? =
        readIdeState(configRoots).endpoint

    /**
     * Whether the IDE's MCP server is switched on.
     *
     * The IDE writes `<option name="enableMcpServer" value="true" />`;
     * anything other than an explicit "true" counts as off.
     */
    internal fun isEnabled(xml: String): Boolean =
        Regex("name=\"enableMcpServer\"\\s+value=\"true\"").containsMatchIn(xml)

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
     * The endpoint for a port the user typed.
     */
    fun endpointForPort(port: Int): Endpoint =
        Endpoint("http://127.0.0.1:$port$DEFAULT_PATH", port, DEFAULT_PATH, detected = false)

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