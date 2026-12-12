package dev.pi.agent.settings

import com.intellij.ide.util.PropertiesComponent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project

/**
 * Plugin-level user settings (Settings → Tools → Pi Agent).
 *
 * Follows the repo's lightweight [PropertiesComponent] persistence style
 * (see PiModelPreferences): two keys on the application level, so they apply
 * to every project.
 *
 * - `piPath`: explicit pi executable. Empty/unset = auto-discovery via
 *   [dev.pi.agent.process.PiLocator]. This is the supported escape hatch for
 *   machines where discovery fails (GUI-launched IDEs, Windows installs pi
 *   can't see) — the docs-promised "custom pi path" setting.
 * - `autoOpen`: open the Pi Agent tool window automatically at project start.
 */
@Service(Service.Level.APP)
class PiAgentSettings private constructor() {

    private val properties: PropertiesComponent get() = PropertiesComponent.getInstance()

    /** Explicit pi executable path, or null when discovery should be used. */
    fun customPiPath(): String? =
        properties.getValue(PI_PATH_KEY)?.takeIf { it.isNotBlank() }

    fun setCustomPiPath(path: String?) {
        if (path.isNullOrBlank()) {
            properties.unsetValue(PI_PATH_KEY)
        } else {
            properties.setValue(PI_PATH_KEY, path.trim())
        }
    }

    /** 028: explicit Node interpreter, or null = discover (FR-004). */
    fun nodePath(): String? =
        properties.getValue(NODE_PATH_KEY)?.takeIf { it.isNotBlank() }

    /** 028 FR-006: same "restart pi everywhere" semantics as the pi path. */
    fun setNodePath(path: String?, onChanged: () -> Unit = { restartPiEverywhere() }) {
        if (path.isNullOrBlank()) {
            properties.unsetValue(NODE_PATH_KEY)
        } else {
            properties.setValue(NODE_PATH_KEY, path.trim())
        }
        onChanged()
    }

    fun autoOpen(): Boolean = properties.getBoolean(AUTO_OPEN_KEY, false)

    /**
     * Whether the IDE's own MCP server is offered to this IDE's pi sessions.
     *
     * Replaces the old "register" button (2026-12-11): registration is now a
     * session-scoped pi extension, so the honest control is a switch — on
     * means this IDE's pi sessions carry the MCP, off means they do not.
     * Default OFF: the IDE's MCP server is off by default, so enabling it
     * without the user asking would connect pi to a server that is not there.
     */
    fun jetbrainsMcpEnabled(): Boolean = properties.getBoolean(JETBRAINS_MCP_KEY, false)

    fun setJetbrainsMcpEnabled(value: Boolean) {
        properties.setValue(JETBRAINS_MCP_KEY, value, false)
    }

    /** The server name registered for this IDE (default: `jetbrains`; blank = default). */
    fun jetbrainsMcpName(): String? =
        properties.getValue(JETBRAINS_MCP_NAME_KEY)?.takeIf { it.isNotBlank() }

    fun setJetbrainsMcpName(value: String?) {
        if (value.isNullOrBlank()) {
            properties.unsetValue(JETBRAINS_MCP_NAME_KEY)
        } else {
            properties.setValue(JETBRAINS_MCP_NAME_KEY, value.trim())
        }
    }

    /** The exposure registered for this IDE (deferred / direct). */
    fun jetbrainsMcpExposure(): String? =
        properties.getValue(JETBRAINS_MCP_EXPOSURE_KEY)?.takeIf { it.isNotBlank() }

    fun setJetbrainsMcpExposure(value: String?) {
        if (value.isNullOrBlank()) {
            properties.unsetValue(JETBRAINS_MCP_EXPOSURE_KEY)
        } else {
            properties.setValue(JETBRAINS_MCP_EXPOSURE_KEY, value.trim())
        }
    }

    fun setAutoOpen(value: Boolean) {
        properties.setValue(AUTO_OPEN_KEY, value, false)
    }

    /**
     * 032 FR-010: master switch for the IDE environment context. Default ON;
     * when off, the snapshot file is flagged disabled and pi receives exactly
     * the prompt it would receive without the plugin's env extension.
     */
    fun envContextEnabled(): Boolean = properties.getBoolean(ENV_CONTEXT_KEY, true)

    fun setEnvContextEnabled(value: Boolean) {
        properties.setValue(ENV_CONTEXT_KEY, value, true)
    }

    companion object {
        private const val PI_PATH_KEY = "dev.pi.agent.piPath"
        private const val NODE_PATH_KEY = "dev.pi.agent.nodePath"
        private const val AUTO_OPEN_KEY = "dev.pi.agent.autoOpen"
        private const val JETBRAINS_MCP_KEY = "dev.pi.agent.jetbrainsMcpEnabled"
        private const val JETBRAINS_MCP_NAME_KEY = "dev.pi.agent.jetbrainsMcpName"
        private const val JETBRAINS_MCP_EXPOSURE_KEY = "dev.pi.agent.jetbrainsMcpExposure"
        private const val ENV_CONTEXT_KEY = "dev.pi.agent.envContext"

        @JvmStatic
        fun getInstance(): PiAgentSettings = ApplicationManager.getApplication()
            .getService(PiAgentSettings::class.java)

        /** Restarts pi in every open project (used after a settings change). */
        @JvmStatic
        fun restartPiEverywhere() {
            for (project in com.intellij.openapi.project.ProjectManager.getInstance().openProjects) {
                if (project.isDisposed) continue
                try {
                    dev.pi.agent.process.PiProcessManager.getInstance(project).restart()
                } catch (_: Exception) {
                    // Project may not be ready; pi will start on demand.
                }
            }
        }
    }
}
