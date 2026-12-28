package dev.pi.agent.manage

import com.intellij.openapi.project.Project
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import dev.pi.agent.settings.PiAgentSettings
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File

/**
 * Management operations for the Manage view. CLI-driven where pi offers
 * subcommands (mcp, packages), filesystem/JSON where that is the source of
 * truth (skills, settings). All results are tolerant JSON for the frontend.
 */
object PiManage {

    private val json = Json { ignoreUnknownKeys = true }

    // -- MCP -----------------------------------------------------------------

    /**
     * MCP servers as pi sees them.
     *
     * [projectPath] is the CLI's working directory: `pi mcp list` resolves
     * `.pi/mcp.json` from the cwd, so without it a project's own servers are
     * never listed (the child would inherit the IDE process cwd).
     */
    fun mcpList(projectPath: String? = null): JsonObject {
        // Rapid clicks / overlapping refreshes must never spawn a fleet of
        // `pi mcp list` child processes (each connects to every server, up to
        // 120s). Fail-fast single-flight: return the last list immediately.
        return mcpListFlight.runOrCached(
            key = projectPath.orEmpty(),
            onConcurrent = {
                mcpListFlight.cached(projectPath.orEmpty()) ?: buildJsonObject {
                    put("ok", false)
                    put("busy", true)
                    put("error", "")
                }
            },
            action = { mcpListUncached(projectPath) },
        )
    }

    private fun mcpListUncached(projectPath: String? = null): JsonObject {
        val result = PiCliRunner.run(
            listOf("mcp", "list", "--json"),
            // pi really connects every enabled server to list its tools, so an
            // unreachable one (a hung npx) pushes the whole command past the
            // 60s CLI default. The list is only as slow as its slowest server;
            // give it room rather than returning a killed half-result.
            timeoutSeconds = 120,
            workingDir = projectPath?.takeIf { it.isNotBlank() }?.let { File(it) },
        )
        val parsed = PiCliRunner.parseJsonOrNull(result)
        if (parsed is JsonObject && parsed.containsKey("servers")) {
            return buildJsonObject {
                put("ok", result.success)
                put("raw", withSessionServer(parsed))
                put("error", result.stderr.takeIf { it.isNotBlank() && !result.success } ?: "")
            }
        }
        // Non-JSON output (older pi): surface raw text.
        return buildJsonObject {
            put("ok", result.success)
            put("raw", withSessionServer(
                buildJsonObject { put("servers", JsonArray(emptyList())); put("errors", JsonArray(emptyList())) },
            ))
            put("text", (result.stdout + "\n" + result.stderr).trim())
            put("error", if (result.success) "" else result.stderr)
        }
    }

    /**
     * Adds this IDE's own session-level MCP server to pi's list.
     *
     * The server is registered at runtime by the pi extension, so it lives in
     * no mcp.json and pi's own list never reports it — the panel would
     * otherwise leave the user in the dark about what the session carries
     * (FR-015). The row is read-only: its lifecycle belongs to the IDE's
     * switch, not to pi's config files (FR-016).
     *
     * Nothing is written anywhere: the entry is a projection of the session
     * state, and the isolation invariant (no global / project mcp.json
     * entries) stays intact (FR-019).
     *
     * [mcpCapable] is the #15/#16 capability gate, and it is NOT optional in
     * effect: an IDE without the bundled MCP Server (older than 2025.2) has
     * no session row at all. Before automatic registration the row was hidden
     * there by accident — the switch defaulted to off and the settings block
     * was hidden — and the default flipping to ON must not resurrect it on an
     * IDE that cannot host the server. Unknown capability hides the row too
     * (same fail-closed rule as the settings block).
     */
    internal fun withSessionServer(
        raw: JsonObject,
        mcpCapable: Boolean = runCatching {
            dev.pi.agent.settings.PiAgentSettingsJetBrainsMcp.currentIdeMcpCapable()
        }.getOrDefault(false),
    ): JsonObject {
        if (!mcpCapable) return raw
        val entry = sessionRowOrNull(mcpCapable) ?: return raw
        val servers = raw["servers"] as? JsonArray ?: return raw
        // pi already lists a server of this name only if a stale config file
        // says so; the session entry is the truth for this IDE, so it wins
        // over the file-based one instead of showing the user two rows.
        val kept = servers.filterNot { server ->
            (server as? JsonObject)?.get("name")?.jsonPrimitive?.content == entry["name"]?.jsonPrimitive?.content
        }
        return buildJsonObject {
            raw.forEach { (key, value) -> if (key != "servers") put(key, value) }
            put("servers", buildJsonArray {
                kept.forEach { add(it) }
                add(entry)
            })
        }
    }

    /**
     * Lightweight session-row snapshot for the manage panel's 2s poller and
     * instant Refresh feedback — never spawns `pi mcp list` (milliseconds).
     */
    fun mcpSessionState(): JsonObject = buildJsonObject {
        put("ok", true)
        val capable = runCatching {
            dev.pi.agent.settings.PiAgentSettingsJetBrainsMcp.currentIdeMcpCapable()
        }.getOrDefault(false)
        val entry = sessionRowOrNull(capable)
        if (entry != null) put("session", entry) else put("session", kotlinx.serialization.json.JsonNull)
    }

    private fun sessionRowOrNull(mcpCapable: Boolean): JsonObject? {
        if (!mcpCapable) return null
        val settings = runCatching { PiAgentSettings.getInstance() }.getOrNull()
        // 2026-12-14: the master switch defaults to on, so an install that
        // never touched it still shows the row — that is the whole point of
        // automatic registration. A settings service that cannot be reached
        // falls back to the default rather than hiding the row. (The
        // capability gate above is what keeps this off an old IDE.)
        val enabled = runCatching { settings?.jetbrainsMcpEnabled() }.getOrNull()
            ?: PiAgentSettings.JETBRAINS_MCP_DEFAULT
        // #5/#6: availability follows the IDE's own MCP switch. When it is
        // off the row is shown unavailable (reason "MCP is off") but the
        // session registration is left intact, so turning it back on restores
        // the row with no re-registration.
        val liveState = runCatching { JetBrainsMcpServer.currentIdeEndpoint() }.getOrNull()
        // 2026-12-14: no port yet is not a silent failure — the row says which
        // of the two reasons applies (IDE MCP off / port not published yet),
        // so the user knows what to do and that it recovers by itself.
        val manualPort = runCatching { settings?.jetbrainsMcpPort() }.getOrNull()
        val effectiveUrl = liveState?.let { JetBrainsMcpServer.effectiveEndpoint(it, manualPort)?.url }
        val hint = JetBrainsMcpServer.hintKey(
            enabled = liveState?.enabled ?: false,
            endpoint = effectiveUrl,
        )
        return JetBrainsMcpServer.sessionEntry(
            enabled = enabled,
            mcpAvailable = liveState?.enabled ?: false,
            // The temp session config may have been cleared by the OS; the
            // endpoint and the exposure the user picked are still known, so
            // the row keeps working (its read-only probes need the URL).
            endpointUrl = effectiveUrl,
            exposureOverride = runCatching { settings?.jetbrainsMcpExposure() }.getOrNull(),
            hintKey = hint,
            // Edge E (2026-12-20): a failed extraction of the bundled
            // registration extension must read as a broken row, not as a
            // session that is still loading forever.
            extensionFailure = runCatching {
                dev.pi.agent.process.PiJetbrainsMcpExtension.readFailure()
            }.getOrNull(),
        )
    }

    /**
     * Adds a server through pi's own CLI so its validation stays the source
     * of truth. The form's advanced fields ride the flags pi 1.7.0 accepts
     * (--exposure / --cwd / --header / --description); a blank exposure
     * falls back to pi's CLI default rather than forcing one here — the
     * settings panel is the surface that pins "direct" for new servers.
     */
    fun mcpAdd(
        params: JsonObject,
        runner: (List<String>, File?) -> CliResult = { a, d -> PiCliRunner.run(a, workingDir = d) },
        existingEntry: (String, String, String?) -> JsonObject? = { n, s, p ->
            PiMcpConfig.entryConfig(n, s, p)
        },
    ): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        val local = params.boolean("local") == true
        // `pi mcp add` is an add-or-replace: it writes the entry whole, so a
        // name the target file already defines would lose everything the form
        // does not carry — the stored OAuth credentials, the enabled state,
        // `timeout`, `toolExposure` — with a success message on top. The panel
        // refuses such a name too, but its list can be stale (a server added in
        // the terminal after the panel was opened), so the file is checked
        // again here, before anything is spawned. Editing is the way to change
        // an existing entry: it rewrites only the form's fields (R8).
        val scope = if (local) PiMcpConfig.SCOPE_PROJECT else PiMcpConfig.SCOPE_GLOBAL
        if (existingEntry(name, scope, params.string("projectPath")) != null) {
            return error(
                "a server named \"$name\" already exists in the $scope MCP configuration; " +
                    "nothing was changed — edit that entry instead, because adding it again would " +
                    "replace the whole entry and drop its saved credentials and settings",
            )
        }
        // pi's grammar is `pi mcp add <server> [options] -- <command> [args…]`:
        // everything after the `--` separator is the server's own argv, so
        // every option has to be emitted BEFORE it. Options appended after the
        // command landed inside the entry's args array (measured on the real
        // machine: --exposure deferred was written into args, and the server
        // got pi's CLI default exposure instead of the one the form chose).
        val args = mutableListOf("mcp", "add", name)
        val url = params.string("url")
        val command = params.string("command")
        if (url == null && command == null) return error("missing command or url")

        // Options first (both transports share these).
        params.objectEntries("env").forEach { (k, v) -> args += listOf("--env", "$k=$v") }
        params.string("cwd")?.takeIf { it.isNotBlank() }?.let { args += listOf("--cwd", it) }
        params.objectEntries("headers").forEach { (k, v) -> args += listOf("--header", "$k=$v") }
        params.string("exposure")?.takeIf { it.isNotBlank() }?.let { args += listOf("--exposure", it) }
        params.string("description")?.takeIf { it.isNotBlank() }?.let { args += listOf("--description", it) }
        if (local) args += "--local"

        // Then the transport itself: a URL, or the command with its own argv.
        if (url != null) {
            args += listOf("--url", url)
        } else {
            args += listOf("--", command!!)
            params.array("args")?.forEach { args += it }
        }
        // `--local` writes `<cwd>/.pi/mcp.json`, so the cwd has to be the project.
        val dir = if (local) params.string("projectPath")?.let { File(it) } else null
        return cliToElement(runner(args, dir))
    }

    fun mcpRemove(params: JsonObject): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        val args = mutableListOf("mcp", "remove", name)
        val local = params.boolean("local") == true
        if (local) args += "--local"
        val dir = if (local) params.string("projectPath")?.let { File(it) } else null
        return cliToElement(PiCliRunner.run(args, workingDir = dir))
    }

    /**
     * Enables or disables a server by editing the file that defines it.
     *
     * pi has no `mcp enable|disable` subcommand, but it honours `enabled: false`
     * on an entry — so this is a config edit, not a removal. See [PiMcpConfig].
     */
    fun mcpSetEnabled(params: JsonObject): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        val scope = params.string("scope") ?: PiMcpConfig.SCOPE_GLOBAL
        val enabled = params.boolean("enabled") ?: return error("missing enabled")
        // Issue #49: the session-level row has no mcp.json file. Its switch
        // drives the plugin's own master switch (shared with Settings).
        if (scope == JetBrainsMcpServer.SCOPE_SESSION) {
            return mcpSetSessionEnabled(enabled)
        }
        val outcome = PiMcpConfig.setEnabled(
            name = name,
            scope = scope,
            enabled = enabled,
            projectPath = params.string("projectPath"),
        )
        return buildJsonObject {
            put("ok", outcome.ok)
            put("name", name)
            put("scope", scope)
            outcome.enabled?.let { put("enabled", it) }
            put("error", outcome.error ?: "")
            put("warning", outcome.warning ?: "")
        }
    }

    /**
     * Why a manual toggle of the session-level server must be refused, or null
     * when it is allowed (Issue #49).
     *
     * Pure rule, shared by the unit tests and the bridge handler:
     *  - an IDE that cannot host the MCP Server never registers it;
     *  - turning ON while the IDE's own MCP server is switched OFF is refused —
     *    the user must open it in Settings | Tools | MCP Server first;
     *  - turning OFF is always allowed (and needs nothing from the IDE).
     */
    internal fun sessionToggleRefusalKey(enabled: Boolean, capable: Boolean, ideServerOn: Boolean): String? = when {
        !capable -> "settings.jetbrainsMcp.unsupported"
        enabled && !ideServerOn -> "settings.jetbrainsMcp.notDetected"
        else -> null
    }

    /**
     * Enables/disables the session-level `jetbrains` server from the manage card.
     * Writes the same master switch `PiAgentSettings.jetbrainsMcpEnabled` as
     * Settings → Tools → Pi Agent, then syncs the session config immediately so
     * running pi sessions register/unregister without waiting for the poll.
     */
    fun mcpSetSessionEnabled(
        enabled: Boolean,
        capable: Boolean = runCatching {
            dev.pi.agent.settings.PiAgentSettingsJetBrainsMcp.currentIdeMcpCapable()
        }.getOrDefault(false),
        liveState: JetBrainsMcpServer.IdeState? = runCatching {
            JetBrainsMcpServer.currentIdeEndpoint()
        }.getOrNull(),
        applyMasterSwitch: (Boolean) -> Unit = { value ->
            PiAgentSettings.getInstance().setJetbrainsMcpEnabled(value)
        },
        syncNow: () -> Unit = {
            dev.pi.agent.process.PiJetbrainsMcpAutoRegister.getInstance().syncNow()
        },
        storedName: String? = runCatching { PiAgentSettings.getInstance().jetbrainsMcpName() }.getOrNull(),
    ): JsonObject {
        val errorKey = sessionToggleRefusalKey(
            enabled = enabled,
            capable = capable,
            ideServerOn = liveState?.enabled ?: false,
        )
        if (errorKey != null) {
            return buildJsonObject {
                put("ok", false)
                put("scope", JetBrainsMcpServer.SCOPE_SESSION)
                put("enabled", !enabled)
                put("error", dev.pi.agent.PiAgentBundle.message(errorKey))
            }
        }
        applyMasterSwitch(enabled)
        runCatching { syncNow() }
        return buildJsonObject {
            put("name", JetBrainsMcpServer.resolveServerName(storedName))
            put("ok", true)
            put("scope", JetBrainsMcpServer.SCOPE_SESSION)
            put("enabled", enabled)
            put("error", "")
            put("warning", "")
        }
    }

    /**
     * One saved server's editable fields, for prefilling the edit form.
     *
     * The answer carries only what the form owns — `oauth` client secrets,
     * `toolExposure` and `timeout` never cross the bridge.
     */
    fun mcpGet(params: JsonObject): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        val scope = params.string("scope") ?: PiMcpConfig.SCOPE_GLOBAL
        val entry = PiMcpConfig.formEntry(name, scope, params.string("projectPath"))
            ?: return error("no MCP server named \"$name\" in scope \"$scope\"")
        return buildJsonObject {
            put("ok", true)
            put("entry", entry)
        }
    }

    /**
     * Edits a saved server in place (pi has no `mcp update`; see
     * [PiMcpConfig.updateServer]). A failed edit writes nothing.
     */
    fun mcpUpdate(params: JsonObject): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        val scope = params.string("scope") ?: PiMcpConfig.SCOPE_GLOBAL
        val outcome = PiMcpConfig.updateServer(params, scope, params.string("projectPath"))
        return buildJsonObject {
            put("ok", outcome.ok)
            put("name", name)
            put("scope", scope)
            put("error", outcome.error ?: "")
            put("warning", outcome.warning ?: "")
        }
    }

    fun mcpLogin(params: JsonObject): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        return cliToElement(PiCliRunner.run(listOf("mcp", "login", name, "--timeout", "120"), timeoutSeconds = 150))
    }

    fun mcpLogout(params: JsonObject): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        return cliToElement(PiCliRunner.run(listOf("mcp", "logout", name)))
    }

    // -- Packages (extensions) ----------------------------------------------

    /**
     * Installed packages, structured (033 FR-001/FR-002). `pi list` prints a
     * section header per scope, the source line, and — for resolved installs —
     * the path; the version is read from that path's package.json. A source
     * line without a path line is the "declared but not installed / files
     * missing" shape (probe P13/P18).
     */
    fun packagesList(): JsonObject {
        val result = PiCliRunner.run(listOf("list"))
        val entries = PiPackages.parsePiList(result.stdout)
        return buildJsonObject {
            put("ok", result.success)
            put("entries", buildJsonArray {
                entries.forEach { entry ->
                    add(buildJsonObject {
                        put("source", entry.source)
                        put("scope", entry.scope)
                        put("broken", entry.broken)
                        entry.path?.let { put("path", it) }
                        PiPackages.readInstalledVersion(entry.path)?.let { put("version", it) }
                    })
                }
            })
            put("error", if (result.success) "" else cliOutput(result))
        }
    }

    /**
     * One-shot version check (033 FR-003): installed version from the resolved
     * path (local, always available) plus the registry's latest for npm
     * sources. The installed side re-runs `pi list` instead of trusting the
     * panel's cached rows — a stale path is worse than 0.7s of latency.
     *
     * [listStdout]/[preflight]/[latest] are test seams; production uses the
     * real CLI and HTTP adapters.
     */
    fun packageCheck(
        params: JsonObject,
        listStdout: () -> String = { PiCliRunner.run(listOf("list")).stdout },
        preflight: (String) -> PiPackages.Preflight = { PiPackages.preflight(it) },
        latest: (registry: String, name: String) -> PiPackages.Latest = { registry, name ->
            PiPackages.latestVersion(registry, name)
        },
    ): JsonObject {
        val source = params.string("source") ?: return error("missing source")
        val entry = PiPackages.parsePiList(listStdout()).firstOrNull { it.source == source }
        val installed = entry?.let { PiPackages.readInstalledVersion(it.path) }

        fun result(state: String, reason: String, latest: String?): JsonObject = buildJsonObject {
            put("ok", true)
            put("source", source)
            installed?.let { put("installed", it) }
            latest?.let { put("latest", it) }
            put("state", state)
            put("reason", reason)
        }

        val name = PiPackages.npmName(source)
        if (name == null) {
            // git sources reconcile to their ref; local paths have no version.
            val reason = if (source.startsWith("git:")) "git-ref" else "local"
            return result("unknown", reason, null)
        }

        val registry = PiPackages.registryChain(PiEnvironment.normalizeCustomRegistry(params.string("registry")))
        val check = preflight(registry)
        if (!check.reachable) return result("unknown", check.code, null)

        val latestResult = latest(registry, name)
        PiPackages.LOG.info(
            "pi-packages check: source=$source name=$name registry=$registry " +
                "installed=$installed state-reason=${latestResult.reason} latest=${latestResult.version}",
        )
        if (latestResult.reason != "" || latestResult.version == null) {
            return result("unknown", latestResult.reason.ifEmpty { "bad-response" }, null)
        }
        // Plain string inequality: pi installs resolve to dist-tags.latest, so
        // "different" always means "the pinned reinstall can move it" (P10/P11).
        val state = if (installed != null && installed == latestResult.version) "up-to-date" else "upgradable"
        return result(state, "", latestResult.version)
    }

    /** Market gallery search (033 FR-005/FR-018); [PiPackages.marketSearch] owns the logic. */
    fun marketSearch(params: JsonObject): JsonObject {
        val registry = PiPackages.registryChain(PiEnvironment.normalizeCustomRegistry(params.string("registry")))
        val preflight = PiPackages.preflight(registry)
        if (!preflight.reachable) {
            return buildJsonObject { put("ok", false); put("code", preflight.code); put("error", "registry unreachable") }
        }
        val query = params.string("query")?.takeIf { it.isNotBlank() }
        val page = params.int("page")?.coerceAtLeast(1) ?: 1
        val pageSize = params.int("pageSize")?.coerceIn(1, 50) ?: 50
        val type = params.string("type")?.takeIf { it.isNotBlank() }
        val result = PiPackages.marketSearch(registry, query, page, pageSize, type)
        PiPackages.LOG.info(
            "pi-packages market: registry=$registry query=$query page=$page code=${result.code} " +
                "total=${result.total} degraded=${result.degraded} size=${result.packages.size}",
        )
        if (result.code.isNotEmpty()) {
            return buildJsonObject { put("ok", false); put("code", result.code); put("error", "market search failed") }
        }
        return buildJsonObject {
            put("ok", true)
            put("total", result.total)
            put("page", page)
            put("pageSize", pageSize)
            put("degraded", result.degraded)
            put("packages", buildJsonArray {
                result.packages.forEach { pkg ->
                    add(buildJsonObject {
                        put("name", pkg.name)
                        put("version", pkg.version)
                        put("description", pkg.description)
                        put("author", pkg.author)
                        put("downloads", pkg.downloads)
                        put("updated", pkg.updated)
                        put("badges", buildJsonArray { pkg.badges.forEach { add(JsonPrimitive(it)) } })
                        put("linkNpm", pkg.linkNpm)
                        put("linkRepo", pkg.linkRepo)
                    })
                }
            })
        }
    }

    fun packageRemove(params: JsonObject): JsonObject {
        val source = params.string("source") ?: return error("missing source")
        return cliToElement(PiCliRunner.run(listOf("remove", source)))
    }

    /**
     * The single upgrade path for npm packages (033 FR-004): pi 1.5.0's
     * `pi update <source>` is broken for every notation (probe P8), but a
     * version-pinned `pi install npm:<name>@<latest>` moves the physical
     * install while keeping the settings entry unpinned (P10/P11). The frontend
     * passes the pinned source after a [packageCheck]; the backend never
     * second-guesses it.
     */
    fun packageInstall(
        params: JsonObject,
        runner: (List<String>, Long, Map<String, String>) -> CliResult = { a, t, env ->
            PiCliRunner.run(a, timeoutSeconds = t, extraEnv = env)
        },
        preflight: (String) -> PiPackages.Preflight = { PiPackages.preflight(it) },
    ): JsonObject {
        val source = params.string("source") ?: return error("missing source")
        val args = mutableListOf("install", source)
        if (params.boolean("local") == true) args += "--local"
        return networkedCli(params, args, INSTALL_TIMEOUT_SECONDS, runner, preflight)
    }

    /**
     * `pi update --extensions` — one CLI call updates every installed package
     * (spec 018 US6; the flag is native, see spec 001 调研). Same
     * verbatim-output contract as the pinned reinstall: pi reports the
     * per-package outcomes in its own output, so the plugin never diffs
     * install state.
     */
    fun packageUpdateAll(
        params: JsonObject = JsonObject(emptyMap()),
        runner: (List<String>, Long, Map<String, String>) -> CliResult = { a, t, env ->
            PiCliRunner.run(a, timeoutSeconds = t, extraEnv = env)
        },
        preflight: (String) -> PiPackages.Preflight = { PiPackages.preflight(it) },
    ): JsonObject {
        return networkedCli(params, packageUpdateAllArgs(), UPDATE_TIMEOUT_SECONDS, runner, preflight)
    }

    /**
     * Shared path for every package command that needs the registry: preflight
     * first (FR-008 — npm spends 72s+ inside its retry ladder before failing
     * offline, so the plugin refuses to spawn it when the registry is
     * unreachable), then the CLI with the explicit-override env (FR-017).
     */
    private fun networkedCli(
        params: JsonObject,
        args: List<String>,
        timeoutSeconds: Long,
        runner: (List<String>, Long, Map<String, String>) -> CliResult = { a, t, env ->
            PiCliRunner.run(a, timeoutSeconds = t, extraEnv = env)
        },
        preflight: (String) -> PiPackages.Preflight = { PiPackages.preflight(it) },
    ): JsonObject {
        val registryOverride = PiEnvironment.normalizeCustomRegistry(params.string("registry"))
        val registry = PiPackages.registryChain(registryOverride)
        val check = preflight(registry)
        if (!check.reachable) {
            return buildJsonObject {
                put("ok", false)
                put("code", check.code)
                put("error", "registry unreachable before running: ${args.joinToString(" ")}")
            }
        }
        return cliToElement(runner(args, timeoutSeconds, PiPackages.registryEnv(registryOverride)))
    }

    // -- Skills --------------------------------------------------------------

    /**
     * Lists skills across all six sources with attribution, enable state and
     * duplicates (spec 034, T1501). Delegates to [PiSkills]; trust only gates
     * the write paths, the listing marks untrusted projects for the UI.
     */
    fun skillsList(projectBasePath: String? = null): JsonObject {
        val listing = PiSkills.list(
            agentDir = PiCliRunner.agentDir(),
            userHome = File(System.getProperty("user.home")),
            projectBasePath = projectBasePath,
        )
        return buildJsonObject {
            put("ok", true)
            put("skills", buildJsonArray {
                listing.entries.forEach { e ->
                    add(buildJsonObject {
                        put("name", e.name)
                        put("description", e.description)
                        put("path", e.path)
                        put("displayPath", e.displayPath)
                        put("scope", e.scope)
                        put("source", e.source)
                        put("disableModelInvocation", e.disableModelInvocation)
                        put("enabled", e.enabled)
                        put("duplicate", e.duplicate)
                    })
                }
            })
            put("externalSources", buildJsonArray { listing.externalSources.forEach { add(JsonPrimitive(it)) } })
            put("externalPresets", buildJsonObject {
                put("claude", listing.claudeDir)
                put("codex", listing.codexDir)
            })
            put("homeDir", listing.homeDir)
            put("agentDir", listing.agentDir)
            projectBasePath?.takeIf { it.isNotBlank() }?.let { put("projectBasePath", it) }
        }
    }

    /** Creates a skill from a template in the user skills directory. */
    fun skillCreate(params: JsonObject): JsonObject {
        val name = params.string("name")
            ?: return error("missing name")
        if (!Regex("[a-z0-9](-?[a-z0-9])*").matches(name) || name.length > 64) {
            return error("invalid skill name (lowercase letters, digits, hyphens)")
        }
        val dir = File(PiCliRunner.agentDir(), "skills/$name")
        if (dir.exists()) return error("skill already exists: $name")
        val description = params.string("description") ?: "Describe when this skill applies."
        val body = params.string("body") ?: "# $name\n\nInstructions for the model…\n"
        dir.mkdirs()
        File(dir, "SKILL.md").writeText(
            "---\nname: $name\ndescription: $description\n---\n\n$body",
        )
        return buildJsonObject { put("ok", true); put("path", dir.absolutePath) }
    }

    // -- Skills 034: enable/disable + external sources + soft switch ----------

    /** Hard switch (FR-003): settings exclusion entries. Project scope writes
     *  `.pi/settings.json` and is refused while untrusted (Q1-b). */
    fun skillSetEnabled(params: JsonObject, projectBasePath: String?, trusted: Boolean): JsonObject {
        val path = params.string("path") ?: return error("missing path")
        val enabled = params.boolean("enabled") ?: return error("missing enabled")
        val scope = params.string("scope") ?: "user"
        return PiSkills.setEnabled(path, enabled, scope, PiCliRunner.agentDir(), projectBasePath, trusted)
    }

    // -- Prompts (spec 20261204-013800-prompt-template) --------------------------

    /**
     * Lists prompt templates from agentDir/prompts (user) and
     * <project>/.pi/prompts (project). Direct child .md files only, so
     * .md.bak backups, .txt files and subdirectories never reach the list.
     */
    fun promptsList(projectBasePath: String? = null, agentDir: File = PiCliRunner.agentDir()): JsonObject {
        val home = File(System.getProperty("user.home"))
        val userDir = File(agentDir, "prompts")
        val rows = mutableListOf<Pair<String, File>>()
        if (userDir.isDirectory) {
            userDir.listFiles { f -> f.isFile && f.extension == "md" }
                ?.sortedBy { it.name }
                ?.forEach { rows += ("user" to it) }
        }
        val projectDir = projectBasePath?.takeIf { it.isNotBlank() }?.let { File(it, ".pi/prompts") }
        projectDir?.takeIf { it.isDirectory }?.let {
            it.listFiles { f -> f.isFile && f.extension == "md" }
                ?.sortedBy { it.name }
                ?.forEach { rows += ("project" to it) }
        }
        return buildJsonObject {
            put("ok", true)
            put("templates", buildJsonArray {
                rows.forEach { (scope, file) ->
                    add(buildJsonObject {
                        put("name", file.name.removeSuffix(".md"))
                        put("scope", scope)
                        put("path", file.absolutePath)
                        put("displayPath", shortPromptPath(file.absolutePath, home))
                        val described = describeTemplate(file)
                        put("description", described.first)
                        if (described.second != null) put("argumentHint", described.second)
                    })
                }
            })
            put("userDir", userDir.absolutePath)
            projectDir?.let { put("projectDir", it.absolutePath) }
            put("homeDir", home.absolutePath)
        }
    }

    /** Reads one template's full text (missing template → ok:false). */
    fun promptRead(
        params: JsonObject,
        projectBasePath: String?,
        trusted: Boolean = true,
        agentDir: File = PiCliRunner.agentDir(),
    ): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        validatePromptName(name)?.let { return it }
        val scope = params.string("scope") ?: "user"
        val resolved = promptTargetDir(scope, projectBasePath, agentDir, trusted)
        val (dir, refused) = resolved
        refused?.let { return it }
        val file = File(dir, "$name.md")
        if (!file.isFile) return error("template not found: $name")
        return buildJsonObject {
            put("ok", true)
            put("path", file.absolutePath)
            put("text", file.readText())
        }
    }

    /**
     * Writes a template: validates the name, checks front-matter balance
     * (a leading --- block must be closed), backs the previous file up to
     * .md.bak, then writes. Project scope needs the project trusted.
     */
    fun promptSave(
        params: JsonObject,
        projectBasePath: String?,
        trusted: Boolean = true,
        agentDir: File = PiCliRunner.agentDir(),
    ): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        validatePromptName(name)?.let { return it }
        val text = params.string("text") ?: return error("missing text")
        val scope = params.string("scope") ?: "user"
        val resolved = promptTargetDir(scope, projectBasePath, agentDir, trusted)
        val (dir, refused) = resolved
        refused?.let { return it }
        if (!frontmatterBalanced(text)) {
            return error("front-matter block is not closed; close it with --- on its own line")
        }
        dir.mkdirs()
        val target = File(dir, "$name.md")
        if (target.exists()) {
            target.copyTo(File(dir, "$name.md.bak"), overwrite = true)
            return buildJsonObject {
                put("ok", true)
                put("path", target.absolutePath)
                put("backedUp", "true")
            }.also { target.writeText(text) }
        }
        target.writeText(text)
        return buildJsonObject {
            put("ok", true)
            put("path", target.absolutePath)
        }
    }

    /** Deletes one template (project scope needs the project trusted). */
    fun promptDelete(
        params: JsonObject,
        projectBasePath: String?,
        trusted: Boolean = true,
        agentDir: File = PiCliRunner.agentDir(),
    ): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        validatePromptName(name)?.let { return it }
        val scope = params.string("scope") ?: "user"
        val resolved = promptTargetDir(scope, projectBasePath, agentDir, trusted)
        val (dir, refused) = resolved
        refused?.let { return it }
        val file = File(dir, "$name.md")
        if (!file.isFile) return error("template not found: $name")
        file.delete()
        return buildJsonObject {
            put("ok", true)
            put("path", file.absolutePath)
        }
    }

    /** Name gate shared with skillCreate: non-empty, ≤64, [a-z0-9](-?[a-z0-9])*. */
    private fun validatePromptName(name: String): JsonObject? = when {
        name.isEmpty() -> error("prompt name must not be empty")
        name.length > 64 -> error("prompt name must be at most 64 characters")
        !Regex("^[a-z0-9](-?[a-z0-9]){0,63}$").matches(name) ->
            error("invalid prompt name (lowercase letters, digits, hyphens)")
        else -> null
    }

    /**
     * Resolves the target directory and the refusal answer: project scope
     * is trust-gated first (code "untrusted"), then needs a project base.
     */
    private fun promptTargetDir(
        scope: String,
        projectBasePath: String?,
        agentDir: File,
        trusted: Boolean,
    ): Pair<File, JsonObject?> {
        if (scope == "project") {
            if (!trusted) {
                return File(agentDir, "prompts") to buildJsonObject {
                    put("ok", false)
                    put("code", "untrusted")
                    put("error", "project is not trusted; trust it before writing project-level files")
                }
            }
            val base = projectBasePath
            if (base.isNullOrBlank()) {
                return File(agentDir, "prompts") to error("project scope requires a project base path")
            }
            return File(base, ".pi/prompts") to null
        }
        return File(agentDir, "prompts") to null
    }

    /** A leading --- front-matter block must be closed before any write. */
    private fun frontmatterBalanced(text: String): Boolean {
        val lines = text.split('\n')
        var i = 0
        while (i < lines.size && lines[i].isBlank()) i++
        if (i >= lines.size || lines[i].trim() != "---") return true
        return (i + 1 until lines.size).any { lines[it].trim() == "---" }
    }

    /** Front-matter description (with argument-hint) or the first body line. */
    private fun describeTemplate(file: File): Pair<String, String?> {
        val fm = parseFrontmatter(file)
        val fmDesc = fm["description"]
        if (!fmDesc.isNullOrBlank()) {
            val hint = fm["argument-hint"]?.takeIf { it.isNotBlank() }
            return fmDesc to hint
        }
        val first = file.readLines().firstOrNull { it.isNotBlank() }?.trim()?.removePrefix("#")?.trim() ?: ""
        return first to fm["argument-hint"]?.takeIf { it.isNotBlank() }
    }

    /** Home-shortened display path for the panel's group titles. */
    private fun shortPromptPath(path: String, home: File): String {
        val homePath = home.absolutePath
        return if (homePath.isNotBlank() && path.startsWith(homePath + File.separator)) {
            "~/" + path.substring(homePath.length + 1)
        } else {
            path
        }
    }

    /** External source wiring (Q2): plain dir entries in user settings. */
    fun skillSetSourceEnabled(params: JsonObject): JsonObject {
        val dir = params.string("dir") ?: return error("missing dir")
        val enabled = params.boolean("enabled") ?: return error("missing enabled")
        // 13: the entry is written in the short "~/…" form when the
        // directory is under the real user home.
        return PiSkills.setSourceEnabled(
            dir,
            enabled,
            PiCliRunner.agentDir(),
            File(System.getProperty("user.home")),
        )
    }

    /** Soft per-skill switch (Q3-b): frontmatter toggle in SKILL.md. */
    fun skillToggleModelInvocation(params: JsonObject): JsonObject {
        val path = params.string("path") ?: return error("missing path")
        val disable = params.boolean("disable") ?: return error("missing disable")
        return PiSkills.toggleModelInvocation(path, disable)
    }

    /**
     * Frontmatter parser with YAML block-scalar support (034 T1513): a value
     * of `|` / `>` (with optional -/+ chomping) collects the indented lines
     * that follow — literal keeps newlines, folded joins them with spaces.
     * Real packages use these (`pi-subagents`, `orchestration`), and the old
     * line-by-line parser reduced them to the bare indicator (`>-`) or empty.
     */
    internal fun parseFrontmatter(file: File): Map<String, String> {
        val map = mutableMapOf<String, String>()
        try {
            val lines = file.readLines()
            var i = 0
            while (i < lines.size && lines[i].isBlank()) i++
            if (i >= lines.size || lines[i].trim() != "---") return map
            i++

            var key: String? = null
            var blockKind: Char? = null   // '|' literal, '>' folded, or ' ' plain multiline
            var keyIndent = 0
            var blockIndent = -1
            val block = mutableListOf<String>()

            fun flushBlock() {
                val k = key ?: return
                if (blockKind != null && block.isNotEmpty()) {
                    map[k] = when (blockKind) {
                        '|' -> block.joinToString("\n").trim()
                        else -> {
                            // folded: lines join with spaces; blank lines are
                            // paragraph breaks (kept as \n\n, T1514)
                            val paras = mutableListOf<String>()
                            val cur = mutableListOf<String>()
                            for (l in block) {
                                if (l.isBlank()) {
                                    if (cur.isNotEmpty()) { paras += cur.joinToString(" "); cur.clear() }
                                } else {
                                    cur += l
                                }
                            }
                            if (cur.isNotEmpty()) paras += cur.joinToString(" ")
                            paras.joinToString("\n\n").trim()
                        }
                    }
                }
                key = null
                blockKind = null
                blockIndent = -1
                block.clear()
            }

            while (i < lines.size) {
                val line = lines[i]
                val trimmed = line.trim()
                if (trimmed == "---") break
                if (trimmed.isEmpty()) {
                    if (key != null && blockKind != null) block += ""
                    i++
                    continue
                }
                val indent = line.indexOfFirst { it != ' ' }.let { if (it < 0) 0 else it }

                if (key != null && blockKind != null && indent > keyIndent) {
                    // Inside a block scalar: deeper content continues the value.
                    if (blockIndent < 0) blockIndent = indent
                    block += if (indent >= blockIndent) line.substring(blockIndent).trimEnd() else trimmed
                    i++
                    continue
                }

                flushBlock()
                val idx = trimmed.indexOf(':')
                if (idx <= 0) { i++; continue } // stray line inside frontmatter
                val k = trimmed.substring(0, idx).trim()
                val v = trimmed.substring(idx + 1).trim().trim('"')
                val blockMatch = Regex("^[|>]([+-]?\\d*)$").find(v)
                if (blockMatch != null) {
                    key = k
                    blockKind = v[0]
                    keyIndent = indent
                    blockIndent = -1
                    block.clear()
                } else {
                    map[k] = v
                }
                i++
            }
            flushBlock()
        } catch (_: Exception) {
        }
        return map
    }

    // -- Auth ----------------------------------------------------------------

    /**
     * Provider overview. `modelsState` distinguishes the three models.json
     * worlds the Auth panel must tell apart (spec 001 FR-013): "ok", "missing"
     * (nothing configured yet — not an error) and "corrupt" (parse failure,
     * reported with the position instead of an empty panel).
     *
     * `credentialTypes` maps provider → the stored auth.json entry's `type`
     * ("oauth" | "api_key"), so the UI can badge rows and default the method
     * selector like `/login` does. Entries without a recognizable type are
     * omitted — pi would reject the whole file for those anyway.
     */
    fun authOverview(agentDir: File = PiCliRunner.agentDir()): JsonObject {
        val authFile = File(agentDir, "auth.json")
        val authJson = try {
            json.parseToJsonElement(authFile.readText()) as? JsonObject
        } catch (_: Exception) {
            null
        }
        val providersWithCreds = authJson?.keys ?: emptySet()
        val credentialTypes = authJson.orEmpty().mapNotNull { (name, entry) ->
            ((entry as? JsonObject)?.get("type") as? JsonPrimitive)
                ?.takeIf { it.content == "oauth" || it.content == "api_key" }
                ?.let { name to it.content }
        }.toMap()
        val modelsFile = File(agentDir, "models.json")
        var modelsState = "ok"
        var modelsError: String? = null
        val customProviders = try {
            ((json.parseToJsonElement(modelsFile.readText()) as? JsonObject)
                ?.get("providers") as? JsonObject)?.keys ?: emptySet()
        } catch (e: Exception) {
            if (modelsFile.isFile) {
                modelsState = "corrupt"
                modelsError = "models.json is not valid JSON (${e.message})"
            } else {
                modelsState = "missing"
            }
            emptySet()
        }
        val names = (providersWithCreds + customProviders).toSortedSet()
        return buildJsonObject {
            put("ok", true)
            put("providers", JsonArray(names.map { JsonPrimitive(it) }))
            put("withCredentials", JsonArray(providersWithCreds.sorted().map { JsonPrimitive(it) }))
            put("credentialTypes", buildJsonObject {
                credentialTypes.forEach { (name, type) -> put(name, type) }
            })
            put("modelsState", modelsState)
            put("modelsPath", modelsFile.absolutePath)
            modelsError?.let { put("modelsError", it) }
        }
    }

    fun authCheck(params: JsonObject): JsonObject {
        val provider = params.string("provider") ?: return error("missing provider")
        val result = PiCliRunner.run(
            listOf("auth", "check", "--provider", provider, "--json", "--no-refresh"),
            timeoutSeconds = 30,
        )
        val status = when {
            result.exitCode == 0 -> "ready"
            result.exitCode == 2 -> "invalid"
            else -> "not_ready"
        }
        val parsed = PiCliRunner.parseJsonOrNull(result)
        return buildJsonObject {
            put("ok", result.success)
            put("provider", provider)
            put("status", status)
            put("detail", parsed ?: JsonPrimitive((result.stdout + result.stderr).trim().take(400)))
        }
    }

    // -- Settings ------------------------------------------------------------

    fun settingsRead(): JsonObject {
        val file = File(PiCliRunner.agentDir(), "settings.json")
        val text = if (file.isFile) file.readText() else "{}"
        val parsed = try {
            json.parseToJsonElement(text)
        } catch (_: Exception) {
            JsonPrimitive("{}")
        }
        return buildJsonObject {
            put("ok", true)
            put("path", file.absolutePath)
            put("text", text)
            put("json", parsed)
            // 036 FR-006: the settings panel shortens home-prefixed paths for
            // display; the raw path above remains the value everything else uses.
            put("homeDir", System.getProperty("user.home") ?: "")
        }
    }

    fun settingsWrite(params: JsonObject): JsonObject {
        val text = params.string("text") ?: return error("missing text")
        try {
            json.parseToJsonElement(text)
        } catch (e: Exception) {
            return error("invalid JSON: ${e.message}")
        }
        val file = File(PiCliRunner.agentDir(), "settings.json")
        if (file.exists()) {
            file.copyTo(File(file.parentFile, "settings.json.bak"), overwrite = true)
        }
        file.parentFile.mkdirs()
        file.writeText(text)
        return buildJsonObject { put("ok", true); put("path", file.absolutePath) }
    }

    // -- Environment ---------------------------------------------------------

    /**
     * 036 FR-004: the plugin's own version from the runtime descriptor (public
     * API). Empty outside the IDE (plain unit tests) — the UI degrades.
     */
    internal fun pluginVersion(): String = runCatching {
        com.intellij.ide.plugins.PluginManagerCore.getPlugin(
            com.intellij.openapi.extensions.PluginId.getId("dev.pi.agent"),
        )?.version ?: ""
    }.getOrDefault("")

    /**
     * 036 FR-005: the build-time stamp + commit id gradle wrote into
     * [pi-build.properties] (see build.gradle.kts generateBuildInfo). Empty
     * when the resource is absent (runIde dev runs) — degrade, never throw.
     */
    internal fun buildInfo(): Pair<String, String> {
        val props = java.util.Properties()
        val stream = PiManage::class.java.classLoader.getResourceAsStream("pi-build.properties") ?: return "" to ""
        stream.use { props.load(it) }
        return (props.getProperty("buildTime") ?: "") to (props.getProperty("commitId") ?: "")
    }

    /**
     * The facts the diagnostics card shows about the local pi installation.
     *
     * 14: the pi version is read from disk (`PiDiskVersion.current()` —
     * package.json first) and the path from the locator's cached path
     * (`PiLocator.locatePath()`). The old `PiLocator.locate(forceRefresh =
     * true)` ran `pi --version` — a node cold start — every time the card
     * was opened.
     *
     * The probes are injected so the test can assert where each value comes
     * from without a pi installation. The JSON shape is unchanged — the
     * frontend reads exactly these fields.
     */
    fun environment(
        project: Project? = null,
        locatePath: () -> String? = { dev.pi.agent.process.PiLocator.locatePath() },
        diskVersion: () -> String? = { dev.pi.agent.process.PiDiskVersion.current() },
        detectTools: () -> Pair<JsonObject, JsonObject> = { PiEnvironment.detectTools() },
        buildTools: (Project?) -> JsonArray = { p -> PiBuildEnv.diagnosticsJson(p) },
    ): JsonObject {
        val path = locatePath()
        val version = diskVersion()
        val (node, npm) = detectTools()
        val (buildTime, commitId) = buildInfo()
        return buildJsonObject {
            put("ok", true)
            put("found", path != null)
            put("path", path ?: "")
            put("version", version ?: "")
            put("agentDir", PiCliRunner.agentDir().absolutePath)
            // 036 FR-001: the diagnostics card surfaces what the setup probing
            // already computes — no second detection path to drift.
            put("node", node)
            put("npm", npm)
            // 041: Maven / Gradle facts share the env snapshot's collector.
            put("buildTools", buildTools(project))
            // 036 FR-006: the UI shortens home-prefixed paths for display only.
            put("homeDir", System.getProperty("user.home") ?: "")
            put("pluginVersion", pluginVersion())
            put("buildTime", buildTime)
            put("commitId", commitId)
        }
    }

    /**
     * `pi update --self` (T015). On success the located installation is
     * refreshed so the version the UI shows comes from the new binary (T018);
     * pi has no check-update subcommand, so "already newest" is whatever the
     * command's own output says — the plugin never guesses it.
     *
     * When pi refuses because it does not recognise the installation as
     * package-managed (`cannot self-update this installation`), the update
     * falls back to npm: the prefix is derived from pi's own path and passed
     * as `--prefix`, so the install lands in the prefix pi actually lives in
     * (issue #5). Any other failure is pi's own and is relayed unchanged —
     * the fallback must not mask a network or permission problem.
     */
    fun envUpdate(
        runner: (List<String>, Long) -> CliResult = ::defaultRunner,
        refresh: () -> Unit = { dev.pi.agent.process.PiLocator.locate(forceRefresh = true) },
        currentVersion: () -> String? = { dev.pi.agent.process.PiLocator.locate()?.version },
        fallback: () -> CliResult? = { PiSelfUpdate.npmUpdate(dev.pi.agent.process.PiLocator.locatePath()) },
        afterUpdate: () -> Unit = {},
    ): JsonObject {
        var result = runner(envUpdateArgs(), UPDATE_TIMEOUT_SECONDS)
        var usedFallback = false
        if (!result.success && PiSelfUpdate.isSelfUpdateRefusal(result.stdout + "\n" + result.stderr)) {
            // pi could not update itself; npm can, if we tell it which prefix.
            val viaNpm = fallback()
            if (viaNpm != null) {
                result = viaNpm
                usedFallback = true
            }
        }
        if (result.success) {
            refresh()
            // The install on disk just changed under a live IDE. The disk-version
            // cache is an application-wide snapshot; nothing in the 30s watcher
            // tick is guaranteed to invalidate it (the npm shim's stamp can stay
            // byte-for-byte identical while package.json moves to a new version).
            // Let the caller drop that cache and re-publish the fresh version so
            // the diagnostics card and status bar stop showing the pre-update
            // number — no IDE restart required.
            afterUpdate()
        }
        return buildJsonObject {
            put("ok", result.success)
            put("exitCode", result.exitCode)
            put("output", cliOutput(result))
            put("version", currentVersion() ?: "")
            put("viaNpm", usedFallback)
        }
    }

    // -- Provider configuration (models.json) --------------------------------

    /** Outcome of [modelsEnsureFile]. */
    data class ModelsFileOutcome(val file: File, val created: Boolean, val error: String? = null)

    /**
     * models.json path, creating the `{"providers": {}}` skeleton when absent
     * (T020). An existing file is never touched here: "open in editor" must
     * not be able to reset a configuration that only failed to parse.
     */
    fun modelsEnsureFile(agentDir: File = PiCliRunner.agentDir()): ModelsFileOutcome {
        val file = File(agentDir, "models.json")
        if (file.isFile) return ModelsFileOutcome(file, created = false)
        return try {
            file.parentFile.mkdirs()
            file.writeText("{\n  \"providers\": {}\n}")
            ModelsFileOutcome(file, created = true)
        } catch (e: Exception) {
            ModelsFileOutcome(file, created = false, error = "could not create models.json: ${e.message}")
        }
    }

    /** 1-based line of the provider's key in models.json, for editor navigation. */
    fun modelsProviderLine(file: File, provider: String?): Int {
        if (provider.isNullOrBlank()) return 1
        return runCatching {
            val idx = file.readLines().indexOfFirst { it.contains("\"$provider\"") }
            if (idx >= 0) idx + 1 else 1
        }.getOrDefault(1)
    }

    /**
     * One provider entry from models.json with every sensitive value replaced
     * by a boolean (T019, reverse whitelist): unknown keys pass through so a
     * pi schema change cannot silently hide configuration, and secret values
     * cannot leak because the raw string is dropped at this boundary. The
     * hard assertion in PiManageProviderTest pins that the raw secret never
     * appears anywhere in the returned JSON.
     */
    fun modelsReadProvider(params: JsonObject, agentDir: File = PiCliRunner.agentDir()): JsonObject {
        val name = params.string("name") ?: return error("missing name")
        val file = File(agentDir, "models.json")
        if (!file.isFile) {
            return buildJsonObject {
                put("ok", false)
                put("name", name)
                put("path", file.absolutePath)
                put("missing", true)
                put("error", "models.json not found at ${file.absolutePath}")
            }
        }
        val text = try {
            file.readText()
        } catch (e: Exception) {
            return error("models.json could not be read: ${e.message}")
        }
        val root = try {
            json.parseToJsonElement(text).jsonObject
        } catch (e: Exception) {
            return error("models.json is not valid JSON (${withParsePosition(text, e.message ?: "")})")
        }
        val providers = root["providers"] as? JsonObject
            ?: return error("models.json has no \"providers\" object")
        val provider = providers[name] as? JsonObject
            ?: return error("no provider named \"$name\" in models.json")
        return buildJsonObject {
            put("ok", true)
            put("name", name)
            put("path", file.absolutePath)
            put("config", sanitize(provider))
        }
    }

    /** Keys whose value must never reach the frontend (matched lowercase). */
    private val SENSITIVE_KEYS = setOf(
        "apikey", "api_key", "accesstoken", "access_token", "refreshtoken",
        "refresh_token", "clientsecret", "client_secret", "password", "secret",
        "token", "credentials",
    )

    /**
     * Inside a `headers` object the sensitive part is the header name, so the
     * key set differs (`headers` itself is not secret).
     */
    private val SENSITIVE_HEADER_KEYS = setOf(
        "authorization", "proxy-authorization", "cookie", "x-api-key", "x-auth-token",
    )

    private fun sanitize(value: JsonElement, inHeaders: Boolean = false): JsonElement = when (value) {
        is JsonObject -> buildJsonObject {
            value.forEach { (key, child) ->
                val lower = key.lowercase()
                if ((inHeaders && lower in SENSITIVE_HEADER_KEYS) || lower in SENSITIVE_KEYS) {
                    put(key, isConfigured(child))
                } else {
                    put(key, sanitize(child, inHeaders = inHeaders || lower == "headers"))
                }
            }
        }
        is JsonArray -> buildJsonArray { value.forEach { add(sanitize(it, inHeaders)) } }
        else -> value
    }

    /** True when a sensitive key holds a non-empty value; only the flag travels. */
    private fun isConfigured(value: JsonElement): Boolean = when {
        value is JsonNull -> false
        // A JSON number/boolean counts as configured; an empty string does not.
        value is JsonPrimitive -> !value.isString || value.content.isNotBlank()
        value is JsonObject -> value.isNotEmpty()
        value is JsonArray -> value.isNotEmpty()
        else -> false
    }

    /** Appends line/column to a parser message that mentions a byte offset. */
    private fun withParsePosition(text: String, message: String): String {
        val offset = Regex("offset (\\d+)").find(message)?.groupValues?.get(1)?.toIntOrNull()
            ?: return message
        val before = text.substring(0, offset.coerceAtMost(text.length))
        val line = before.count { it == '\n' } + 1
        val lastBreak = before.lastIndexOf('\n')
        val column = if (lastBreak < 0) offset + 1 else offset - lastBreak
        return "$message (line $line, column $column)"
    }

    // -- helpers -------------------------------------------------------------

    /** Installs/updates can legitimately take minutes (npm registry round-trips). */
    internal const val UPDATE_TIMEOUT_SECONDS = 300L

    internal const val INSTALL_TIMEOUT_SECONDS = 300L

    internal fun packageUpdateAllArgs(): List<String> = listOf("update", "--extensions")

    internal fun envUpdateArgs(): List<String> = listOf("update", "--self")

    private fun defaultRunner(args: List<String>, timeoutSeconds: Long): CliResult =
        PiCliRunner.run(args, timeoutSeconds = timeoutSeconds)

    /**
     * The single shaping pass for CLI text that goes to the UI (011 T021):
     * sanitize ANSI/`\r`/`\b` (CliText) and truncate on code points. The two
     * former `trim().take(2000)` copies — [envUpdate] and [cliToElement] —
     * both route through here, so a fix to one is a fix to both.
     */
    private fun cliOutput(result: CliResult): String =
        dev.pi.agent.process.CliText.safeTruncate(
            dev.pi.agent.process.CliText.sanitizeCliOutput(result.stdout + "\n" + result.stderr),
            2000,
        ).trim()

    private fun cliToElement(result: CliResult): JsonObject = buildJsonObject {
        put("ok", result.success)
        put("exitCode", result.exitCode)
        put("output", cliOutput(result))
    }

    private fun error(message: String): JsonObject = buildJsonObject {
        put("ok", false)
        put("error", message)
    }

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonObject.int(key: String): Int? =
        (this[key] as? JsonPrimitive)?.content?.toIntOrNull()

    private fun JsonObject.boolean(key: String): Boolean? =
        (this[key] as? JsonPrimitive)?.content?.toBooleanStrictOrNull()

    private fun JsonObject.array(key: String): List<String>? =
        (this[key] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content }

    private fun JsonObject.objectEntries(key: String): Map<String, String> =
        (this[key] as? JsonObject)?.mapValues { (_, v) -> (v as? JsonPrimitive)?.content ?: "" } ?: emptyMap()

    private val mcpListFlight = SingleFlightCache<String, JsonObject>()
}
