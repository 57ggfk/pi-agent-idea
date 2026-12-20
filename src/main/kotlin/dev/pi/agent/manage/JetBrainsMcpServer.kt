package dev.pi.agent.manage

import com.intellij.openapi.application.PathManager
import com.intellij.openapi.diagnostic.Logger
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File

/**
 * The IntelliJ Platform's own MCP server, as seen from this plugin.
 *
 * The IDE ships an "MCP Server" bundled plugin (id com.intellij.mcpServer)
 * since 2025.2: Settings | Tools | MCP Server. When enabled, the IDE serves
 * an MCP endpoint over streamable HTTP on http://127.0.0.1:<port>/stream
 * (the older SSE route is /sse).
 *
 * Where the port comes from — three sources, in this order:
 *
 *  1. [SOURCE_CONFIG]: the IDE's own settings file
 *     `<config>/options/mcpServer.xml`. When it carries an
 *     `mcpServerPort` option, that is the port. (On 2026.2.3 it does not
 *     carry one, but a future version may.)
 *  2. [SOURCE_RUNNING]: the running IDE's discovery record,
 *     `<APPDATA>/JetBrains/discovery/<pid>-ide-instance.json`, whose
 *     `properties.mcpServerUrl` carries the full endpoint URL. This is
 *     where the port actually lives on 2026.2.3 — the IDE writes it there
 *     when the MCP server starts.
 *  3. [SOURCE_MANUAL]: what the user types into the settings page.
 *     Always wins over the others: a typed value is an explicit
 *     instruction.
 *
 * When none of the three yields a port the feature stays disabled and
 * the user is asked for the port. The port is never guessed.
 */
object JetBrainsMcpServer {
    private val LOG = Logger.getInstance(JetBrainsMcpServer::class.java)

    /**
     * The default name this IDE's server is registered under.
     *
     * Plain `jetbrains`: no `-mcp`, no product code. Every IDE owns its
     * own pi process and therefore its own in-memory registry, so two IDEs
     * using the same name never collide — the suffix only ever served as a
     * label for humans. A name typed in Settings wins over this default.
     */
    const val SERVER_NAME = "jetbrains"

    /**
     * The name older builds registered under in pi's global mcp.json.
     *
     * Kept ONLY so [PiMcpConfig.removeLegacyJetbrainsEntries] can still clean
     * those entries up (mcp.json takes precedence over the session-level
     * registration, so a leftover entry would shadow it). It is never used
     * for a new registration, and the new default `jetbrains` must NOT be
     * swept by that cleanup: a user may have written such an entry on purpose.
     */
    const val LEGACY_SERVER_NAME = "jetbrains-mcp"

    /** The streamable-HTTP route the IDE serves (the SSE route is /sse). */
    const val DEFAULT_PATH = "/stream"

    /** The port came from the IDE's own settings file. */
    const val SOURCE_CONFIG = "config"

    /** The port came from a running IDE's discovery record. */
    const val SOURCE_RUNNING = "running"

    /** The port was typed by the user. */
    const val SOURCE_MANUAL = "manual"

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

    /**
     * Reason shown when this IDE's MCP server is switched off but a session
     * registration still exists. #5: turning the IDE's MCP server off marks
     * the row unavailable WITHOUT unregistering it (the registration is
     * session-scoped and survives; turning it back on restores the row).
     */
    const val MCP_OFF_REASON = "MCP is off in this IDE"

    /**
     * Edge E (2026-12-20): the settings key that says the registration is
     * broken rather than still loading. The bundled extension could not be
     * written to disk, so no pi session will ever carry this server.
     *
     * A KEY, not a sentence: the manage panel renders it through its own
     * bundle, so a Chinese IDE never sees an English fragment. The panel
     * maps it to "manage.mcp.sessionHint.extensionFailed".
     */
    const val EXTENSION_FAILED_HINT = "settings.jetbrainsMcp.extensionFailed"

    /** The session config file's name prefix (the pid is appended). */
    const val SESSION_FILE_PREFIX = "pi-jetbrains-mcp-"

    /** The session config file's name suffix. */
    const val SESSION_FILE_SUFFIX = ".json"

    /** The marker file's name suffix (a session file plus `.marker`). */
    const val MARKER_FILE_SUFFIX = ".marker.json"

    /** The IDE's discovery record's name suffix. */
    const val DISCOVERY_FILE_SUFFIX = "-ide-instance.json"

    /**
     * The first JetBrains build line whose bundled MCP Server plugin exists
     * (2025.2 = 252). Older IDEs (down to the plugin's 233 floor) have no MCP
     * Server menu at all, so the settings block must be hidden there.
     */
    const val MCP_CAPABILITY_BASELINE = 252

    /**
     * Whether a running IDE can host a JetBrains MCP server. #15/#16: a pure
     * check on its reported baselineVersion — no API/class reference, so it
     * is safe to call on the 2023.3 floor. Null/older -> false.
     */
    fun isMcpCapable(baselineVersion: String?): Boolean {
        val text = baselineVersion?.trim() ?: return false
        // Two formats occur: the build-code form ("252", "261") and the
        // marketing form ("2025.2", "2026.2.3", "2024.3.1"). Normalise the
        // latter to a build code: 20YY.MINOR -> (YY % 100) * 10 + MINOR.
        val build = when {
            text.matches(Regex("20\\d{2}\\..*")) -> {
                val parts = text.split('.')
                val year = parts.getOrNull(0)?.toIntOrNull() ?: return false
                val minor = parts.getOrNull(1)?.toIntOrNull() ?: return false
                (year % 100) * 10 + minor
            }
            else -> text.takeWhile { it.isDigit() }.toIntOrNull() ?: return false
        }
        return build >= MCP_CAPABILITY_BASELINE
    }

    /**
     * Which settings hint to show. #11: when the IDE's MCP server is on but
     * no port has been published yet, say so — never fall through to "MCP is
     * off, go turn it on". Null means the normal port-based hint applies.
     */
    fun hintKey(enabled: Boolean, endpoint: String?): String? = when {
        endpoint != null -> null
        enabled -> "settings.jetbrainsMcp.enabledPortUnknown"
        else -> "settings.jetbrainsMcp.notDetected"
    }

    // -- #12 (2026-12-20): orphan temp file cleanup --------------------------
    //
    // Two families of pid-named files are left behind when an IDE dies
    // without a clean shutdown (a crash, a SIGTERM, or the plugin being
    // disabled): the session pair in the system temp dir and the IDE's own
    // discovery record. They are harmless but they accumulate, and a stale
    // discovery record is worse than harmless — the plugin can pick up a
    // dead IDE's port.
    //
    // The rule is deliberately narrow: a file is deleted ONLY when the pid
    // in its name is provably not running. The current process's own pid is
    // never a candidate, whatever the liveness check says.

    /**
     * The pid in a session file's name, or null when the name is not ours.
     *
     * The session files are `pi-jetbrains-mcp-<ideCode>-<pid>.json` (and the
     * `.marker.json` twin). The product code may itself contain a dash, so
     * the pid is taken from the LAST dash-separated segment, not by splitting
     * on the first one.
     */
    internal fun sessionFilePid(name: String): Long? {
        if (!name.startsWith(SESSION_FILE_PREFIX)) return null
        // The marker file is the session file plus ".marker" — strip that
        // first, then the plain ".json" of the session file.
        val stem = when {
            name.endsWith(MARKER_FILE_SUFFIX) -> name.removeSuffix(MARKER_FILE_SUFFIX)
            name.endsWith(SESSION_FILE_SUFFIX) -> name.removeSuffix(SESSION_FILE_SUFFIX)
            else -> return null
        }
        val pidPart = stem.substringAfterLast('-')
        return pidPart.toLongOrNull()
    }

    /**
     * The pid in a discovery record's name (`<pid>-ide-instance.json`), or
     * null when the name is not a discovery record.
     */
    internal fun discoveryFilePid(name: String): Long? {
        if (!name.endsWith(DISCOVERY_FILE_SUFFIX)) return null
        val pidPart = name.removeSuffix(DISCOVERY_FILE_SUFFIX)
        return pidPart.toLongOrNull()
    }

    /**
     * Deletes the pid-named files of processes that are provably gone.
     *
     * A file is a candidate only when its pid can be read out of the name;
     * a file whose name does not carry a pid is left alone (it is not ours).
     * The current pid is excluded explicitly, so a liveness check that
     * answers wrongly can never make the plugin delete its own files.
     *
     * The liveness check is injected so the rule can be tested without
     * spawning processes.
     *
     * @return the files that were deleted
     */
    internal fun sweepOrphanFiles(
        tempDir: File = systemTempDir(),
        discoveryDir: File = discoveryDir(),
        currentPid: Long = ProcessHandle.current().pid(),
        isAlive: (Long) -> Boolean = { pid ->
            ProcessHandle.of(pid).map { it.isAlive }.orElse(false)
        },
    ): List<File> {
        val removed = mutableListOf<File>()
        val candidates = mutableListOf<Pair<File, Long?>>()
        tempDir.listFiles()?.forEach { file ->
            candidates += file to sessionFilePid(file.name)
        }
        discoveryDir.listFiles()?.forEach { file ->
            candidates += file to discoveryFilePid(file.name)
        }
        for ((file, pid) in candidates) {
            // Not one of ours, or no pid to judge it by: leave it.
            if (pid == null) continue
            // This process's own files: never candidates.
            if (pid == currentPid) continue
            // A pid that is still running owns its files — another IDE
            // instance, or (impossibly) a process we do not own.
            if (isAlive(pid)) continue
            if (runCatching { file.delete() }.getOrDefault(false)) {
                removed += file
            }
        }
        return removed
    }

    /**
     * #9 (2026-12-20): the IDE's MCP port changed under a running pi session.
     *
     * The IDE publishes its endpoint in a discovery record; when the MCP
     * server restarts on a new port the record changes, but the pi process
     * that registered the OLD url keeps using it — nothing re-registers it
     * until that pi session restarts.
     *
     * The situation is detected by comparing what the running session
     * actually registered ([SessionRegistration.url]) with the endpoint the
     * IDE publishes right now. Only a genuinely different url counts: an
     * empty registration (nothing registered yet) or an empty endpoint (the
     * IDE has not published one) is NOT a port change.
     *
     * Pure on purpose: the settings page renders the hint, a unit test
     * pins the rule.
     */
    fun portChangedHintKey(registeredUrl: String?, liveUrl: String?): String? {
        val registered = registeredUrl?.trim().orEmpty()
        val live = liveUrl?.trim().orEmpty()
        if (registered.isEmpty() || live.isEmpty()) return null
        if (registered == live) return null
        return "settings.jetbrainsMcp.portChanged"
    }

    /** What the settings page shows and writes: where the IDE's server is. */
    data class Endpoint(
        val url: String,
        val port: Int,
        val path: String,
        /** Where the port came from: config / running / manual. */
        val source: String = SOURCE_RUNNING,
        /** False when the port was typed rather than read from the IDE. */
        val detected: Boolean = true,
    ) {
        /** The endpoint as pi's mcp.json wants it. */
        fun asServerEntry(exposure: String = DEFAULT_EXPOSURE): JsonObject = buildJsonObject {
            // The file-based (global mcp.json) entry, as older builds wrote
            // it. New registrations never use this path — they are
            // session-level and default to [SERVER_NAME] — so the name here
            // stays the legacy one that [PiMcpConfig.removeLegacyJetbrainsEntries]
            // knows how to clean up.
            put("name", JsonPrimitive(LEGACY_SERVER_NAME))
            put("url", JsonPrimitive(url))
            put("exposure", JsonPrimitive(exposure))
            put("description", JsonPrimitive("IntelliJ IDEA MCP server"))
        }
    }

    /**
     * What the plugin could learn about the IDE's MCP server.
     *
     * [enabled] is whether the IDE's own settings file says the server is
     * switched on. [endpoint] is the endpoint when a port was found —
     * from the settings file or from a running IDE's discovery record.
     * [candidates] holds every endpoint found, so a machine with several
     * IDEs running can offer the user a choice instead of silently
     * picking one.
     */
    data class IdeState(
        /** True when the IDE's MCP server is switched on. */
        val enabled: Boolean = false,
        /** The endpoint, or null when no port could be found. */
        val endpoint: Endpoint? = null,
        /** Every endpoint that was found, in discovery order. */
        val candidates: List<Endpoint> = emptyList(),
    )

    /**
     * Reads what the plugin can learn about the IDE's MCP server.
     *
     * The settings file is consulted first, then the discovery records of
     * the IDEs that are currently running. A discovery record only counts
     * when it carries `properties.mcpServerUrl` — an IDE whose MCP server
     * is off does not write that key, so PyCharm's record (no MCP server)
     * never competes with IDEA's.
     *
     * [projectPath] narrows the choice to the IDE that has the project
     * open, when that IDE is among the candidates.
     */
    fun readIdeState(
        configRoots: List<File> = ideConfigRoots(),
        discoveryDir: File = discoveryDir(),
        projectPath: String? = null,
    ): IdeState {
        var enabled = false
        val fromConfig = mutableListOf<Endpoint>()
        for (root in configRoots) {
            val file = File(root, "options/mcpServer.xml")
            if (!file.isFile) continue
            val xml = file.readText()
            if (isEnabled(xml)) enabled = true
            val port = readPort(xml) ?: continue
            fromConfig += Endpoint(
                url = "http://127.0.0.1:$port$DEFAULT_PATH",
                port = port,
                path = DEFAULT_PATH,
                source = SOURCE_CONFIG,
            )
        }

        val fromRunning = runningEndpoints(discoveryDir, projectPath)
        val candidates = fromConfig + fromRunning
        if (candidates.isEmpty()) return IdeState(enabled = enabled)
        // Prefer the endpoint of the IDE that has this project open; among
        // equals, the settings file wins (it is the IDE's own declaration).
        val preferred = candidates.firstOrNull { it.source == SOURCE_CONFIG }
            ?: candidates.first()
        return IdeState(
            enabled = enabled || fromRunning.isNotEmpty(),
            endpoint = preferred,
            candidates = candidates,
        )
    }

    /**
     * THIS IDE's own MCP endpoint, or null when it has none.
     *
     * The plugin runs inside the IDE process, so `ProcessHandle.current().pid()`
     * IS this IDE's pid — and the discovery record is named after it
     * (`<pid>-ide-instance.json`), carrying `properties.mcpServerUrl` =
     * this IDE's own MCP endpoint (measured: IDEA pid 31808 -> 64342,
     * WebStorm pid 19928 -> 64542). So the current IDE never has to guess
     * which running IDE it is, and never sees another IDE's port.
     *
     * Falls back to this IDE's own `options/mcpServer.xml` (its config dir
     * only) for the port, and reports whether its MCP server is switched on
     * at all — an IDE with the server off writes no `mcpServerUrl`, so the
     * answer is "not open yet", not "unknown port".
     */
    fun currentIdeEndpoint(
        configDir: File = PathManager.getConfigDir().toFile(),
        discoveryDir: File = discoveryDir(),
        pid: Long = ProcessHandle.current().pid(),
    ): IdeState {
        val record = File(discoveryDir, "$pid-ide-instance.json")
        var enabled = false
        var fromConfig: Endpoint? = null
        val configFile = File(configDir, "options/mcpServer.xml")
        if (configFile.isFile) {
            val xml = runCatching { configFile.readText() }.getOrDefault("")
            if (isEnabled(xml)) enabled = true
            readPort(xml)?.let { port ->
                fromConfig = Endpoint(
                    url = "http://127.0.0.1:$port$DEFAULT_PATH",
                    port = port,
                    path = DEFAULT_PATH,
                    source = SOURCE_CONFIG,
                )
            }
        }
        val fromRunning = if (record.isFile) {
            // #11: a broken/partial discovery record used to be swallowed
            // silently, leaving the UI with an un-diagnosable "no port". Log
            // the failure (never the file contents) so idea.log says why.
            val url = runCatching { readMcpServerUrl(record.readText()) }
                .onFailure { LOG.warn("cannot read mcpServerUrl from ${record.name}: ${it.message}") }
                .getOrNull()
            url?.let { endpointFromUrl(it) }
        } else {
            null
        }
        val endpoint = fromRunning ?: fromConfig
        return IdeState(
            enabled = enabled || fromRunning != null,
            endpoint = endpoint,
            candidates = listOfNotNull(endpoint),
        )
    }

    /**
     * Writes (or removes) the session config the pi extension reads, so
     * this IDE's pi sessions carry the IDE's MCP server — or don't, when the
     * user turned it off.
     *
     * Called before every pi start: the config lives in the system temp dir,
     * which the OS may clear between runs, so it is rebuilt from the
     * detected endpoint rather than trusted to still be there (FR-011).
     *
     * @param enabled the user's switch state
     * @param serverName the name to register under
     * @param exposure deferred / direct
     * @param pid the IDE process to look up (this one by default)
     * @param tempDir where the session files live (system temp by default)
     * @return the outcome plus the endpoint that was used (null when the
     *   IDE's MCP server is off — the caller says so instead of guessing)
     */
    fun syncSessionConfig(
        enabled: Boolean,
        serverName: String,
        exposure: String,
        configDir: File = PathManager.getConfigDir().toFile(),
        discoveryDir: File = discoveryDir(),
        pid: Long = ProcessHandle.current().pid(),
        tempDir: File = systemTempDir(),
    ): Pair<Boolean, Endpoint?> {
        // This process's own pair, and nothing else: enabling writes it,
        // disabling deletes exactly it — never another instance's files.
        val config = sessionConfigFile(ideCodeOrUnknown(), pid, tempDir)
        val marker = sessionMarkerFile(ideCodeOrUnknown(), pid, tempDir)
        if (!enabled) {
            runCatching { if (config.isFile) config.delete() }
            runCatching { if (marker.isFile) marker.delete() }
            return false to null
        }
        val endpoint = currentIdeEndpoint(configDir, discoveryDir, pid).endpoint
        if (endpoint == null) {
            // #8: a pi restart that finds no endpoint must also clear the
            // stale marker — otherwise the manage row keeps reading it and
            // reports "connected" against a registration that never happened.
            runCatching { if (config.isFile) config.delete() }
            runCatching { if (marker.isFile) marker.delete() }
            return false to null
        }
        val written = runCatching {
            config.writeText(
                buildJsonObject {
                    put("serverName", serverName)
                    put("url", endpoint.url)
                    put("exposure", exposure)
                    put("markerPath", marker.absolutePath)
                }.toString(),
            )
            true
        }.getOrDefault(false)
        return written to endpoint
    }

    /**
     * The same sync for a pi process that is ALREADY RUNNING (2026-12-14:
     * auto registration).
     *
     * [syncSessionConfig] is the start-of-process variant and deliberately
     * deletes the pair when no endpoint is found: a process that is about to
     * start must not inherit a marker claiming a connection it never made
     * (#8). Deleting at RUNTIME would be a different thing — it would
     * unregister a live session every time the IDE's MCP server blinks, which
     * is exactly the behaviour #5/#6 forbids (off marks the row unavailable,
     * the registration survives, turning it back on restores the row).
     *
     * So this one keeps the files when the endpoint is temporarily unknown and
     * only ever removes them when the master switch is off — that is the one
     * case where the session must stop carrying the server. A session config
     * that appears later (the port is published after pi started) is picked up
     * by the extension, which polls this file.
     *
     * @param enabled the master switch
     * @return true plus the endpoint when the config is on disk for a running
     *   session to read; false plus null when there is nothing to register
     *   (switch off, or no endpoint yet)
     */
    fun refreshSessionConfig(
        enabled: Boolean,
        serverName: String,
        exposure: String,
        configDir: File = PathManager.getConfigDir().toFile(),
        discoveryDir: File = discoveryDir(),
        pid: Long = ProcessHandle.current().pid(),
        tempDir: File = systemTempDir(),
        /**
         * The product code the session files are named after. Passed in so the
         * caller's gate and the file name cannot disagree: a caller that
         * decided "this IDE has no product code" must not end up writing files
         * under a different code than the one it checked.
         */
        ideCode: String = ideCodeOrUnknown(),
    ): Pair<Boolean, Endpoint?> {
        val config = sessionConfigFile(ideCode, pid, tempDir)
        val marker = sessionMarkerFile(ideCode, pid, tempDir)
        if (!enabled) {
            // Master switch off: the session must stop carrying the server, so
            // the pair goes away and the extension unregisters what it holds.
            runCatching { if (config.isFile) config.delete() }
            runCatching { if (marker.isFile) marker.delete() }
            return false to null
        }
        val endpoint = currentIdeEndpoint(configDir, discoveryDir, pid).endpoint
            ?: return false to null
        val payload = buildJsonObject {
            put("serverName", serverName)
            put("url", endpoint.url)
            put("exposure", exposure)
            put("markerPath", marker.absolutePath)
        }.toString()
        // This runs on a timer, so an unchanged config must not be rewritten:
        // the file is the extension's trigger, and touching it for nothing is
        // churn a watcher would pay for every tick. A file the OS cleared (or
        // one that lost the marker path) is still healed, because then the
        // content differs.
        val unchanged = config.isFile && runCatching { config.readText() }.getOrNull() == payload
        if (unchanged) return true to endpoint
        val written = runCatching {
            config.writeText(payload)
            true
        }.getOrDefault(false)
        return written to endpoint
    }

    /** This IDE's product code, or "unknown" when it cannot be told. */
    fun ideCodeOrUnknown(): String = ideProductCode() ?: "unknown"

    /**
     * The endpoints of the IDEs that are running with an MCP server.
     *
     * Each running IDE writes `<APPDATA>/JetBrains/discovery/<pid>-ide-
     * instance.json`; the endpoint is in `properties.mcpServerUrl`. Only
     * records that carry that key are returned — an IDE without the MCP
     * server switched on writes no key, so it never shows up here.
     *
     * When [projectPath] is given, the IDE that has it open comes first:
     * the user is editing that project's files, so that is the IDE whose
     * tools they mean.
     */
    internal fun runningEndpoints(
        discoveryDir: File,
        projectPath: String? = null,
    ): List<Endpoint> {
        if (!discoveryDir.isDirectory) return emptyList()
        val records = discoveryDir.listFiles()
            ?.filter { it.name.endsWith("-ide-instance.json") }
            ?.sortedByDescending { it.lastModified() }
            ?: return emptyList()
        // The IDE that has the project open comes first: the user is
        // editing that project's files, so that is the IDE whose tools
        // they mean. The rest follow, newest first.
        val matching = mutableListOf<Endpoint>()
        val others = mutableListOf<Endpoint>()
        val wanted = projectPath?.replace('\\', '/')
        for (file in records) {
            val json = file.readText()
            val url = readMcpServerUrl(json) ?: continue
            val endpoint = endpointFromUrl(url) ?: continue
            val ownsProject = wanted != null && json.contains(wanted)
            if (ownsProject) matching += endpoint else others += endpoint
        }
        return matching + others
    }

    /**
     * The `properties.mcpServerUrl` value out of a discovery record.
     *
     * The record is the IDE's own JSON, so this reads one key out of the
     * `properties` object. A file we cannot parse yields null rather than
     * an error — other IDEs write other shapes here.
     */
    internal fun readMcpServerUrl(json: String): String? {
        return runCatching {
            val root = Json.parseToJsonElement(json).jsonObject
            root["properties"]?.jsonObject?.get("mcpServerUrl")?.jsonPrimitive?.content
        }.getOrNull()
    }

    /**
     * The endpoint out of an MCP server URL, or null when the URL is not one.
     */
    internal fun endpointFromUrl(url: String): Endpoint? {
        val match = Regex("^https?://(?:127\\.0\\.0\\.1|localhost):(\\d+)(/.*)?$").find(url.trim())
            ?: return null
        val port = match.groupValues[1].toIntOrNull() ?: return null
        val path = match.groupValues[2].ifEmpty { DEFAULT_PATH }
        return Endpoint(
            url = "http://127.0.0.1:$port$path",
            port = port,
            path = path,
            source = SOURCE_RUNNING,
        )
    }

    /**
     * The endpoint of the running IDE, or null when the port is not known.
     *
     * There is deliberately NO fallback to a default port: the IDE derives
     * its port from a base plus a per-product offset, so a guessed port
     * would silently point at the wrong server (or at nothing). The caller
     * disables the feature instead and lets the user type the port.
     */
    fun detectEndpoint(
        configRoots: List<File> = ideConfigRoots(),
        discoveryDir: File = discoveryDir(),
        projectPath: String? = null,
    ): Endpoint? = readIdeState(configRoots, discoveryDir, projectPath).endpoint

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
     * Where the running IDEs publish their instance records.
     */
    fun discoveryDir(): File {
        val appData = System.getenv("APPDATA") ?: return File("", "discovery")
        return File(File(appData, "JetBrains"), "discovery")
    }

    /**
     * The endpoint for a port the user typed.
     */
    fun endpointForPort(port: Int): Endpoint =
        Endpoint(
            url = "http://127.0.0.1:$port$DEFAULT_PATH",
            port = port,
            path = DEFAULT_PATH,
            source = SOURCE_MANUAL,
            detected = false,
        )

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
            servers?.containsKey(LEGACY_SERVER_NAME) == true
        }.getOrDefault(false)
    }

    /**
     * What pi has for the IDE's server right now, or null when nothing is
     * registered yet.
     *
     * The settings page compares this against the form's current values:
     * matching means "already registered" (button greyed out), anything
     * different — changed port, changed exposure, new name — means "the
     * parameters changed: press the button to re-register", which
     * overwrites the old entry in place.
     */
    fun registeredEntry(agentDir: File = PiCliRunner.agentDir()): RegisteredEntry? {
        val file = PiMcpConfig.fileFor(PiMcpConfig.SCOPE_GLOBAL, null, agentDir) ?: return null
        if (!file.isFile) return null
        return runCatching {
            val root = Json.parseToJsonElement(file.readText()).jsonObject
            val entry = root["mcpServers"]?.jsonObject?.get(LEGACY_SERVER_NAME) ?: return null
            val obj = entry.jsonObject
            val url = obj["url"]?.jsonPrimitive?.content ?: return null
            val exposure = obj["exposure"]?.jsonPrimitive?.content ?: DEFAULT_EXPOSURE
            RegisteredEntry(name = LEGACY_SERVER_NAME, url = url, exposure = exposure)
        }.getOrNull()
    }

    /** One registered server as pi's mcp.json holds it. */
    data class RegisteredEntry(
        /** The name the entry lives under in mcp.json. */
        val name: String,
        /** The endpoint URL registered with pi. */
        val url: String,
        /** The exposure registered with pi (defaulted when absent). */
        val exposure: String,
    )

    // -- session-level registration (spec 20261211-104919) --------------------

    /**
     * This IDE's product code (IU / WS / PY …), or null when it cannot be
     * told. Used for the session config file names (the server name no
     * longer carries it).
     */
    fun ideProductCode(): String? = runCatching {
        com.intellij.openapi.application.ApplicationInfo.getInstance().build.productCode
    }.getOrNull()?.takeIf { it.isNotBlank() }

    /**
     * The default server name this IDE registers under: plain `jetbrains`.
     *
     * The product code no longer rides along (2026-12-12): the suffix was
     * only a label for humans, and each IDE's registration lives in its own
     * pi process. A name the user typed in Settings still wins — see
     * `PiAgentSettings.jetbrainsMcpName()`, which every caller prefers over
     * this default.
     */
    fun serverName(): String = SERVER_NAME

    /**
     * The old default name this IDE's product code produced, e.g.
     * `jetbrains-mcp-iu`. Older builds pre-filled the settings field with it
     * and saved it whenever the switch was toggled.
     */
    fun legacyServerName(ideCode: String): String =
        "$LEGACY_SERVER_NAME-${ideCode.lowercase()}"

    /**
     * The name to register under, given what Settings holds.
     *
     * A name the user typed wins. A blank field, or nothing stored at all,
     * falls back to the default.
     *
     * 2026-12-20: the old automatic rewrite is GONE. It used to treat
     * `jetbrains-mcp` and `jetbrains-mcp-<this IDE's product code>` as
     * "not typed by the user" and silently renamed them to `jetbrains`.
     * The user has now decided those two are ordinary typed names: a name
     * that was typed is kept, including the old defaults. Only a blank
     * field falls back to the default.
     *
     * The legacy cleanup is unaffected — [PiMcpConfig.removeLegacyJetbrainsEntries]
     * still removes the old entries from the user's mcp.json, so a stale
     * file-level entry cannot shadow the session-level registration.
     */
    fun resolveServerName(stored: String?, ideCode: String = ideCodeOrUnknown()): String {
        val name = stored?.trim().orEmpty()
        if (name.isEmpty()) return SERVER_NAME
        return name
    }

    /** The system temp dir the session files live in. */
    private fun systemTempDir(): File = File(System.getProperty("java.io.tmpdir"))

    /**
     * The per-session config the extension reads: a small JSON in the system
     * temp dir (url / exposure / serverName / markerPath — no credentials).
     * The IDE writes it when the user registers; pi reads it on every start.
     *
     * The name carries THIS IDE process's pid:
     * `pi-jetbrains-mcp-<ideCode>-<pid>.json`. The product code alone was
     * not enough — two instances of the same product (two IDEAs, or two
     * versions of one IDE) shared one pair of files, so whichever started
     * last overwrote the other and the first one went on to read the second
     * one's URL and drive the wrong IDE. Endpoint detection was already keyed
     * by pid; these files now are too.
     *
     * Files named after the product code alone (older builds) are never read
     * as this process's: they belong to no live instance this build knows.
     */
    fun sessionConfigFile(
        ideCode: String = ideCodeOrUnknown(),
        pid: Long = ProcessHandle.current().pid(),
        tempDir: File = systemTempDir(),
    ): File = File(tempDir, "pi-jetbrains-mcp-$ideCode-$pid.json")

    /** Where the extension reports what happened (registered / unsupported / error). */
    fun sessionMarkerFile(
        ideCode: String = ideCodeOrUnknown(),
        pid: Long = ProcessHandle.current().pid(),
        tempDir: File = systemTempDir(),
    ): File = File(tempDir, "pi-jetbrains-mcp-$ideCode-$pid.marker.json")

    /**
     * The scope the manage panel shows for a server the plugin provides at
     * runtime: it lives in no mcp.json, so it is neither user nor project.
     */
    const val SCOPE_SESSION = "session"

    /**
     * The session config the extension reads, as data.
     *
     * The file itself is the plugin's own bookkeeping (url / exposure /
     * serverName / markerPath); this is the part the manage panel needs.
     */
    data class SessionConfig(
        val serverName: String,
        val url: String,
        val exposure: String,
    )

    /**
     * Reads the session config, or null when the file is gone.
     *
     * The file lives in the system temp dir, which the OS may clear at any
     * time; a missing file is a normal state, not an error.
     */
    internal fun readSessionConfig(file: File): SessionConfig? {
        if (!file.isFile) return null
        return runCatching {
            val root = Json.parseToJsonElement(file.readText()).jsonObject
            SessionConfig(
                serverName = root["serverName"]?.jsonPrimitive?.content ?: "",
                url = root["url"]?.jsonPrimitive?.content ?: "",
                exposure = root["exposure"]?.jsonPrimitive?.content ?: "",
            )
        }.getOrNull()
    }

    /**
     * Reads the marker the extension wrote, or null when it wrote none.
     */
    internal fun readSessionRegistration(markerFile: File, fallbackName: String): SessionRegistration? {
        if (!markerFile.isFile) return null
        return runCatching {
            val root = Json.parseToJsonElement(markerFile.readText()).jsonObject
            SessionRegistration(
                ok = root["ok"]?.jsonPrimitive?.content?.toBooleanStrictOrNull() ?: false,
                serverName = root["serverName"]?.jsonPrimitive?.content ?: fallbackName,
                url = root["url"]?.jsonPrimitive?.content ?: "",
                exposure = root["exposure"]?.jsonPrimitive?.content ?: "",
                message = root["message"]?.jsonPrimitive?.content ?: "",
            )
        }.getOrNull()
    }

    /**
     * The plugin's own MCP server as the manage panel shows it.
     *
     * This server is registered at runtime by the pi extension, so pi's own
     * list never reports it — the panel would otherwise leave the user in the
     * dark about what this session carries (FR-015).
     *
     * It is a READ-ONLY row (FR-016): its lifecycle belongs to the IDE (the
     * switch in Settings), not to pi's mcp.json. So it carries no removal,
     * disable or sign-in action — only the two read-only probes.
     *
     * Null when the user has not enabled it (FR-021): an empty row would
     * claim the session carries something it does not.
     */
    fun sessionEntry(
        enabled: Boolean,
        ideCode: String = ideCodeOrUnknown(),
        pid: Long = ProcessHandle.current().pid(),
        tempDir: File = systemTempDir(),
        configFile: File = sessionConfigFile(ideCode, pid, tempDir),
        markerFile: File = sessionMarkerFile(ideCode, pid, tempDir),
        endpointUrl: String? = null,
        exposureOverride: String? = null,
        /**
         * #5/#6: whether this IDE's own MCP server is currently switched on.
         * When false the row is marked unavailable (with a reason) but the
         * registration files are left intact, so turning MCP back on restores
         * it without a re-registration. Defaults to true so existing callers
         * keep their behaviour; PiManage passes the live IDE state.
         */
        mcpAvailable: Boolean = true,
        /**
         * 2026-12-14 (auto registration): which settings hint applies to this
         * IDE right now — [hintKey]'s value, or null when an endpoint exists.
         * The panel shows it instead of a bare "pending", so a port that is
         * not published yet never reads as a silent failure.
         */
        hintKey: String? = null,
        /**
         * Edge E (2026-12-20): why the bundled registration extension could
         * not be installed, or null when it installed fine.
         *
         * Without this the row sat at "pending" forever: no pi session ever
         * reports in because the extension that would report never made it
         * onto disk. With it the row says the extension is broken, so the
         * user sees a broken thing instead of an eternal loading state.
         */
        extensionFailure: String? = null,
    ): JsonObject? {
        if (!enabled) return null
        // Only this process's own pair: another instance of the same product
        // has its own files, and a row built from them would point the user's
        // probes at the wrong IDE.
        val config = readSessionConfig(configFile)
        val marker = readSessionRegistration(markerFile, serverName())
        val name = config?.serverName?.takeIf { it.isNotBlank() }
            ?: marker?.serverName?.takeIf { it.isNotBlank() }
            ?: serverName()
        // The endpoint comes from the session config, else from what the
        // extension registered, else from this IDE's live endpoint: the
        // config file lives in the temp dir, which the OS may clear at any
        // time — and a row without an endpoint cannot do its read-only
        // probes at all (FR-017).
        val url = config?.url?.takeIf { it.isNotBlank() }
            ?: marker?.url?.takeIf { it.isNotBlank() }
            ?: endpointUrl?.takeIf { it.isNotBlank() }
            ?: runCatching { currentIdeEndpoint().endpoint?.url }.getOrNull()
            ?: ""
        val exposure = config?.exposure?.takeIf { it.isNotBlank() }
            ?: marker?.exposure?.takeIf { it.isNotBlank() }
            ?: exposureOverride?.takeIf { it.isNotBlank() }
            ?: DEFAULT_EXPOSURE
        // No marker means no pi session has reported yet: the server is
        // enabled but not yet carried by a session — say so instead of
        // claiming a connection that was never made.
        // #5/#6: the IDE's own MCP switch governs availability, not the
        // registration's existence. Off -> unavailable + a reason, files kept.
        val state = when {
            !mcpAvailable -> "unavailable"
            // Edge E: the extension never made it onto disk, so no session
            // can ever report in. "pending" would be a lie that never ends.
            extensionFailure != null -> "error"
            marker == null -> "pending"
            marker.ok -> "connected"
            else -> "error"
        }
        // 2026-12-14: the row is here because registration is automatic, so it
        // says so — a user who never ticked anything must be able to see that
        // the IDE's tools were wired in for them.
        val auto = enabled && mcpAvailable && marker?.ok == true
        return buildJsonObject {
            put("name", name)
            put("scope", SCOPE_SESSION)
            put("enabled", true)
            put("state", state)
            put("transport", "http")
            put("url", url)
            put("exposure", exposure)
            put("readonly", true)
            put("auto", auto)
            put("source", "JetBrains IDE (this session)")
            // #5: an off IDE says why the row is unavailable; a real
            // registration error keeps its own message.
            // The extension failure explains itself through the hint below, so
            // no raw English sentence goes into the row.
            val message = if (extensionFailure != null) null
                else if (!mcpAvailable) MCP_OFF_REASON
                else marker?.message?.takeIf { it.isNotBlank() }
            if (message != null) put("error", message)
            // Edge E: the hint says WHY the row is broken, in the panel's own
            // words. It outranks the "no port yet" hint — a broken extension
            // is not something that recovers by itself.
            val hint = if (extensionFailure != null) EXTENSION_FAILED_HINT else hintKey
            if (hint != null) put("hint", hint)
        }
    }

    /**
     * What the extension reported for the last start of this IDE's pi, or null
     * when nothing has been reported yet (fresh start, or no registration
     * requested). The settings page uses it to show the session-level state
     * instead of the global mcp.json (FR-005).
     */
    fun sessionRegistration(
        ideCode: String = ideCodeOrUnknown(),
        pid: Long = ProcessHandle.current().pid(),
        tempDir: File = systemTempDir(),
    ): SessionRegistration? {
        val file = sessionMarkerFile(ideCode, pid, tempDir)
        if (!file.isFile) return null
        return runCatching {
            val root = Json.parseToJsonElement(file.readText()).jsonObject
            SessionRegistration(
                ok = root["ok"]?.jsonPrimitive?.content?.toBooleanStrictOrNull() ?: false,
                serverName = root["serverName"]?.jsonPrimitive?.content ?: serverName(),
                url = root["url"]?.jsonPrimitive?.content ?: "",
                exposure = root["exposure"]?.jsonPrimitive?.content ?: "",
                message = root["message"]?.jsonPrimitive?.content ?: "",
            )
        }.getOrNull()
    }

    /** One extension-reported registration outcome. */
    data class SessionRegistration(
        /** True when the MCP server was registered in the pi process. */
        val ok: Boolean,
        /** The server name the extension used. */
        val serverName: String,
        /** The endpoint URL the extension registered. */
        val url: String = "",
        /** The exposure the extension registered. */
        val exposure: String = "",
        /** Why it failed (unsupported pi / error), empty when registered. */
        val message: String,
    ) {
        /** Whether this registration matches the form's current values. */
        fun matches(url: String, exposure: String): Boolean =
            ok && url.isNotEmpty() && this.url == url && this.exposure == exposure
    }
}