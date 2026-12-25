package dev.pi.agent.toolwindow

import dev.pi.agent.process.PiConnectionState
import dev.pi.agent.process.PiInstallation
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class PiStatusSnapshotStoreTest {

    private val installation = PiInstallation("/opt/pi", "1.10.0")

    private fun params(
        modelId: String? = "deepseek-chat",
        autoCompaction: Boolean? = true,
        autoRetry: Boolean? = false,
        approvalMode: String? = "ask",
    ) = buildJsonObject {
        if (modelId != null) {
            put(
                "model",
                buildJsonObject {
                    put("id", modelId)
                    put("name", "DeepSeek Chat")
                    put("provider", "deepseek")
                },
            )
        }
        if (autoCompaction != null) put("autoCompaction", autoCompaction)
        if (autoRetry != null) put("autoRetry", autoRetry)
        if (approvalMode != null) put("approvalMode", approvalMode)
    }

    @Test
    fun `snapshots are stored and cleared per instance`() {
        val store = PiStatusSnapshotStore()
        store.publish(1, params(modelId = "model-one"))
        store.publish(2, params(modelId = "model-two"))

        assertEquals("model-one", store.snapshot(1)?.model?.id)
        assertEquals("model-two", store.snapshot(2)?.model?.id)

        store.clear(1)
        assertNull(store.snapshot(1))
        assertNotNull(store.snapshot(2))
    }

    @Test
    fun `leaving running clears transient model and compaction but keeps retry and approval`() {
        val store = PiStatusSnapshotStore()
        var notifications = 0
        store.addListener { notifications++ }

        store.publish(1, params())
        store.onConnectionState(1, PiConnectionState.Running(installation))
        assertEquals("deepseek-chat", store.snapshot(1)?.model?.id)

        store.onConnectionState(1, PiConnectionState.Exited("boom", null))
        val afterExit = store.snapshot(1)
        assertNotNull(afterExit)
        assertNull(afterExit.model)
        assertNull(afterExit.autoCompaction)
        assertEquals(false, afterExit.autoRetry)
        assertEquals(PiApprovalStatus.ASK, afterExit.approvalMode)
        assertEquals(2, notifications)
    }

    @Test
    fun `restarting after exit clears stale transient fields before web republishes`() {
        val store = PiStatusSnapshotStore()
        store.publish(1, params())
        store.onConnectionState(1, PiConnectionState.Running(installation))
        store.onConnectionState(1, PiConnectionState.Exited("boom", null))
        store.publish(1, params(modelId = "fresh"))
        store.onConnectionState(1, PiConnectionState.Starting(installation))
        store.onConnectionState(1, PiConnectionState.Running(installation))

        assertNull(store.snapshot(1)?.model)
        assertNull(store.snapshot(1)?.autoCompaction)
    }

    @Test
    fun `a fast exit and restart does not expose the old connection model`() {
        val store = PiStatusSnapshotStore()
        store.publish(1, params())
        store.onConnectionState(1, PiConnectionState.Running(installation))
        store.onConnectionState(1, PiConnectionState.Starting(installation))
        // No Running observation happened before the next restart.
        store.onConnectionState(1, PiConnectionState.Exited("boom", null))
        store.publish(1, params(modelId = "old-connection"))
        store.onConnectionState(1, PiConnectionState.Running(installation))

        assertNull(store.snapshot(1)?.model)
        assertNull(store.snapshot(1)?.autoCompaction)
        assertEquals(false, store.snapshot(1)?.autoRetry)
        assertEquals(PiApprovalStatus.ASK, store.snapshot(1)?.approvalMode)
    }

    @Test
    fun `listener removal stops notifications`() {
        val store = PiStatusSnapshotStore()
        var notifications = 0
        val listener: () -> Unit = { notifications++ }
        store.addListener(listener)
        store.publish(1, params())
        store.removeListener(listener)
        store.clear(1)

        assertEquals(1, notifications)
    }
}
