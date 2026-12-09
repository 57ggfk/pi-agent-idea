package dev.pi.agent.settings

import dev.pi.agent.PiAgentBundle
import dev.pi.agent.manage.JetBrainsMcpServer
import dev.pi.agent.manage.PiMcpConfig
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import java.awt.Insets
import java.io.File
import javax.swing.JButton
import javax.swing.JCheckBox
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.JTextField
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The JetBrains-side MCP server block inside Settings → Tools → Pi Agent.
 *
 * The IDE serves its own MCP endpoint (Settings | Tools | MCP Server). This
 * block registers that endpoint with pi so the model can call the IDE's own
 * tools (read_file, search_symbol, ...).
 *
 * Exposure defaults to pi's `direct`, because the user asked for the model
 * to be able to call these tools directly, and `direct` is pi's mode that
 * declares them to the model. The trade-off (the IDE's tool set is large, so
 * the system prompt grows, and direct servers are awaited on the first turn)
 * is stated in the UI rather than hidden.
 *
 * The port is detected from the IDE's own settings file when that file
 * exists, and stays editable otherwise - the IDE derives its port from a
 * base plus a per-product offset, so a hardcoded port would be a guess.
 */
class PiAgentSettingsJetBrainsMcp private constructor() {

    companion object {

        /**
         * The payload that registers the IDE's MCP server with pi.
         *
         * Exposure is pinned to direct (the model calls it directly); the
         * name and URL come from the endpoint the user sees in the UI.
         */
        fun buildParams(
            name: String,
            url: String,
            exposure: String = JetBrainsMcpServer.DIRECT_EXPOSURE,
        ): JsonObject = buildJsonObject {
            put("name", name.trim().ifBlank { JetBrainsMcpServer.SERVER_NAME })
            put("url", url.trim())
            put("exposure", exposure.trim().ifBlank { JetBrainsMcpServer.DIRECT_EXPOSURE })
        }

        /**
         * The exposure a checkbox state maps to: on = direct (the model
         * calls it), off = deferred (offered on request, so the system
         * prompt stays small).
         */
        fun exposureFor(direct: Boolean): String =
            if (direct) JetBrainsMcpServer.DIRECT_EXPOSURE else "deferred"

        /** Composes the block; [agentDir] points at pi's config directory. */
        fun build(agentDir: File): JComponent =
            PiAgentSettingsJetBrainsMcp().content(agentDir)
    }

    private fun content(agentDir: File): JComponent {
        val endpoint = JetBrainsMcpServer.defaultEndpoint()
        val nameField = JTextField(JetBrainsMcpServer.SERVER_NAME)
        val urlField = JTextField(endpoint.url)
        val exposureBox = JCheckBox(PiAgentBundle.message("settings.jetbrainsMcp.exposureDirect"), true)
        val message = JLabel(" ")
        val addButton = JButton(PiAgentBundle.message("settings.jetbrainsMcp.add"))

        addButton.addActionListener {
            val outcome = add(
                nameField.getText(),
                urlField.getText(),
                exposureBox.isSelected,
                agentDir,
            )
            message.text = outcome.message
            if (outcome.ok) addButton.isEnabled = false
        }

        val c = GridBagConstraints()
        c.gridx = 0
        c.weightx = 0.0
        c.anchor = GridBagConstraints.LINE_START
        c.fill = GridBagConstraints.NONE
        c.insets = Insets(2, 0, 2, 8)
        var row = 0

        val panel = JPanel(GridBagLayout())
        c.gridy = row++
        panel.add(JLabel(PiAgentBundle.message("settings.jetbrainsMcp.name")), c)
        c.gridx = 1
        c.weightx = 1.0
        c.fill = GridBagConstraints.HORIZONTAL
        panel.add(nameField, c)
        c.gridx = 0
        c.weightx = 0.0
        c.fill = GridBagConstraints.NONE

        c.gridy = row++
        panel.add(JLabel(PiAgentBundle.message("settings.jetbrainsMcp.url")), c)
        c.gridx = 1
        c.weightx = 1.0
        c.fill = GridBagConstraints.HORIZONTAL
        panel.add(urlField, c)
        c.gridx = 0
        c.weightx = 0.0
        c.fill = GridBagConstraints.NONE

        c.gridy = row++
        c.gridwidth = 2
        panel.add(exposureBox, c)

        c.gridy = row++
        val hint = JLabel(
            if (endpoint.detected) {
                PiAgentBundle.message("settings.jetbrainsMcp.detected", endpoint.port)
            } else {
                PiAgentBundle.message("settings.jetbrainsMcp.notDetected", endpoint.port)
            }
        )
        panel.add(hint, c)

        c.gridy = row++
        panel.add(addButton, c)

        c.gridy = row
        panel.add(message, c)

        if (JetBrainsMcpServer.isConfigured(agentDir)) {
            addButton.isEnabled = false
            message.text = PiAgentBundle.message("settings.jetbrainsMcp.alreadyConfigured")
        }
        return panel
    }

    /**
     * Registers the IDE's server with pi. The fields stay filled after a
     * successful add so the user can see exactly what was written.
     */
    private fun add(name: String, url: String, direct: Boolean, agentDir: File): Outcome {
        val trimmedUrl = url.trim()
        if (trimmedUrl.isEmpty()) {
            return Outcome(false, PiAgentBundle.message("settings.jetbrainsMcp.urlRequired"))
        }
        if (!trimmedUrl.startsWith("http://") && !trimmedUrl.startsWith("https://")) {
            return Outcome(false, PiAgentBundle.message("settings.jetbrainsMcp.urlInvalid"))
        }
        val written = PiMcpConfig.addServer(
            buildParams(name, trimmedUrl, exposureFor(direct)),
            scope = PiMcpConfig.SCOPE_GLOBAL,
            projectPath = null,
            agentDir = agentDir,
        )
        if (!written.ok) {
            return Outcome(false, written.error ?: PiAgentBundle.message("settings.jetbrainsMcp.addFailed"))
        }
        return Outcome(true, PiAgentBundle.message("settings.jetbrainsMcp.added", trimmedUrl))
    }

    /** The result of one add: ok plus the message to show. */
    private data class Outcome(val ok: Boolean, val message: String)
}