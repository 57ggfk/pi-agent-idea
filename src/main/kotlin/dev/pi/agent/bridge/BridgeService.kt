package dev.pi.agent.bridge

import com.intellij.ide.ui.LafManagerListener
import com.intellij.openapi.editor.colors.EditorColorsListener
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.ide.ui.UISettingsListener
import com.intellij.ide.ui.UISettings
import com.intellij.notification.Notification
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.Disposable
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.Logger
import com.intellij.openapi.fileChooser.FileChooserFactory
import com.intellij.openapi.fileChooser.FileSaverDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.util.messages.MessageBusConnection
import com.intellij.util.messages.Topic
import com.intellij.ui.JBColor
import com.intellij.util.ui.UIUtil
import dev.pi.agent.process.PiConnectionState
import dev.pi.agent.process.PiLocator
import dev.pi.agent.process.PiModelReload
import dev.pi.agent.process.PiProcessManager
import dev.pi.agent.rpc.PiRpcClient
import dev.pi.agent.toolwindow.ComposerFocus
import dev.pi.agent.toolwindow.PiStatusSync
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.future.await
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.util.concurrent.ConcurrentHashMap
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * Routes JSON-envelope messages between the web frontend and plugin services.
 *
 * Transport is HTTP on the loopback UI server (see [dev.pi.agent.ui.LocalUiServer]):
 * the frontend `POST`s `{t, id, p}` envelopes to `/bridge` and long-polls
 * `/bridge/poll` for responses (`t=resp`) and pushed events (`t=event`).
 */
@Service(Service.Level.PROJECT)
class BridgeService(private val project: Project) : Disposable {

    private val LOG = Logger.getInstance(BridgeService::class.java)
    private val json = Json { encodeDefaults = true }
    // IO (not Default): some handlers block for minutes (pi CLI management
    // commands) and must not starve the shared Default pool.
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** Per-project event buffer: separate IDE windows never share a stream. */
    private val transport = BridgeTransport()

    /**
     * Paths of the file/folder drag that just entered this window's browser
     * (spec 016). Filled by [PiAgentPanel][dev.pi.agent.toolwindow.PiAgentPanel]
     * from CEF's drag handler, drained by `files.takeDrop` when the composer
     * receives the HTML5 drop.
     */
    val ideFileDrop = IdeFileDrop()

    internal val composerFocus = ConcurrentHashMap<Int, ComposerFocus>()

    /** Mirror of pi's message queue (spec 005); per-project by construction.
     *  019 D5: one mirror **per instance** — queue state must not bleed
     *  across tool-window Contents. */
    private val messageQueues = ConcurrentHashMap<Int, dev.pi.agent.queue.PiMessageQueue>()
    private val streamingInstances = ConcurrentHashMap.newKeySet<Int>()

    private fun messageQueue(instanceId: Int = 1): dev.pi.agent.queue.PiMessageQueue =
        messageQueues.computeIfAbsent(instanceId) { id ->
            dev.pi.agent.queue.PiMessageQueue({ command -> queueRpc(command, id) }) { payload ->
                push(buildJsonObject {
                    put("t", "event")
                    put("name", "queue")
                    put("data", payload)
                }, id)
            }
        }

    /** Blocking RPC sender for the queue executor (steer / follow_up / clear_queue). */
    private fun queueRpc(command: JsonObject, instanceId: Int = 1): JsonObject {
        val client = PiProcessManager.getInstance(project).client(instanceId)
            ?: throw IllegalStateException("pi process is not running")
        try {
            return client.send(command, timeoutMs = 15_000)
                .get(15, java.util.concurrent.TimeUnit.SECONDS)
                .raw
        } catch (e: java.util.concurrent.ExecutionException) {
            throw (e.cause ?: e)
        }
    }

    private val wiredLock = Any()
    /** Instance ids whose pi events are wired (019: per-instance listeners). */
    private val wiredInstances = java.util.Collections.synchronizedSet(HashSet<Int>())
    private var themeEventsWired = false
    private var fontEventsWired = false

    /** Entry point for POST /bridge. Envelopes are handled asynchronously.
     *  [instanceId] routes pi-bound work to the right process (019 D4). */
    fun handleEnvelope(message: String, instanceId: Int = 1) {
        scope.launch {
            val element = try {
                json.parseToJsonElement(message).jsonObject
            } catch (e: Exception) {
                // Do not log the envelope body: it can embed user conversation text.
                LOG.warn("bridge: malformed envelope (${message.length} chars)")
                return@launch
            }
            runCatching { dispatch(element, instanceId) }
                .onFailure { LOG.warn("bridge: handler failed for ${element["t"]}", it) }
        }
    }

    private suspend fun dispatch(msg: JsonObject, instanceId: Int = 1) {
        val id = msg["id"]?.let { it as? JsonPrimitive }?.content ?: ""
        val method = msg["t"]?.let { it as? JsonPrimitive }?.content ?: return
        val params = msg["p"] as? JsonObject ?: JsonObject(emptyMap())
        try {
            val data: JsonObject = when (method) {
                "ping" -> buildJsonObject { put("pong", true) }
                "env" -> envInfo()
                "rpc.request" -> rpcRequest(params, instanceId)
                "sessions.list" -> sessionsList()
                "sessions.search" -> sessionsSearch(params)
                "sessions.delete" -> sessionsDelete(params)
                "sessions.rename" -> sessionsRename(params)
                "sessions.fork" -> sessionsFork(params)
                "sessions.exportHtml" -> sessionsExportHtml(params)
                "title.generate" -> titleGenerate(params, instanceId)
                "suggestion.generate" -> suggestionGenerate(params, instanceId)
                "files.list" -> filesList(params)
                "files.relpath" -> filesRelPath(params)
                "files.takeDrop" -> filesTakeDrop()
                // 031 FR-4/FR-15: 粘贴进来的非图片文件也要有真实路径，
                // 才能变成 @路径 引用——网页只给得出文件名，绝对路径在剪贴板上。
                "files.takeClipboard" -> filesTakeClipboard(params)
                // 044 FR-012: large paste text → temp file → @path reference.
                "files.saveTemp" -> filesSaveTemp(params, instanceId)
                // 044 FR-014: existence check for temp paste references.
                "files.exist" -> filesExist(params)
                "ide.repaint" -> repaintBrowser()
                "ide.composerFocus" -> {
                    val view = composerFocus[instanceId]
                    val stamp = params["stamp"]?.jsonPrimitive?.longOrNull
                    val focused = params["focused"]?.jsonPrimitive?.booleanOrNull
                    if (view != null && view.viewId == params["view"]?.jsonPrimitive?.contentOrNull &&
                        stamp != null && focused != null) {
                        view.update(stamp, focused)
                    }
                    ok(true)
                }
                "ui.reload" -> uiReloaded(params)
                "ide.openFile" -> openFileInEditor(params)
                // 20261204-221808: 文件/目录链接右键菜单。
                "ide.revealPath" -> revealPath(params)
                "ide.probePaths" -> probePaths(params)
                "ide.pathCapabilities" -> pathCapabilities()
                // 041 FR-002: open a code-block snippet in a read-only, in-memory editor.
                "ide.openSnippet" -> openSnippetInEditor(params)
                "ide.showFileDiff" -> showFileDiff(params)
                "ide.openTerminal" -> dev.pi.agent.bridge.PiIdeTerminal.open(
                    project,
                    (params["command"] as? JsonPrimitive)?.content ?: "",
                )
                "config.getLastModel" -> lastModel()
                "config.setLastModel" -> setLastModel(params)
                "config.getPrefs" -> getPrefs()
                "config.setPrefs" -> setPrefs(params)
                "approval.getPolicy" -> approvalGetPolicy()
                "approval.setPolicy" -> approvalSetPolicy(params)
                "status.publish" -> statusPublish(params, instanceId)
                "rpc.restart" -> restartPi(instanceId)
                // spec 017: re-read the model catalog after a credential or
                // models.json write, without restarting pi (session intact).
                "models.reload" -> reloadModels(instanceId)
                "manage.env" -> dev.pi.agent.manage.PiManage.environment(project)
                "manage.envDetect" -> dev.pi.agent.manage.PiEnvironment.detect()
                // 032 Q6-b: the read-only "what would be injected" viewer.
                "manage.envSnapshot" -> dev.pi.agent.manage.PiIdeEnv.refreshSnapshot(project)
                "manage.envInstall" ->
                    if ((params["method"] as? kotlinx.serialization.json.JsonPrimitive)?.content == dev.pi.agent.manage.PiEnvironment.SOURCE_SCRIPT) {
                        dev.pi.agent.manage.PiEnvironment.installScript()
                    } else {
                        dev.pi.agent.manage.PiEnvironment.install(
                            source = (params["source"] as? kotlinx.serialization.json.JsonPrimitive)?.content,
                            customRegistry = (params["registry"] as? kotlinx.serialization.json.JsonPrimitive)?.content,
                        )
                    }
                "manage.envCancelInstall" -> dev.pi.agent.manage.PiEnvironment.cancelInstall()
                "manage.envSetPath" -> dev.pi.agent.manage.PiEnvironment.setPiPath(params)
                // 028: the vendor script install + the explicit Node path.
                "manage.envSetNodePath" -> dev.pi.agent.manage.PiEnvironment.setNodePath(params)
                "manage.mcpList" -> dev.pi.agent.manage.PiManage.mcpList(project.basePath)
                "manage.mcpSessionState" -> dev.pi.agent.manage.PiManage.mcpSessionState()
                // spec 20261209-110300 US4: one-shot connection test; the config
                // travels in params and is never written to mcp.json.
                "manage.mcpProbe" -> dev.pi.agent.manage.PiMcpProbe.probe(withProjectPath(params))
                // spec 20261209-110300 US5: the saved entry's tool catalog.
                "manage.mcpTools" -> dev.pi.agent.manage.PiMcpProbe.mcpTools(withProjectPath(params))
                "manage.mcpAdd" -> dev.pi.agent.manage.PiManage.mcpAdd(withProjectPath(params))
                "manage.mcpRemove" -> dev.pi.agent.manage.PiManage.mcpRemove(withProjectPath(params))
                // MCP edit (2026-12-12): the saved entry for prefilling the form,
                // and the in-place rewrite itself. Both resolve .pi/mcp.json
                // against the project, like setEnabled.
                "manage.mcpGet" -> dev.pi.agent.manage.PiManage.mcpGet(withProjectPath(params))
                "manage.mcpUpdate" -> dev.pi.agent.manage.PiManage.mcpUpdate(withProjectPath(params))
                "manage.mcpSetEnabled" -> dev.pi.agent.manage.PiManage.mcpSetEnabled(withProjectPath(params))
                "manage.mcpLogin" -> dev.pi.agent.manage.PiManage.mcpLogin(params)
                "manage.mcpLogout" -> dev.pi.agent.manage.PiManage.mcpLogout(params)
                "manage.packagesList" -> dev.pi.agent.manage.PiManage.packagesList()
                "manage.packageInstall" -> dev.pi.agent.manage.PiManage.packageInstall(params)
                "manage.packageRemove" -> {
                    val result = dev.pi.agent.manage.PiManage.packageRemove(params)
                    // 缺陷 2: 删的是 pi 安装本身（唯一实例）时，运行中的进程
                    // 与 slot 状态全部失效——否则 UI 会看到一个已不存在的
                    // 实例仍在 Running（stale），标题/发送仍能“干活”，而
                    // 实例其实已经没了。刷新定位后把「exited」推给前端，
                    // 整条链路一致。
                    if (PiLocator.locate(forceRefresh = true) == null) {
                        PiProcessManager.getInstance(project).invalidateAll("pi installation removed")
                    }
                    result
                }
                // 033: version check and gallery search; the broken single-package
                // `pi update <source>` RPC is gone (FR-004) — upgrades are
                // version-pinned installs issued by the frontend.
                "manage.packageCheck" -> dev.pi.agent.manage.PiManage.packageCheck(params)
                "manage.marketSearch" -> dev.pi.agent.manage.PiManage.marketSearch(params)
                "manage.packageUpdateAll" -> dev.pi.agent.manage.PiManage.packageUpdateAll(params)
                "manage.envUpdate" -> envUpdateAndRefreshDiskVersion(instanceId)
                "manage.modelsReadProvider" -> dev.pi.agent.manage.PiManage.modelsReadProvider(params)
                "manage.providerGet" -> dev.pi.agent.manage.PiModels.providerGet(params)
                "manage.providerSave" -> providerSaveWithReload(params)
                "manage.providerDelete" -> dev.pi.agent.manage.PiModels.providerDelete(params)
                "manage.providerTest" -> dev.pi.agent.manage.PiModels.providerTest(params)
                "manage.modelsOpenFile" -> modelsOpenFile(params)
                "ide.saveImage" -> IdeImageActions.saveImage(project, params)
                "ide.copyImage" -> IdeImageActions.copyImage(params)
                // 031 加号菜单的「添加文件/图片」：IDEA 原生选择器。
                // 网页的文件输入拿不到绝对路径，非图片文件没法变成引用。
                "ide.pickFiles" -> IdeFilePicker.pick(project)
                "manage.agentsList" -> dev.pi.agent.manage.PiAgents.list(project.basePath)
                "manage.agentsOpen" -> dev.pi.agent.manage.PiAgents.open(project, project.basePath, params)
                "manage.agentsCreate" -> dev.pi.agent.manage.PiAgents.create(project.basePath, params)
                "manage.skillsList" -> dev.pi.agent.manage.PiManage.skillsList(project.basePath)
                // 034: the trust gate lives server-side — a project-scope
                // enable/disable is refused while the project is untrusted.
                "manage.skillSetEnabled" -> dev.pi.agent.manage.PiManage.skillSetEnabled(
                    params,
                    project.basePath,
                    dev.pi.agent.process.PiTrust.snapshot(project.basePath).trusted,
                )
                "manage.skillSetSourceEnabled" -> dev.pi.agent.manage.PiManage.skillSetSourceEnabled(params)
                "manage.skillToggleModelInvocation" -> dev.pi.agent.manage.PiManage.skillToggleModelInvocation(params)
                "manage.skillCreate" -> dev.pi.agent.manage.PiManage.skillCreate(params)
                "manage.promptsList" -> dev.pi.agent.manage.PiManage.promptsList(project.basePath)
                "manage.promptRead" -> dev.pi.agent.manage.PiManage.promptRead(params, project.basePath)
                "manage.promptSave" -> dev.pi.agent.manage.PiManage.promptSave(
                    params,
                    project.basePath,
                    dev.pi.agent.process.PiTrust.snapshot(project.basePath).trusted,
                )
                "manage.promptDelete" -> dev.pi.agent.manage.PiManage.promptDelete(
                    params,
                    project.basePath,
                    dev.pi.agent.process.PiTrust.snapshot(project.basePath).trusted,
                )
                "manage.authOverview" -> dev.pi.agent.manage.PiManage.authOverview()
                "manage.authCheck" -> dev.pi.agent.manage.PiManage.authCheck(params)
                "manage.authSet" -> dev.pi.agent.manage.PiCredentials.authSet(params)
                "manage.authDelete" -> dev.pi.agent.manage.PiCredentials.authDelete(params)
                "manage.providerSetKey" -> dev.pi.agent.manage.PiCredentials.providerSetKey(params)
                // spec 014: browser OAuth via the pi-login helper (one at a time).
                "manage.authLoginStart" -> dev.pi.agent.manage.PiLoginSupport.start(project, params)
                "manage.authLoginAnswer" -> dev.pi.agent.manage.PiLoginSupport.answer(params)
                "manage.authLoginCancel" -> dev.pi.agent.manage.PiLoginSupport.cancel()
                "manage.settingsRead" -> dev.pi.agent.manage.PiManage.settingsRead()
                "manage.settingsWrite" -> dev.pi.agent.manage.PiManage.settingsWrite(params)
                "trust.get" -> trustGet()
                "trust.grant" -> trustGrant(params)
                "trust.revoke" -> trustRevoke(params)
                "queue.get" -> messageQueue(instanceId).handle("get", params)
                "queue.enqueue" -> messageQueue(instanceId).handle("enqueue", params)
                "queue.move" -> messageQueue(instanceId).handle("move", params)
                "queue.remove" -> messageQueue(instanceId).handle("remove", params)
                "queue.restore" -> messageQueue(instanceId).handle("restore", params)
                "queue.promote" -> messageQueue(instanceId).handle("promote", params)
                "queue.pause" -> messageQueue(instanceId).handle("pause", params)
                "queue.resume" -> messageQueue(instanceId).handle("resume", params)
                "queue.clear" -> messageQueue(instanceId).handle("clear", params)
                else -> throw IllegalArgumentException("unknown bridge method: $method")
            }
            push(buildJsonObject {
                put("t", "resp")
                put("id", id)
                put("ok", true)
                put("data", data)
            }, instanceId)
        } catch (e: Exception) {
            push(buildJsonObject {
                put("t", "resp")
                put("id", id)
                put("ok", false)
                put("error", e.message ?: e.toString())
            }, instanceId)
        }
    }

    private fun envInfo(): JsonObject = buildJsonObject {
        put("projectName", project.name)
        put("projectPath", project.basePath ?: "")
        put("theme", currentTheme())
        put("editorFontFamily", UIUtil.getLabelFont().family)
        put("editorFontSize", ideEditorFontSize())
        put("uiFontSize", ideUiFontSize())
        // Spec 008 US1: the IDE's language. Locale.getDefault() reflects the
        // IDE language pack (not the OS), which is exactly the "follow the
        // IDE" source; the web side matches it against its registry.
        put("locale", java.util.Locale.getDefault().language)
    }

    private fun currentTheme(): String = if (JBColor.isBright()) "light" else "dark"

    /**
     * Issue #37: IDE logical editor font size. `editorFontSize2D` is newer
     * than the 2023.3 baseline; fall back to the older `editorFontSize`.
     */
    private fun ideEditorFontSize(): Double {
        val scheme = EditorColorsManager.getInstance().globalScheme
        val modern = runCatching {
            (scheme.javaClass.getField("editorFontSize2D").get(scheme) as? Number)?.toDouble()
        }.getOrNull()
        if (modern != null && modern.isFinite() && modern > 0.0) return modern
        return runCatching {
            (scheme.getEditorFontSize() as? Number)?.toDouble()
        }.getOrNull()
            ?.takeIf { it.isFinite() && it > 0.0 }
            ?: 13.0
    }

    /** Issue #37: IDE logical UI font size (same 2D/legacy fallback). */
    private fun ideUiFontSize(): Double {
        val ui = UISettings.getInstance()
        val modern = runCatching {
            (ui.javaClass.getField("fontSize2D").get(ui) as? Number)?.toDouble()
        }.getOrNull()
        if (modern != null && modern.isFinite() && modern > 0.0) return modern
        return runCatching { (ui.fontSize as? Number)?.toDouble() }
            .getOrNull()
            ?.takeIf { it.isFinite() && it > 0.0 }
            ?: 13.0
    }

    /**
     * Adds the project root to management params that need it: `--local` MCP
     * edits and `mcp.setEnabled` resolve `.pi/mcp.json` against the project, and
     * the frontend has no reliable way to know that path.
     */
    private fun withProjectPath(params: JsonObject): JsonObject {
        val base = project.basePath?.takeIf { it.isNotBlank() } ?: return params
        if (params.containsKey("projectPath")) return params
        return JsonObject(params.toMutableMap().apply { put("projectPath", JsonPrimitive(base)) })
    }

    private suspend fun rpcRequest(params: JsonObject, instanceId: Int = 1): JsonObject {
        val command = params["command"] as? JsonObject
            ?: throw IllegalArgumentException("rpc.request requires command object")
        // 032 US4: every user turn refreshes the env snapshot BEFORE the prompt
        // reaches pi, so the extension (which re-reads the file on each
        // before_agent_start) injects facts collected seconds ago — an SDK
        // change applies without restarting pi. Collection is ReadAction-only
        // plus cached values (FR-009), and must never break the send.
        if (command["type"]?.jsonPrimitive?.contentOrNull == "prompt") {
            runCatching { dev.pi.agent.manage.PiIdeEnv.refreshSnapshot(project) }
                .onFailure { LOG.warn("env snapshot refresh failed (prompt continues): ${it.message}") }
        }
        // extension_ui_response is a sub-protocol NOTIFICATION: pi resolves the
        // pending dialog by the id inside and never replies. Sending it through
        // the correlated send() wraps it in a request id and pi never resolves
        // the dialog (verified against the official rpc-extension-ui client,
        // which writes the bare record to stdin).
        if (command["type"]?.jsonPrimitive?.contentOrNull == "extension_ui_response") {
            val client: PiRpcClient = PiProcessManager.getInstance(project).client(instanceId)
                ?: throw IllegalStateException("pi process is not running")
            if (!client.notify(command)) throw IllegalStateException("pi process is not running")
            return buildJsonObject { put("success", true) }
        }
        val timeoutMs = (params["timeoutMs"] as? JsonPrimitive)?.content?.toLongOrNull()
            ?: PiRpcClient.DEFAULT_TIMEOUT_MS
        val client: PiRpcClient = PiProcessManager.getInstance(project).client(instanceId)
            ?: throw IllegalStateException("pi process is not running")
        val response = client.send(command, timeoutMs = timeoutMs).await()
        return response.raw
    }

    /** Restarts the pi process after a crash or configuration change. */
    private fun restartPi(instanceId: Int = 1): JsonObject {
        PiProcessManager.getInstance(project).restart(instanceId)
            ?: throw IllegalStateException("failed to restart pi (see logs)")
        return buildJsonObject { put("ok", true) }
    }

    /** Serializes catalog reloads: saving two providers must not refresh twice at once. */
    private val modelsReloadLock = Mutex()

    /**
     * Re-reads pi's model catalog (spec 017).
     *
     * pi picks up auth.json on its own, but a models.json change only enters the
     * availability snapshot after `ModelRuntime.refresh()` — and RPC mode has no
     * refresh command. The bundled pi-models extension registers one
     * (`pi-agent-reload-models`) whose handler awaits that refresh, so pi
     * answering "handled" already means the snapshot is rebuilt.
     *
     * When the command is missing (extraction failed, older pi) the list is
     * still re-read and `refreshed=false` lets the UI degrade without an error.
     */
    private suspend fun reloadModels(instanceId: Int = 1): JsonObject = modelsReloadLock.withLock {
        val client: PiRpcClient = PiProcessManager.getInstance(project).client(instanceId)
            ?: throw IllegalStateException("pi process is not running")

        suspend fun request(command: JsonObject, timeoutMs: Long) =
            client.send(command, timeoutMs = timeoutMs).await()

        val commands = request(buildJsonObject { put("type", "get_commands") }, 10_000)
        val refreshed = PiModelReload.COMMAND in commandNames(commands.data)
        if (refreshed) {
            val answer = request(
                buildJsonObject {
                    put("type", "prompt")
                    put("message", "/${PiModelReload.COMMAND}")
                },
                30_000,
            )
            if (!answer.success) {
                throw IllegalStateException(answer.error ?: "model reload was rejected by pi")
            }
        }

        val models = request(buildJsonObject { put("type", "get_available_models") }, 15_000)
        if (!models.success) {
            throw IllegalStateException(models.error ?: "get_available_models failed")
        }
        val list = ((models.data as? JsonObject)?.get("models") as? JsonArray) ?: JsonArray(emptyList())
        buildJsonObject {
            put("models", list)
            put("refreshed", refreshed)
        }
    }

    /** Defensive read of a `get_commands` payload: a malformed shape means "none". */
    private fun commandNames(data: JsonElement?): Set<String> =
        ((data as? JsonObject)?.get("commands") as? JsonArray)
            ?.mapNotNull { entry -> ((entry as? JsonObject)?.get("name") as? JsonPrimitive)?.contentOrNull }
            ?.toSet()
            ?: emptySet()

    private fun lastModel(): JsonObject {
        val prefs = dev.pi.agent.process.PiModelPreferences.getInstance(project).get()
        return buildJsonObject {
            put("provider", prefs?.first ?: "")
            put("model", prefs?.second ?: "")
        }
    }

    private fun setLastModel(params: JsonObject): JsonObject {
        val provider = (params["provider"] as? JsonPrimitive)?.content ?: ""
        val model = (params["model"] as? JsonPrimitive)?.content ?: ""
        if (provider.isNotBlank() && model.isNotBlank()) {
            dev.pi.agent.process.PiModelPreferences.getInstance(project).set(provider, model)
        }
        return buildJsonObject { put("ok", true) }
    }

    // -- UI preferences & tool-approval policy -------------------------------

    /** Preferences pi does not expose via get_state; restored by the frontend. */
    private fun getPrefs(): JsonObject {
        val prefs = dev.pi.agent.process.PiUserPrefs.getInstance(project)
        val autoRetry = prefs.autoRetry()
        val themePreference = prefs.themePreference()
        val languagePreference = prefs.languagePreference()
        val sendMode = prefs.sendMode()
        val fontSizePreference = prefs.fontSizePreference()
        val chatWidthPreference = prefs.chatWidthPreference()
        return buildJsonObject {
            if (autoRetry != null) put("autoRetry", autoRetry)
            if (themePreference != null) put("theme", themePreference)
            if (languagePreference != null) put("language", languagePreference)
            if (sendMode != null) put("sendMode", sendMode)
            if (fontSizePreference != null) put("fontSizePreference", fontSizePreference)
            if (chatWidthPreference != null) put("chatWidthPreference", chatWidthPreference)
            // 033 FR-016: explicit npm registry override; absent = follow npm.
            prefs.registryOverride()?.let { put("registryOverride", it) }
        }
    }

    private fun setPrefs(params: JsonObject): JsonObject {
        val prefs = dev.pi.agent.process.PiUserPrefs.getInstance(project)
        val autoRetry = (params["autoRetry"] as? JsonPrimitive)?.content?.toBooleanStrictOrNull()
        if (autoRetry != null) prefs.setAutoRetry(autoRetry)
        val themePreference = (params["theme"] as? JsonPrimitive)?.content
        if (themePreference != null) prefs.setThemePreference(themePreference)
        val languagePreference = (params["language"] as? JsonPrimitive)?.content
        if (languagePreference != null) prefs.setLanguagePreference(languagePreference)
        val sendMode = (params["sendMode"] as? JsonPrimitive)?.content
        if (sendMode != null) prefs.setSendMode(sendMode)
        val fontSizePreference = (params["fontSizePreference"] as? JsonPrimitive)?.content
        if (fontSizePreference != null) prefs.setFontSizePreference(fontSizePreference)
        val chatWidthPreference = (params["chatWidthPreference"] as? JsonPrimitive)?.content
        if (chatWidthPreference != null) prefs.setChatWidthPreference(chatWidthPreference)
        // The key present with a null/blank value clears the override; a value
        // that cannot be a registry URL is refused by storing "follow npm"
        // instead — the frontend shows the reason, the backend stays sane.
        if (params.containsKey("registryOverride")) {
            val raw = params["registryOverride"] as? JsonPrimitive
            val normalized = raw?.content?.let { dev.pi.agent.manage.PiEnvironment.normalizeCustomRegistry(it) }
            prefs.setRegistryOverride(normalized)
        }
        return buildJsonObject { put("ok", true) }
    }

    private fun approvalGetPolicy(): JsonObject =
        dev.pi.agent.process.PiApprovalSupport.policy()

    /**
     * Stores the web frontend's whitelisted status snapshot for [instanceId].
     *
     * The payload is deliberately never logged: [PiStatusSnapshotCodec] keeps
     * only model identity and boolean/enum options and drops everything else.
     */
    private fun statusPublish(params: JsonObject, instanceId: Int): JsonObject {
        PiStatusSync.getInstance(project).publish(instanceId, params)
        return buildJsonObject { put("ok", true) }
    }

    // -- project trust ------------------------------------------------------

    /**
     * Project-level files (skills, mcp, settings, extensions) are inert until
     * pi finds the project in `trust.json`. The frontend cannot see that file,
     * so the state has to come from here.
     *
     * The project is taken from the bridge's per-project routing, never from
     * the request: a frontend must not be able to ask about another project.
     */
    private fun trustGet(): JsonObject {
        val basePath = project.basePath ?: ""
        val snapshot = dev.pi.agent.process.PiTrust.snapshot(basePath)
        val resources = dev.pi.agent.process.PiTrust.resources(basePath, snapshot.trusted)
        return buildJsonObject {
            // An unreadable store is reported as a failed read: the frontend
            // must show it rather than pretend the project is untrusted.
            put("ok", snapshot.error == null)
            snapshot.error?.let { put("error", it) }
            put("trusted", snapshot.trusted)
            put("path", if (basePath.isBlank()) "" else dev.pi.agent.process.PiTrust.normalize(basePath))
            put("store", snapshot.file)
            put("exists", snapshot.exists)
            put("resources", buildJsonArray {
                resources.forEach { resource ->
                    add(buildJsonObject {
                        put("type", resource.type)
                        put("label", resource.label)
                        put("scope", resource.scope)
                        put("active", resource.active)
                        put("path", resource.path)
                        resource.reason?.let { put("reason", it) }
                    })
                }
            })
        }
    }

    private fun trustGrant(params: JsonObject): JsonObject {
        if (!confirmed(params)) {
            return buildJsonObject { put("ok", false); put("error", "confirmation required") }
        }
        val basePath = project.basePath
            ?: return buildJsonObject { put("ok", false); put("error", "project has no base path") }
        val result = dev.pi.agent.process.PiTrust.grant(basePath)
        if (!result.ok) {
            return buildJsonObject {
                put("ok", false)
                put("error", result.error ?: "write failed")
                put("trusted", false)
            }
        }
        val manager = PiProcessManager.getInstance(project)
        // A running process keeps the trust state it started with; the flag
        // only affects the next start, and only because the user just
        // authorised this project in this session.
        manager.approveOnNextStart()
        return buildJsonObject {
            put("ok", true)
            put("trusted", true)
            put("path", dev.pi.agent.process.PiTrust.normalize(basePath))
            put("restartRequired", manager.state !is PiConnectionState.NotStarted)
        }
    }

    private fun trustRevoke(params: JsonObject): JsonObject {
        if (!confirmed(params)) {
            return buildJsonObject { put("ok", false); put("error", "confirmation required") }
        }
        val basePath = project.basePath
            ?: return buildJsonObject { put("ok", false); put("error", "project has no base path") }
        val result = dev.pi.agent.process.PiTrust.revoke(basePath)
        if (!result.ok) {
            return buildJsonObject { put("ok", false); put("error", result.error ?: "write failed") }
        }
        val manager = PiProcessManager.getInstance(project)
        return buildJsonObject {
            put("ok", true)
            put("trusted", false)
            put("path", dev.pi.agent.process.PiTrust.normalize(basePath))
            put("restartRequired", manager.state !is PiConnectionState.NotStarted)
        }
    }

    private fun confirmed(params: JsonObject): Boolean =
        (params["confirmed"] as? JsonPrimitive)?.content?.toBooleanStrictOrNull() == true

    /** Writes the approval policy; the extension re-reads it on every tool call. */
    private fun approvalSetPolicy(params: JsonObject): JsonObject {
        val mode = (params["mode"] as? JsonPrimitive)?.content
            ?: throw IllegalArgumentException("approval.setPolicy requires mode")
        val allow = (params["allow"] as? kotlinx.serialization.json.JsonArray)
            ?.mapNotNull { (it as? JsonPrimitive)?.content }
            ?: emptyList()
        dev.pi.agent.process.PiApprovalSupport.writePolicy(mode, allow)
        return buildJsonObject { put("ok", true) }
    }

    /**
     * 027 FR-006: after a successful provider write, refresh the running pi's
     * model catalog through the 017 in-process path. A failed reload must not
     * roll the file back — the response carries `reloaded:false` plus the
     * error, and the UI says "saved; takes effect after the tool window
     * restarts".
     */
    private suspend fun providerSaveWithReload(params: JsonObject): JsonObject {
        val saved = dev.pi.agent.manage.PiModels.providerSave(params)
        val ok = (saved["ok"] as? JsonPrimitive)?.booleanOrNull == true
        if (!ok) return saved
        return try {
            val reload = reloadModels()
            buildJsonObject {
                saved.forEach { (k, v) -> put(k, v) }
                put("reloaded", true)
                put("models", reload["models"] ?: JsonArray(emptyList()))
            }
        } catch (e: Exception) {
            buildJsonObject {
                saved.forEach { (k, v) -> put(k, v) }
                put("reloaded", false)
                put("reloadError", e.message ?: e.javaClass.simpleName)
            }
        }
    }

    private fun sessionsList(): JsonObject {
        val sessions = dev.pi.agent.session.PiSessionIndex.list(project.basePath ?: "")
        return buildJsonObject {
            put("sessions", buildJsonArray {
                sessions.forEach { s ->
                    add(buildJsonObject {
                        put("file", s.file)
                        put("id", s.id ?: "")
                        put("timestamp", s.timestamp ?: "")
                        put("name", s.name ?: "")
                        put("preview", s.preview ?: "")
                        put("modifiedAt", s.modifiedAt)
                        put("messageCount", s.messageCount)
                    })
                }
            })
        }
    }

    private fun sessionsDelete(params: JsonObject): JsonObject {
        val file = params["file"]?.let { it as? JsonPrimitive }?.content
            ?: throw IllegalArgumentException("sessions.delete requires file")
        dev.pi.agent.session.PiSessionIndex.deleteSessionFile(file)
        return buildJsonObject { put("ok", true) }
    }

    /**
     * Renames a session that is NOT the live one (the live session goes
     * through pi's `set_session_name` RPC): appends a `session_info` entry
     * to the file, exactly the record pi itself writes on rename.
     */
    private fun sessionsRename(params: JsonObject): JsonObject {
        val file = params["file"]?.let { it as? JsonPrimitive }?.content
            ?: throw IllegalArgumentException("sessions.rename requires file")
        val name = params["name"]?.let { it as? JsonPrimitive }?.content
            ?: throw IllegalArgumentException("sessions.rename requires name")
        dev.pi.agent.session.PiSessionIndex.renameSessionFile(file, name)
        return buildJsonObject { put("ok", true) }
    }

    /**
     * 024: full-copy fork of a non-live session — a one-shot
     * `pi --mode rpc --fork <file>` process (see PiSessionFork for the probe
     * backing this shape). The response is the new file path only; the
     * caller applies the (fork) title suffix offline via sessions.rename.
     */
    private fun sessionsFork(params: JsonObject): JsonObject {
        val file = params["file"]?.let { it as? JsonPrimitive }?.content
            ?: throw IllegalArgumentException("sessions.fork requires file")
        val forked = dev.pi.agent.session.PiSessionFork.forkSession(project.basePath, file)
        return buildJsonObject {
            put("ok", true)
            put("file", forked.file)
        }
    }

    /**
     * B-stage title generation (the web store drives it after the first
     * assistant reply): a one-shot pi process summarizes the first exchange.
     * Best-effort — errors come back as data and the caller keeps the
     * heuristic title, so nothing here needs to throw.
     */
    private fun titleGenerate(params: JsonObject, instanceId: Int = 1): JsonObject {
        val user = params["user"]?.let { it as? JsonPrimitive }?.content
            ?: throw IllegalArgumentException("title.generate requires user")
        val assistant = params["assistant"]?.let { it as? JsonPrimitive }?.content ?: ""
        val provider = params["provider"]?.let { it as? JsonPrimitive }?.content
        val modelId = params["modelId"]?.let { it as? JsonPrimitive }?.content
        val state = PiProcessManager.getInstance(project).stateOf(instanceId)
        val path = when (state) {
            is PiConnectionState.Starting -> state.installation.path
            is PiConnectionState.Running -> state.installation.path
            else -> throw IllegalStateException("pi is not available")
        }
        return dev.pi.agent.title.TitleGenerator.generate(path, user, assistant, provider, modelId)
    }

    /**
     * Issue #42: optional one-shot suggestion using the current provider/model.
     * Best-effort — errors come back as data and the frontend keeps the local
     * rule's suggestion, so nothing here needs to throw.
     */
    private fun suggestionGenerate(params: JsonObject, instanceId: Int = 1): JsonObject {
        val user = params["user"]?.let { it as? JsonPrimitive }?.content ?: ""
        val assistant = params["assistant"]?.let { it as? JsonPrimitive }?.content ?: ""
        val status = params["status"]?.let { it as? JsonPrimitive }?.content ?: ""
        val provider = params["provider"]?.let { it as? JsonPrimitive }?.content
        val modelId = params["modelId"]?.let { it as? JsonPrimitive }?.content
        val path = when (val state = PiProcessManager.getInstance(project).stateOf(instanceId)) {
            is PiConnectionState.Starting -> state.installation.path
            is PiConnectionState.Running -> state.installation.path
            else -> return buildJsonObject { put("error", "pi is not available") }
        }
        return dev.pi.agent.suggestion.PiSuggestionGenerator.generate(
            path, user, assistant, status, provider, modelId,
        )
    }

    /**
     * Full-text search across the project's session files (spec 006 US3).
     * Runs on the IO dispatcher via the bridge scope; the scan itself is
     * line-streamed and capped (see [searchSessions]).
     */
    private fun sessionsSearch(params: JsonObject): JsonObject {
        val query = (params["query"] as? JsonPrimitive)?.content
            ?: throw IllegalArgumentException("sessions.search requires query")
        val outcome = dev.pi.agent.session.searchSessions(project.basePath ?: "", query)
        return buildJsonObject {
            put("results", buildJsonArray {
                outcome.results.forEach { r ->
                    add(buildJsonObject {
                        put("file", r.file)
                        put("id", r.id ?: "")
                        put("name", r.name ?: "")
                        put("modifiedAt", r.modifiedAt)
                        put("hitCount", r.hitCount)
                        put("hits", buildJsonArray {
                            r.hits.forEach { h ->
                                add(buildJsonObject {
                                    put("role", h.role)
                                    put("snippet", h.snippet)
                                    put("hitIndex", h.hitIndex)
                                })
                            }
                        })
                    })
                }
            })
            put("scanned", outcome.scanned)
            put("truncated", outcome.truncated)
        }
    }

    private suspend fun sessionsExportHtml(params: JsonObject): JsonObject {
        val file = params["file"]?.let { it as? JsonPrimitive }?.content
            ?: throw IllegalArgumentException("sessions.exportHtml requires file")
        val sessionFile = dev.pi.agent.session.PiSessionIndex.sessionFileFor(file)
        val rendered = kotlinx.coroutines.withContext(Dispatchers.IO) {
            dev.pi.agent.session.SessionHtmlExporter.render(sessionFile)
        }

        // The save dialog must run on the EDT; the handler is on Dispatchers.IO.
        val savedPath = kotlinx.coroutines.CompletableDeferred<String?>()
        ApplicationManager.getApplication().invokeLater {
            try {
                val descriptor = FileSaverDescriptor(
                    dev.pi.agent.PiAgentBundle.message("export.dialog.title"),
                    dev.pi.agent.PiAgentBundle.message("export.dialog.description"),
                    "html",
                )
                val wrapper = FileChooserFactory.getInstance()
                    .createSaveFileDialog(descriptor, project)
                    .save(rendered.suggestedFileName)
                val target = wrapper?.file
                if (target == null) {
                    savedPath.complete(null)
                    return@invokeLater
                }
                // Plain file write: the wrapper only carries the chosen path.
                target.writeText(rendered.html)
                savedPath.complete(target.path)
            } catch (e: Exception) {
                savedPath.completeExceptionally(e)
            }
        }
        val path = savedPath.await()
            ?: return buildJsonObject { put("ok", true); put("cancelled", true) }

        NotificationGroupManager.getInstance()
            .getNotificationGroup("Pi Agent")
            .createNotification(
                dev.pi.agent.PiAgentBundle.message("export.done.title"),
                dev.pi.agent.PiAgentBundle.message("export.done.body", path),
                NotificationType.INFORMATION,
            )
            .notify(project)
        return buildJsonObject { put("ok", true); put("path", path) }
    }

    // -- IDE integration ----------------------------------------------------

    /** Relative source paths for @-completions (cached, capped, excluded dirs filtered). */
    private fun filesList(params: JsonObject): JsonObject {
        // The menu's ↻ Refresh must see files created seconds ago: `force`
        // bypasses the 30s server-side cache (a cached refresh would make the
        // button a lie — found by the real-machine pass).
        val force = (params["force"] as? JsonPrimitive)?.content?.toBooleanStrictOrNull() == true
        val files = projectFilesCached(force)
        return buildJsonObject {
            put("files", buildJsonArray {
                files.forEach { add(it) }
            })
        }
    }

    @Volatile
    private var filesCache: Pair<Long, List<String>>? = null

    private fun projectFilesCached(force: Boolean = false): List<String> {
        val now = System.currentTimeMillis()
        if (!force) filesCache?.let { (at, files) -> if (now - at < FILES_TTL_MS) return files }
        val root = project.basePath?.let { java.nio.file.Path.of(it) }
            ?: return emptyList()
        val index = com.intellij.openapi.roots.ProjectFileIndex.getInstance(project)
        val out = mutableListOf<String>()
        index.iterateContent { vf ->
            if (out.size >= MAX_FILES) return@iterateContent false
            if (vf.isDirectory || vf.fileType.isBinary) return@iterateContent true
            val rel = root.relativize(java.nio.file.Path.of(vf.path)).toString().replace('\\', '/')
            if (EXCLUDED_PATHS.none { rel.contains(it) }) out.add(rel)
            true
        }
        val sorted = out.sorted()
        filesCache = now to sorted
        return sorted
    }

    /** Opens a project-relative (or absolute) file at [line] in the editor. */
    /**
     * Full-frame CEF invalidation (0.5.4 real-machine find: JCEF OSR could
     * keep a stale frame on screen for seconds-to-minutes after the frontend
     * switched views; the DOM was already correct). Best-effort: when the
     * tool window was never opened there is no browser to invalidate.
     */
    private fun repaintBrowser(): JsonObject {
        val content = com.intellij.openapi.wm.ToolWindowManager.getInstance(project)
            .getToolWindow("Pi Agent")?.contentManager?.getContent(0)?.component ?: return ok(true)
        val panel = generateSequence(content as java.awt.Component) { it.parent }
            .filterIsInstance<dev.pi.agent.toolwindow.PiAgentPanel>()
            .firstOrNull()
        panel?.repaintBrowser()
        return ok(true)
    }

    private fun ok(value: Boolean): JsonObject = buildJsonObject { put("ok", value) }

    /**
     * The frontend's watchdog is about to reload the page because its long-poll
     * stopped succeeding. Trace only — this is the log line that makes a
     * self-heal distinguishable from "the plugin did nothing" (CEF's own log is
     * disabled by the platform, so there is no other record of it).
     */
    private fun uiReloaded(params: JsonObject): JsonObject {
        val silentMs = (params["silentMs"] as? JsonPrimitive)?.contentOrNull ?: "?"
        LOG.warn("UI watchdog: page reloading after ${silentMs}ms without a successful poll")
        return ok(true)
    }

    private fun openFileInEditor(params: JsonObject): JsonObject {
        val path = (params["path"] as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
            ?: throw IllegalArgumentException("ide.openFile requires path")
        val line = ((params["line"] as? JsonPrimitive)?.content?.toIntOrNull() ?: 1).coerceAtLeast(1)
        val vf = resolveFile(path)
            ?: throw IllegalArgumentException("file not found: $path")
        com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
            com.intellij.openapi.fileEditor.OpenFileDescriptor(project, vf, line - 1, 0).navigate(true)
        }
        return buildJsonObject { put("ok", true) }
    }

    /** 041: in-memory snippet tab counter (dedupes the tab names). */
    private val snippetSeq = java.util.concurrent.atomic.AtomicInteger(1)

    /**
     * 041 FR-003/FR-004: opens a fenced code block in the IDE editor as an
     * in-memory, read-only file with the best matching language. Nothing is
     * written to disk; an unknown language degrades to plain text instead of
     * an error (US2).
     *
     * The open runs on the EDT and the reply is sent only after it happened.
     * The handler runs on Dispatchers.IO, so the old fire-and-forget reply
     * said "ok" even when the editor had closed the tab again — the panel
     * had nothing to report and the user saw nothing at all (real machine,
     * 2026-11-23: a ```lua block opened and vanished in 10ms).
     */
    private fun openSnippetInEditor(params: JsonObject): JsonObject {
        val text = (params["text"] as? JsonPrimitive)?.content
            ?: return buildJsonObject { put("ok", false); put("error", "missing text") }
        val language = (params["language"] as? JsonPrimitive)?.content ?: ""
        val vf = SnippetFiles.buildVirtualFile(language, text, snippetSeq.getAndIncrement())
        val app = ApplicationManager.getApplication()
        var failure: Throwable? = null
        val open = Runnable {
            try {
                if (project.isDisposed) throw IllegalStateException("project is disposed")
                com.intellij.openapi.fileEditor.FileEditorManager.getInstance(project).openFile(vf, true)
            } catch (e: Throwable) {
                failure = e
            }
        }
        if (app.isDispatchThread) open.run() else app.invokeAndWait(open)
        failure?.let {
            LOG.warn("openSnippet: the snippet tab did not open", it)
            return buildJsonObject {
                put("ok", false)
                put("error", it.message ?: "cannot open the snippet")
            }
        }
        return buildJsonObject {
            put("ok", true)
            put("fileType", vf.fileType.name)
        }
    }

    /**
     * Shows pi's changes to [path] in the native JetBrains diff window:
     * baseline (captured when pi started editing, or git HEAD as fallback)
     * vs. the current file content. Without any baseline it falls back to
     * opening the file.
     */
    private fun showFileDiff(params: JsonObject): JsonObject {
        val path = (params["path"] as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
            ?: throw IllegalArgumentException("ide.showFileDiff requires path")
        val vf = resolveFile(path)
            ?: throw IllegalArgumentException("file not found: $path")
        val before = baselineFor(path)
        if (before == null) {
            openFileInEditor(params)
            return buildJsonObject { put("ok", true); put("opened", true) }
        }
        com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
            val after = try {
                com.intellij.diff.DiffContentFactory.getInstance().create(project, vf)
            } catch (e: Exception) {
                LOG.warn("diff: cannot read current content of ${vf.path}", e)
                return@invokeLater
            }
            val beforeContent = com.intellij.diff.DiffContentFactory.getInstance()
                .create(project, before, vf.fileType)
            val request = com.intellij.diff.requests.SimpleDiffRequest(
                "pi changes — ${vf.presentableName}",
                beforeContent,
                after,
                "Before pi",
                "After pi (current)",
            )
            com.intellij.diff.DiffManager.getInstance().showDiff(project, request)
        }
        return buildJsonObject { put("ok", true) }
    }

    /**
     * Pre-edit content for [path]: first-seen baseline captured when pi
     * started an edit tool on the file, else the git HEAD version.
     */
    private fun baselineFor(path: String): String? {
        synchronized(fileBaselineLock) {
            fileBaselines[path]?.let { return it }
        }
        return gitHeadContent(path)
    }

    private val fileBaselineLock = Any()
    private val fileBaselines = LinkedHashMap<String, String>()

    /**
     * Captures the pre-edit content of a file the moment pi announces an
     * edit/write tool on it (the event fires before the tool runs, so the
     * file on disk is still pristine). First snapshot wins so a multi-edit
     * turn keeps diffing against the original state.
     */
    private fun maybeCaptureBaseline(event: JsonObject) {
        if (event["type"]?.jsonPrimitive?.contentOrNull != "tool_execution_start") return
        val tool = event["toolName"]?.jsonPrimitive?.contentOrNull?.lowercase() ?: return
        if (tool !in VfsRefresh.EDIT_TOOLS) return
        val path = ((event["args"] as? JsonObject)?.get("path") as? JsonPrimitive)?.content
            ?.takeIf { it.isNotBlank() } ?: return
        synchronized(fileBaselineLock) {
            if (fileBaselines.containsKey(path)) return
            val file = resolveIoFile(path)
            val content = if (file == null || !file.isFile) "" // write creates a new file
            else runCatching {
                require(file.length() <= MAX_BASELINE_BYTES) { "too large" }
                file.readText()
            }.getOrNull() ?: return
            fileBaselines[path] = content
            while (fileBaselines.size > MAX_BASELINES) {
                fileBaselines.remove(fileBaselines.keys.first())
            }
        }
    }

    private fun resolveIoFile(path: String): java.io.File? {
        val expanded = if (path.startsWith("~/") || path.startsWith("~\\"))
            java.io.File(System.getProperty("user.home"), path.drop(2)).absolutePath
        else path
        val file = java.io.File(expanded)
        if (file.isAbsolute) return file
        val root = project.basePath ?: return null
        return java.io.File(root, expanded)
    }

    /** File content at git HEAD (best-effort, null when unavailable). */
    private fun gitHeadContent(path: String): String? {
        val root = project.basePath ?: return null
        val file = resolveIoFile(path) ?: return null
        val absolute = file.absolutePath
        val rootFile = java.io.File(root).absoluteFile
        val rel = runCatching { rootFile.toPath().relativize(java.io.File(absolute).toPath()).toString() }
            .getOrNull() ?: return null
        if (rel.startsWith("..")) return null
        return try {
            val proc = ProcessBuilder("git", "-C", root, "show", "HEAD:$rel")
                .redirectErrorStream(false)
                .start()
            val done = proc.waitFor(5, java.util.concurrent.TimeUnit.SECONDS)
            if (!done || proc.exitValue() != 0) {
                proc.destroyForcibly()
                null
            } else {
                proc.inputStream.bufferedReader().readText()
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun resolveFile(path: String): com.intellij.openapi.vfs.VirtualFile? {
        val io = resolveIoFile(path) ?: return null
        val fs = com.intellij.openapi.vfs.LocalFileSystem.getInstance()
        // 041 #9: a file pi just wrote may not be in the VFS yet —
        // findFileByIoFile only sees cached entries, so a fresh write (the
        // exact "pi generated an SVG and I can't open it" path) gets a
        // refresh-and-find retry before we give up.
        return fs.findFileByIoFile(io) ?: fs.refreshAndFindFileByIoFile(io)
    }

    /**
     * Opens models.json in the editor, navigating to the provider's line
     * (spec 001 FR-012). The skeleton is created only when the file is absent;
     * an existing file is opened as-is even when it does not parse.
     */
    private fun modelsOpenFile(params: JsonObject): JsonObject {
        val provider = (params["provider"] as? JsonPrimitive)?.content
        val outcome = dev.pi.agent.manage.PiManage.modelsEnsureFile()
        if (outcome.error != null) throw IllegalStateException(outcome.error)
        val vf = com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByIoFile(outcome.file)
            ?: throw IllegalStateException("file not found: ${outcome.file.absolutePath}")
        val line = dev.pi.agent.manage.PiManage.modelsProviderLine(outcome.file, provider)
        com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
            com.intellij.openapi.fileEditor.OpenFileDescriptor(project, vf, line - 1, 0).navigate(true)
        }
        return buildJsonObject {
            put("ok", true)
            put("path", outcome.file.absolutePath)
            put("created", outcome.created)
        }
    }

    // -- push channel -------------------------------------------------------

    private fun wirePiEvents(instanceId: Int = 1) {
        synchronized(wiredLock) {
            if (!wiredInstances.add(instanceId)) return
        }
        val manager = PiProcessManager.getInstance(project)
        manager.addEventListener(instanceId = instanceId) { event ->
            push(buildJsonObject {
                put("t", "event")
                put("name", "pi")
                put("data", event)
            }, instanceId)
            maybeCaptureBaseline(event)
            maybeScheduleVfsRefresh(event)
            notifyIfSettledInBackground(event)
            // spec 005: pi's queue events drive the mirror; an aborted run
            // parks it (abort's queue behaviour must not be relied upon).
            messageQueue(instanceId).onPiEvent(event)
            val settledAborted = (event["aborted"] as? JsonPrimitive)?.content?.toBooleanStrictOrNull()
            if (event["type"]?.jsonPrimitive?.contentOrNull == "agent_settled" && settledAborted == true) {
                messageQueue(instanceId).onAborted()
            }
        }
        manager.addStateListener(instanceId = instanceId) { state ->
            PiStatusSync.getInstance(project).onConnectionState(instanceId, state)
            pushStateEvent(state, instanceId)
            // A fresh pi process starts with an empty queue: park a non-empty
            // mirror as paused instead of letting it be silently forgotten.
            if (state is PiConnectionState.Running) messageQueue(instanceId).onProcessRestarted()
        }
        PiStatusSync.getInstance(project).onConnectionState(instanceId, manager.stateOf(instanceId))
        pushStateEvent(manager.stateOf(instanceId), instanceId)
        watchDiskVersion(instanceId)
        wireThemeEvents()
        wireFontEvents()
    }

    private fun pushFontEvent() {
        push(buildJsonObject {
            put("t", "event")
            put("name", "font")
            put("data", buildJsonObject {
                put("editorFontSize", ideEditorFontSize())
                put("uiFontSize", ideUiFontSize())
            })
        })
    }

    private fun wireFontEvents() {
        synchronized(wiredLock) {
            if (fontEventsWired) return
            fontEventsWired = true
        }
        val connection = ApplicationManager.getApplication().messageBus.connect(this)
        connection.subscribe(EditorColorsManager.TOPIC, EditorColorsListener {
            pushFontEvent()
        })
        subscribeUISettings(connection)
        pushFontEvent()
    }

    /**
     * Issue #37: `UISettingsListener.TOPIC` is annotated `@ApiStatus.Internal` on the
     * 2024.2 baseline, so a direct reference fails `verifyPlugin`. Resolve it reflectively
     * (same compatibility pattern as the 2D font-size fields) — the interface itself is public.
     */
    private fun subscribeUISettings(connection: MessageBusConnection) {
        runCatching {
            val topic = UISettingsListener::class.java.getField("TOPIC").get(null)
                as Topic<UISettingsListener>
            connection.subscribe(topic, UISettingsListener { pushFontEvent() })
        }
    }

    private fun wireThemeEvents() {
        synchronized(wiredLock) {
            if (themeEventsWired) return
            themeEventsWired = true
        }
        val connection = ApplicationManager.getApplication().messageBus.connect(this)
        connection.subscribe(LafManagerListener.TOPIC, LafManagerListener { _ ->
            push(buildJsonObject {
                put("t", "event")
                put("name", "theme")
                put("data", buildJsonObject { put("theme", currentTheme()) })
            })
        })
    }

    /**
     * Fires a balloon notification when a background run settles while the
     * tool window is not visible (the user is working elsewhere in the IDE).
     */
    private fun notifyIfSettledInBackground(event: JsonObject) {
        if (event["type"]?.jsonPrimitive?.contentOrNull != "agent_settled") return
        val toolWindow = ToolWindowManager.getInstance(project).getToolWindow("Pi Agent")
        if (toolWindow?.isVisible == true) return
        val notification = NotificationGroupManager.getInstance()
            .getNotificationGroup("Pi Agent")
            .createNotification(
                dev.pi.agent.PiAgentBundle.message("notify.finished.title"),
                dev.pi.agent.PiAgentBundle.message("notify.finished.body", project.name),
                NotificationType.INFORMATION,
            )
        notification.addAction(object : AnAction(dev.pi.agent.PiAgentBundle.message("notify.finished.action")) {
            override fun actionPerformed(e: AnActionEvent) {
                toolWindow?.activate(null)
                notification.expire()
            }
        })
        notification.notify(project)
    }

    // -- VFS refresh after pi writes (spec 009 US4) --------------------------

    /**
     * Debounced VFS refresh for pi's write-class tool calls (FR-011/FR-012).
     *
     * 9: a settled round no longer refreshes the WHOLE project tree. The
     * files pi named are refreshed exactly; the whole tree is only refreshed
     * when a tool could not name the files it touched (bash) — the escape
     * hatch. Refreshing the whole tree re-reads every file in the project
     * and reloads the document the user is editing, which is what made the
     * IDE flash and lose the caret.
     *
     * Read-only tools never get here (pure logic in [VfsRefresh]). The Alarm
     * coalesces bursts into one refresh.
     */
    private val vfsRefreshAlarm = com.intellij.util.Alarm(
        com.intellij.util.Alarm.ThreadToUse.POOLED_THREAD, this,
    )
    private val refreshLock = Any()

    /** The files pi named during the round in progress. */
    private val roundRefreshPaths = LinkedHashSet<String>()

    /** A tool in this round could not name the files it touched. */
    private var roundNeedsWholeRefresh = false

    /**
     * The tool arguments of the calls in flight, keyed by their call id.
     *
     * The tracker evicts the OLDEST call when the cap is reached: a plain
     * map would drop an arbitrary one, and the dropped call's end event
     * would find no arguments — escalating that edit back to a whole-project
     * refresh (issue #9).
     */
    private val toolArgsByCallId = VfsRefresh.InFlightToolArgs(MAX_TRACKED_TOOL_CALLS)

    /** The files waiting for the next refresh. */
    private val pendingRefreshPaths = LinkedHashSet<String>()

    /** A whole-project refresh is waiting for the next flush. */
    private var pendingWholeRefresh = false

    @Volatile
    private var lastWholeRefreshAt = 0L

    private fun maybeScheduleVfsRefresh(event: JsonObject) {
        val type = event["type"]?.jsonPrimitive?.contentOrNull ?: return
        when (type) {
            // pi sends the tool arguments with the START of the call only —
            // the end event carries the result, not the arguments. Without
            // this the plugin never learns which file a tool touched, and
            // every edit escalated to a whole-project refresh (issue #9).
            "tool_execution_start" -> {
                val callId = event["toolCallId"]?.jsonPrimitive?.contentOrNull ?: return
                // A call whose end never arrives would leak its entry — the
                // tracker only holds the calls in flight.
                toolArgsByCallId.remember(callId, event["args"] as? JsonObject)
                return
            }
            "tool_execution_end" -> {
                val tool = event["toolName"]?.jsonPrimitive?.contentOrNull ?: return
                val callId = event["toolCallId"]?.jsonPrimitive?.contentOrNull
                val args = callId?.let { toolArgsByCallId.take(it) } ?: (event["args"] as? JsonObject)
                val plan = VfsRefresh.planForToolCall(tool, args)
                val paths = synchronized(refreshLock) {
                    if (plan.whole) {
                        roundNeedsWholeRefresh = true
                        emptyList()
                    } else {
                        roundRefreshPaths.addAll(plan.paths)
                        plan.paths
                    }
                }
                // The named files are refreshed right away, so the IDE shows
                // the change while pi is still working.
                if (paths.isNotEmpty()) {
                    synchronized(refreshLock) { pendingRefreshPaths.addAll(paths) }
                    scheduleVfsRefresh()
                }
                return
            }
            "agent_settled" -> {
                // The round is over. What it touched is refreshed exactly; the
                // whole tree is only refreshed when a tool could not name the
                // files it touched. The old behaviour — refreshing the whole
                // project on every settle — is what made the IDE flash and
                // drop the caret (issue #9).
                val plan = synchronized(refreshLock) {
                    val p = VfsRefresh.planForRound(roundRefreshPaths, roundNeedsWholeRefresh)
                    roundRefreshPaths.clear()
                    roundNeedsWholeRefresh = false
                    p
                }
                synchronized(refreshLock) {
                    if (plan.whole) pendingWholeRefresh = true else pendingRefreshPaths.addAll(plan.paths)
                }
                scheduleVfsRefresh()
                return
            }
        }
    }

    private fun scheduleVfsRefresh() {
        vfsRefreshAlarm.cancelAllRequests()
        vfsRefreshAlarm.addRequest({ flushVfsRefresh() }, VFS_REFRESH_DEBOUNCE_MS)
    }

    private fun flushVfsRefresh() {
        val paths: List<String>
        val whole: Boolean
        synchronized(refreshLock) {
            whole = pendingWholeRefresh
            paths = pendingRefreshPaths.toList()
            pendingRefreshPaths.clear()
            // The flag is TAKEN here. It is re-armed only when the refresh
            // could not run yet (the rate limit) — a project without a base
            // path must not leave it set for every later flush.
            pendingWholeRefresh = false
        }
        if (!whole && paths.isEmpty()) return
        val lfs = com.intellij.openapi.vfs.LocalFileSystem.getInstance()
        val onFinish = Runnable { invalidateFilesCache() }
        // The named files always refresh — they are exactly the files pi
        // touched, so this is cheap and it cannot disturb anything else.
        val ioFiles = paths.mapNotNull { toVfsRefreshPath(it) }
        if (ioFiles.isNotEmpty()) lfs.refreshIoFiles(ioFiles, true, true, onFinish)
        if (whole) {
            val root = project.basePath?.let { java.io.File(it) }
            if (root != null) {
                // The whole-project refresh is the expensive one — it re-reads
                // every file in the project. It is rate-limited so a burst of
                // shell commands cannot hammer the VFS (FR-011 + plan risk).
                val now = System.currentTimeMillis()
                if (now - lastWholeRefreshAt >= WHOLE_REFRESH_MIN_INTERVAL_MS) {
                    lastWholeRefreshAt = now
                    refreshWholeProject(root, lfs, onFinish)
                } else {
                    // Stay pending: the next flush picks the whole refresh up.
                    synchronized(refreshLock) { pendingWholeRefresh = true }
                    LOG.info("vfs-refresh: whole deferred (rate limited)")
                    scheduleVfsRefresh()
                }
            }
        }
        // No paths in the log: tool arguments can embed user content.
        LOG.info("vfs-refresh: whole=$whole paths=${paths.size}")
    }

    /**
     * Refreshes the whole project tree — the escape hatch for a tool that
     * could not name the files it touched.
     *
     * 9: the document the user is editing right now is left out of the
     * refresh. Refreshing it reloads the document, the caret jumps and the
     * IDE flashes. The tree is walked down to that file and everything else
     * is refreshed as usual.
     */
    private fun refreshWholeProject(
        root: java.io.File,
        lfs: com.intellij.openapi.vfs.LocalFileSystem,
        onFinish: Runnable,
    ) {
        val excluded = focusedEditorFilePath()
        val plan = VfsRefresh.wholeRefreshTargets(root.path, excluded) { dir ->
            val children = java.io.File(dir).listFiles() ?: return@wholeRefreshTargets emptyList()
            children.map { it.path }
        }
        val deep = plan.deep.mapNotNull { path -> java.io.File(path).takeIf { it.exists() } }
        val shallow = plan.shallow.mapNotNull { path -> java.io.File(path).takeIf { it.exists() } }
        if (deep.isEmpty() && shallow.isEmpty()) {
            // Nothing to single out — refresh the tree as it was.
            lfs.refreshIoFiles(listOf(root), true, true, onFinish)
            return
        }
        // The cache is invalidated once, after the last refresh went out.
        if (deep.isNotEmpty()) {
            lfs.refreshIoFiles(deep, true, true, if (shallow.isEmpty()) onFinish else null)
        }
        if (shallow.isNotEmpty()) lfs.refreshIoFiles(shallow, false, true, onFinish)
    }

    /**
     * The file the focused editor shows, or null when no editor has focus.
     *
     * The editor state is only defined on the EDT, so the lookup hops there.
     * A failure (a disposed project, a busy EDT) must not cost the refresh
     * itself: the whole tree is then refreshed as before.
     */
    private fun focusedEditorFilePath(): String? {
        val app = ApplicationManager.getApplication()
        return try {
            if (app.isDispatchThread) {
                readFocusedEditorFilePath()
            } else {
                var path: String? = null
                app.invokeAndWait { path = readFocusedEditorFilePath() }
                path
            }
        } catch (e: Exception) {
            LOG.debug("focused editor lookup failed: ${e.message}")
            null
        }
    }

    private fun readFocusedEditorFilePath(): String? {
        val editor = com.intellij.openapi.fileEditor.FileEditorManager.getInstance(project).selectedTextEditor
            ?: return null
        val document = editor.document ?: return null
        return com.intellij.openapi.fileEditor.FileDocumentManager.getInstance().getFile(document)?.path
    }

    /**
     * The IO file to refresh for a pi tool path argument. A file pi just
     * created is not in the VFS yet, so its parent directory is refreshed
     * instead — that makes the new child appear in the project view.
     */
    private fun toVfsRefreshPath(path: String): java.io.File? {
        val io = resolveIoFile(path) ?: return null
        return if (io.exists()) io else io.parentFile
    }

    /** Clears the @-completion file cache so new files show up immediately (FR-013). */
    internal fun invalidateFilesCache() {
        filesCache = null
    }

    private fun pushStateEvent(state: PiConnectionState, instanceId: Int = 1) {
        val data = when (state) {
            is PiConnectionState.NotStarted -> buildJsonObject { put("status", "notStarted") }
            is PiConnectionState.Starting -> buildJsonObject {
                put("status", "starting"); put("version", state.installation.version ?: "")
            }
            is PiConnectionState.Running -> buildJsonObject {
                put("status", "running"); put("version", state.installation.version ?: "")
                // 051: 插件替用户改了启动参数时，把这件事一并告诉前端。
                state.notice?.let { notice ->
                    put("notice", buildJsonObject {
                        put("kind", notice.kind)
                        put("provider", notice.provider)
                        put("model", notice.model)
                    })
                }
            }
            is PiConnectionState.Exited -> buildJsonObject {
                put("status", "exited")
                put("message", state.message)
                put("stderr", state.stderrTail ?: "")
                // 051: pi 自己的错误行——横幅标题用它，不再只显示壳话。
                state.cause?.let { put("cause", it) }
            }
        }
        push(buildJsonObject {
            put("t", "event")
            put("name", "pi-state")
            put("data", data)
        }, instanceId)
    }

    /**
     * The pi version currently installed on disk.
     *
     * Separate from [pushStateEvent] on purpose: that event carries the
     * version of the pi **process** (a snapshot from when it started), while
     * this one carries the version of the pi **installation**. They differ
     * exactly when the user upgraded pi outside the IDE, and the status bar
     * has to show both (issue #6).
     */
    private fun pushDiskVersionEvent(version: String?, instanceId: Int = 1) {
        push(buildJsonObject {
            put("t", "event")
            put("name", "pi-disk-version")
            put("data", buildJsonObject {
                put("version", version ?: "")
            })
        }, instanceId)
    }

    /**
     * Starts watching the on-disk pi version and reports it to the frontend.
     *
     * Called once per project when the bridge wires up; the watcher polls on a
     * slow tick and only pushes when the version actually changed.
     */
    private fun watchDiskVersion(instanceId: Int = 1) {
        val watcher = project.getService(dev.pi.agent.process.PiDiskVersionWatcher::class.java)
        watcher.addListener { version -> pushDiskVersionEvent(version, instanceId) }
        watcher.start()
    }

    /**
     * Runs pi's self-update and refreshes the disk-version fact on success.
     *
     * [dev.pi.agent.manage.PiManage.envUpdate] swaps the binary under a live
     * IDE. The disk version is an application-wide cached snapshot
     * ([dev.pi.agent.process.PiDiskVersion]); the 30s watcher tick only
     * re-probes when the installation stamp moves, which an npm self-update
     * need not do. So after our own update we drop that cache and force the
     * watcher to re-probe and re-publish, letting the diagnostics card and
     * status bar show the new version immediately — without an IDE restart.
     */
    private fun envUpdateAndRefreshDiskVersion(instanceId: Int = 1): JsonObject =
        dev.pi.agent.manage.PiManage.envUpdate(
            afterUpdate = {
                dev.pi.agent.process.PiDiskVersion.invalidate()
                runCatching {
                    project.getService(dev.pi.agent.process.PiDiskVersionWatcher::class.java)
                        .reportNow(force = true)
                }.onFailure { LOG.debug("disk version re-probe after update failed: " + it.message) }
            },
        )

    fun push(record: JsonObject, instanceId: Int = 1) {
        transport.push(record, instanceId)
    }

    /** Poll endpoint backend for this project's frontend. */
    fun pollEvents(cursor: Long, timeoutMs: Long, instanceId: Int = 1): List<BridgeTransport.Entry> =
        transport.pollAfter(cursor, timeoutMs, instanceId)

    fun currentSeq(instanceId: Int = 1): Long = transport.currentSeq(instanceId)

    /** Lowest buffered sequence; a frontend cursor below it has missed events. */
    fun oldestSeq(instanceId: Int = 1): Long = transport.oldestSeq(instanceId)

    /**
     * Milliseconds since this project's frontend last long-polled, or
     * [Long.MAX_VALUE] if it never has. Used by the panel to notice that its
     * embedded browser stopped running the page.
     */
    fun sinceFrontendPollMs(instanceId: Int = 1): Long = transport.sinceLastPollMs(instanceId)

    fun closeInstance(instanceId: Int) {
        // 019/C3: instance 1 is a normal instance too. The old early return
        // left its listeners, queue mirror and event bucket behind when the
        // first Content was closed; re-opening that id inherited stale state.
        synchronized(wiredLock) { wiredInstances.remove(instanceId) }
        messageQueues.remove(instanceId)?.shutdown()
        transport.clearInstance(instanceId)
        PiStatusSync.getInstance(project).clear(instanceId)
        // 044 FR-013: session-level cleanup of the instance's paste temp files.
        cleanupPasteTempFiles(instanceId)
    }

    fun isStreaming(instanceId: Int = 1): Boolean =
        messageQueues[instanceId]?.isStreaming() == true

    /** Lazily wires pi event listeners on first frontend contact.
     *  [instanceId] selects whose pi process gets the listeners (019). */
    fun ensureWired(instanceId: Int = 1) {
        wirePiEvents(instanceId)
    }

    /**
     * Injects a prompt drafted by IDE editor actions (Explain/Fix/Send with Pi)
     * into the frontend composer. Pushed as an `ide` event. [refs] (spec 015)
     * rides on the same event so the composer gets the reference chips and the
     * prompt text atomically — two separate events would race the store.
     */
    fun pushIdePrompt(text: String, refs: List<Pair<String, Boolean>> = emptyList()) {
        // Issue #7: the action belongs to the instance the user is looking
        // at, not to instance 1 — otherwise every IDE action landed in the
        // first tab no matter which one was open.
        val instanceId = currentInstanceId()
        // Ensure a pi process exists and the frontend gets state events.
        wirePiEvents(instanceId)
        PiProcessManager.getInstance(project).client(instanceId)
        push(buildJsonObject {
            put("t", "event")
            put("name", "ide")
            put("data", buildJsonObject {
                put("kind", "prompt")
                put("text", text)
                if (refs.isNotEmpty()) {
                    put("files", ideRefArray(refs))
                }
            })
        }, instanceId)
    }

    /**
     * The pi instance an IDE-initiated action belongs to (issue #7).
     *
     * The tool window's selected content decides; when that is not a pi
     * instance (a browser tab) the pi instance that was selected last is
     * used. When nothing is determinable the caller keeps the old behaviour
     * and talks to instance 1.
     */
    private fun currentInstanceId(): Int {
        val selected = selectedPiInstanceId()
        val lastSelected = dev.pi.agent.toolwindow.PiAgentToolWindowFactory.lastSelectedPiInstanceId(project)
        return resolveTargetInstance(selected, lastSelected, livePiInstanceIds()) ?: 1
    }

    /** The pi instance whose tab is selected right now, if any. */
    private fun selectedPiInstanceId(): Int? {
        val content = ToolWindowManager.getInstance(project).getToolWindow(TOOL_WINDOW_ID)
            ?.contentManager?.selectedContent ?: return null
        return (content.component as? dev.pi.agent.toolwindow.PiAgentPanel)?.id
    }

    /** The pi instances that currently have a tab in the tool window. */
    private fun livePiInstanceIds(): Set<Int> {
        val manager = ToolWindowManager.getInstance(project).getToolWindow(TOOL_WINDOW_ID)?.contentManager
            ?: return emptySet()
        return manager.contents.mapNotNull { (it.component as? dev.pi.agent.toolwindow.PiAgentPanel)?.id }.toSet()
    }

    /** `files` payload shared by pushIdePrompt / pushIdeRefs: (path, isDirectory). */
    private fun ideRefArray(refs: List<Pair<String, Boolean>>) = buildJsonArray {
        refs.forEach { (path, dir) ->
            add(buildJsonObject {
                put("path", path)
                put("dir", dir)
            })
        }
    }

    /**
     * Injects file/directory references (spec 015) drafted by the file-popup
     * actions ("Add Directory / Send File to Pi") into the frontend composer,
     * where they become removable chips. Only the path ever travels — pi
     * resolves `@path` references itself at send time. Pushed as an `ide`
     * event with kind "refs"; [refs] pairs are (project-relative path, isDirectory).
     *
     * [fromDrop] marks the spec-016 fallback: the page never received an HTML5
     * drop, so the IDE pushed the batch itself. The composer uses that flag to
     * suppress its DataTransfer fallback and avoid a duplicate chip.
     */
    fun pushIdeRefs(refs: List<Pair<String, Boolean>>, fromDrop: Boolean = false) {
        if (refs.isEmpty()) return
        // Issue #7: same routing as pushIdePrompt — the references belong to
        // the instance the user is looking at.
        val instanceId = currentInstanceId()
        wirePiEvents(instanceId)
        PiProcessManager.getInstance(project).client(instanceId)
        push(buildJsonObject {
            put("t", "event")
            put("name", "ide")
            put("data", buildJsonObject {
                put("kind", "refs")
                put("files", ideRefArray(refs))
                if (fromDrop) put("fromDrop", true)
            })
        }, instanceId)
    }

    /**
     * Pushes collected context blocks (Issue #40) into the frontend as an `ide`
     * event with kind "context". Unlike [pushIdePrompt] this never sets
     * `pendingPrompt`: the composer draft is the user's own text and must not
     * be overwritten, and nothing is auto-sent — the blocks become removable
     * chips the user attaches to a message when ready.
     */
    fun pushIdeContext(blocks: List<ContextBlocks.Block>) {
        if (blocks.isEmpty()) return
        val instanceId = currentInstanceId()
        wirePiEvents(instanceId)
        PiProcessManager.getInstance(project).client(instanceId)
        push(
            Json.parseToJsonElement(ContextBlocks.ideEventJson(blocks)).jsonObject,
            instanceId,
        )
    }

    /**
     * Resolves dropped / pasted paths (spec 015) for the composer chips:
     * absolute paths inside the project become project-relative, and the
     * directory flag is confirmed against the real filesystem so a dropped
     * folder shows the folder icon. Paths outside the project come back
     * unchanged — pi reads absolute paths too.
     */
    private fun filesRelPath(params: JsonObject): JsonObject {
        val inputs = params["paths"] as? kotlinx.serialization.json.JsonArray ?: kotlinx.serialization.json.JsonArray(emptyList())
        val pairs = ArrayList<Pair<String, Boolean>>(inputs.size)
        for (item in inputs) {
            val obj = item as? JsonObject ?: continue
            val raw = (obj["path"] as? JsonPrimitive)?.content ?: ""
            val hintDir = (obj["dir"] as? JsonPrimitive)?.booleanOrNull == true
            pairs.add(raw to hintDir)
        }
        return buildJsonObject { put("refs", refsJson(DropRefs.resolve(projectRoot(), pairs))) }
    }

    /**
     * Hands the composer the real paths of the file/folder drag that just
     * entered the browser (spec 016). The HTML5 drop event only carries bare
     * file names, so without this the chip would show `a.kt` with no directory
     * — pi could not `@`-resolve it. One-shot: the buffer is drained here.
     */
    private fun filesTakeDrop(): JsonObject {
        val paths = ideFileDrop.take()
        val refs = if (paths.isEmpty()) emptyList() else DropRefs.resolve(projectRoot(), paths.map { it to false })
        // 真机诊断：一次都没出现这条，说明页面根本没派发 HTML5 drop。
        LOG.info("Pi Agent takeDrop: ${paths.size} path(s) -> ${refs.size} ref(s)")
        return buildJsonObject { put("refs", refsJson(refs)) }
    }

    /**
     * 031 FR-4/FR-15: the webview knows only the NAME of a pasted file; the
     * absolute path lives on the system clipboard. Match the names the user
     * pasted against the clipboard's file list and hand back the paths.
     *
     * A name that matches nothing (or several) is simply left out — the
     * composer tells the user which file could not be placed.
     */
    private fun filesTakeClipboard(params: JsonObject): JsonObject {
        val names = (params["names"] as? kotlinx.serialization.json.JsonArray)
            ?.mapNotNull { (it as? JsonPrimitive)?.content }
            ?: emptyList()
        val matches = IdeClipboard.matchFiles(names)
        return buildJsonObject {
            put("matches", buildJsonArray {
                for ((name, path) in matches) {
                    add(buildJsonObject {
                        put("name", name)
                        put("path", path)
                    })
                }
            })
        }
    }

    /**
     * 044 FR-012: writes folded paste text to the plugin-owned short temp dir
     * (`~/.pi-agent/pi-paste/`) — not the system temp dir, whose macOS root
     * alone is 52 chars and pushed the inserted `@path` reference to three
     * wrapped lines in the composer (真机审查 P1-1). The file name is
     * `<tag>-<seq>.txt`; every written file is tracked for the session-level
     * cleanup (FR-013: cleanup failure never throws).
     * pi reads the file itself when the message is sent, so the model still
     * receives the full content.
     */
    private fun filesSaveTemp(params: JsonObject, instanceId: Int): JsonObject {
        val text = (params["text"] as? JsonPrimitive)?.content
            ?: return buildJsonObject { put("ok", false); put("error", "missing text") }
        return try {
            val dir = pasteRoot()
            val file = dir.resolve(PasteTempStore.fileName(pasteTag, pasteSeq.incrementAndGet()))
            java.nio.file.Files.writeString(file, text, Charsets.UTF_8)
            PasteTempStore.restrict(file, "rw-------")
            // The old system-temp location was deleted by the JVM's
            // delete-on-exit hook (Files.createTempDirectory registers it);
            // a file under the user home gets no such net, so register it
            // explicitly — otherwise a hard exit would keep the user's pasted
            // text on disk.
            file.toFile().deleteOnExit()
            val list = pasteTempFiles.computeIfAbsent(instanceId) { java.util.concurrent.CopyOnWriteArrayList() }
            list.add(file)
            buildJsonObject { put("ok", true); put("path", file.toString()) }
        } catch (e: Exception) {
            // FR-013: a failed write keeps the folded chip on the JS side —
            // the content is still in the paste map, nothing is lost.
            LOG.warn("Pi Agent saveTemp failed: ${e.message}")
            buildJsonObject { put("ok", false); put("error", e.message ?: "temp write failed") }
        }
    }

    /** 044 FR-013: temp paste files per instance, deleted when the instance closes. */
    private val pasteTempFiles =
        java.util.concurrent.ConcurrentHashMap<Int, java.util.concurrent.CopyOnWriteArrayList<java.nio.file.Path>>()

    /** Per-service tag: keeps file names unique across IDE restarts. */
    private val pasteTag: String = PasteTempStore.newTag()

    /** Per-service file counter (shared by every tool-window instance). */
    private val pasteSeq = java.util.concurrent.atomic.AtomicInteger(0)

    /** The short temp root; the stale sweep runs once per service. */
    private val pasteRootReady = java.util.concurrent.atomic.AtomicBoolean(false)

    init {
        // 044 FR-013: sweep crash leftovers as soon as the service exists — the
        // IDE can be killed hard (SIGTERM kills the JVM outright, so neither
        // dispose() nor the delete-on-exit hook runs), and the leftovers are
        // the user's own pasted text. Synchronous on purpose: it is a single
        // directory scan of a handful of files, and a background coroutine
        // would race the first paste for the same one-shot flag.
        runCatching { sweepPasteRoot() }
            .onFailure { LOG.warn("Pi Agent paste sweep failed: ${it.message}") }
    }

    /**
     * 清扫陈旧残留（超过 [PasteTempStore.STALE_AFTER_MS]）：崩溃 / 强杀留下的
     * 文件。仍然新鲜的、以及本次会话刚写的文件都不动。
     */
    private fun sweepPasteRoot() {
        if (!pasteRootReady.compareAndSet(false, true)) return
        val dir = PasteTempStore.ensureRoot()
        val removed = PasteTempStore.sweepStale(dir)
        LOG.info("Pi Agent paste sweep: ${removed.size} stale file(s) removed in $dir")
    }

    private fun pasteRoot(): java.nio.file.Path {
        sweepPasteRoot()
        return PasteTempStore.ensureRoot()
    }

    /**
     * 044 FR-014: existence check for a batch of paths (session-level cleanup
     * means a historical `@…/pi-paste/…` reference can go stale). Pure reads —
     * missing files are an expected outcome, not an error.
     */
    private fun filesExist(params: JsonObject): JsonObject {
        val inputs = params["paths"] as? JsonArray ?: JsonArray(emptyList())
        val flags = inputs.mapNotNull { (it as? JsonPrimitive)?.content }.map { path ->
            runCatching { java.nio.file.Files.exists(java.nio.file.Path.of(path)) }.getOrDefault(false)
        }
        return buildJsonObject {
            put("exists", buildJsonArray { flags.forEach { add(it) } })
        }
    }

    // -----------------------------------------------------------------------
    // 20261204-221808 文件/目录链接右键菜单：归一化 + 探测 + 系统定位。
    // 存在性与类型一律由这里（真实文件系统）判定，前端不得凭后缀猜（§7.3）。
    // -----------------------------------------------------------------------

    private fun osKind(): OsKind = when {
        com.intellij.openapi.util.SystemInfo.isWindows -> OsKind.WINDOWS
        com.intellij.openapi.util.SystemInfo.isMac -> OsKind.MAC
        else -> OsKind.LINUX
    }

    private fun normalizePath(raw: String): Normalized {
        val os = osKind()
        return PathNormalizer.normalize(
            raw = raw,
            root = project.basePath,
            os = os,
            exists = { runCatching { java.nio.file.Files.exists(java.nio.file.Path.of(it)) }.getOrDefault(false) },
            isDirectory = { runCatching { java.nio.file.Files.isDirectory(java.nio.file.Path.of(it)) }.getOrDefault(false) },
        )
    }

    /** `ide.probePaths` — 批量归一化 + 存在性 + 类型（目录链接识别的唯一权威来源）。 */
    private fun probePaths(params: JsonObject): JsonObject {
        val inputs = params["paths"] as? JsonArray ?: JsonArray(emptyList())
        val results = inputs.mapNotNull { (it as? JsonPrimitive)?.content }
            .distinct()
            .take(MAX_PROBE_PATHS)
            .map { raw ->
                val n = normalizePath(raw)
                buildJsonObject {
                    put("path", raw)
                    put("exists", n.kind != Kind.NONE)
                    put("kind", when (n.kind) {
                        Kind.FILE -> "file"
                        Kind.DIR -> "dir"
                        Kind.NONE -> "none"
                    })
                    n.absPath?.let { put("absPath", it) }
                    n.reason?.let { put("reason", it.name.lowercase().replace('_', '-')) }
                }
            }
        return buildJsonObject { put("results", buildJsonArray { results.forEach { add(it) } }) }
    }

    /** `ide.pathCapabilities` — 两项能力分开报，前端据此显式降级（FR-8b）。 */
    private fun pathCapabilities(): JsonObject {
        val caps = PathReveal.capabilities(IdePlatform)
        return buildJsonObject {
            put("canRevealFile", caps.canRevealFile)
            put("canOpenDirectory", caps.canOpenDirectory)
            put("fileManagerName", caps.fileManagerName)
        }
    }

    /** `ide.revealPath` — 同步前置校验 + 交给系统文件管理器。平台动作只当「已发起」。 */
    private fun revealPath(params: JsonObject): JsonObject {
        val path = (params["path"] as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
            ?: throw IllegalArgumentException("ide.revealPath requires path")
        val kind = when ((params["kind"] as? JsonPrimitive)?.content) {
            "dir" -> Kind.DIR
            else -> Kind.FILE
        }
        val normalized = normalizePath(path)
        val result = PathReveal.reveal(
            raw = path,
            kind = kind,
            normalized = normalized,
            platform = IdePlatform,
            remote = PathReveal.isRemotePath(normalized.absPath ?: path),
        )
        return buildJsonObject {
            put("ok", result.ok)
            result.absPath?.let { put("absPath", it) }
            result.mode?.let { put("mode", it) }
            result.reason?.let { put("reason", it) }
        }
    }

    /** Deletes a tool-window instance's temp paste files (FR-013); failures are logged, never thrown. */
    private fun cleanupPasteTempFiles(instanceId: Int) {
        val files = pasteTempFiles.remove(instanceId) ?: return
        val removed = PasteTempStore.deleteAll(files)
        LOG.info("Pi Agent paste cleanup: instance $instanceId, $removed/${files.size} temp file(s) removed")
    }

    private fun refsJson(refs: List<DropRef>) = buildJsonArray {
        refs.forEach { ref ->
            add(buildJsonObject {
                put("path", ref.path)
                put("dir", ref.dir)
            })
        }
    }

    private fun projectRoot(): java.nio.file.Path? =
        project.basePath?.let { runCatching { java.nio.file.Path.of(it) }.getOrNull() }

    override fun dispose() {
        // 019 D12: every instance's queue mirror shuts down with the service.
        // A failing mirror must not skip the paste cleanup below (FR-013) —
        // that would leak the user's pasted text into the temp dir.
        messageQueues.values.forEach { queue -> runCatching { queue.shutdown() } }
        messageQueues.clear()
        // 044 FR-013: whatever instances remain also lose their paste temp files.
        val instances = pasteTempFiles.keys.toList()
        instances.forEach { cleanupPasteTempFiles(it) }
        if (instances.isNotEmpty()) {
            LOG.info("Pi Agent dispose: cleaned paste temp files of ${instances.size} instance(s)")
        }
        scope.cancel()
    }

    companion object {
        private const val FILES_TTL_MS = 30_000L
        private const val MAX_FILES = 5000
        private const val VFS_REFRESH_DEBOUNCE_MS = 400L
        private const val WHOLE_REFRESH_MIN_INTERVAL_MS = 2_000L

        /** How many tool calls in flight are remembered (issue #9). */
        private const val MAX_TRACKED_TOOL_CALLS = 64
        private const val MAX_BASELINES = 50
        private const val MAX_BASELINE_BYTES = 2L * 1024 * 1024
        /** 20261204-221808 FR-8d: 单批探测上限，避免长会话里 RPC 风暴。 */
        private const val MAX_PROBE_PATHS = 64
        private val EXCLUDED_PATHS = listOf(
            "/node_modules/", "/build/", "/target/", "/dist/", "/out/",
            "/.git/", "/.idea/", "/.gradle/", "/vendor/",
        )

        @JvmStatic
        fun getInstance(project: Project): BridgeService = project.getService(BridgeService::class.java)
    }
}

/**
 * The id of the plugin's tool window.
 *
 * The IDE actions, the status widget and the instance router all address the
 * same tool window; the name is repeated in a few places, so it lives here.
 */
internal const val TOOL_WINDOW_ID = "Pi Agent"

/**
 * Which pi instance an IDE-initiated action belongs to (issue #7).
 *
 * The rule (spec 20261127-214745, plan.md §2.1):
 *
 *  1. the tool window's selected content is a pi instance → that instance
 *  2. otherwise the pi instance that was selected last → that instance
 *  3. otherwise nothing is determinable → null, and the caller keeps the old
 *     behaviour (instance 1)
 *
 * A closed instance is never the target: its tab is gone and so is its
 * frontend — routing there would drop the action silently (FR-004).
 *
 * @param selectedId the pi instance whose tab is selected right now, if any
 * @param lastSelectedId the pi instance that was selected last, if any
 * @param liveIds the pi instances that currently have a tab
 */
internal fun resolveTargetInstance(
    selectedId: Int?,
    lastSelectedId: Int?,
    liveIds: Set<Int>,
): Int? {
    if (selectedId != null && selectedId in liveIds) return selectedId
    if (lastSelectedId != null && lastSelectedId in liveIds) return lastSelectedId
    return null
}
