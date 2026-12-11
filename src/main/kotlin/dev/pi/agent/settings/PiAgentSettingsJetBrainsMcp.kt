package dev.pi.agent.settings

import com.intellij.openapi.project.ProjectManager
import dev.pi.agent.PiAgentBundle
import dev.pi.agent.manage.JetBrainsMcpServer
import dev.pi.agent.manage.PiMcpConfig
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import java.awt.Insets
import java.io.File
import javax.swing.JButton
import javax.swing.JComboBox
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
 * What the user decided on:
 *
 *  - Exposure is a choice, defaulting to `deferred`: the IDE's ~59 tools
 *    are not written into every system prompt; the model loads them when
 *    it needs them. `direct` is one click away for when the IDE tools are
 *    used constantly, and it carries a warning with the measured cost.
 *  - The port is never guessed. It is read from the IDE (its settings file,
 *    or the running IDE's discovery record); when neither yields one the
 *    block stays disabled and the user types the port. A typed port always
 *    wins over a detected one.
 *  - The UI says where the port came from and where to turn the IDE's
 *    server on, because without that the port is nowhere to be found.
 */
class PiAgentSettingsJetBrainsMcp private constructor() {

    companion object {

        /** The exposure modes offered for the IDE's MCP server. */
        val EXPOSURES = arrayOf(JetBrainsMcpServer.DEFERRED_EXPOSURE, JetBrainsMcpServer.DIRECT_EXPOSURE)

        /**
         * The payload that registers the IDE's MCP server with pi.
         *
         * The exposure is the one the user picked; the name and URL come
         * from the endpoint shown in the UI.
         */
        fun buildParams(
            name: String,
            url: String,
            exposure: String = JetBrainsMcpServer.DEFAULT_EXPOSURE,
        ): JsonObject = buildJsonObject {
            put("name", name.trim().ifBlank { JetBrainsMcpServer.SERVER_NAME })
            put("url", url.trim())
            put("exposure", exposure.trim().ifBlank { JetBrainsMcpServer.DEFAULT_EXPOSURE })
        }

        /**
         * The endpoint the block works with.
         *
         * The user's port wins over anything the plugin found: they may be
         * looking at a different IDE than the one we detected, and a typed
         * value is an explicit instruction. Returns null when neither is
         * available — the port is never guessed.
         */
        fun resolveEndpoint(detected: JetBrainsMcpServer.Endpoint?, typedPort: Int?): JetBrainsMcpServer.Endpoint? {
            if (typedPort != null && typedPort > 0) {
                return JetBrainsMcpServer.endpointForPort(typedPort)
            }
            return detected
        }

        /**
         * Whether the form's current values match what pi already has for the
         * IDE's server. This single comparison drives the button: matching
         * means "already registered" (greyed out), anything different — a
         * changed port, a changed exposure, a new name — means "the
         * parameters changed, re-register" (button available again, and the
         * write overwrites the old entry in place).
         */
        fun matchesRegistered(
            endpoint: JetBrainsMcpServer.Endpoint?,
            exposure: String,
            registered: JetBrainsMcpServer.RegisteredEntry?,
        ): Boolean =
            endpoint != null && registered != null &&
                registered.url == endpoint.url && registered.exposure == exposure

        /** Composes the block; [agentDir] points at pi's config directory. */
        fun build(agentDir: File): JComponent =
            PiAgentSettingsJetBrainsMcp().content(agentDir)
    }

    private fun content(agentDir: File): JComponent {
        // The project the user is editing decides which running IDE's
        // endpoint is the relevant one.
        val projectPath = ProjectManager.getInstance().openProjects
            .firstOrNull { !it.isDisposed }
            ?.basePath
        val ideState = JetBrainsMcpServer.readIdeState(projectPath = projectPath)
        val detected = ideState.endpoint

        val nameField = JTextField(JetBrainsMcpServer.SERVER_NAME)
        val portField = JTextField(detected?.port?.toString() ?: "")
        val exposure = JComboBox(EXPOSURES)
        exposure.selectedItem = JetBrainsMcpServer.DEFAULT_EXPOSURE
        // The result line can be as long as the added message, so it wraps too
        // (a plain single-line label would widen the column past the pane).
        val message = PiAgentSettingsHtml.label(" ")
        val addButton = JButton(PiAgentBundle.message("settings.jetbrainsMcp.add"))

        // The exposure explanation is always on screen (one line per mode),
        // and direct adds a warning with the measured cost on top.
        val exposureNote = PiAgentSettingsHtml.label(" ")
        val directWarning = PiAgentSettingsHtml.label(" ")


        // True once the user types in the port field. The field is
        // pre-filled with the detected port, so "it has a value" would
        // wrongly claim the user typed it.
        var portEdited = false
        fun currentEndpoint(): JetBrainsMcpServer.Endpoint? {
            val typed = if (portEdited) portField.getText().trim().toIntOrNull() else null
            return resolveEndpoint(detected, typed)
        }

        fun refreshExposure() {
            val mode = exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE
            exposureNote.text = if (mode == JetBrainsMcpServer.DIRECT_EXPOSURE) {
                PiAgentBundle.message("settings.jetbrainsMcp.exposure.direct")
            } else {
                PiAgentBundle.message("settings.jetbrainsMcp.exposure.deferred")
            }
            PiAgentSettingsHtml.refresh(exposureNote)
            directWarning.text = if (mode == JetBrainsMcpServer.DIRECT_EXPOSURE) {
                PiAgentBundle.message(
                    "settings.jetbrainsMcp.exposure.directWarning",
                    JetBrainsMcpServer.DIRECT_TOKEN_COST,
                    JetBrainsMcpServer.TOOL_COUNT,
                )
            } else {
                " "
            }
            PiAgentSettingsHtml.refresh(directWarning)
        }

        val hint = PiAgentSettingsHtml.label(" ")
        fun refreshHint() {
            val endpoint = currentEndpoint()
            hint.text = when {
                endpoint == null && ideState.enabled ->
                    PiAgentBundle.message("settings.jetbrainsMcp.enabledPortUnknown")
                endpoint == null ->
                    PiAgentBundle.message("settings.jetbrainsMcp.notDetected")
                endpoint.source == JetBrainsMcpServer.SOURCE_MANUAL ->
                    PiAgentBundle.message("settings.jetbrainsMcp.portFromManual", endpoint.port.toString())
                endpoint.source == JetBrainsMcpServer.SOURCE_CONFIG ->
                    PiAgentBundle.message("settings.jetbrainsMcp.portFromConfig", endpoint.port.toString())
                else ->
                    PiAgentBundle.message("settings.jetbrainsMcp.portFromRunning", endpoint.port.toString())
            }
            PiAgentSettingsHtml.refresh(hint)
        }


        /**
         * The whole block state in one place: usable only with an endpoint,
         * greyed out only when the form's current values are exactly what
         * pi already has. Changed port/exposure/name re-enables the button
         * and invites a re-register (which overwrites the old entry).
         */
        fun refresh() {
            val endpoint = currentEndpoint()
            val exposureMode = exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE
            val registered = JetBrainsMcpServer.registeredEntry(agentDir)
            val matched = matchesRegistered(endpoint, exposureMode, registered)
            addButton.isEnabled = endpoint != null && !matched
            refreshHint()
            // The message follows the state: no port says fill it in;
            // matching values say already registered (with the port, so the
            // user can eyeball it); changed values invite a re-register.
            message.text = when {
                endpoint == null -> PiAgentBundle.message("settings.jetbrainsMcp.portRequired")
                matched -> PiAgentBundle.message(
                    "settings.jetbrainsMcp.registered",
                    registered!!.name,
                    endpoint.port.toString(),
                )
                else -> PiAgentBundle.message("settings.jetbrainsMcp.changed")
            }
            PiAgentSettingsHtml.refresh(message)
        }

        portField.document.addDocumentListener(object : javax.swing.event.DocumentListener {
            override fun insertUpdate(e: javax.swing.event.DocumentEvent?) {
                portEdited = true
                refresh()
            }

            override fun removeUpdate(e: javax.swing.event.DocumentEvent?) {
                portEdited = true
                refresh()
            }

            override fun changedUpdate(e: javax.swing.event.DocumentEvent?) {
                portEdited = true
                refresh()
            }
        })
        exposure.addActionListener { refreshExposure(); refresh() }
        nameField.document.addDocumentListener(object : javax.swing.event.DocumentListener {
            override fun insertUpdate(e: javax.swing.event.DocumentEvent?) = refresh()
            override fun removeUpdate(e: javax.swing.event.DocumentEvent?) = refresh()
            override fun changedUpdate(e: javax.swing.event.DocumentEvent?) = refresh()
        })

        addButton.addActionListener {
            val endpoint = currentEndpoint()
            if (endpoint == null) {
                message.text = PiAgentBundle.message("settings.jetbrainsMcp.portRequired")
            PiAgentSettingsHtml.refresh(message)
            return@addActionListener
            }
            val outcome = add(
                nameField.getText(),
                endpoint.url,
                exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE,
                agentDir,
            )
            message.text = outcome.message
            PiAgentSettingsHtml.refresh(message)
            if (outcome.ok) refresh()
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
        c.gridwidth = 2
        val intro = PiAgentSettingsHtml.label(PiAgentBundle.message("settings.jetbrainsMcp.intro"))
        panel.add(intro, c)
        c.gridwidth = 1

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
        panel.add(JLabel(PiAgentBundle.message("settings.jetbrainsMcp.port")), c)
        c.gridx = 1
        c.weightx = 1.0
        c.fill = GridBagConstraints.HORIZONTAL
        panel.add(portField, c)
        c.gridx = 0
        c.weightx = 0.0
        c.fill = GridBagConstraints.NONE

        c.gridy = row++
        panel.add(JLabel(PiAgentBundle.message("settings.jetbrainsMcp.exposure")), c)
        c.gridx = 1
        c.weightx = 1.0
        c.fill = GridBagConstraints.HORIZONTAL
        panel.add(exposure, c)
        c.gridx = 0
        c.weightx = 0.0
        c.fill = GridBagConstraints.NONE

        c.gridy = row++
        c.gridwidth = 2
        panel.add(exposureNote, c)
        c.gridwidth = 1

        c.gridy = row++
        c.gridwidth = 2
        panel.add(directWarning, c)
        c.gridwidth = 1

        c.gridy = row++
        c.gridwidth = 2
        // The port's provenance label is declared above; here it goes into
        // the layout.
        panel.add(hint, c)
        c.gridwidth = 1

        // More than one IDE running with an MCP server: say so instead of
        // silently using one of them.
        if (ideState.candidates.size > 1) {
            c.gridy = row++
            c.gridwidth = 2
            val others = PiAgentSettingsHtml.label(
                PiAgentBundle.message(
                    "settings.jetbrainsMcp.multipleIdes",
                    ideState.candidates.joinToString(", ") { it.port.toString() },
                )
            )
            panel.add(others, c)
            c.gridwidth = 1
        }

        c.gridy = row++
        c.gridwidth = 2
        val where = PiAgentSettingsHtml.label(PiAgentBundle.message("settings.jetbrainsMcp.whereToEnable"))
        panel.add(where, c)
        c.gridwidth = 1

        c.gridy = row++
        c.gridwidth = 2
        panel.add(addButton, c)
        c.gridwidth = 1

        c.gridy = row
        c.gridwidth = 2
        panel.add(message, c)

        refreshExposure()
        refresh()
        return panel
    }

    /**
     * Registers the IDE's server with pi. The fields stay filled after a
     * successful add so the user can see exactly what was written.
     */
    private fun add(name: String, url: String, exposure: String, agentDir: File): Outcome {
        val trimmedUrl = url.trim()
        if (trimmedUrl.isEmpty()) {
            return Outcome(false, PiAgentBundle.message("settings.jetbrainsMcp.urlRequired"))
        }
        if (!trimmedUrl.startsWith("http://") && !trimmedUrl.startsWith("https://")) {
            return Outcome(false, PiAgentBundle.message("settings.jetbrainsMcp.urlInvalid"))
        }
        val written = PiMcpConfig.addServer(
            buildParams(name, trimmedUrl, exposure),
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