package dev.pi.agent.process

import com.intellij.openapi.Disposable
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.Logger
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import dev.pi.agent.rpc.PiRpcClient
import dev.pi.agent.rpc.PiRpcListener
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** Lifecycle state of the per-project pi RPC process. */
sealed class PiConnectionState {
    data object NotStarted : PiConnectionState()
    data class Starting(val installation: PiInstallation) : PiConnectionState()

    /**
     * @param notice 051: 插件替用户改了启动参数时必须当面说清楚。provider
     *   已经不存在时，pi 改用默认模型启动——用户看到的是「我选的模型不见了」，
     *   不说清楚就成了插件悄悄改了设置。
     */
    data class Running(val installation: PiInstallation, val notice: PiNotice? = null) : PiConnectionState()

    /**
     * @param cause 051: pi 自己打在 stderr 上的第一句错误。横幅原来只有
     *   「pi process closed stdout (exit code 1)」这句壳话，病因被折在
     *   「查看详情」里，用户得展开才知道自己该做什么。
     */
    data class Exited(val message: String, val stderrTail: String?, val cause: String? = null) : PiConnectionState()
}

/**
 * 051: 一件要当面告诉用户的事。
 *
 * @param kind 目前只有 `staleModel`：上次记住的 provider pi 已经不认识，
 *   插件改用默认模型启动（原选择仍在存储里，provider 加回来就会自动用回去）。
 */
data class PiNotice(val kind: String, val provider: String, val model: String)

/**
 * Assembled start arguments, extracted so the trust branch is testable
 * without an IDE project (see `PiStartArgsTest`).
 */
internal object PiStartArgs {

    /**
     * @param model last-used provider/model pair, restored on start
     * @param extensions absolute paths passed as repeated `--extension` flags;
     *   the approval extension and the model-reload extension (spec 017) both
     *   ride along, and an empty list means neither could be extracted
     * @param approveProjectFiles append `--approve`: honoured only for a start
     *   the user explicitly authorised in this session
     */
    fun build(
        model: Pair<String, String>?,
        extensions: List<String>,
        approveProjectFiles: Boolean,
    ): List<String> = buildList {
        add("--mode")
        add("rpc")
        model?.let { (provider, name) ->
            add("--provider")
            add(provider)
            add("--model")
            add(name)
        }
        extensions.forEach {
            add("--extension")
            add(it)
        }
        if (approveProjectFiles) add("--approve")
    }
}

/**
 * 组装给用户看的退出详情：**退出码最多出现一次**。
 *
 * `PiRpcClient` 的 EOF 消息本身就带着 `(exit code N)`，这里再拼一次就会变成
 * `pi process closed stdout (exit code 1) (exit code 1)`——面板里是原样渲染的，
 * 重复后缀是用户能直接看见的缺陷。退出码为 0、或压根拿不到退出码时，
 * 消息保持原样（不加后缀）。
 *
 * 提成纯函数是为了能脱离 IDE 单测（见 `exitDetail`）。
 */
internal fun exitDetail(message: String, exitCode: Int?): String {
    if (exitCode == null || exitCode == 0) return message
    val marker = "(exit code $exitCode)"
    // Trimmed so an empty message yields "(exit code N)" and not a leading space.
    val base = message.trim()
    if (base.contains(marker)) return base
    return if (base.isEmpty()) marker else "$base $marker"
}

/**
 * The installation a start may report.
 *
 * [PiLocator.locate] caches the path *and* the version it probed the first
 * time the plugin found pi, and answers from that cache until something asks
 * it with `forceRefresh`. A start that reused the cache therefore reported the
 * version of the process that ran before it: after an external upgrade the new
 * process ran the new code while the status bar and the diagnostics page kept
 * showing the old number, so the "restart pi to upgrade" notice never went
 * away and the user restarted again and again (2026-12-13 finding).
 *
 * Every start that is about to spawn a process asks for a fresh probe. The
 * first start of an IDE session already paid for one (the cache is empty), so
 * the only starts that pay for a `pi --version` now are the ones that follow an
 * earlier process — a restart, a reopened tab, a crash recovery — which is
 * exactly when the answer can have changed.
 *
 * The locator is injected so a unit test can pin the contract without a real
 * installation (see `PiInstallationRefreshTest`).
 */
internal fun resolveInstallation(
    locate: (Boolean) -> PiInstallation? = PiLocator::locate,
): PiInstallation? = locate(true)

/**
 * One pi instance's mutable state (019 D1). Everything that used to be a
 * field on [PiProcessManager] lives here so a project can host N independent
 * `pi --mode rpc` processes (one per tool-window Content).
 */
private class InstanceSlot(val id: Int) {
    val processRef = AtomicReference<Process?>(null)
    val clientRef = AtomicReference<PiRpcClient?>(null)
    val stateListeners = CopyOnWriteArrayList<(PiConnectionState) -> Unit>()
    val eventListeners = CopyOnWriteArrayList<(JsonObject) -> Unit>()

    @Volatile var state: PiConnectionState = PiConnectionState.NotStarted

    @Volatile var stderrTail: String = ""

    @Volatile var pendingApprove = false

    /**
     * 051: 兜底重启只许一次。
     *
     * 没有这个闸门，pi 会在「去掉模型覆盖」之前就退出、再被拉起、再退出——
     * 一个每秒重复几遍的崩溃循环。
     */
    @Volatile var modelRecoveryAttempted = false
}

/**
 * Owns the per-project `pi --mode rpc` child processes and their [PiRpcClient]s.
 *
 * 019: the manager hosts an instance **registry** (`instanceId → InstanceSlot`,
 * ids from 1) instead of a single process pair. Every pre-existing method is a
 * facade over instance 1 (019 D2), so single-instance callers are unchanged;
 * the multi-instance path uses the [instanceId] overloads.
 *
 * Processes intentionally outlive tool window visibility so agent tasks keep
 * running in the background; they are terminated when the project closes.
 */
@Service(Service.Level.PROJECT)
class PiProcessManager(private val project: Project) : Disposable {

    private val LOG = Logger.getInstance(PiProcessManager::class.java)

    private val slots = ConcurrentHashMap<Int, InstanceSlot>()
    private val projectStateListeners = CopyOnWriteArrayList<(Int, PiConnectionState) -> Unit>()
    private val instanceSetListeners = CopyOnWriteArrayList<() -> Unit>()

    /**
     * The slot for [id], created on demand (facade target = 1).
     *
     * Read paths ([stateOf], [client]) may briefly materialize a slot for an
     * instance that has not started yet. Only starting or explicitly
     * registering an instance changes the live instance set.
     */
    private fun slot(id: Int = 1, notify: Boolean = false): InstanceSlot {
        var created = false
        val slot = slots.computeIfAbsent(id) {
            created = true
            InstanceSlot(it)
        }
        if (created && notify) notifyInstanceSetChanged()
        return slot
    }

    /** Facade: instance 1's connection state (pre-019 callers read this). */
    val state: PiConnectionState
        get() = slot(1).state

    /** One instance's connection state (019 D4 callers). */
    fun stateOf(instanceId: Int = 1): PiConnectionState = slot(instanceId).state

    /** Smallest unused instance id ≥ 1 (019 D1). */
    fun nextInstanceId(): Int {
        var n = 1
        while (slots.containsKey(n)) n++
        return n
    }

    /** Live instance ids, ascending. */
    fun liveInstanceIds(): List<Int> = slots.keys.toIntArray().sorted().toList()

    /** Stops one instance's process and drops its slot (019 D7 close path). */
    fun stopInstance(instanceId: Int) {
        val removed = slots.remove(instanceId)
        if (removed != null) {
            val slot = removed
            slot.clientRef.getAndSet(null)?.close()
            shutdownProcessOf(slot, keepState = false)
            notifyInstanceSetChanged()
        }
    }

    /**
     * 缺陷 2: 唯一 pi 安装被删除后，所有实例的进程/slot 状态一并失效。
     *
     * 与 [stopInstance] 的区别：slot 与状态监听器**保留**，状态显式置为
     * [PiConnectionState.Exited]，这样监听器（wirePiEvents）会把「exited」
     * 推给前端——UI 看到的是「实例没了」，而不是一个 stale Running（那会
     * 让标题/发送继续“干活”）。进程被真正停掉，不再回应任何 RPC。
     */
    fun invalidateAll(reason: String) {
        for (slot in slots.values) {
            synchronized(slot) {
                slot.clientRef.getAndSet(null)?.close()
                shutdownProcessOf(slot, keepState = true)
                setSlotState(slot, PiConnectionState.Exited(reason, null))
            }
        }
    }

    fun addStateListener(instanceId: Int = 1, listener: (PiConnectionState) -> Unit) {
        val slot = slot(instanceId)
        slot.stateListeners.add(listener)
        listener(slot.state)
    }

    /**
     * Project-wide state feed for observers that summarize whichever instance
     * is active (the status bar widget). Per-instance listeners above remain
     * unchanged for the bridge and queue mirrors.
     */
    fun addProjectStateListener(listener: (Int, PiConnectionState) -> Unit) {
        projectStateListeners.add(listener)
    }

    fun removeProjectStateListener(listener: (Int, PiConnectionState) -> Unit) {
        projectStateListeners.remove(listener)
    }

    /** Fires when an instance slot is created or removed. */
    fun addInstanceSetListener(listener: () -> Unit) {
        instanceSetListeners.add(listener)
    }

    fun removeInstanceSetListener(listener: () -> Unit) {
        instanceSetListeners.remove(listener)
    }

    fun addEventListener(instanceId: Int = 1, listener: (JsonObject) -> Unit) {
        slot(instanceId).eventListeners.add(listener)
    }

    fun removeStateListener(instanceId: Int = 1, listener: (PiConnectionState) -> Unit) =
        slot(instanceId).stateListeners.remove(listener)

    fun removeEventListener(instanceId: Int = 1, listener: (JsonObject) -> Unit) =
        slot(instanceId).eventListeners.remove(listener)

    /** Returns the running client of [instanceId], starting it if necessary. */
    @Synchronized
    fun client(instanceId: Int = 1): PiRpcClient? = start(instanceId)

    @Synchronized
    fun start(instanceId: Int = 1): PiRpcClient? {
        val slot = slot(instanceId, notify = true)
        synchronized(slot) {
            slot.clientRef.get()?.let { return it }

            // A running client was returned above, so reaching here means a
            // process is about to be spawned: its version must be probed now,
            // not read from the snapshot the previous process left behind.
            val installation = resolveInstallation()
            if (installation == null) {
                setSlotState(slot, PiConnectionState.Exited("pi executable not found on this machine", null))
                return null
            }

            setSlotState(slot, PiConnectionState.Starting(installation))
            val cwd = project.basePath ?: System.getProperty("user.home")

            // 051: 校验。上次记住的 provider 可能已经从 models.json 里被删掉，
            // 那样 pi 会直接拒绝启动，面板对这个项目彻底瘫痪（真机：cmfc-fis
            // 的 ds）。这里先问 pi「这个 provider 你还认吗」，认才带上它。
            val prefs = PiModelPreferences.getInstance(project)
            val stored = prefs.get()
            var model = stored
            var notice: PiNotice? = null
            if (stored != null) {
                when {
                    // pi 已经拒绝过它（或校验判定它没了）：不再传给它。
                    prefs.blockedProvider() == stored.first -> {
                        model = null
                        notice = PiNotice("staleModel", stored.first, stored.second)
                    }
                    PiModelPreflight.probe(stored.first) == PiModelPreflight.Verdict.GONE -> {
                        prefs.blockProvider(stored.first)
                        model = null
                        notice = PiNotice("staleModel", stored.first, stored.second)
                    }
                    else -> Unit
                }
            }

            // Extensions: the approval extension and the model-reload extension
            // are extracted per start so upgrades propagate. The approval policy
            // file is re-read per tool call, so toggling never needs a restart.
            // When extraction fails pi simply runs without that extension.
            val piArgs = PiStartArgs.build(
                // Resume the user's last model choice (persisted on set_model).
                model = model,
                extensions = listOfNotNull(
                    PiApprovalSupport.ensureExtensionInstalled()?.absolutePath,
                    PiModelReload.ensureExtensionInstalled()?.absolutePath,
                    PiIdeEnvExtension.ensureExtensionInstalled()?.absolutePath,
                    PiJetbrainsMcpExtension.ensureExtensionInstalled()?.absolutePath,
                ),
                approveProjectFiles = consumeApproveOnNextStart(slot),
            )
            val command = PiLocator.spawnCommand(installation.path, piArgs)

            val pb = ProcessBuilder(command)
            pb.directory(File(cwd))
            pb.redirectErrorStream(false)
            // The node interpreter next to pi (GUI-launched IDEs have neither
            // node nor nvm in their PATH; pi and its MCP servers need both).
            OsProcess.augmentPathEnv(pb, buildList {
                PiLocator.nodeBinDirFor(installation.path)?.let { add(it) }
                addAll(PiLocator.loginShellPath())
            })
            pb.environment()["PI_APPROVE_POLICY"] = PiApprovalSupport.policyFile().absolutePath
            // pi-approve 在 pi 进程里跑，只有插件知道 IDE 是中文还是英文。
            pb.environment()["PI_APPROVE_LANG"] = PiApprovalSupport.languageTag()
            // 032 FR-005: 差量补齐构建相关环境变量（只增不改），并把快照路径交给
            // pi-env 扩展——扩展每轮 before_agent_start 读它注入系统提示词。
            dev.pi.agent.manage.PiIdeEnv.applyToProcess(
                pb.environment(),
                System.getenv(),
                dev.pi.agent.manage.PiIdeEnv.snapshotFile().absolutePath,
            )
            // 20261211-104919: session-level MCP registration. The extension
            // reads PI_JETBRAINS_MCP_CONFIG (a small temp-dir JSON) and calls
            // pi.registerMcpServer() — registered in this pi process only,
            // never written to mcp.json. The config is REBUILT here on every
            // start: it lives in the system temp dir, which the OS may clear,
            // and the port comes from the running IDE's own discovery record.
            // The files are named after THIS IDE process's pid, so a second
            // instance of the same product (another IDEA, or another version
            // of it) has its own pair and neither overwrites the other. Only
            // this process's file is ever handed to pi. The guard is the one
            // that was there before: an IDE that cannot tell its product code
            // still gets no session registration.
            //
            // 2026-12-14 (auto registration): the master switch decides, not a
            // tick the user has to remember, and the FILE is the switch from
            // the extension's side — present means register, gone means
            // unregister. So the path is handed over whenever this IDE can
            // host an MCP server at all, whatever the switch says right now:
            //
            //  - a process that started before the IDE published its port must
            //    still register once the port shows up (the plugin writes the
            //    file as soon as it is known; the extension polls it);
            //  - a session started while the switch was off must start
            //    carrying the server the moment the user turns it on, without
            //    a pi restart.
            //
            // With the switch off the pair is removed and nothing is written
            // later, so no session registers anything.
            dev.pi.agent.manage.JetBrainsMcpServer.ideProductCode()?.let {
                val settings = dev.pi.agent.settings.PiAgentSettings.getInstance()
                val enabled = settings.jetbrainsMcpEnabled()
                val name = dev.pi.agent.manage.JetBrainsMcpServer
                    .resolveServerName(settings.jetbrainsMcpName())
                val exposure = settings.jetbrainsMcpExposure()
                    ?: dev.pi.agent.manage.JetBrainsMcpServer.DEFAULT_EXPOSURE
                dev.pi.agent.manage.JetBrainsMcpServer.syncSessionConfig(
                    enabled = enabled,
                    serverName = name,
                    exposure = exposure,
                    manualPort = settings.jetbrainsMcpPort(),
                )
                pb.environment()["PI_JETBRAINS_MCP_CONFIG"] = dev.pi.agent.manage.JetBrainsMcpServer
                    .sessionConfigFile().absolutePath
            }

            val process: Process = try {
                pb.start()
            } catch (e: IOException) {
                LOG.warn("failed to start pi at ${installation.path}: ${command.joinToString(" ")}", e)
                setSlotState(slot, PiConnectionState.Exited("failed to start pi: ${e.message}", null))
                return null
            }

            slot.processRef.set(process)
            slot.stderrTail = ""
            Thread({ drainStderr(process, slot) }, "pi-rpc-stderr-$instanceId").apply { isDaemon = true; start() }

            val client = PiRpcClient(process, object : PiRpcListener {
                override fun onEvent(event: JsonObject) {
                    slot.eventListeners.forEach { it(event) }
                }

                override fun onClosed(message: String) {
                    // Give the process a moment to exit so we can read its code.
                    var exitCode: Int? = null
                    try {
                        exitCode = if (process.waitFor(2, TimeUnit.SECONDS)) process.exitValue() else null
                    } catch (_: InterruptedException) {
                    }
                    val tail = slot.stderrTail

                    // 051 兜底: pi 说「provider 不认识」时，去掉模型覆盖重启一次。
                    // 校验（preflight）通常在启动前就拦下来了；这里是给两种情况
                    // 兜的底——校验与启动之间 provider 被删的竞态，以及探针本身
                    // 失败时的误判。
                    val rejected = unknownProviderInStderr(tail)
                    if (rejected != null && !slot.modelRecoveryAttempted) {
                        slot.modelRecoveryAttempted = true
                        PiModelPreferences.getInstance(project).blockProvider(rejected)
                        // The dead client must not be handed out to anyone in
                        // the meantime: a concurrent RPC would get a process
                        // that is already gone.
                        slot.clientRef.set(null)
                        slot.processRef.set(null)
                        recoverWithoutModel(slot, instanceId)
                        return
                    }

                    val detail = exitDetail(message, exitCode)
                    // 051: 病因（pi 的第一句 Error）随状态一起走，横幅标题用它。
                    setSlotState(slot, PiConnectionState.Exited(detail, tail.ifBlank { null }, exitCause(tail)))
                    slot.clientRef.set(null)
                    slot.processRef.set(null)
                }
            })
            slot.clientRef.set(client)
            setSlotState(slot, PiConnectionState.Running(installation, notice))
            // 032: 首次采集放后台线程（FR-009 不占 EDT），让第一轮对话就有环境事实；
            // 之后每轮 prompt 转发前都会刷新，无需这里再管。
            com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread {
                runCatching { dev.pi.agent.manage.PiIdeEnv.refreshSnapshot(project) }
            }
            return client
        }
    }

    /**
     * 051: 去掉模型覆盖，把 pi 重新拉起来一次。
     *
     * 跑在独立线程上：`onClosed` 是 pi 的 RPC 读线程回调，而 `start()` 会拿
     * manager 与 slot 两把锁——从回调里重入 `start()` 等于自己等自己。
     * 清掉那个已经死掉的 client 必须在 slot 锁内做：第一次 `start()` 可能
     * 还没把 client 装上去，清早了等于什么都没清。
     */
    private fun recoverWithoutModel(slot: InstanceSlot, instanceId: Int) {
        Thread({
            try {
                synchronized(slot) {
                    slot.clientRef.getAndSet(null)?.close()
                    slot.processRef.getAndSet(null)?.destroy()
                }
                start(instanceId)
            } catch (e: Exception) {
                LOG.warn("failed to restart pi without the model override: ${e.message}", e)
            }
        }, "pi-rpc-recover-$instanceId").apply { isDaemon = true; start() }
    }

    @Volatile
    private var drainThreads: MutableList<Thread> = mutableListOf()

    private fun drainStderr(process: Process, slot: InstanceSlot) {
        try {
            val reader = process.errorStream.bufferedReader(Charsets.UTF_8)
            val sb = StringBuilder()
            var line = reader.readLine()
            while (line != null) {
                LOG.info("[pi stderr] $line")
                synchronized(slot) {
                    sb.appendLine(line)
                    if (sb.length > MAX_STDERR) {
                        sb.delete(0, sb.length - MAX_STDERR)
                    }
                    slot.stderrTail = sb.toString()
                }
                line = reader.readLine()
            }
        } catch (_: IOException) {
            // stream closed with the process
        }
    }

    /** Restarts one instance's process (used after a crash or a settings change). */
    @Synchronized
    fun restart(instanceId: Int = 1): PiRpcClient? {
        val slot = slot(instanceId)
        synchronized(slot) { shutdownProcessOf(slot, keepState = true) }
        val client = start(instanceId)
        // The status bar compares two facts — the version the process runs and
        // the version on disk — and words the difference by direction. A
        // restart is the moment the running one just moved, so the disk side
        // must not still be whatever the 30s watcher tick last reported: ask it
        // to report now. It re-probes only when the installation's stamp
        // changed, so an unchanged install costs one stat and no subprocess.
        runCatching {
            project.getService(PiDiskVersionWatcher::class.java).reportNow()
        }.onFailure { LOG.debug("disk version re-probe after restart failed: " + it.message) }
        return client
    }

    /**
     * Records that the user authorised this project's local files in this
     * session (they just granted trust in the panel). Only the *next* start
     * picks it up: a running process is never re-created behind the user's
     * back, and the flag is single-use.
     */
    fun approveOnNextStart(instanceId: Int = 1) {
        slot(instanceId).pendingApprove = true
    }

    private fun consumeApproveOnNextStart(slot: InstanceSlot): Boolean {
        if (!slot.pendingApprove) return false
        slot.pendingApprove = false
        return true
    }

    private fun setSlotState(slot: InstanceSlot, newState: PiConnectionState) {
        slot.state = newState
        slot.stateListeners.forEach { it(newState) }
        projectStateListeners.forEach { listener ->
            runCatching { listener(slot.id, newState) }
        }
    }

    private fun notifyInstanceSetChanged() {
        instanceSetListeners.forEach { listener ->
            runCatching { listener() }
        }
    }

    private fun shutdownProcessOf(slot: InstanceSlot, keepState: Boolean) {
        slot.clientRef.getAndSet(null)?.close()
        val process = slot.processRef.getAndSet(null)
        if (process != null && process.isAlive) {
            process.destroy()
            try {
                if (!process.waitFor(5, TimeUnit.SECONDS)) {
                    process.destroyForcibly()
                }
            } catch (_: InterruptedException) {
                process.destroyForcibly()
            }
        }
        if (!keepState) {
            setSlotState(slot, PiConnectionState.NotStarted)
        }
    }

    override fun dispose() {
        // 019 D12: every instance's process is stopped — no orphans.
        slots.values.forEach { slot ->
            shutdownProcessOf(slot, keepState = false)
            slot.stateListeners.clear()
            slot.eventListeners.clear()
        }
        slots.clear()
        projectStateListeners.clear()
        instanceSetListeners.clear()
    }

    init {
        Disposer.register(project, this)
    }

    companion object {
        private const val MAX_STDERR = 4096

        @JvmStatic
        fun getInstance(project: Project): PiProcessManager = project.getService(PiProcessManager::class.java)
    }
}
