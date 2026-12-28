package dev.pi.agent.toolwindow

import dev.pi.agent.process.PiConnectionState
import dev.pi.agent.process.PiInstallation
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PiStatusSnapshotTest {

    private val installation = PiInstallation("/opt/pi", "1.10.0")

    private fun resolve(
        state: PiConnectionState,
        instanceId: Int = 1,
        totalInstances: Int = 1,
        web: PiWebStatusSnapshot? = null,
        persistedAutoRetry: Boolean? = null,
        policyApproval: PiApprovalStatus? = null,
        diskVersion: String? = null,
    ): PiStatusSnapshot = PiStatusResolver.resolve(
        state = state,
        instanceId = instanceId,
        totalInstances = totalInstances,
        web = web,
        persistedAutoRetry = persistedAutoRetry,
        policyApproval = policyApproval,
        diskVersion = diskVersion,
    )

    private val runningWeb = PiWebStatusSnapshot(
        model = PiModelStatus(id = "deepseek-chat", name = "DeepSeek Chat", provider = "deepseek"),
        autoCompaction = true,
        autoRetry = false,
        approvalMode = PiApprovalStatus.ASK,
    )

    @Test
    fun `web snapshot keeps only whitelisted fields and drops credential-like data`() {
        val parsed = PiStatusSnapshotCodec.parseWeb(
            buildJsonObject {
                put(
                    "model",
                    buildJsonObject {
                        put("id", "deepseek-chat")
                        put("name", "DeepSeek Chat")
                        put("provider", "deepseek")
                        put("apiKey", "sk-secret")
                        put("token", "token-secret")
                    },
                )
                put("autoCompaction", true)
                put("autoRetry", false)
                put("approvalMode", "ask")
                put("apiKey", "sk-secret")
                put("auth", buildJsonObject { put("token", "token-secret") })
            },
        )

        assertEquals(
            PiModelStatus(id = "deepseek-chat", name = "DeepSeek Chat", provider = "deepseek"),
            parsed.model,
        )
        assertEquals(true, parsed.autoCompaction)
        assertEquals(false, parsed.autoRetry)
        assertEquals(PiApprovalStatus.ASK, parsed.approvalMode)
        assertFalse(parsed.toString().contains("secret"))
    }

    @Test
    fun `malformed or unknown web values degrade to unknown instead of throwing`() {
        val parsed = PiStatusSnapshotCodec.parseWeb(
            buildJsonObject {
                put("model", buildJsonObject { put("id", "only-id") })
                put("autoCompaction", "true")
                put("autoRetry", 1)
                put("approvalMode", "maybe")
                put("unexpected", "value")
            },
        )

        assertNull(parsed.model)
        assertNull(parsed.autoCompaction)
        assertNull(parsed.autoRetry)
        assertNull(parsed.approvalMode)
    }

    @Test
    fun `all four connection states map to the four popup states`() {
        assertEquals(PiRunState.NOT_STARTED, resolve(PiConnectionState.NotStarted).runState)
        assertEquals(PiRunState.STARTING, resolve(PiConnectionState.Starting(installation)).runState)
        assertEquals(PiRunState.RUNNING, resolve(PiConnectionState.Running(installation)).runState)
        assertEquals(PiRunState.EXITED, resolve(PiConnectionState.Exited("boom", null)).runState)
    }

    @Test
    fun `version instance and model are mapped from the active connection`() {
        val snapshot = resolve(
            state = PiConnectionState.Running(installation),
            instanceId = 2,
            totalInstances = 4,
            web = runningWeb,
        )

        assertEquals("1.10.0", snapshot.version)
        assertEquals(2, snapshot.instance)
        assertEquals(4, snapshot.instanceTotal)
        assertEquals(runningWeb.model, snapshot.model)
        assertEquals(true, snapshot.autoCompaction)
        assertEquals(false, snapshot.autoRetry)
        assertEquals(PiApprovalStatus.ASK, snapshot.approvalMode)
    }

    @Test
    fun `non-running connections do not expose stale model or auto-compaction`() {
        val starting = resolve(
            state = PiConnectionState.Starting(installation),
            web = runningWeb,
            persistedAutoRetry = true,
            policyApproval = PiApprovalStatus.AUTO_APPROVE,
        )

        assertEquals(PiRunState.STARTING, starting.runState)
        assertEquals("1.10.0", starting.version)
        assertNull(starting.model)
        assertNull(starting.autoCompaction)
        // Retry and approval are not tied to a running RPC connection.
        assertEquals(false, starting.autoRetry)
        assertEquals(PiApprovalStatus.AUTO_APPROVE, starting.approvalMode)
    }

    @Test
    fun `kotlin-side fallbacks work when the web snapshot is absent`() {
        val snapshot = resolve(
            state = PiConnectionState.NotStarted,
            persistedAutoRetry = true,
            policyApproval = PiApprovalStatus.AUTO_APPROVE,
            diskVersion = "1.11.0",
        )

        assertEquals("1.11.0", snapshot.version)
        assertNull(snapshot.model)
        assertNull(snapshot.autoCompaction)
        assertEquals(true, snapshot.autoRetry)
        assertEquals(PiApprovalStatus.AUTO_APPROVE, snapshot.approvalMode)
    }

    @Test
    fun `approval policy wins over the web mirror and web is used as fallback`() {
        val policyWins = resolve(
            state = PiConnectionState.Running(installation),
            web = runningWeb.copy(approvalMode = PiApprovalStatus.AUTO_APPROVE),
            policyApproval = PiApprovalStatus.ASK,
        )
        assertEquals(PiApprovalStatus.ASK, policyWins.approvalMode)

        val webFallback = resolve(
            state = PiConnectionState.Running(installation),
            web = runningWeb.copy(approvalMode = PiApprovalStatus.AUTO_APPROVE),
            policyApproval = null,
        )
        assertEquals(PiApprovalStatus.AUTO_APPROVE, webFallback.approvalMode)
    }

    @Test
    fun `popup presenter exposes only the required read-only rows`() {
        val view = PiStatusPopupPresenter.present(
            snapshot = resolve(
                state = PiConnectionState.Running(installation),
                instanceId = 2,
                totalInstances = 4,
                web = runningWeb,
                policyApproval = PiApprovalStatus.ASK,
            ),
            message = ::message,
        )

        assertEquals("Pi Agent", view.title)
        assertEquals(PiStatusPopupRow("Status", "Running"), view.status)
        assertEquals(PiStatusPopupRow("Version", "1.10.0"), view.version)
        assertEquals(PiStatusPopupRow("Instance", "2 / 4"), view.instance)
        assertEquals(PiStatusPopupRow("Current model", "DeepSeek Chat · deepseek"), view.model)
        assertEquals("Options", view.optionsTitle)
        assertEquals(
            listOf(
                PiStatusPopupRow("Auto-compaction", "On"),
                PiStatusPopupRow("Auto-retry", "Off"),
                PiStatusPopupRow("Tool approval", "Ask"),
            ),
            view.options,
        )
        assertEquals("Open Pi Agent", view.openPiAgent)
        assertEquals("Pi Agent settings", view.settingsTooltip)
        assertFalse(view.options.any { it.label.contains("theme", ignoreCase = true) })
        assertFalse(view.options.any { it.label.contains("language", ignoreCase = true) })
    }

    @Test
    fun `popup presenter includes the IDE settings entries when settings are available`() {
        val view = PiStatusPopupPresenter.present(
            snapshot = resolve(
                state = PiConnectionState.Running(installation),
                web = runningWeb,
            ),
            message = ::message,
            ideSettings = PiIdeSettingsSnapshot(
                envContextEnabled = true,
                mcpEnabled = false,
                mcpExposure = "deferred",
                autoOpen = false,
                customPiPath = null,
                customNodePath = "D:/node/node.exe",
            ),
        )

        assertEquals("status.popup.ideSettings", view.ideSettingsTitle)
        assertEquals(6, view.ideSettings.size)
        assertEquals("On", view.ideSettings[0].value)
        assertEquals("Off", view.ideSettings[1].value)
        assertEquals("deferred", view.ideSettings[2].value)
        assertEquals("status.popup.autoDiscover", view.ideSettings[4].value)
        assertEquals("D:/node/node.exe", view.ideSettings[5].value)
    }

    @Test
    fun `popup presenter shows unknown placeholders instead of assuming defaults`() {
        val view = PiStatusPopupPresenter.present(
            snapshot = resolve(
                state = PiConnectionState.Exited("boom", null),
                web = runningWeb,
            ),
            message = ::message,
        )

        assertEquals("Exited", view.status.value)
        assertEquals("—", view.version.value)
        assertEquals("—", view.model.value)
        assertEquals(
            listOf(
                PiStatusPopupRow("Auto-compaction", "—"),
                PiStatusPopupRow("Auto-retry", "Off"),
                PiStatusPopupRow("Tool approval", "Ask"),
            ),
            view.options,
        )
    }

    @Test
    fun `approval mode maps yolo to auto-approve and ask to ask`() {
        assertEquals(PiApprovalStatus.AUTO_APPROVE, PiApprovalStatus.fromWire("yolo"))
        assertEquals(PiApprovalStatus.ASK, PiApprovalStatus.fromWire("ask"))
        assertNull(PiApprovalStatus.fromWire("other"))
        assertEquals("Auto-approve", PiStatusPopupPresenter.approvalLabel(PiApprovalStatus.AUTO_APPROVE, ::message))
        assertEquals("Ask", PiStatusPopupPresenter.approvalLabel(PiApprovalStatus.ASK, ::message))
        assertEquals("—", PiStatusPopupPresenter.approvalLabel(null, ::message))
    }

    private fun message(key: String, args: Array<out Any?>): String = when (key) {
        "status.popup.title" -> "Pi Agent"
        "status.popup.status" -> "Status"
        "status.popup.version" -> "Version"
        "status.popup.instance" -> "Instance"
        "status.popup.instanceValue" -> "${args[0]} / ${args[1]}"
        "status.popup.model" -> "Current model"
        "status.popup.options" -> "Options"
        "status.popup.autoCompaction" -> "Auto-compaction"
        "status.popup.autoRetry" -> "Auto-retry"
        "status.popup.approvalMode" -> "Tool approval"
        "status.popup.running" -> "Running"
        "status.popup.starting" -> "Starting"
        "status.popup.exited" -> "Exited"
        "status.popup.notStarted" -> "NotStarted"
        "status.popup.on" -> "On"
        "status.popup.off" -> "Off"
        "status.popup.autoApprove" -> "Auto-approve"
        "status.popup.ask" -> "Ask"
        "status.popup.unknown" -> "—"
        "status.popup.open" -> "Open Pi Agent"
        "status.popup.settings" -> "Pi Agent settings"
        else -> key
    }
}
