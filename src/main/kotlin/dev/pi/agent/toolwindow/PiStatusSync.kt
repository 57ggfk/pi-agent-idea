package dev.pi.agent.toolwindow

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import dev.pi.agent.process.PiConnectionState
import kotlinx.serialization.json.JsonObject

/**
 * Project-level store for the web frontend's status snapshots.
 *
 * The HTTP bridge already routes each request by instance id, so the snapshot
 * has no instance field of its own: [publish] stores it under the routed id.
 * The status bar widget reads the same per-instance bucket.
 */
@Service(Service.Level.PROJECT)
class PiStatusSync {

    private val store = PiStatusSnapshotStore()

    fun publish(instanceId: Int, params: JsonObject): PiWebStatusSnapshot =
        store.publish(instanceId, params)

    fun snapshot(instanceId: Int): PiWebStatusSnapshot? = store.snapshot(instanceId)

    fun clear(instanceId: Int) = store.clear(instanceId)

    fun onConnectionState(instanceId: Int, state: PiConnectionState) =
        store.onConnectionState(instanceId, state)

    fun addListener(listener: () -> Unit) = store.addListener(listener)

    fun removeListener(listener: () -> Unit) = store.removeListener(listener)

    companion object {
        @JvmStatic
        fun getInstance(project: Project): PiStatusSync =
            project.getService(PiStatusSync::class.java)
    }
}
