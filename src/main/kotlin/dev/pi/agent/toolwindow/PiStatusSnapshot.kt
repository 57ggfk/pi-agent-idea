package dev.pi.agent.toolwindow

import dev.pi.agent.PiAgentBundle
import dev.pi.agent.process.PiConnectionState
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

enum class PiRunState {
    RUNNING,
    STARTING,
    EXITED,
    NOT_STARTED,
}

enum class PiApprovalStatus(val wireValue: String) {
    AUTO_APPROVE("yolo"),
    ASK("ask");

    companion object {
        fun fromWire(value: String?): PiApprovalStatus? = when (value) {
            AUTO_APPROVE.wireValue -> AUTO_APPROVE
            ASK.wireValue -> ASK
            else -> null
        }
    }
}

data class PiModelStatus(
    val id: String,
    val name: String?,
    val provider: String,
)

/** The whitelisted subset the web frontend may publish for the status popup. */
data class PiWebStatusSnapshot(
    val model: PiModelStatus? = null,
    val autoCompaction: Boolean? = null,
    val autoRetry: Boolean? = null,
    val approvalMode: PiApprovalStatus? = null,
)

data class PiStatusSnapshot(
    val runState: PiRunState,
    val version: String?,
    val instance: Int,
    val instanceTotal: Int,
    val model: PiModelStatus?,
    val autoCompaction: Boolean?,
    val autoRetry: Boolean?,
    val approvalMode: PiApprovalStatus?,
    val exitMessage: String? = null,
)

/**
 * Parses a `status.publish` payload without retaining the raw JSON.
 *
 * Only the fields the popup renders are accepted. Unknown fields — including
 * anything credential-shaped a caller might add — are dropped at this boundary.
 */
internal object PiStatusSnapshotCodec {

    fun parseWeb(params: JsonObject): PiWebStatusSnapshot = PiWebStatusSnapshot(
        model = (params["model"] as? JsonObject)?.let(::parseModel),
        autoCompaction = params.boolean("autoCompaction"),
        autoRetry = params.boolean("autoRetry"),
        approvalMode = params.string("approvalMode")?.let(PiApprovalStatus::fromWire),
    )

    private fun parseModel(obj: JsonObject): PiModelStatus? {
        val id = obj.string("id") ?: return null
        val provider = obj.string("provider") ?: return null
        return PiModelStatus(id = id, name = obj.string("name"), provider = provider)
    }

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)
            ?.takeIf { it.isString }
            ?.contentOrNull
            ?.trim()
            ?.takeIf { it.isNotEmpty() }

    private fun JsonObject.boolean(key: String): Boolean? =
        (this[key] as? JsonPrimitive)
            ?.takeIf { !it.isString }
            ?.booleanOrNull
}

internal object PiStatusResolver {

    fun resolve(
        state: PiConnectionState,
        instanceId: Int,
        totalInstances: Int,
        web: PiWebStatusSnapshot?,
        persistedAutoRetry: Boolean?,
        policyApproval: PiApprovalStatus?,
        diskVersion: String? = null,
    ): PiStatusSnapshot {
        val runState = when (state) {
            is PiConnectionState.Running -> PiRunState.RUNNING
            is PiConnectionState.Starting -> PiRunState.STARTING
            is PiConnectionState.Exited -> PiRunState.EXITED
            PiConnectionState.NotStarted -> PiRunState.NOT_STARTED
        }
        val connectionVersion = when (state) {
            is PiConnectionState.Running -> state.installation.version
            is PiConnectionState.Starting -> state.installation.version
            else -> null
        }?.takeIf { it.isNotBlank() }
        val running = state is PiConnectionState.Running
        return PiStatusSnapshot(
            runState = runState,
            version = connectionVersion ?: diskVersion?.takeIf { it.isNotBlank() },
            instance = instanceId.coerceAtLeast(1),
            instanceTotal = totalInstances.coerceAtLeast(1),
            model = if (running) web?.model else null,
            autoCompaction = if (running) web?.autoCompaction else null,
            autoRetry = web?.autoRetry ?: persistedAutoRetry,
            approvalMode = policyApproval ?: web?.approvalMode,
            exitMessage = (state as? PiConnectionState.Exited)?.message,
        )
    }
}

/**
 * Per-instance snapshot store behind [PiStatusSync].
 *
 * Kept separate from the project service so the publish / clear / transient
 * cleanup contract is unit-testable without constructing an IDE project.
 */
internal class PiStatusSnapshotStore {

    private val snapshots = ConcurrentHashMap<Int, PiWebStatusSnapshot>()
    private val lastStates = ConcurrentHashMap<Int, PiConnectionState>()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    fun publish(instanceId: Int, params: JsonObject): PiWebStatusSnapshot {
        val snapshot = PiStatusSnapshotCodec.parseWeb(params)
        snapshots[instanceId] = snapshot
        notifyListeners()
        return snapshot
    }

    fun snapshot(instanceId: Int): PiWebStatusSnapshot? = snapshots[instanceId]

    fun clear(instanceId: Int) {
        lastStates.remove(instanceId)
        if (snapshots.remove(instanceId) != null) notifyListeners()
    }

    /**
     * Clears fields that describe a live RPC connection when that connection
     * stops or is replaced. Persisted retry and the extension policy stay.
     */
    fun onConnectionState(instanceId: Int, state: PiConnectionState) {
        val previous = lastStates.put(instanceId, state)
        val current = snapshots[instanceId] ?: return
        if (state !is PiConnectionState.Running) {
            val next = current.copy(model = null, autoCompaction = null)
            if (next != current) {
                snapshots[instanceId] = next
                notifyListeners()
            }
            return
        }
        // A fresh Running state may reuse an instance id that still holds the
        // previous connection's model and auto-compaction. The web republishes
        // the new snapshot shortly after; until then keep those fields cleared
        // instead of briefly showing stale values from the old connection.
        if (previous != null && previous !is PiConnectionState.Running) {
            val next = current.copy(model = null, autoCompaction = null)
            if (next != current) {
                snapshots[instanceId] = next
                notifyListeners()
            }
        }
    }

    fun addListener(listener: () -> Unit) {
        listeners.add(listener)
    }

    fun removeListener(listener: () -> Unit) {
        listeners.remove(listener)
    }

    private fun notifyListeners() {
        listeners.forEach { listener ->
            runCatching { listener() }
        }
    }
}

data class PiStatusPopupRow(
    val label: String,
    val value: String,
)

/**
 * The IDE-side settings shown in the status popup's "IDE settings" section
 * (Issue #49): Settings → Tools → Pi Agent values, read live each time the
 * popup renders so the two places never disagree.
 */
data class PiIdeSettingsSnapshot(
    val envContextEnabled: Boolean,
    val mcpEnabled: Boolean,
    val mcpExposure: String,
    val autoOpen: Boolean,
    val customPiPath: String?,
    val customNodePath: String?,
) {
    companion object {
        fun readOrNull(): PiIdeSettingsSnapshot? = runCatching {
            val s = dev.pi.agent.settings.PiAgentSettings.getInstance()
            PiIdeSettingsSnapshot(
                envContextEnabled = s.envContextEnabled(),
                mcpEnabled = s.jetbrainsMcpEnabled(),
                mcpExposure = s.jetbrainsMcpExposure()
                    ?: dev.pi.agent.manage.JetBrainsMcpServer.DEFAULT_EXPOSURE,
                autoOpen = s.autoOpen(),
                customPiPath = s.customPiPath(),
                customNodePath = s.nodePath(),
            )
        }.getOrNull()
    }
}

data class PiStatusPopupView(
    val title: String,
    val status: PiStatusPopupRow,
    val version: PiStatusPopupRow,
    val instance: PiStatusPopupRow,
    val model: PiStatusPopupRow,
    val optionsTitle: String,
    val options: List<PiStatusPopupRow>,
    val openPiAgent: String,
    val settingsTooltip: String,
    val ideSettingsTitle: String = "",
    val ideSettings: List<PiStatusPopupRow> = emptyList(),
)

internal object PiStatusPopupPresenter {

    fun present(
        snapshot: PiStatusSnapshot,
        message: (String, Array<out Any?>) -> String = { key, args ->
            PiAgentBundle.message(key, *args)
        },
        ideSettings: PiIdeSettingsSnapshot? = PiIdeSettingsSnapshot.readOrNull(),
    ): PiStatusPopupView = PiStatusPopupView(
        title = message("status.popup.title", emptyArray()),
        status = PiStatusPopupRow(
            label = message("status.popup.status", emptyArray()),
            value = message(runStateKey(snapshot.runState), emptyArray()),
        ),
        version = PiStatusPopupRow(
            label = message("status.popup.version", emptyArray()),
            value = snapshot.version ?: message("status.popup.unknown", emptyArray()),
        ),
        instance = PiStatusPopupRow(
            label = message("status.popup.instance", emptyArray()),
            value = message(
                "status.popup.instanceValue",
                arrayOf(snapshot.instance, snapshot.instanceTotal),
            ),
        ),
        model = PiStatusPopupRow(
            label = message("status.popup.model", emptyArray()),
            value = modelLabel(snapshot, message),
        ),
        optionsTitle = message("status.popup.options", emptyArray()),
        options = listOf(
            PiStatusPopupRow(
                label = message("status.popup.autoCompaction", emptyArray()),
                value = booleanLabel(snapshot.autoCompaction, message),
            ),
            PiStatusPopupRow(
                label = message("status.popup.autoRetry", emptyArray()),
                value = booleanLabel(snapshot.autoRetry, message),
            ),
            PiStatusPopupRow(
                label = message("status.popup.approvalMode", emptyArray()),
                value = approvalLabel(snapshot.approvalMode, message),
            ),
        ),
        openPiAgent = message("status.popup.open", emptyArray()),
        settingsTooltip = message("status.popup.settings", emptyArray()),
        ideSettingsTitle = message("status.popup.ideSettings", emptyArray()),
        ideSettings = if (ideSettings == null) emptyList() else listOf(
            PiStatusPopupRow(
                label = message("status.popup.envContext", emptyArray()),
                value = booleanLabel(ideSettings.envContextEnabled, message),
            ),
            PiStatusPopupRow(
                label = message("status.popup.mcpInject", emptyArray()),
                value = booleanLabel(ideSettings.mcpEnabled, message),
            ),
            PiStatusPopupRow(
                label = message("status.popup.mcpExposure", emptyArray()),
                value = ideSettings.mcpExposure,
            ),
            PiStatusPopupRow(
                label = message("status.popup.autoOpen", emptyArray()),
                value = booleanLabel(ideSettings.autoOpen, message),
            ),
            PiStatusPopupRow(
                label = message("status.popup.piPath", emptyArray()),
                value = ideSettings.customPiPath ?: message("status.popup.autoDiscover", emptyArray()),
            ),
            PiStatusPopupRow(
                label = message("status.popup.nodePath", emptyArray()),
                value = ideSettings.customNodePath ?: message("status.popup.autoDiscover", emptyArray()),
            ),
        ),
    )

    fun approvalLabel(
        mode: PiApprovalStatus?,
        message: (String, Array<out Any?>) -> String,
    ): String = when (mode) {
        PiApprovalStatus.AUTO_APPROVE -> message("status.popup.autoApprove", emptyArray())
        PiApprovalStatus.ASK -> message("status.popup.ask", emptyArray())
        null -> message("status.popup.unknown", emptyArray())
    }

    private fun runStateKey(state: PiRunState): String = when (state) {
        PiRunState.RUNNING -> "status.popup.running"
        PiRunState.STARTING -> "status.popup.starting"
        PiRunState.EXITED -> "status.popup.exited"
        PiRunState.NOT_STARTED -> "status.popup.notStarted"
    }

    private fun modelLabel(
        snapshot: PiStatusSnapshot,
        message: (String, Array<out Any?>) -> String,
    ): String {
        if (snapshot.runState != PiRunState.RUNNING) {
            return message("status.popup.unknown", emptyArray())
        }
        val model = snapshot.model ?: return message("status.popup.unknown", emptyArray())
        val display = model.name?.takeIf { it.isNotBlank() } ?: model.id
        return listOf(display, model.provider)
            .filter { it.isNotBlank() }
            .distinct()
            .joinToString(" · ")
    }

    private fun booleanLabel(
        value: Boolean?,
        message: (String, Array<out Any?>) -> String,
    ): String = when (value) {
        true -> message("status.popup.on", emptyArray())
        false -> message("status.popup.off", emptyArray())
        null -> message("status.popup.unknown", emptyArray())
    }
}
