package dev.pi.agent.process

import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.PathManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.Logger
import com.intellij.util.Alarm
import dev.pi.agent.manage.JetBrainsMcpServer
import dev.pi.agent.settings.PiAgentSettings
import dev.pi.agent.settings.PiAgentSettingsJetBrainsMcp
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Keeps this IDE's session-level MCP registration in step with what the IDE
 * can currently offer (2026-12-14: auto registration).
 *
 * Registration is no longer something the user has to remember to trigger:
 * as soon as this IDE's MCP server is available AND its port is known, the
 * session config the pi extension reads is written, and every pi session of
 * this IDE registers it. Two things are not known when pi starts, which is
 * why this runs on a timer instead of once:
 *
 *  - the port. The IDE publishes `mcpServerUrl` into its discovery record
 *    only after its own MCP server starts, so a pi process that started
 *    earlier must still register once the port shows up;
 *  - the master switch. The user may turn it off while pi runs; the session
 *    then has to stop carrying the server.
 *
 * Nothing is written to `~/.pi/agent/mcp.json` or a project `.pi/mcp.json`:
 * the only artefacts are the session config and its marker in the system temp
 * dir, both named after this IDE process's pid.
 *
 * An IDE without the bundled MCP Server (older than 2025.2) never gets here:
 * [PiAgentSettingsJetBrainsMcp.currentIdeMcpCapable] gates the whole feature,
 * so no registration is ever attempted on an IDE that has no MCP server.
 *
 * The two halves are separated so each is testable without an IDE: the
 * decision + write is [syncJetbrainsMcpSession] (pure inputs, no services),
 * and the "sync now, then keep syncing" policy is [AutoRegisterLoop] (the
 * scheduler is injected). The service below only supplies the live values.
 */
@Service(Service.Level.APP)
class PiJetbrainsMcpAutoRegister : Disposable {

    private val LOG = Logger.getInstance(PiJetbrainsMcpAutoRegister::class.java)

    private val alarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)

    /** How often the session config is brought in line with the IDE. */
    private val periodMs = TimeUnit.SECONDS.toMillis(POLL_SECONDS)

    private val loop = AutoRegisterLoop(
        periodMs = periodMs,
        sync = { syncNow() },
        schedule = { delayMs, task -> alarm.addRequest(task, delayMs) },
    )

    /**
     * Starts the watch. Idempotent: every project start calls it, and only the
     * first call schedules the timer.
     */
    fun start() {
        // #12 (2026-12-20): an IDE that died without a clean shutdown leaves
        // its pid-named session files and discovery record behind. They are
        // swept once here — on the IDE's first project start — and the rule
        // is narrow: only a pid that is provably gone is deleted, never the
        // current process's own files. Failures are logged, never thrown:
        // a sweep that cannot run must not stop the registration.
        runCatching {
            val removed = JetBrainsMcpServer.sweepOrphanFiles()
            if (removed.isNotEmpty()) {
                LOG.info("jetbrains MCP orphan sweep: ${removed.size} stale file(s) removed")
            }
        }.onFailure { LOG.warn("jetbrains MCP orphan sweep failed", it) }
        loop.start()
    }

    /** One pass: what the master switch and this IDE's endpoint say, written. */
    fun syncNow() {
        runCatching {
            val settings = PiAgentSettings.getInstance()
            // Issue #49: when the IDE never published mcpServerUrl to its
            // discovery file, find the port from this process's own listening
            // sockets (we are on a pooled thread, so the handshake is cheap).
            runCatching {
                val state = JetBrainsMcpServer.currentIdeEndpoint()
                if (state.enabled && state.endpoint == null) {
                    JetBrainsMcpServer.probeAndCacheLocalMcpEndpoint()
                }
            }.onFailure { LOG.warn("jetbrains MCP local probe failed", it) }
            val written = syncJetbrainsMcpSession(
                capable = PiAgentSettingsJetBrainsMcp.currentIdeMcpCapable(),
                productCode = JetBrainsMcpServer.ideProductCode(),
                enabled = settings.jetbrainsMcpEnabled(),
                serverName = JetBrainsMcpServer.resolveServerName(settings.jetbrainsMcpName()),
                exposure = settings.jetbrainsMcpExposure() ?: JetBrainsMcpServer.DEFAULT_EXPOSURE,
                manualPort = settings.jetbrainsMcpPort(),
            )
            if (written) LOG.debug("jetbrains MCP session config is on disk for this IDE")
        }.onFailure { LOG.warn("jetbrains MCP auto-registration sync failed", it) }
    }

    override fun dispose() {
        // The Alarm is disposed with this service; nothing else to release.
    }

    companion object {
        /** Seconds between two passes. */
        const val POLL_SECONDS = 5L

        @JvmStatic
        fun getInstance(): PiJetbrainsMcpAutoRegister =
            ApplicationManager.getApplication().getService(PiJetbrainsMcpAutoRegister::class.java)
    }
}

/**
 * One pass of the automatic registration, as a function of plain inputs.
 *
 * The gates are decided here, in this order, and each one that fails means
 * "write nothing":
 *
 *  1. [capable] — an IDE without the bundled MCP Server (older than 2025.2)
 *     never gets a session config, so its panel has no session row either;
 *  2. [productCode] — an IDE that cannot tell its product code gets no
 *     session files (they are named after it);
 *  3. [enabled] — the master switch; off removes this process's pair so a
 *     running session unregisters.
 *
 * @return true when this IDE's session config is on disk for a session to read
 */
internal fun syncJetbrainsMcpSession(
    capable: Boolean,
    productCode: String?,
    enabled: Boolean,
    serverName: String,
    exposure: String,
    configDir: File = PathManager.getConfigDir().toFile(),
    discoveryDir: File = JetBrainsMcpServer.discoveryDir(),
    pid: Long = ProcessHandle.current().pid(),
    tempDir: File = File(System.getProperty("java.io.tmpdir")),
    manualPort: Int? = null,
): Boolean {
    if (!capable) return false
    if (productCode.isNullOrBlank()) return false
    val (written, _) = JetBrainsMcpServer.refreshSessionConfig(
        enabled = enabled,
        serverName = serverName,
        exposure = exposure,
        configDir = configDir,
        discoveryDir = discoveryDir,
        pid = pid,
        tempDir = tempDir,
        // The same code the gate above checked — never a second source.
        ideCode = productCode,
        manualPort = manualPort,
    )
    return written
}

/**
 * "Sync once now, then keep syncing every [periodMs]" — the whole timing
 * policy of the automatic registration, with the scheduler injected.
 *
 * The first sync happens inside [start], before any delay: an IDE that starts
 * with its MCP server already running must not wait a period for the
 * registration. [start] is idempotent, so every project window may call it
 * without multiplying the timers.
 */
internal class AutoRegisterLoop(
    private val periodMs: Long,
    private val sync: () -> Unit,
    private val schedule: (delayMs: Long, task: () -> Unit) -> Unit,
) {
    @Volatile
    private var started = false

    @Synchronized
    fun start() {
        if (started) return
        started = true
        pass()
        schedule(periodMs) { tick() }
    }

    private fun tick() {
        pass()
        // Re-armed from inside the tick, so a slow pass can never stack up
        // two timers: the next one is only scheduled after this one finished.
        schedule(periodMs) { tick() }
    }

    /**
     * One pass, with its failure contained.
     *
     * A throwing pass must never end the renewal: an unreadable discovery
     * record on one tick would otherwise stop automatic registration for the
     * rest of the IDE session, silently, with nothing on screen. The service
     * wraps its own sync in runCatching as well; this is the loop's own
     * guarantee, so any injected sync behaves the same.
     */
    private fun pass() {
        runCatching { sync() }
    }
}
