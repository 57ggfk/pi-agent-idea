package dev.pi.agent.settings

import dev.pi.agent.PiAgentBundle
import dev.pi.agent.manage.PiMcpConfig
import java.awt.Dimension
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import java.awt.Insets
import java.io.File
import javax.swing.JButton
import javax.swing.JCheckBox
import javax.swing.JComboBox
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.JScrollPane
import javax.swing.JTextArea
import javax.swing.JTextField
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The MCP block inside Settings → Tools → Pi Agent.
 *
 * The manage tab's MCP panel lives in the tool window and works through pi
 * on the bridge; this block sits in the Settings dialog, where pi may not
 * be running at all, so it talks to the files directly ([PiMcpConfig] is a
 * plain object call). It rides one collapsible panel so the rows above it
 * stay one row each.
 *
 * The UI is plain Swing (no IntelliJ components) on purpose: the IntelliJ
 * component wrappers do not expose Kotlin synthetic properties the same way
 * across every baseline we compile against, and the Settings page only needs
 * a form. Text is read and written through explicit getText()/setText() calls
 * for the same reason — no reliance on synthetic property resolution.
 *
 * The pure helpers ([parseLines], [toAddParams]) carry the field contract:
 * unit tests cover "KEY=VALUE" parsing, flag fallback and the
 * deferred/exposure default without ever constructing a Swing panel.
 */
class PiAgentSettingsMcpSection private constructor() {

    companion object {

        /**
         * Reads "KEY=VALUE" (env) or "KEY:VALUE" (headers) lines into a map.
         * Blank lines are skipped; the first bad line fails the whole parse
         * and says which line it was — silently accepting a typo would
         * produce a server that fails to start with no visible cause.
         */
        fun parseLines(text: String, colon: Boolean = false): Pair<Map<String, String>, String?> {
            val out = linkedMapOf<String, String>()
            for (raw in text.lines()) {
                val line = raw.trim()
                if (line.isEmpty()) continue
                val sep = if (colon) ':' else '='
                val idx = line.indexOf(sep)
                if (idx == line.length - 1 || idx == 0) {
                    return out to "the KEY part must not be blank (bad line: “$line”)"
                }
                if (idx < 0) {
                    return out to "each line must be KEY" + sep + "VALUE (bad line: “$line”)"
                }
                val key = line.substring(0, idx).trim()
                if (key.isEmpty() || key.any { it.isWhitespace() }) {
                    return out to "the KEY part must not be blank or hold whitespace (bad line: “$line”)"
                }
                out[key] = line.substring(idx + 1).trim()
            }
            return out to null
        }

        /**
         * Assembles the add payload from the form's field grammar. A blank
         * command AND a blank url is rejected by the caller before this
         * runs (both filled is a validation error at the button, not here);
         * exposure falls back to [PiMcpConfig.DEFAULT_EXPOSURE] so a newly
         * added server keeps its tools out of every system prompt until the
         * model asks for them.
         */
        fun toAddParams(
            name: String,
            command: String,
            args: String,
            url: String,
            cwd: String,
            description: String,
            env: Map<String, String>,
            headers: Map<String, String>,
            exposure: String,
        ): JsonObject = buildJsonObject {
            put("name", name)
            if (command.isNotBlank()) put("command", command)
            if (url.isNotBlank()) put("url", url)
            if (args.isNotBlank()) {
                put(
                    "args",
                    buildJsonArray {
                        args.trim().split(Regex("\\s+")).forEach { add(JsonPrimitive(it)) }
                    },
                )
            }
            if (cwd.isNotBlank()) put("cwd", cwd)
            if (description.isNotBlank()) put("description", description)
            if (env.isNotEmpty()) put("env", buildJsonObject { env.forEach { (k, v) -> put(k, v) } })
            if (headers.isNotEmpty()) put("headers", buildJsonObject { headers.forEach { (k, v) -> put(k, v) } })
            put("exposure", exposure.ifBlank { PiMcpConfig.DEFAULT_EXPOSURE })
        }

        /**
         * The JetBrains-side MCP server endpoint → add payload. pi 1.7.0
         * connects streamable-HTTP endpoints from a plain `url` entry
         * (probe: entries carrying `type: sse` are skipped silently), so the
         * endpoint the user pastes comes in as a URL server; the name defaults
         * to "jetbrains-mcp" when blank.
         */
        fun jetBrainsParams(name: String, url: String, exposure: String): JsonObject =
            buildJsonObject {
                put("name", name.trim().ifBlank { "jetbrains-mcp" })
                put("url", url.trim())
                put("exposure", exposure.ifBlank { PiMcpConfig.DEFAULT_EXPOSURE })
            }

        /** Composes the MCP block; [projectPath] null means user-level only. */
        fun build(projectPath: String?, agentDir: File): JComponent =
            PiAgentSettingsMcpSection().content(projectPath, agentDir)

        /**
         * The configured servers, each with an on/off switch and a remove
         * button. [onChanged] fires after a write so the caller can re-read
         * the file and swap this panel for a fresh one.
         */
        fun serverList(
            servers: List<PiMcpConfig.Entry>,
            projectPath: String?,
            agentDir: File,
            message: JLabel,
            onChanged: () -> Unit = {},
        ): JPanel {
            val panel = JPanel(GridBagLayout())
            val c = GridBagConstraints()
            c.weightx = 1.0
            c.fill = GridBagConstraints.HORIZONTAL
            c.insets = Insets(2, 0, 2, 0)
            if (servers.isEmpty()) {
                panel.add(JLabel(PiAgentBundle.message("settings.mcp.empty")), c)
                return panel
            }
            for (server in servers) {
                val scope = server.scope
                val rowPanel = JPanel(GridBagLayout()).apply {
                    val rc = GridBagConstraints()
                    rc.insets = Insets(2, 0, 2, 0)
                    rc.gridx = 0
                    add(
                        JLabel(
                            server.name + "  " + PiAgentBundle.message(
                                "settings.mcp.scope." + if (scope == PiMcpConfig.SCOPE_PROJECT) "project" else "user",
                            ),
                        ),
                        rc,
                    )
                    rc.gridx = 1
                    rc.weightx = 1.0
                    rc.fill = GridBagConstraints.HORIZONTAL
                    add(JLabel(if (server.enabled) "" else PiAgentBundle.message("settings.mcp.disabledNote")), rc)
                    val toggle = JCheckBox("", server.enabled)
                    toggle.addActionListener {
                        val outcome = PiMcpConfig.setEnabled(
                            server.name, scope, toggle.isSelected, projectPath, agentDir,
                        )
                        message.text = if (outcome.ok) {
                            outcome.warning ?: PiAgentBundle.message(
                                if (toggle.isSelected) "settings.mcp.enabled" else "settings.mcp.disabled",
                                server.name,
                            )
                        } else {
                            outcome.error ?: PiAgentBundle.message("settings.mcp.stateError")
                        }
                        onChanged()
                    }
                    rc.gridx = 2
                    add(toggle, rc)
                    val remove = JButton(PiAgentBundle.message("settings.mcp.remove")).apply {
                        addActionListener {
                            val result = PiMcpConfig.remove(server.name, scope, projectPath, agentDir)
                            message.text = if (result.ok) {
                                PiAgentBundle.message("settings.mcp.removed", server.name)
                            } else {
                                result.error ?: PiAgentBundle.message("settings.mcp.stateError")
                            }
                            onChanged()
                        }
                    }
                    rc.gridx = 3
                    add(remove, rc)
                }
                panel.add(rowPanel, c)
            }
            return panel
        }

        /**
         * Holds the server list panel and swaps it for a freshly built one.
         *
         * The rows are read from the config file, so a change made through
         * this block (or by the CLI in parallel) has to be re-read to be
         * visible.
         */
        class ListHolder {
            private var container: JPanel? = null
            private var constraints: GridBagConstraints? = null
            private var current: JComponent? = null

            /** Puts the (still empty) holder into the layout. */
            fun install(parent: JPanel, c: GridBagConstraints) {
                container = parent
                constraints = c
            }

            /** Re-reads the servers and swaps the panel in place. */
            fun refresh(projectPath: String?, agentDir: File, message: JLabel) {
                val parent = container ?: return
                val c = constraints ?: return
                val next = serverList(
                    PiMcpConfig.servers(projectPath, agentDir),
                    projectPath,
                    agentDir,
                    message,
                ) { refresh(projectPath, agentDir, message) }
                current?.let { parent.remove(it) }
                parent.add(next, c)
                current = next
                parent.revalidate()
                parent.repaint()
            }
        }
    }

    private fun content(projectPath: String?, agentDir: File): JComponent {
        val nameField = JTextField()
        val commandField = JTextField()
        val argsField = JTextField()
        val urlField = JTextField()
        val cwdField = JTextField()
        val descriptionField = JTextField()
        val envArea = JTextArea(3, 20)
        val headersArea = JTextArea(3, 20)
        // The default follows the JetBrains MCP block: deferred, so a new
        // server's tool declarations do not ride along in every prompt.
        val exposure = JComboBox(arrayOf("deferred", "direct", "hidden"))
        exposure.selectedItem = "deferred"
        val message = JLabel(" ")
        val addButton = JButton(PiAgentBundle.message("settings.mcp.add"))
        // Declared before the button listener so the listener can refresh it.
        val listHolder = ListHolder()

        addButton.addActionListener {
            val outcome = validateAndAdd(
                nameField.getText(),
                commandField.getText(),
                argsField.getText(),
                urlField.getText(),
                cwdField.getText(),
                descriptionField.getText(),
                envArea.getText(),
                headersArea.getText(),
                exposure.selectedItem as? String ?: PiMcpConfig.DEFAULT_EXPOSURE,
                projectPath,
                agentDir,
            )
            message.text = outcome ?: " "
            if (outcome == null) {
                // Clear only on success — an error leaves the form so the user
                // can fix the field that was refused instead of retyping.
                nameField.setText("")
                commandField.setText("")
                argsField.setText("")
                urlField.setText("")
                cwdField.setText("")
                descriptionField.setText("")
                envArea.setText("")
                headersArea.setText("")
                // The list is a snapshot of the file, so it has to be re-read
                // for the server just added to show up.
                listHolder.refresh(projectPath, agentDir, message)
            }
        }

        val form = formPanel(
            listOf(
                PiAgentBundle.message("settings.mcp.name") to nameField,
                PiAgentBundle.message("settings.mcp.command") to commandField,
                PiAgentBundle.message("settings.mcp.args") to argsField,
                PiAgentBundle.message("settings.mcp.url") to urlField,
            ),
            PiAgentBundle.message("settings.mcp.exposure") to exposure,
            listOf(
                PiAgentBundle.message("settings.mcp.cwd") to cwdField,
                PiAgentBundle.message("settings.mcp.description") to descriptionField,
            ),
            listOf(
                PiAgentBundle.message("settings.mcp.env") to envArea,
                PiAgentBundle.message("settings.mcp.headers") to headersArea,
            ),
            addButton,
        )

        // The list is rebuilt from the file after every write: the settings
        // page has no background refresh, so a snapshot taken when the page
        // opened would keep showing the old servers after an add.
        val body = JPanel(GridBagLayout())
        val c = GridBagConstraints()
        c.weightx = 1.0
        c.fill = GridBagConstraints.HORIZONTAL
        c.insets = Insets(4, 0, 4, 0)
        body.add(form, c)
        c.gridy = 1
        listHolder.install(body, c)
        c.gridy = 2
        body.add(message, c)
        listHolder.refresh(projectPath, agentDir, message)
        return body
    }

    /**
     * The add form.
     *
     * The block has to fit the Settings dialog without an internal scroll:
     * the server list AND the "Add server" button must be reachable on the
     * first screen. So only the fields a server needs most (name, command,
     * args, url) sit in the open area, the exposure picker and the button
     * follow, and everything else (cwd, description, env, headers) lives in
     * a collapsed "Advanced" panel that opens on demand.
     */
    private fun formPanel(
        rows: List<Pair<String, JComponent>>,
        exposureRow: Pair<String, JComponent>,
        advancedRows: List<Pair<String, JComponent>>,
        areas: List<Pair<String, JTextArea>>,
        addButton: JButton,
    ): JPanel {
        val panel = JPanel(GridBagLayout())
        val c = GridBagConstraints()
        c.gridx = 0
        c.weightx = 0.0
        c.anchor = GridBagConstraints.LINE_START
        c.fill = GridBagConstraints.NONE
        c.insets = Insets(2, 0, 2, 8)
        var row = 0

        for ((label, field) in rows) {
            c.gridy = row++
            panel.add(JLabel(label), c)
            c.gridx = 1
            c.weightx = 1.0
            c.fill = GridBagConstraints.HORIZONTAL
            panel.add(field, c)
            c.gridx = 0
            c.weightx = 0.0
            c.fill = GridBagConstraints.NONE
        }

        c.gridy = row++
        panel.add(JLabel(exposureRow.first), c)
        c.gridx = 1
        c.weightx = 1.0
        c.fill = GridBagConstraints.HORIZONTAL
        panel.add(exposureRow.second, c)
        c.gridx = 0
        c.weightx = 0.0
        c.fill = GridBagConstraints.NONE

        // The exposure line stays on screen: what the two modes cost is
        // the difference the user is deciding on.
        c.gridy = row++
        c.gridwidth = 2
        panel.add(JLabel(PiAgentBundle.message("settings.mcp.exposureHint")), c)
        c.gridwidth = 1

        // The button stays in the open area: adding a server must not
        // require opening a panel first.
        c.gridy = row++
        c.gridx = 1
        c.weightx = 1.0
        c.fill = GridBagConstraints.HORIZONTAL
        panel.add(addButton, c)
        c.gridx = 0
        c.weightx = 0.0
        c.fill = GridBagConstraints.NONE

        // The advanced fields ride in a collapsed panel of their own, so the
        // block above stays short enough for the whole dialog.
        val advanced = JPanel(GridBagLayout())
        val ac = GridBagConstraints()
        ac.gridx = 0
        ac.weightx = 0.0
        ac.anchor = GridBagConstraints.LINE_START
        ac.fill = GridBagConstraints.NONE
        ac.insets = Insets(2, 0, 2, 8)
        var arow = 0
        for ((label, field) in advancedRows) {
            ac.gridy = arow++
            advanced.add(JLabel(label), ac)
            ac.gridx = 1
            ac.weightx = 1.0
            ac.fill = GridBagConstraints.HORIZONTAL
            advanced.add(field, ac)
            ac.gridx = 0
            ac.weightx = 0.0
            ac.fill = GridBagConstraints.NONE
        }
        for ((label, area) in areas) {
            ac.gridy = arow++
            advanced.add(JLabel(label), ac)
            ac.gridx = 1
            ac.weightx = 1.0
            ac.fill = GridBagConstraints.HORIZONTAL
            val scroll = JScrollPane(area)
            scroll.preferredSize = Dimension(360, 64)
            advanced.add(scroll, ac)
            ac.gridx = 0
            ac.weightx = 0.0
            ac.fill = GridBagConstraints.NONE
        }

        c.gridy = row
        c.gridwidth = 2
        c.weightx = 1.0
        c.fill = GridBagConstraints.HORIZONTAL
        panel.add(
            MutableCollapsiblePanel(
                advanced,
                PiAgentBundle.message("settings.mcp.advanced"),
            ),
            c,
        )
        return panel
    }

    /**
     * The add action as one testable step: parse the advanced maps, run the
     * form's own validation, then write through [PiMcpConfig.addServer].
     * Returns null on success (the caller clears the form), the message
     * string on refusal.
     */
    private fun validateAndAdd(
        name: String,
        command: String,
        args: String,
        url: String,
        cwd: String,
        description: String,
        envText: String,
        headersText: String,
        exposure: String,
        projectPath: String?,
        agentDir: File,
    ): String? {
        val (env, envError) = parseLines(envText)
        if (envError != null) return envError
        val (headers, headersError) = parseLines(headersText, colon = true)
        if (headersError != null) return headersError
        val trimmedName = name.trim()
        if (trimmedName.isEmpty()) return PiAgentBundle.message("settings.mcp.nameRequired")
        val hasCommand = command.isNotBlank()
        val hasUrl = url.isNotBlank()
        return when {
            hasCommand && hasUrl -> PiAgentBundle.message("settings.mcp.commandAndUrl")
            !hasCommand && !hasUrl -> PiAgentBundle.message("settings.mcp.commandOrUrl")
            else -> {
                val outcome = PiMcpConfig.addServer(
                    toAddParams(
                        name = trimmedName,
                        command = command.trim(),
                        args = args,
                        url = url.trim(),
                        cwd = cwd.trim(),
                        description = description.trim(),
                        env = env,
                        headers = headers,
                        exposure = exposure,
                    ),
                    scope = if (projectPath != null) PiMcpConfig.SCOPE_PROJECT else PiMcpConfig.SCOPE_GLOBAL,
                    projectPath = projectPath,
                    agentDir = agentDir,
                )
                when {
                    !outcome.ok -> outcome.error ?: PiAgentBundle.message("settings.mcp.addFailed")
                    outcome.warning != null -> outcome.warning
                    else -> PiAgentBundle.message("settings.mcp.added", trimmedName)
                }
            }
        }
    }
}