package dev.pi.agent.settings

import com.intellij.openapi.fileChooser.FileChooserDescriptorFactory
import com.intellij.openapi.options.Configurable
import com.intellij.openapi.ui.TextBrowseFolderListener
import com.intellij.openapi.ui.TextFieldWithBrowseButton
import com.intellij.ui.components.JBCheckBox
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import java.awt.Insets
import java.awt.Font
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.JSeparator

/**
 * Settings → Tools → Pi Agent: explicit pi executable path, explicit Node
 * interpreter (028 FR-010 — both fields clear back to "discover") and
 * tool-window auto-open. Plain Swing so it compiles cleanly against the
 * 2024.3.1 baseline; no UI DSL.
 */
class PiAgentSettingsConfigurable : Configurable {

    private var pathField: TextFieldWithBrowseButton? = null
    private var nodePathField: TextFieldWithBrowseButton? = null
    private var autoOpenBox: JBCheckBox? = null
    private var envContextBox: JBCheckBox? = null
    private var jetbrainsMcpBlock: PiAgentSettingsJetBrainsMcp? = null

    override fun getDisplayName(): String = "Pi Agent"

    override fun createComponent(): JComponent {
        val settings = PiAgentSettings.getInstance()
        pathField = TextFieldWithBrowseButton().apply {
            // Only the overloads that exist on the 2023.3 floor are safe here.
            // The two-arg addBrowseFolderListener(Project, descriptor) was added
            // on 2024.3 — compiling against 2024.3.1 accepts it, and 2024.1 then
            // dies with NoSuchMethodError (that is how 0.5.1 got rejected).
            // The single-arg listener form predates 2023.3 and is not deprecated.
            addBrowseFolderListener(
                TextBrowseFolderListener(FileChooserDescriptorFactory.createSingleFileNoJarsDescriptor()),
            )
            text = settings.customPiPath() ?: ""
        }
        nodePathField = TextFieldWithBrowseButton().apply {
            addBrowseFolderListener(
                TextBrowseFolderListener(FileChooserDescriptorFactory.createSingleFileNoJarsDescriptor()),
            )
            text = settings.nodePath() ?: ""
        }
        autoOpenBox = JBCheckBox(dev.pi.agent.PiAgentBundle.message("settings.autoOpen"), settings.autoOpen())
        envContextBox = JBCheckBox(dev.pi.agent.PiAgentBundle.message("settings.envContext"), settings.envContextEnabled())

        val c = GridBagConstraints()
        c.weightx = 1.0
        c.fill = GridBagConstraints.HORIZONTAL
        c.insets = Insets(4, 0, 4, 0)
        val panel = JPanel(GridBagLayout())
        c.gridx = 0
        panel.add(JLabel(dev.pi.agent.PiAgentBundle.message("settings.piPath")), c)
        c.gridx = 1
        panel.add(pathField, c)
        c.gridy = 1
        c.gridx = 0
        panel.add(JLabel(dev.pi.agent.PiAgentBundle.message("settings.nodePath")), c)
        c.gridx = 1
        panel.add(nodePathField, c)
        c.gridy = 2
        c.gridx = 0
        c.gridwidth = 2
        panel.add(autoOpenBox, c)
        c.gridy = 3
        panel.add(envContextBox, c)
        // Scope note: this is an application-level configurable, so there is no
        // Project to resolve project-scope `.pi/mcp.json` against — the block
        // manages the user-level file (project scope stays where the manage
        // tab's MCP panel can resolve a real trusted project).
        val agentDir = dev.pi.agent.manage.PiCliRunner.agentDir()
        c.gridy = 4
        // The JetBrains IDE MCP server block is a full section, not a
        // collapsible detail: the user changes its port/exposure often
        // (the IDE picks its own port per product), and a hidden form
        // would hide exactly what needs editing. Title + separator, like
        // the IDE's own settings sections.
        val title = JLabel(dev.pi.agent.PiAgentBundle.message("settings.jetbrainsMcpTitle"))
        title.font = title.font.deriveFont(Font.BOLD)
        panel.add(title, c)
        c.gridy = 5
        panel.add(JSeparator(), c)
        c.gridy = 6
        c.gridwidth = 2
        val mcpBlock = PiAgentSettingsJetBrainsMcp()
        jetbrainsMcpBlock = mcpBlock
        panel.add(mcpBlock.content(), c)
        return panel
    }

    override fun isModified(): Boolean {
        val settings = PiAgentSettings.getInstance()
        val path = pathField?.text?.trim().orEmpty()
        val nodePath = nodePathField?.text?.trim().orEmpty()
        return path != (settings.customPiPath() ?: "") ||
            nodePath != (settings.nodePath() ?: "") ||
            autoOpenBox?.isSelected != settings.autoOpen() ||
            envContextBox?.isSelected != settings.envContextEnabled() ||
            (jetbrainsMcpBlock?.isPortModified() == true)
    }

    override fun apply() {
        val settings = PiAgentSettings.getInstance()
        val pathBefore = settings.customPiPath()
        val nodePathBefore = settings.nodePath()
        val envContextBefore = settings.envContextEnabled()
        val path = pathField?.text?.trim().orEmpty()
        val nodePath = nodePathField?.text?.trim().orEmpty()
        settings.setCustomPiPath(path.takeIf { it.isNotBlank() })
        // setNodePath already restarts pi everywhere on change (028 FR-006).
        settings.setNodePath(nodePath.takeIf { it.isNotBlank() }, onChanged = {})
        settings.setAutoOpen(autoOpenBox?.isSelected ?: false)
        settings.setEnvContextEnabled(envContextBox?.isSelected ?: true)
        jetbrainsMcpBlock?.applyPort()
        if (envContextBefore != settings.envContextEnabled()) {
            // 032 FR-010: the flag reaches pi WITHOUT a restart — the snapshot
            // file is re-flagged and the extension re-reads it every turn.
            for (project in com.intellij.openapi.project.ProjectManager.getInstance().openProjects) {
                if (project.isDisposed) continue
                runCatching { dev.pi.agent.manage.PiIdeEnv.onSettingChanged(project) }
            }
        }
        if (pathBefore != settings.customPiPath()) {
            // pi must pick up the new executable: drop the cached discovery
            // result and restart running instances in every open project.
            dev.pi.agent.process.PiLocator.locate(forceRefresh = true)
        }
        if (pathBefore != settings.customPiPath() || nodePathBefore != settings.nodePath()) {
            PiAgentSettings.restartPiEverywhere()
        }
    }

    override fun reset() {
        val settings = PiAgentSettings.getInstance()
        pathField?.text = settings.customPiPath() ?: ""
        nodePathField?.text = settings.nodePath() ?: ""
        autoOpenBox?.isSelected = settings.autoOpen()
        envContextBox?.isSelected = settings.envContextEnabled()
        jetbrainsMcpBlock?.resetPort()
    }

    override fun disposeUIResources() {
        pathField = null
        nodePathField = null
        autoOpenBox = null
        envContextBox = null
        jetbrainsMcpBlock = null
    }
}
