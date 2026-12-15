package dev.pi.agent.toolwindow

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.startup.ProjectActivity
import com.intellij.openapi.wm.ToolWindowManager
import dev.pi.agent.settings.PiAgentSettings

/**
 * Opens the Pi Agent tool window automatically on project start when either
 * the user enabled it in Settings → Tools → Pi Agent, or the IDE was launched
 * with `-Dpi.agent.autoOpen=true` (used by the IDE e2e harness).
 */
class PiAgentStartupActivity : ProjectActivity {

    override suspend fun execute(project: Project) {
        // 2026-12-14: the IDE's MCP server is registered with pi automatically.
        // The watch is application-level and idempotent, so every project start
        // may call it; it must run whether or not the tool window opens, or a
        // user who never opens it would never get the IDE's tools.
        runCatching { dev.pi.agent.process.PiJetbrainsMcpAutoRegister.getInstance().start() }

        val autoOpen = System.getProperty("pi.agent.autoOpen") == "true" ||
            PiAgentSettings.getInstance().autoOpen()
        if (!autoOpen) return
        ApplicationManager.getApplication().invokeLater {
            ToolWindowManager.getInstance(project).getToolWindow("Pi Agent")?.activate(null)
        }
    }
}
