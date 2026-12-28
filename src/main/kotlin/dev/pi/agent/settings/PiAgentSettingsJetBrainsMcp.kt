package dev.pi.agent.settings

import com.intellij.openapi.application.ApplicationManager
import dev.pi.agent.PiAgentBundle
import dev.pi.agent.manage.JetBrainsMcpServer
import javax.swing.JCheckBox
import javax.swing.JComboBox
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.JTextField
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import java.awt.Insets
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
 * Port and switch rules (Issue #49, superseding the read-only FR-010 rule):
 *
 *  - Exposure defaults to `deferred`.
 *  - Port is auto-detected first (discovery record, mcpServer.xml, or the
 *    verified local-socket probe). When auto-detection misses, the user can
 *    type the port by hand (1–65535): a valid manual port wins while set and
 *    persists in [PiAgentSettings.jetbrainsMcpPort]; clearing it (or leaving
 *    it blank) returns to auto-detection. Typing in the field never commits
 *    on half-typed digits — Apply / Enter commits, matching IDE settings UX.
 *  - Registration is automatic once enabled and an endpoint is known, and
 *    this block's checkbox is the master switch. Manually switching it ON is
 *    refused while the IDE's own MCP Server is switched off.
 */
class PiAgentSettingsJetBrainsMcp {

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
         * The endpoint the block works with: a valid manual port wins (Issue #49);
         * otherwise the auto-detected endpoint. Null when neither exists.
         */
        fun resolveEndpoint(
            detected: JetBrainsMcpServer.Endpoint?,
            manualPort: Int? = null,
        ): JetBrainsMcpServer.Endpoint? =
            JetBrainsMcpServer.effectiveEndpoint(
                JetBrainsMcpServer.IdeState(endpoint = detected),
                manualPort,
            )

        /** Whether the form's current values match what pi already has for the IDE's server. */
        fun matchesRegistered(
            endpoint: JetBrainsMcpServer.Endpoint?,
            exposure: String,
            registered: JetBrainsMcpServer.SessionRegistration?,
        ): Boolean =
            endpoint != null && registered != null && registered.matches(endpoint.url, exposure)

        /** Composes the block (standalone use; Configurable wiring uses an instance). */
        fun build(): JComponent = PiAgentSettingsJetBrainsMcp().content()
    }

    private var portField: JTextField? = null
    private var refreshUi: (() -> Unit)? = null
    private var probeInFlight = false

    fun content(): JComponent {
        if (!currentIdeMcpCapable()) {
            return PiAgentSettingsHtml.label(PiAgentBundle.message("settings.jetbrainsMcp.unsupported"))
        }

        val settings = PiAgentSettings.getInstance()
        var ideState = JetBrainsMcpServer.currentIdeEndpoint()
        val initialManual = settings.jetbrainsMcpPort()

        val nameField = JTextField(
            JetBrainsMcpServer.resolveServerName(settings.jetbrainsMcpName()),
        )
        // Editable manual fallback (Issue #49): shows manual value when stored,
        // otherwise the detected port. Edits apply on Enter or Apply/OK.
        val portTextField = JTextField(
            (initialManual ?: ideState.lastKnownPort ?: ideState.endpoint?.port)?.toString() ?: "",
        ).apply {
            isEditable = true
            toolTipText = PiAgentBundle.message("settings.jetbrainsMcp.portTooltip")
        }
        portField = portTextField

        val exposure = JComboBox(EXPOSURES)
        exposure.selectedItem = JetBrainsMcpServer.DEFAULT_EXPOSURE
        val message = PiAgentSettingsHtml.label(" ")
        val enabledBox = JCheckBox(
            PiAgentBundle.message("settings.jetbrainsMcp.enable"),
            settings.jetbrainsMcpEnabled(),
        )
        val exposureNote = PiAgentSettingsHtml.label(" ")
        val directWarning = PiAgentSettingsHtml.label(" ")
        val hint = PiAgentSettingsHtml.label(" ")

        fun currentEndpoint(): JetBrainsMcpServer.Endpoint? {
            ideState = JetBrainsMcpServer.currentIdeEndpoint()
            val typedManual = JetBrainsMcpServer.manualPortFromText(portTextField.text)
            return JetBrainsMcpServer.effectiveEndpoint(ideState, typedManual)
        }

        // Issue #49: when IDE MCP is on but no static port is published yet,
        // probe this process's own listening ports on a pooled thread and
        // refresh the page as soon as the handshake finds it (no IDE restart).
        fun maybeProbeAsync() {
            if (probeInFlight) return
            val fresh = JetBrainsMcpServer.currentIdeEndpoint()
            if (fresh.enabled && fresh.endpoint == null) {
                probeInFlight = true
                ApplicationManager.getApplication().executeOnPooledThread {
                    runCatching { JetBrainsMcpServer.probeAndCacheLocalMcpEndpoint() }
                    probeInFlight = false
                    val panel = portTextField
                    javax.swing.SwingUtilities.invokeLater {
                        if (panel.isShowing || portField != null) {
                            val manual = PiAgentSettings.getInstance().jetbrainsMcpPort()
                            val ep = JetBrainsMcpServer.currentIdeEndpoint().endpoint
                            if (manual == null && ep != null) {
                                portTextField.text = ep.port.toString()
                            }
                            refreshUi?.invoke()
                        }
                    }
                }
            }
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

        fun refreshHint() {
            val endpoint = currentEndpoint()
            val portText = portTextField.text.trim()
            hint.text = when {
                portText.isNotEmpty() && JetBrainsMcpServer.manualPortFromText(portText) == null ->
                    PiAgentBundle.message("settings.jetbrainsMcp.portInvalid")
                !ideState.enabled ->
                    PiAgentBundle.message("settings.jetbrainsMcp.notDetected")
                JetBrainsMcpServer.hintKey(ideState.enabled, endpoint?.url) == "settings.jetbrainsMcp.enabledPortUnknown" ->
                    PiAgentBundle.message("settings.jetbrainsMcp.enabledPortUnknown")
                JetBrainsMcpServer.hintKey(ideState.enabled, endpoint?.url) == "settings.jetbrainsMcp.notDetected" ->
                    PiAgentBundle.message("settings.jetbrainsMcp.notDetected")
                endpoint != null -> when (endpoint.source) {
                    JetBrainsMcpServer.SOURCE_CONFIG ->
                        PiAgentBundle.message("settings.jetbrainsMcp.portFromConfig", endpoint.port.toString())
                    JetBrainsMcpServer.SOURCE_MANUAL ->
                        PiAgentBundle.message("settings.jetbrainsMcp.portFromManual", endpoint.port.toString())
                    else ->
                        PiAgentBundle.message("settings.jetbrainsMcp.portFromRunning", endpoint.port.toString())
                }
                else -> " "
            }
            PiAgentSettingsHtml.refresh(hint)
        }

        fun refresh() {
            val endpoint = currentEndpoint()
            val exposureMode = exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE
            val session = JetBrainsMcpServer.sessionRegistration()
            val extensionFailure = runCatching {
                dev.pi.agent.process.PiJetbrainsMcpExtension.readFailure()
            }.getOrNull()
            exposure.isEnabled = endpoint != null && ideState.enabled
            // 总闸（master switch）是用户的持久意愿：IDE MCP 从开到关再到开，
            // 它始终保持勾选（绝不因 IDE 开关而改写它的值）；真正随 IDE MCP
            // 禁用/恢复的是下方卡片与设置页上的注入开关可用性（disabled）。
            enabledBox.isSelected = settings.jetbrainsMcpEnabled()
            enabledBox.isEnabled = true
            enabledBox.toolTipText = if (!ideState.enabled) {
                PiAgentBundle.message("settings.jetbrainsMcp.pausedByIdeOff")
            } else {
                null
            }
            refreshHint()
            message.text = when {
                !ideState.enabled && enabledBox.isSelected ->
                    PiAgentBundle.message("settings.jetbrainsMcp.pausedByIdeOff")
                !ideState.enabled -> PiAgentBundle.message("settings.jetbrainsMcp.ideServerOff")
                !enabledBox.isSelected -> PiAgentBundle.message("settings.jetbrainsMcp.disabled")
                extensionFailure != null -> PiAgentBundle.message("settings.jetbrainsMcp.extensionFailed")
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
                session != null && session.ok &&
                    JetBrainsMcpServer.portChangedHintKey(session.url, endpoint.url) != null ->
                    PiAgentBundle.message("settings.jetbrainsMcp.portChanged", endpoint.port.toString())
                else -> PiAgentBundle.message("settings.jetbrainsMcp.autoPending")
            }
            PiAgentSettingsHtml.refresh(message)
        }
        refreshUi = { refresh() }

        fun applyPortNow(): Boolean {
            val text = portTextField.text.trim()
            if (text.isEmpty()) {
                settings.setJetbrainsMcpPort(null)
            } else {
                val parsed = JetBrainsMcpServer.manualPortFromText(text) ?: return false
                settings.setJetbrainsMcpPort(parsed)
            }
            JetBrainsMcpServer.refreshSessionConfig(
                enabled = settings.jetbrainsMcpEnabled(),
                serverName = JetBrainsMcpServer.resolveServerName(nameField.text),
                exposure = (exposure.selectedItem as? String) ?: JetBrainsMcpServer.DEFAULT_EXPOSURE,
                manualPort = settings.jetbrainsMcpPort(),
            )
            // Show the effective port (manual or auto) cleanly after commit.
            val ep = JetBrainsMcpServer.currentIdeEndpoint()
            portTextField.text = (settings.jetbrainsMcpPort() ?: ep.endpoint?.port)?.toString() ?: ""
            refresh()
            return true
        }

        exposure.addActionListener {
            refreshExposure()
            val mode = exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE
            settings.setJetbrainsMcpExposure(mode)
            settings.setJetbrainsMcpName(nameField.getText())
            if (settings.jetbrainsMcpEnabled()) {
                JetBrainsMcpServer.refreshSessionConfig(
                    enabled = true,
                    serverName = JetBrainsMcpServer.resolveServerName(nameField.getText()),
                    exposure = mode,
                    manualPort = settings.jetbrainsMcpPort(),
                )
            }
            refresh()
        }
        nameField.document.addDocumentListener(object : javax.swing.event.DocumentListener {
            override fun insertUpdate(e: javax.swing.event.DocumentEvent?) = refresh()
            override fun removeUpdate(e: javax.swing.event.DocumentEvent?) = refresh()
            override fun changedUpdate(e: javax.swing.event.DocumentEvent?) = refresh()
        })
        portTextField.document.addDocumentListener(object : javax.swing.event.DocumentListener {
            override fun insertUpdate(e: javax.swing.event.DocumentEvent?) = refreshHint()
            override fun removeUpdate(e: javax.swing.event.DocumentEvent?) = refreshHint()
            override fun changedUpdate(e: javax.swing.event.DocumentEvent?) = refreshHint()
        })
        portTextField.addActionListener {
            if (applyPortNow()) refresh()
        }

        enabledBox.addActionListener {
            val fresh = JetBrainsMcpServer.currentIdeEndpoint()
            val on = enabledBox.isSelected
            // Manual enable on the 总闸 when IDE's MCP is off: keep 总闸's prior
            // stored value (do not overwrite it with false); nothing registers
            // until the IDE's MCP server is actually turned on.
            if (on && !fresh.enabled) {
                enabledBox.isSelected = settings.jetbrainsMcpEnabled()
                refresh()
                return@addActionListener
            }
            settings.setJetbrainsMcpEnabled(on)
            settings.setJetbrainsMcpName(nameField.getText())
            val exposureMode = (exposure.selectedItem as? String) ?: JetBrainsMcpServer.DEFAULT_EXPOSURE
            settings.setJetbrainsMcpExposure(exposureMode)
            JetBrainsMcpServer.refreshSessionConfig(
                enabled = on,
                serverName = JetBrainsMcpServer.resolveServerName(nameField.getText()),
                exposure = exposureMode,
                manualPort = settings.jetbrainsMcpPort(),
            )
            refresh()
        }

        val c = GridBagConstraints()
        c.gridx = 0
        c.weightx = 0.0
        c.anchor = GridBagConstraints.LINE_START
        c.fill = GridBagConstraints.HORIZONTAL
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
        panel.add(nameField, c)
        c.gridx = 0
        c.weightx = 0.0

        c.gridy = row++
        panel.add(JLabel(PiAgentBundle.message("settings.jetbrainsMcp.port")), c)
        c.gridx = 1
        c.weightx = 1.0
        panel.add(portTextField, c)
        c.gridx = 0
        c.weightx = 0.0

        c.gridy = row++
        panel.add(JLabel(PiAgentBundle.message("settings.jetbrainsMcp.exposure")), c)
        c.gridx = 1
        c.weightx = 1.0
        panel.add(exposure, c)
        c.gridx = 0
        c.weightx = 0.0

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
        val storedExposure = settings.jetbrainsMcpExposure()
        if (storedExposure != null) exposure.selectedItem = storedExposure
        refreshExposure()
        if (settings.jetbrainsMcpEnabled()) {
            JetBrainsMcpServer.refreshSessionConfig(
                enabled = true,
                serverName = JetBrainsMcpServer.resolveServerName(settings.jetbrainsMcpName()),
                exposure = settings.jetbrainsMcpExposure()
                    ?: (exposure.selectedItem as? String ?: JetBrainsMcpServer.DEFAULT_EXPOSURE),
                manualPort = settings.jetbrainsMcpPort(),
            )
        }
        refresh()
        maybeProbeAsync()

        // Live sync with the IDE's own MCP switch: while this page is visible
        // (including after navigating back from Settings | Tools | MCP Server),
        // re-read mcpServer.xml every 1.5s so the locked switch and its reason
        // update by themselves without reopening Settings.
        val pollTimer = javax.swing.Timer(1500) {
            refresh()
            maybeProbeAsync()
        }
        panel.addHierarchyListener { event ->
            val showing = panel.isShowing
            if (event.changeFlags and java.awt.event.HierarchyEvent.SHOWING_CHANGED.toLong() != 0L) {
                if (showing) {
                    refresh()
                    maybeProbeAsync()
                    pollTimer.start()
                } else {
                    pollTimer.stop()
                }
            }
        }
        return panel
    }

    /** True when the port box holds an uncommitted valid change (for Configurable). */
    fun isPortModified(): Boolean {
        val field = portField ?: return false
        val text = field.text.trim()
        val stored = PiAgentSettings.getInstance().jetbrainsMcpPort()
        if (text.isEmpty()) return stored != null
        val parsed = JetBrainsMcpServer.manualPortFromText(text) ?: return false
        return parsed != stored
    }

    /** Applies a valid port edit; invalid text is left unwritten. Returns success. */
    fun applyPort(): Boolean {
        val field = portField ?: return false
        val settings = PiAgentSettings.getInstance()
        val text = field.text.trim()
        if (text.isEmpty()) {
            settings.setJetbrainsMcpPort(null)
        } else {
            val parsed = JetBrainsMcpServer.manualPortFromText(text) ?: return false
            settings.setJetbrainsMcpPort(parsed)
        }
        JetBrainsMcpServer.refreshSessionConfig(
            enabled = settings.jetbrainsMcpEnabled(),
            serverName = JetBrainsMcpServer.resolveServerName(settings.jetbrainsMcpName()),
            exposure = settings.jetbrainsMcpExposure() ?: JetBrainsMcpServer.DEFAULT_EXPOSURE,
            manualPort = settings.jetbrainsMcpPort(),
        )
        refreshUi?.invoke()
        return true
    }

    /** Resets the port box to the stored manual value or the live auto port. */
    fun resetPort() {
        val field = portField ?: return
        val settings = PiAgentSettings.getInstance()
        val state = runCatching { JetBrainsMcpServer.currentIdeEndpoint() }.getOrNull()
        field.text = (settings.jetbrainsMcpPort() ?: state?.lastKnownPort ?: state?.endpoint?.port)?.toString() ?: ""
        refreshUi?.invoke()
    }
}
