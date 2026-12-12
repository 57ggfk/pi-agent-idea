package dev.pi.agent.manage

import com.intellij.openapi.diagnostic.Logger
import dev.pi.agent.process.PiTrust
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import java.io.File
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Reader/writer for pi's MCP configuration files.
 *
 * pi 1.4.0 has no `mcp enable|disable` subcommand, but it *does* honour an
 * optional `enabled` field on a server entry — `docs/mcp.md`: “`enabled: false`:
 * keep the entry without connecting to it”, and `pi mcp list --json` already
 * reports such entries with `"state": "disabled"`. So disabling is an in-place
 * edit of the file that *defines* the server: the command, args and env stay
 * exactly where the user put them, which is the whole point of spec 001 US1.
 *
 * (An earlier design moved the entry into a plugin-side “disabled store”. That
 * was based on the wrong assumption that pi ignores unknown fields; it also
 * invented a second source of truth that could drift from the file. Dropped.)
 *
 * A project entry without `command` / `url` / `type` is an *override*: it only
 * replaces `enabled` / `exposure` / `toolExposure` of the user-level server
 * with the same name. Writing a user-level change therefore does not
 * necessarily change what the project sees, so [setEnabled] reports a warning
 * instead of pretending the switch took effect everywhere.
 */
/** Form-field readers shared by the settings panel and the bridge payload. */
private fun JsonObject.stringParam(key: String): String? =
    (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonObject.arrayParam(key: String): List<String>? =
    (this[key] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { it.isString }?.content }

private fun JsonObject.booleanParam(key: String): Boolean? =
    (this[key] as? JsonPrimitive)?.content?.toBooleanStrictOrNull()

object PiMcpConfig {

    private val LOG = Logger.getInstance(PiMcpConfig::class.java)

    const val SCOPE_GLOBAL = "global"
    const val SCOPE_PROJECT = "project"

    /** Root key pi reads, matching other MCP clients. */
    private const val SERVERS_KEY = "mcpServers"

    private const val BACKUP_SUFFIX = ".bak"
    private const val TEMP_SUFFIX = ".tmp"

    /** Same shape `pi mcp add` writes, so a hand-edited diff stays readable. */
    private val outJson = Json { prettyPrint = true; prettyPrintIndent = "  " }
    private val inJson = Json

    data class Outcome(
        val ok: Boolean,
        val error: String? = null,
        /**
         * Non-fatal truth the UI must show next to the switch: the write landed
         * but another layer still decides the effective value.
         */
        val warning: String? = null,
        /** Effective value after the write, for the caller to echo back. */
        val enabled: Boolean? = null,
    )

    /** One configured server as it appears in a single file. */
    data class Entry(val name: String, val scope: String, val enabled: Boolean, val definesServer: Boolean)

    // -- paths ---------------------------------------------------------------

    fun fileFor(scope: String, projectPath: String?, agentDir: File = PiCliRunner.agentDir()): File? =
        if (scope == SCOPE_PROJECT) {
            projectPath?.takeIf { it.isNotBlank() }?.let { File(File(it), ".pi/mcp.json") }
        } else {
            File(agentDir, "mcp.json")
        }

    // -- read ----------------------------------------------------------------

    /** Servers defined in [scope]'s file, in file order. Empty when unreadable. */
    fun entries(scope: String, projectPath: String?, agentDir: File = PiCliRunner.agentDir()): List<Entry> {
        val file = fileFor(scope, projectPath, agentDir) ?: return emptyList()
        val servers = runCatching { readServers(file) }.getOrNull() ?: return emptyList()
        return servers.mapNotNull { (name, value) ->
            val obj = value as? JsonObject ?: return@mapNotNull null
            Entry(
                name = name,
                scope = scope,
                enabled = isEnabled(obj),
                definesServer = obj.containsKey("command") || obj.containsKey("url") || obj.containsKey("type"),
            )
        }
    }

    /**
     * The settings page's view: every server from both layers, project rows
     * after user rows (same order the web panel shows; both scopes are listed
     * because a project override of a user server is a distinct row the user
     * must be able to switch on its own).
     */
    fun servers(projectPath: String?, agentDir: File = PiCliRunner.agentDir()): List<Entry> {
        val user = entries(SCOPE_GLOBAL, projectPath, agentDir)
        val project = projectPath?.takeIf { it.isNotBlank() }
            ?.let { entries(SCOPE_PROJECT, it, agentDir) ?: emptyList() }
            .orEmpty()
        return user + project
    }

    /** `enabled` defaults to true: the field is optional in pi's schema. */
    private fun isEnabled(entry: JsonObject): Boolean {
        val raw = (entry["enabled"] as? JsonPrimitive)?.contentOrNull ?: return true
        return raw.toBooleanStrictOrNull() ?: true
    }

    /**
     * The raw entry one server defines, as a JSON object (command/url/…).
     * Read-only; used by the connection test to probe a saved entry without
     * touching the file. Null when the entry does not exist in that scope.
     */
    fun entryConfig(
        name: String,
        scope: String,
        projectPath: String?,
        agentDir: File = PiCliRunner.agentDir(),
    ): JsonObject? {
        if (scope != SCOPE_GLOBAL && scope != SCOPE_PROJECT) return null
        val file = fileFor(scope, projectPath, agentDir) ?: return null
        val servers = runCatching { readServers(file) }.getOrNull() ?: return null
        return servers[name] as? JsonObject
    }

    // -- write ---------------------------------------------------------------
    
    /**
     *
     * `enabled = true` removes the field rather than writing `true`: pi treats a
     * missing field as enabled, so removing keeps the file free of noise and
     * makes a re-disable a one-key diff again.
     */
    fun setEnabled(
        name: String,
        scope: String,
        enabled: Boolean,
        projectPath: String?,
        agentDir: File = PiCliRunner.agentDir(),
    ): Outcome {
        if (name.isBlank()) return Outcome(false, "missing name")
        if (scope != SCOPE_GLOBAL && scope != SCOPE_PROJECT) {
            return Outcome(false, "unknown scope: $scope")
        }
        val file = fileFor(scope, projectPath, agentDir)
            ?: return Outcome(false, "project path is unknown; cannot edit .pi/mcp.json")

        // Writing a file pi never reads would look like it worked. Refuse, and
        // say why (spec 001 T011).
        if (scope == SCOPE_PROJECT && !PiTrust.isTrusted(projectPath, agentDir)) {
            return Outcome(
                false,
                "project is not trusted, so pi ignores .pi/mcp.json — trust the project first",
            )
        }

        if (!file.isFile) {
            return Outcome(false, "${file.name} does not exist, so there is nothing to enable or disable")
        }
        val root = try {
            parseObject(file.readText())
        } catch (e: Exception) {
            return Outcome(false, refuseMessage(file, e))
        }
        val servers = root[SERVERS_KEY] as? JsonObject
            ?: return Outcome(false, "${file.name} has no \"$SERVERS_KEY\" object")
        val current = servers[name] as? JsonObject
            ?: return Outcome(false, "no MCP server named \"$name\" in ${file.name}")

        val updatedEntry = buildJsonObject {
            current.forEach { (k, v) -> if (k != "enabled") put(k, v) }
            if (!enabled) put("enabled", JsonPrimitive(false))
        }
        if (updatedEntry == current) {
            // Already in the requested state: touch nothing, write no backup.
            return Outcome(true, enabled = enabled, warning = overrideWarning(name, scope, enabled, projectPath, agentDir))
        }
        val updatedRoot = buildJsonObject {
            root.forEach { (k, v) ->
                if (k != SERVERS_KEY) {
                    put(k, v)
                } else {
                    put(SERVERS_KEY, buildJsonObject {
                        servers.forEach { (serverName, entry) ->
                            put(serverName, if (serverName == name) updatedEntry else entry)
                        }
                    })
                }
            }
        }
        val failure = commit(file, updatedRoot)
        if (failure != null) return Outcome(false, failure)
        return Outcome(true, enabled = enabled, warning = overrideWarning(name, scope, enabled, projectPath, agentDir))
    }

    /**
     * Tells the caller when the *other* layer still decides the effective value.
     * Silence here would recreate the bug the spec's edge cases describe: “the
     * user-level switch says off while the project keeps the server running”.
     */
    private fun overrideWarning(
        name: String,
        scope: String,
        enabled: Boolean,
        projectPath: String?,
        agentDir: File,
    ): String? {
        val otherScope = if (scope == SCOPE_GLOBAL) SCOPE_PROJECT else SCOPE_GLOBAL
        if (otherScope == SCOPE_PROJECT && (projectPath.isNullOrBlank() || !PiTrust.isTrusted(projectPath, agentDir))) {
            return null
        }
        val other = entries(otherScope, projectPath, agentDir).firstOrNull { it.name == name } ?: return null
        if (other.enabled == enabled) return null
        return if (otherScope == SCOPE_PROJECT) {
            "This project's .pi/mcp.json overrides the setting; the server stays " +
                "${if (other.enabled) "enabled" else "disabled"} here."
        } else {
            "The user-level mcp.json sets a different value, but project overrides do not apply here."
        }
    }

    // -- add -----------------------------------------------------------------

    /** pi's exposure vocabulary; anything else is a typo, not a new mode. */
    private val EXPOSURES = setOf("codemode", "deferred", "direct", "hidden")

    /**
     * Adds or replaces a server by editing the file directly — the same shape
     * `pi mcp add` writes (measured against pi 1.7.0: a stdio entry carries
     * command/args/env/cwd, an HTTP entry url/headers; `exposure` is written
     * on every add so the intent survives even when pi's default shifts).
     *
     * [params] carries the form's fields, all optional except [name] and one
     * transport:
     *  - name, command XOR url, args (string array), env / headers (string
     *    maps), cwd, exposure (default "deferred" — the plugin's口径 is that
     *    a newly added server's tools stay out of every system prompt until
     *    the model asks for them), description,
     *    enabled (default true → field omitted, exactly like `pi mcp add`).
     *
     * Writing directly (instead of spawning `pi mcp add`) keeps the settings
     * page off the CLI and lets the same validation run in a unit test; the
     * commit path is byte-identical to [setEnabled]'s.
     */
    fun addServer(
        params: JsonObject,
        scope: String,
        projectPath: String?,
        agentDir: File = PiCliRunner.agentDir(),
    ): Outcome {
        if (scope != SCOPE_GLOBAL && scope != SCOPE_PROJECT) {
            return Outcome(false, "unknown scope: $scope")
        }
        val file = fileFor(scope, projectPath, agentDir)
            ?: return Outcome(false, "project path is unknown; cannot edit .pi/mcp.json")

        // Same trust gate as [setEnabled]: an untrusted project's file is
        // ignored by pi, so writing it would look like it worked.
        if (scope == SCOPE_PROJECT && !PiTrust.isTrusted(projectPath, agentDir)) {
            return Outcome(
                false,
                "project is not trusted, so pi ignores .pi/mcp.json — trust the project first",
            )
        }

        val name = params.stringParam("name")?.trim().orEmpty()
        if (name.isBlank() || name.any { it.isWhitespace() || it.code < 0x20 }) {
            return Outcome(false, "server name must be non-blank and have no whitespace")
        }
        val command = params.stringParam("command")?.takeIf { it.isNotBlank() }
        val url = params.stringParam("url")?.takeIf { it.isNotBlank() }
        when {
            command != null && url != null ->
                return Outcome(false, "a server is either a command or a URL, not both")
            command == null && url == null ->
                return Outcome(false, "a server needs a command or a URL")
        }

        val exposure = params.stringParam("exposure")?.takeIf { it.isNotBlank() } ?: DEFAULT_EXPOSURE
        if (exposure !in EXPOSURES) {
            return Outcome(false, "unknown exposure: $exposure")
        }

        val env = stringMap(params, "env")
            ?: return Outcome(false, "env must be KEY=VALUE entries")
        val headers = stringMap(params, "headers")
            ?: return Outcome(false, "headers must be KEY=VALUE entries")
        val args = params.arrayParam("args") ?: emptyList()
        val cwd = params.stringParam("cwd")?.takeIf { it.isNotBlank() }
        val description = params.stringParam("description")?.takeIf { it.isNotBlank() }
        val enabled = params.booleanParam("enabled") ?: true

        val entry = buildJsonObject {
            if (command != null) {
                put("command", JsonPrimitive(command))
                put("args", buildJsonArray { args.forEach { add(JsonPrimitive(it)) } })
                if (env.isNotEmpty()) {
                    put("env", buildJsonObject { env.forEach { (k, v) -> put(k, JsonPrimitive(v)) } })
                }
                cwd?.let { put("cwd", JsonPrimitive(it)) }
            } else {
                put("url", JsonPrimitive(url!!))
                if (headers.isNotEmpty()) {
                    put("headers", buildJsonObject { headers.forEach { (k, v) -> put(k, JsonPrimitive(v)) } })
                }
            }
            put("exposure", JsonPrimitive(exposure))
            description?.let { put("description", JsonPrimitive(it)) }
            if (!enabled) put("enabled", JsonPrimitive(false))
        }

        val root = if (file.isFile) {
            try {
                parseObject(file.readText())
            } catch (e: Exception) {
                return Outcome(false, refuseMessage(file, e))
            }
        } else {
            buildJsonObject { put(SERVERS_KEY, buildJsonObject { }) }
        }
        val servers = (root[SERVERS_KEY] as? JsonObject)
            ?: return Outcome(false, "${file.name} has no \"$SERVERS_KEY\" object")
        // The new entry replaces a same-named one in place (so the file
        // order stays stable) and is appended when the name is new — a
        // replace-only loop silently dropped every genuinely new server.
        val updatedServers = buildJsonObject {
            var replaced = false
            servers.forEach { (serverName, entryValue) ->
                if (serverName == name) {
                    put(serverName, entry)
                    replaced = true
                } else {
                    put(serverName, entryValue)
                }
            }
            if (!replaced) put(name, entry)
        }
        val updatedRoot = buildJsonObject {
            root.forEach { (k, v) ->
                if (k != SERVERS_KEY) put(k, v) else put(SERVERS_KEY, updatedServers)
            }
        }
        val failure = if (file.isFile) commit(file, updatedRoot) else writeNewFile(file, updatedRoot)
        if (failure != null) return Outcome(false, failure)
        return Outcome(true, warning = if (scope == SCOPE_GLOBAL) null else overrideWarning(name, scope, enabled, projectPath, agentDir))
    }

    // -- edit ----------------------------------------------------------------

    /** The keys the MCP form owns; every other key on an entry is preserved. */
    private val FORM_OWNED_KEYS = setOf(
        "command", "args", "env", "cwd", "url", "headers", "exposure", "description", "type",
    )

    /** True when the entry carries a transport of its own (not a project override). */
    private fun definesServer(entry: JsonObject): Boolean =
        entry.containsKey("command") || entry.containsKey("url") || entry.containsKey("type")

    /**
     * One saved server as the edit form needs it: only the fields the form
     * owns, plus whether the entry defines a server at all.
     *
     * `oauth` (client secrets), `toolExposure` and `timeout` stay in the
     * file — the form never shows them, so they never cross the bridge
     * (constitution VI: the plugin does not read credential values).
     *
     * Null when that file has no entry of that name.
     */
    fun formEntry(
        name: String,
        scope: String,
        projectPath: String?,
        agentDir: File = PiCliRunner.agentDir(),
    ): JsonObject? {
        if (scope != SCOPE_GLOBAL && scope != SCOPE_PROJECT) return null
        val file = fileFor(scope, projectPath, agentDir) ?: return null
        if (!file.isFile) return null
        val servers = runCatching { readServers(file) }.getOrNull() ?: return null
        val entry = servers[name] as? JsonObject ?: return null
        return buildJsonObject {
            put("name", JsonPrimitive(name))
            put("scope", JsonPrimitive(scope))
            put("definesServer", JsonPrimitive(definesServer(entry)))
            FORM_OWNED_KEYS.forEach { key -> entry[key]?.let { put(key, it) } }
            entry["enabled"]?.let { put("enabled", it) }
        }
    }

    /**
     * Rewrites one saved server in place.
     *
     * pi 1.7.0 has no `mcp update`, and `pi mcp add` replaces the whole
     * entry — an edit through the CLI would silently drop `enabled`,
     * `timeout`, `toolExposure` and `oauth`. So this rewrites only the keys
     * the form owns ([FORM_OWNED_KEYS]) and copies every other key from the
     * saved entry untouched, keeping the server's place in the file.
     *
     * A project entry that defines no server is an override of a user-level
     * server (it only carries `enabled` / `exposure` / `toolExposure`); it is
     * refused, because the transport it would edit lives in the other file.
     *
     * Every refusal happens before the first write, so a failed edit leaves
     * the file byte-identical.
     */
    fun updateServer(
        params: JsonObject,
        scope: String,
        projectPath: String?,
        agentDir: File = PiCliRunner.agentDir(),
    ): Outcome {
        if (scope != SCOPE_GLOBAL && scope != SCOPE_PROJECT) {
            return Outcome(false, "unknown scope: $scope")
        }
        val name = params.stringParam("name")?.trim().orEmpty()
        if (name.isBlank()) return Outcome(false, "missing name")
        val file = fileFor(scope, projectPath, agentDir)
            ?: return Outcome(false, "project path is unknown; cannot edit .pi/mcp.json")
        if (scope == SCOPE_PROJECT && !PiTrust.isTrusted(projectPath, agentDir)) {
            return Outcome(
                false,
                "project is not trusted, so pi ignores .pi/mcp.json — trust the project first",
            )
        }
        if (!file.isFile) {
            return Outcome(false, "${file.name} does not exist, so there is nothing to edit")
        }
        val root = try {
            parseObject(file.readText())
        } catch (e: Exception) {
            return Outcome(false, refuseMessage(file, e))
        }
        val servers = root[SERVERS_KEY] as? JsonObject
            ?: return Outcome(false, "${file.name} has no \"$SERVERS_KEY\" object")
        val current = servers[name] as? JsonObject
            ?: return Outcome(false, "no MCP server named \"$name\" in ${file.name}")
        if (!definesServer(current)) {
            return Outcome(
                false,
                "\"$name\" in ${file.name} is an override of the user-level server, not a definition — " +
                    "edit the server it overrides instead",
            )
        }

        val command = params.stringParam("command")?.takeIf { it.isNotBlank() }
        val url = params.stringParam("url")?.takeIf { it.isNotBlank() }
        when {
            command != null && url != null ->
                return Outcome(false, "a server is either a command or a URL, not both")
            command == null && url == null ->
                return Outcome(false, "a server needs a command or a URL")
        }

        // Only a value the form sent is validated; the saved one is pi's own
        // and may use a vocabulary this build does not know.
        val requestedExposure = params.stringParam("exposure")?.takeIf { it.isNotBlank() }
        if (requestedExposure != null && requestedExposure !in EXPOSURES) {
            return Outcome(false, "unknown exposure: $requestedExposure")
        }
        val exposure = requestedExposure
            ?: (current["exposure"] as? JsonPrimitive)?.takeIf { it.isString }?.content

        val env = stringMap(params, "env")
            ?: return Outcome(false, "env must be KEY=VALUE entries")
        val headers = stringMap(params, "headers")
            ?: return Outcome(false, "headers must be KEY=VALUE entries")
        val args = params.arrayParam("args") ?: emptyList()
        val cwd = params.stringParam("cwd")?.takeIf { it.isNotBlank() }
        val description = params.stringParam("description")?.takeIf { it.isNotBlank() }

        val updatedEntry = buildJsonObject {
            if (command != null) {
                put("command", JsonPrimitive(command))
                if (args.isNotEmpty()) {
                    put("args", buildJsonArray { args.forEach { add(JsonPrimitive(it)) } })
                }
                if (env.isNotEmpty()) {
                    put("env", buildJsonObject { env.forEach { (k, v) -> put(k, JsonPrimitive(v)) } })
                }
                cwd?.let { put("cwd", JsonPrimitive(it)) }
            } else {
                put("url", JsonPrimitive(url!!))
                if (headers.isNotEmpty()) {
                    put("headers", buildJsonObject { headers.forEach { (k, v) -> put(k, JsonPrimitive(v)) } })
                }
            }
            // An entry that declares `type` keeps declaring it, following the
            // new transport — pi rejects a url entry that still says stdio.
            if (current.containsKey("type")) {
                put("type", JsonPrimitive(if (command != null) "stdio" else "http"))
            }
            exposure?.let { put("exposure", JsonPrimitive(it)) }
            description?.let { put("description", JsonPrimitive(it)) }
            // Everything the form does not own survives byte-for-byte.
            current.forEach { (key, value) ->
                if (key !in FORM_OWNED_KEYS) put(key, value)
            }
        }
        val updatedRoot = buildJsonObject {
            root.forEach { (k, v) ->
                if (k != SERVERS_KEY) {
                    put(k, v)
                } else {
                    put(SERVERS_KEY, buildJsonObject {
                        servers.forEach { (serverName, entry) ->
                            put(serverName, if (serverName == name) updatedEntry else entry)
                        }
                    })
                }
            }
        }
        val failure = commit(file, updatedRoot)
        if (failure != null) return Outcome(false, failure)
        return Outcome(true)
    }

    /**
     * Removes a server entry from the file that defines it — the same edit
     * `pi mcp remove` makes (the CLI also restarts nothing; pi picks the
     * change up on the next connect). Used by the settings block, which must
     * be able to manage servers with no pi process running.
     */
    fun remove(
        name: String,
        scope: String,
        projectPath: String?,
        agentDir: File = PiCliRunner.agentDir(),
    ): Outcome {
        if (name.isBlank()) return Outcome(false, "missing name")
        if (scope != SCOPE_GLOBAL && scope != SCOPE_PROJECT) {
            return Outcome(false, "unknown scope: $scope")
        }
        val file = fileFor(scope, projectPath, agentDir)
            ?: return Outcome(false, "project path is unknown; cannot edit .pi/mcp.json")
        if (scope == SCOPE_PROJECT && !PiTrust.isTrusted(projectPath, agentDir)) {
            return Outcome(false, "project is not trusted, so pi ignores .pi/mcp.json — trust the project first")
        }
        if (!file.isFile) {
            return Outcome(false, "${file.name} does not exist, so there is nothing to remove")
        }
        val root = try {
            parseObject(file.readText())
        } catch (e: Exception) {
            return Outcome(false, refuseMessage(file, e))
        }
        val servers = root[SERVERS_KEY] as? JsonObject
            ?: return Outcome(false, "${file.name} has no \"$SERVERS_KEY\" object")
        if (name !in servers) {
            return Outcome(false, "no MCP server named \"$name\" in ${file.name}")
        }
        val updatedRoot = buildJsonObject {
            root.forEach { (k, v) ->
                if (k != SERVERS_KEY) {
                    put(k, v)
                } else {
                    put(SERVERS_KEY, buildJsonObject {
                        servers.forEach { (serverName, entry) ->
                            if (serverName != name) put(serverName, entry)
                        }
                    })
                }
            }
        }
        val failure = commit(file, updatedRoot)
        if (failure != null) return Outcome(false, failure)
        return Outcome(true)
    }

    /**
     * The exposure new servers get unless the form says otherwise.
     *
     * `deferred`: the server's tools are not written into every system
     * prompt; the model loads them when it needs them. That is the cheaper
     * default, and the settings page says what turning it to `direct` costs.
     */
    const val DEFAULT_EXPOSURE = "deferred"

    /**
     * One-time migration (spec 20261211-104919): remove every legacy global
     * `jetbrains-mcp` / `jetbrains-mcp-*` entry from ~/.pi/agent/mcp.json.
     * pi gives mcp.json precedence over extension-registered servers, so
     * leaving an old entry would shadow the session-level registration. Uses
     * the same backup + validate + atomic-move path as [remove]; no-op when
     * no such entry exists.
     *
     * The match stays on the OLD prefix even though new registrations now
     * default to plain `jetbrains`: that name is a live default, not a
     * leftover, and must survive this cleanup.
     */
    fun removeLegacyJetbrainsEntries(
        agentDir: File = PiCliRunner.agentDir(),
    ): Outcome {
        val file = fileFor(SCOPE_GLOBAL, null, agentDir) ?: return Outcome(false, "agent dir is unknown")
        if (!file.isFile) return Outcome(true)
        val root = try {
            parseObject(file.readText())
        } catch (e: Exception) {
            return Outcome(false, refuseMessage(file, e))
        }
        val servers = root[SERVERS_KEY] as? JsonObject ?: return Outcome(true)
        // The OLD prefix, literally: `jetbrains-mcp` and `jetbrains-mcp-*`.
        // The default name for new registrations is now plain `jetbrains`,
        // and widening this to a bare prefix would delete an entry a user
        // may have written on purpose.
        val legacy = servers.keys.filter {
            it == JetBrainsMcpServer.LEGACY_SERVER_NAME ||
                it.startsWith(JetBrainsMcpServer.LEGACY_SERVER_NAME + "-")
        }
        if (legacy.isEmpty()) return Outcome(true)
        val updatedServers = buildJsonObject {
            servers.forEach { (name, entry) -> if (name !in legacy) put(name, entry) }
        }
        val updatedRoot = buildJsonObject {
            root.forEach { (k, v) -> if (k != SERVERS_KEY) put(k, v) else put(SERVERS_KEY, updatedServers) }
        }
        val failure = commit(file, updatedRoot)
        if (failure != null) return Outcome(false, failure)
        return Outcome(true)
    }

    /**
     * env/headers arrive from forms as JSON string maps; anything that is not
     * a string→string map (or holds a blank key) is refused rather than
     * silently dropped — a typo'd env var just looks like a broken server.
     */
    private fun stringMap(params: JsonObject, key: String): Map<String, String>? {
        if (!params.containsKey(key)) return emptyMap()
        val raw = params[key] as? JsonObject ?: return null
        val out = mutableMapOf<String, String>()
        raw.forEach { (k, v) ->
            if (k.isBlank()) return null
            // Only JSON strings are valid env/header values: a number (or
            // bool) written into the file would be ignored by pi, so the
            // whole add is refused instead of writing a silently broken map.
            val primitive = v as? JsonPrimitive ?: return null
            if (!primitive.isString) return null
            out[k] = primitive.content
        }
        return out
    }

    private fun writeNewFile(file: File, root: JsonObject): String? {
        val text = try {
            outJson.encodeToString(JsonObject.serializer(), root)
        } catch (e: Exception) {
            return "cannot serialise ${file.name}: ${e.message}"
        }
        return try {
            file.parentFile?.mkdirs()
            file.writeText(text)
            null
        } catch (e: Exception) {
            LOG.warn("cannot write ${file.name}", e)
            "cannot write ${file.name}: ${e.message}"
        }
    }

    // -- io ------------------------------------------------------------------

    private fun readServers(file: File): JsonObject? =
        (parseObject(file.readText())[SERVERS_KEY]) as? JsonObject

    private fun parseObject(text: String): JsonObject {
        val element = inJson.parseToJsonElement(text)
        return element as? JsonObject
            ?: throw IllegalArgumentException("expected a JSON object, got ${element::class.simpleName}")
    }

    /**
     * Backup → validate → atomic move, mirroring [PiTrust]: the file is shared
     * with the CLI, so a malformed write would break `pi` in the terminal too.
     * Returns an error message, or null on success.
     */
    private fun commit(file: File, updated: JsonObject): String? {
        val text = try {
            outJson.encodeToString(JsonObject.serializer(), updated)
        } catch (e: Exception) {
            return "cannot serialise ${file.name}: ${e.message}"
        }
        try {
            parseObject(text)
        } catch (e: Exception) {
            return "refusing to write invalid JSON: ${e.message}"
        }
        return try {
            file.parentFile?.mkdirs()
            file.copyTo(File(file.parentFile, file.name + BACKUP_SUFFIX), overwrite = true)
            val temp = File(file.parentFile, file.name + TEMP_SUFFIX)
            temp.writeText(text)
            moveAtomically(temp, file)
            null
        } catch (e: Exception) {
            LOG.warn("cannot write ${file.name}", e)
            "cannot write ${file.name}: ${e.message}"
        }
    }

    private fun moveAtomically(temp: File, target: File) {
        try {
            Files.move(
                temp.toPath(),
                target.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE,
            )
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        } finally {
            if (temp.exists()) temp.delete()
        }
    }

    private fun refuseMessage(file: File, e: Exception): String =
        "${file.name} is not valid JSON (${e.message}); fix or delete it before changing MCP servers"
}
