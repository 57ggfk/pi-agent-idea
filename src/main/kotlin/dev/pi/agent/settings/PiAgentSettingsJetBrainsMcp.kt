package dev.pi.agent.settings

import com.intellij.openapi.project.ProjectManager
import dev.pi.agent.PiAgentBundle
import dev.pi.agent.manage.JetBrainsMcpServer
import dev.pi.agent.manage.PiMcpConfig
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import java.awt.Insets
import javax.swing.JCheckBox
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
 *  - The port is NEVER typed (FR-010): this IDE's own endpoint is read
 *    from the running IDE's discovery record (named after this process's
 *    pid), so the block always shows this IDE's port and nothing else. When
 *    the IDE's MCP server is off there is no port at all — the block then
 *    says where to switch it on instead of asking for a number.
 *  - Registration is automatic (2026-12-14): as soon as this IDE's MCP
 *    server is available and its port is known, the plugin registers it with
 *    this IDE's pi sessions — nothing to tick, no first-time question. The
 *    checkbox is the MASTER SWITCH over that: off stops registering and
 *    unregisters what a running session already carries.
 */
class PiAgentSettingsJetBrainsMcp private constructor() {

    companion object {

        /** The exposure modes offered for the IDE's MCP server. */
        val EXPOSURES = arrayOf(JetBrainsMcpServer.DEFERRED_EXPOSURE, JetBrainsMcpServer.DIRECT_EXPOSURE)

        /**
         * #15/#16: whether this IDE can host the JetBrains MCP Server.
         *
         * Read the IDE baseline purely through reflection — the plugin's
         * floor is 2023.3 (233) while the MCP Server bundled plugin only
         * exists from 2025.2 (252), so a direct reference to a newer API
         * would break the oldest supported IDEs. A fallback probe checks
         * for the bundled plugin by id. Unknown -> false (hide the block):
         * an IDE we cannot identify must not be told to open a menu it
         * may not have.
         */
        fun currentIdeMcpCapable(): Boolean {
            var baseline: String? = null
            runCatching {
                val info = Class.forName("com.intellij.openapi.application.ApplicationInfo")
                val instance = info.getMethod("getInstance").invoke(null)
                val build = info.getMethod("getBuild").invoke(instance) ?: return@runCatching
                for (name in arrayOf("getBaselineVersion", "getMajorVersion")) {
                    baseline = runCatching { build.javaClass.getMethod(name).invoke(build)?.toString() }.getOrNull()
                    if (baseline != null) break
                }
            }
            if (JetBrainsMcpServer.isMcpCapable(baseline)) return true
            return runCatching {
                val plugins = Class.forName("com.intellij.ide.plugins.PluginManagerCore")
                plugins.getMethod("getPlugin", String::class.java).invoke(null, "com.intellij.mcpServer") != null
            }.getOrDefault(false)
        }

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
            put("name", JetBrainsMcpServer.resolveServerName(name))
            put("url", url.trim())
            put("exposure", exposure.trim().ifBlank { JetBrainsMcpServer.DEFAULT_EXPOSURE })
        }

        /**
         * The endpoint the block works with: this IDE's own, detected.
         *
         * There is no manual override any more (FR-010) — the port belongs to
         * the IDE, not to the user. Returns null when this IDE's MCP server
         * is not switched on: the block then points at the switch.
         */
        fun resolveEndpoint(detected: JetBrainsMcpServer.Endpoint?): JetBrainsMcpServer.Endpoint? = detected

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
            registered: JetBrainsMcpServer.SessionRegistration?,
        ): Boolean =
            endpoint != null && registered != null && registered.matches(endpoint.url, exposure)

        /** Composes the block. */
        fun build(): JComponent =
            PiAgentSettingsJetBrainsMcp().content()
    }

    private fun content(): JComponent {
        // #15/#16: on IDEs older than 2025.2 there is no bundled MCP Server
        // (no Settings | Tools | MCP Server menu). Show an honest "not
        // supported" note instead of a block that asks the user to open a
        // menu that does not exist, and never offer a registration there.
        if (!currentIdeMcpCapable()) {
            return PiAgentSettingsHtml.label(PiAgentBundle.message("settings.jetbrainsMcp.unsupported"))
        }

        // This IDE's OWN MCP endpoint — the plugin runs inside the IDE, so
        // the current process's discovery record is exactly this IDE's port.
        // Other IDEs' ports are deliberately not considered (FR-010).
        // #4: re-read on every refresh instead of capturing once: turning
        // the IDE's MCP server on after the page was built must be detected
        // without an IDE restart.
        var ideState = JetBrainsMcpServer.currentIdeEndpoint()
        var detected = ideState.endpoint

        // The default is plain `jetbrains`; whatever the user types here
        // still wins (a blank field falls back to the default). A stored
        // OLD default is shown as the new default, so it never looks typed.
        val nameField = JTextField(
            JetBrainsMcpServer.resolveServerName(PiAgentSettings.getInstance().jetbrainsMcpName()),
        )
        // The port is detected, never typed: it is read-only (FR-010).
        val portField = JTextField(detected?.port?.toString() ?: "").apply {
            isEditable = false
        }
        val exposure = JComboBox(EXPOSURES)
        exposure.selectedItem = JetBrainsMcpServer.DEFAULT_EXPOSURE
        // The result line can be as long as the added message, so it wraps too
        // (a plain single-line label would widen the column past the pane).
        val message = PiAgentSettingsHtml.label(" ")
        // The master switch (2026-12-14): registration is automatic, so this
        // checkbox is no longer "press to register" — it is the one manual
        // control over the automatic registration.
        val enabledBox = JCheckBox(
            PiAgentBundle.message("settings.jetbrainsMcp.enable"),
            PiAgentSettings.getInstance().jetbrainsMcpEnabled(),
        )

        // The exposure explanation is always on screen (one line per mode),
        // and direct adds a warning with the measured cost on top.
        val exposureNote = PiAgentSettingsHtml.label(" ")
        val directWarning = PiAgentSettingsHtml.label(" ")


        // The port is detected, never typed (FR-010): the field is read-only
        // and always shows this IDE's own port. Nothing to override, so the
        // old "portEdited" latch is gone.
        // #4: re-detect on every read. The IDE writes mcpServerUrl only
        // after its MCP server starts; a page built before that must pick the
        // port up as soon as the user turns MCP on and the page refreshes.
        fun currentEndpoint(): JetBrainsMcpServer.Endpoint? {
            ideState = JetBrainsMcpServer.currentIdeEndpoint()
            detected = ideState.endpoint
            portField.text = detected?.port?.toString() ?: ""
            return detected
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
            // #11: branch on the IDE's enable flag; the old code said
            // "MCP is off" even when MCP was on but the port was not yet
            // published — an un-diagnosable contradiction. Route through the
            // pure helper so the branch is unit-testable.
            hint.text = when (JetBrainsMcpServer.hintKey(ideState.enabled, endpoint?.url)) {
                "settings.jetbrainsMcp.enabledPortUnknown" ->
                    PiAgentBundle.message("settings.jetbrainsMcp.enabledPortUnknown")
                "settings.jetbrainsMcp.notDetected" ->
                    PiAgentBundle.message("settings.jetbrainsMcp.notDetected")
                else -> endpoint?.let { ep ->
                    when {
                        ep.source == JetBrainsMcpServer.SOURCE_CONFIG ->
                            PiAgentBundle.message("settings.jetbrainsMcp.portFromConfig", ep.port.toString())
                        else ->
                            PiAgentBundle.message("settings.jetbrainsMcp.portFromRunning", ep.port.toString())
                    }
                } ?: " "
            }
            PiAgentSettingsHtml.refresh(hint)
        }


        /**
         * The whole block state in one place: the master switch says whether
         * the automatic registration is allowed at all, and the port is
         * whatever this IDE reports right now.
         *
         * The switch stays usable without an endpoint (2026-12-14): it is a
         * master switch, not a "register" button, so a user who does not want
         * the IDE's tools in pi must be able to say so before the IDE's MCP
         * server is even on. Without an endpoint nothing is registered anyway.
         */
        fun refresh() {
            val endpoint = currentEndpoint()
            val exposureMode = exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE
            // This IDE process's own marker: another instance of the same
            // product has its own, and must never be reported as ours.
            val session = JetBrainsMcpServer.sessionRegistration()
            // Edge E: a failed extraction of the bundled registration
            // extension. Recorded by PiJetbrainsMcpExtension next to the
            // extension itself; null when the last extraction worked.
            val extensionFailure = runCatching {
                dev.pi.agent.process.PiJetbrainsMcpExtension.readFailure()
            }.getOrNull()
            exposure.isEnabled = endpoint != null
            refreshHint()
            // The message follows the state: a switched-off master switch says
            // so; no endpoint says where to switch the IDE's MCP server on (or
            // that its port is not published yet); a failed registration says
            // why (old pi / error); a live registration says it is on.
            message.text = when {
                !enabledBox.isSelected -> PiAgentBundle.message("settings.jetbrainsMcp.disabled")
                // Edge E (2026-12-20): the registration extension could not be
                // installed, so no pi session will ever register this IDE's
                // server. Say so — the block must not sit at "pending" for
                // ever, which is what a broken extension used to look like.
                extensionFailure != null ->
                    PiAgentBundle.message("settings.jetbrainsMcp.extensionFailed")
                // #11: no endpoint means two different things — MCP is off
                // (go turn it on), or MCP is on but no port was published yet
                // (wait/restart, and see idea.log for the parse failure).
                endpoint == null && ideState.enabled ->
                    PiAgentBundle.message("settings.jetbrainsMcp.enabledPortUnknown")
                endpoint == null -> PiAgentBundle.message("settings.jetbrainsMcp.ideServerOff")
                session != null && !session.ok -> PiAgentBundle.message(
                    "settings.jetbrainsMcp.sessionFailed", session.message,
                )
                session != null && session.matches(endpoint.url, exposureMode) -> PiAgentBundle.message(
                    "settings.jetbrainsMcp.active",
                    session.serverName,
                    endpoint.port.toString(),
                )
                // #9 (2026-12-20): the IDE republished its endpoint on a new
                // port while this pi session still holds the old one. The
                // registration is real but points at a stale endpoint, so
                // the user is told to restart pi — the behaviour itself
                // stays as it is (the old port keeps being used until then).
                session != null && session.ok &&
                    JetBrainsMcpServer.portChangedHintKey(session.url, endpoint.url) != null ->
                    PiAgentBundle.message("settings.jetbrainsMcp.portChanged", endpoint.port.toString())
                else -> PiAgentBundle.message("settings.jetbrainsMcp.autoPending")
            }
            PiAgentSettingsHtml.refresh(message)
        }

        exposure.addActionListener {
            refreshExposure()
            // The exposure is part of the registration: a changed one must
            // reach the running pi. The session config is rewritten here and
            // the extension picks the new value up; no pi restart is needed.
            val settings = PiAgentSettings.getInstance()
            val mode = exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE
            settings.setJetbrainsMcpExposure(mode)
            settings.setJetbrainsMcpName(nameField.getText())
            if (settings.jetbrainsMcpEnabled()) {
                JetBrainsMcpServer.refreshSessionConfig(
                    enabled = true,
                    serverName = JetBrainsMcpServer.resolveServerName(nameField.getText()),
                    exposure = mode,
                )
            }
            refresh()
        }
        nameField.document.addDocumentListener(object : javax.swing.event.DocumentListener {
            override fun insertUpdate(e: javax.swing.event.DocumentEvent?) = refresh()
            override fun removeUpdate(e: javax.swing.event.DocumentEvent?) = refresh()
            override fun changedUpdate(e: javax.swing.event.DocumentEvent?) = refresh()
        })

        // The master switch (2026-12-14). Registration is automatic, so this
        // is the one manual control over it:
        //  - off: the session config is removed and every running pi session
        //    of this IDE unregisters what it holds (the extension polls the
        //    file), and no later start registers anything;
        //  - on: the session config is written when this IDE has an endpoint,
        //    and running sessions register it — no pi restart required.
        // Turning it off never needs an endpoint: the user must be able to
        // opt out before the IDE's MCP server is even on.
        enabledBox.addActionListener {
            val endpoint = currentEndpoint()
            val on = enabledBox.isSelected
            val settings = PiAgentSettings.getInstance()
            settings.setJetbrainsMcpEnabled(on)
            settings.setJetbrainsMcpName(nameField.getText())
            val exposureMode = exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE
            settings.setJetbrainsMcpExposure(exposureMode)
            val (written, _) = JetBrainsMcpServer.refreshSessionConfig(
                enabled = on,
                serverName = JetBrainsMcpServer.resolveServerName(nameField.getText()),
                exposure = exposureMode,
            )
            val outcome = when {
                !on -> Outcome(true, PiAgentBundle.message("settings.jetbrainsMcp.disabled"))
                written -> Outcome(true, PiAgentBundle.message("settings.jetbrainsMcp.enabled"))
                // On, but this IDE has no endpoint yet: nothing is registered
                // and the plugin keeps watching for the port.
                else -> Outcome(true, PiAgentBundle.message("settings.jetbrainsMcp.autoWaiting"))
            }
            message.text = outcome.message
            PiAgentSettingsHtml.refresh(message)
            refresh()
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

        c.gridy = row++
        c.gridwidth = 2
        val where = PiAgentSettingsHtml.label(PiAgentBundle.message("settings.jetbrainsMcp.whereToEnable"))
        panel.add(where, c)
        c.gridwidth = 1

        c.gridy = row++
        c.gridwidth = 2
        panel.add(enabledBox, c)
        c.gridwidth = 1

        c.gridy = row
        c.gridwidth = 2
        panel.add(message, c)

        refreshExposure()
        // The exposure the user picked is restored from the settings, so the
        // block opens showing what a session would actually be registered with.
        val storedExposure = PiAgentSettings.getInstance().jetbrainsMcpExposure()
        if (storedExposure != null) exposure.selectedItem = storedExposure
        refreshExposure()
        // Opening the page is also a chance to heal the session config: the
        // master switch is on, so the config the pi extension reads must exist
        // when this IDE has an endpoint (the temp dir may have been cleared
        // since the last run). [refreshSessionConfig] never deletes a live
        // registration just because the endpoint is momentarily unknown.
        val settings = PiAgentSettings.getInstance()
        if (settings.jetbrainsMcpEnabled()) {
            JetBrainsMcpServer.refreshSessionConfig(
                enabled = true,
                serverName = JetBrainsMcpServer.resolveServerName(settings.jetbrainsMcpName()),
                exposure = settings.jetbrainsMcpExposure()
                    ?: (exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE),
            )
        }
        refresh()
        return panel
    }

    /** The result of one action: ok plus the message to show. */
    private data class Outcome(val ok: Boolean, val message: String)
}