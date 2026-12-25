package dev.pi.agent.editor

import com.intellij.codeInsight.daemon.impl.DaemonCodeAnalyzerEx
import com.intellij.codeInsight.daemon.impl.HighlightInfo
import com.intellij.lang.annotation.HighlightSeverity
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.actionSystem.PlatformCoreDataKeys
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.analysis.problemsView.toolWindow.ProblemNode
import com.intellij.terminal.JBTerminalWidget
import dev.pi.agent.bridge.BridgeService
import dev.pi.agent.bridge.ContextBlocks

/**
 * Context collection actions for Issue #40 (specs/20261226-021734-context-collection).
 *
 * [AddTerminalToPi] — terminal / run-console popup menu + terminal tab menu;
 * selection wins, otherwise the last 200 lines.
 * [AddProblemsToPi] — Problems tool-window tree popup + editor popup;
 * selected problems win, otherwise the current file's highlights (never a
 * project scan).
 *
 * Both push a `kind:"context"` ide event and never touch `pendingPrompt`, so
 * the composer draft is preserved and nothing is auto-sent.
 */
internal object PiContextActions {

    /** Terminal / run-console source label, best-effort (tab title → file → generic). */
    fun terminalSource(e: AnActionEvent, editor: Editor?, widget: JBTerminalWidget?): String {
        widget?.let { runCatching { it.terminalTitle?.buildTitle() }.getOrNull()?.takeIf { it.isNotBlank() } }?.let { return it }
        val docFile = editor?.let { runCatching { FileDocumentManager.getInstance().getFile(it.document) }.getOrNull() }
        return docFile?.name?.takeIf { it.isNotBlank() } ?: "Run Console"
    }

    /** Current-file source label for Problems (project-relative when possible). */
    fun fileSource(project: Project, vf: VirtualFile?): String =
        vf?.let { editorRelative(project, it) } ?: (vf?.name ?: "Problems")

    private fun editorRelative(project: Project, vf: VirtualFile): String? {
        val base = project.basePath ?: return null
        val path = vf.toNioPath() ?: return null
        return runCatching { java.nio.file.Path.of(base).relativize(path).toString().replace('\\', '/') }.getOrNull()
    }

    fun activateToolWindow(project: Project) {
        ToolWindowManager.getInstance(project).getToolWindow("Pi Agent")?.activate(null)
    }
}

/**
 * Adds the terminal / run-console selection (or last 200 lines) to pi as a
 * context block. Registered on ConsoleView.PopupMenu (run/debug console) and
 * Terminal.OutputContextMenu / Terminal.ReworkedTerminalContextMenu (terminal
 * right-click). The terminal tab menu is the generic ToolWindowContextMenu, so
 * it is deliberately not used: it would leak the entry into every tool window.
 */
class AddTerminalToPi : AnAction() {

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return
        val widget = e.getData(JBTerminalWidget.TERMINAL_DATA_KEY)
        val selected = widget?.let { runCatching { e.getData(JBTerminalWidget.SELECTED_TEXT_DATA_KEY) as? String }.getOrNull() }?.takeIf { it.isNotBlank() }
        val fullText = widget?.let { runCatching { it.text }.getOrNull() } ?: runCatching { editor.document.text }.getOrNull() ?: ""
        val source = PiContextActions.terminalSource(e, editor, widget)
        val block = ContextBlocks.terminal(selected, fullText, source)
        BridgeService.getInstance(project).pushIdeContext(listOf(block))
        PiContextActions.activateToolWindow(project)
    }

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project != null && e.getData(CommonDataKeys.EDITOR) != null
    }

    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.EDT
}

/**
 * Adds the current file's diagnostics (or the selected Problems node) to pi as
 * a context block. Registered on ProblemsView.ToolWindow.TreePopup and
 * EditorPopupMenu. Never scans the whole project.
 */
class AddProblemsToPi : AnAction() {

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR)
        val entries = selectedProblemEntries(e) ?: currentFileProblems(project, editor)
        if (entries.isEmpty()) return
        val source = PiContextActions.fileSource(project, editor?.let { FileDocumentManager.getInstance().getFile(it.document) })
        val block = ContextBlocks.problems(entries, source) ?: return
        BridgeService.getInstance(project).pushIdeContext(listOf(block))
        PiContextActions.activateToolWindow(project)
    }

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project != null
    }

    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.EDT
}

/** Problems selected in the tool-window tree, or null when none is selected. */
private fun selectedProblemEntries(e: AnActionEvent): List<ContextBlocks.ProblemEntry>? = runCatching {
    val node = e.getData(PlatformCoreDataKeys.SELECTED_ITEM) as? ProblemNode ?: return null
    val problem = node.problem ?: return null
    val path = node.file?.name ?: "unknown"
    val line = node.line
    val column = node.column
    val severity = severityName(node.severity)
    val message = problem.description?.takeIf { it.isNotBlank() } ?: problem.text
    // The Problems tree node does not expose an inspection id through the
    // public API; the editor-current-file path resolves it from HighlightInfo.
    val id = ""
    listOf(ContextBlocks.ProblemEntry(severity, message, path, line, column, id))
}.getOrNull()

/** The current file's HighlightInfos (never a project scan). */
private fun currentFileProblems(project: Project, editor: Editor?): List<ContextBlocks.ProblemEntry> {
    val doc = editor?.document ?: return emptyList()
    val vf = FileDocumentManager.getInstance().getFile(doc) ?: return emptyList()
    val out = mutableListOf<ContextBlocks.ProblemEntry>()
    val analyzer = DaemonCodeAnalyzerEx.getInstanceEx(project)
    DaemonCodeAnalyzerEx.processHighlights(
        doc,
        project,
        HighlightSeverity.INFORMATION,
        0,
        doc.textLength,
    ) { info: HighlightInfo ->
        out += highlightInfoToEntry(info, doc, vf)
        true
    }
    return out
}

private fun highlightInfoToEntry(info: HighlightInfo, doc: Document, vf: VirtualFile): ContextBlocks.ProblemEntry {
    val severity = info.severity?.name ?: "INFO"
    val message = info.description ?: info.getText() ?: ""
    val line = doc.getLineNumber(info.startOffset) + 1
    val column = info.startOffset - doc.getLineStartOffset(line - 1) + 1
    val id = info.inspectionToolId ?: ""
    return ContextBlocks.ProblemEntry(severity, message, vf.name, line, column, id)
}

private fun severityName(severity: Int?): String = when (severity) {
    100 -> "ERROR"
    200 -> "WARNING"
    300 -> "WEAK WARNING"
    400 -> "INFO"
    else -> "HINT"
}
