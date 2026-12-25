package dev.pi.agent.toolwindow

import com.intellij.openapi.options.ShowSettingsUtil
import com.intellij.openapi.project.Project
import com.intellij.openapi.wm.ToolWindowManager
import dev.pi.agent.settings.PiAgentSettingsConfigurable

internal object PiStatusActionTargets {
    val settingsConfigurable: Class<PiAgentSettingsConfigurable> =
        PiAgentSettingsConfigurable::class.java
    const val toolWindowId: String = "Pi Agent"
}

internal class PiStatusActionController(
    private val showSettings: () -> Unit,
    private val activatePiAgent: () -> Unit,
) {
    fun openSettings() = showSettings()

    fun openPiAgent() = activatePiAgent()
}

internal object PiStatusActions {
    fun forProject(project: Project): PiStatusActionController = PiStatusActionController(
        showSettings = {
            ShowSettingsUtil.getInstance().showSettingsDialog(
                project,
                PiStatusActionTargets.settingsConfigurable,
            )
        },
        activatePiAgent = {
            ToolWindowManager.getInstance(project)
                .getToolWindow(PiStatusActionTargets.toolWindowId)
                ?.activate(null)
        },
    )
}
