package dev.pi.agent.editor

import com.intellij.diff.contents.DiffContent
import com.intellij.diff.contents.DocumentContent
import com.intellij.diff.contents.FileContent
import com.intellij.diff.requests.ContentDiffRequest
import com.intellij.diff.requests.SimpleDiffRequest
import com.intellij.diff.tools.util.DiffDataKeys
import com.intellij.diff.util.LineRange
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.ToolWindowManager
import dev.pi.agent.PiAgentBundle
import dev.pi.agent.bridge.BridgeService

/**
 * "Add to Pi Agent context" in the diff editor.
 *
 * The diff editor is where a change is being looked at, so that is where
 * the intent to talk about it usually starts. This action takes the current
 * change block and hands it to the pi composer as a reference chip (the
 * file path) plus a prompt body carrying the hunk itself.
 *
 * Two things the platform does and does not give us, measured on the
 * 2024.3.1 baseline this plugin compiles against:
 *
 *  - There is no diff extension point for adding UI; the supported way is
 *    an action in `Diff.EditorPopupMenu` (the group the text diff viewer
 *    installs on both sides' editors).
 *  - `DiffDataKeys.CURRENT_CHANGE_RANGE` is the line range of the change
 *    block under the caret, and `CURRENT_CONTENT` is the side it belongs
 *    to. That is exactly the "one hunk" a user means when they say
 *    "add this diff".
 *
 * The prompt body is a fenced diff block, so pi sees the changed lines
 * verbatim; the file path rides along as a chip so pi can read the whole
 * file from disk if it needs more context.
 */
class AddDiffToPi : AnAction() {

    companion object {

        /**
         * The prompt the action hands to pi: a framing sentence naming the
         * file and the line, then the change block verbatim in a fenced
         * diff block. An empty hunk (no change under the caret) still names
         * the file - the chip carries the path either way.
         */
        fun promptFor(path: String, startLine: Int, hunk: String): String {
            if (hunk.isEmpty()) {
                return PiAgentBundle.message("prompt.diffFile", path)
            }
            return PiAgentBundle.message("prompt.diffSelection", "$path:$startLine") +
                "```diff\n$hunk\n```\n"
        }

        /** The platform's line range is 0-based; pi is told line 1 for row 0. */
        fun startLine(range: LineRange): Int = range.start + 1
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val diff = collectDiff(e) ?: return
        val path = diff.path
        val body = diff.hunk

        val text = promptFor(path, diff.startLine, body)

        BridgeService.getInstance(project).pushIdePrompt(
            text,
            listOf(path to false),
        )
        ToolWindowManager.getInstance(project).getToolWindow("Pi Agent")?.activate(null)
    }

    override fun update(e: AnActionEvent) {
        val diff = collectDiff(e)
        e.presentation.isEnabled = e.project != null && diff != null
        if (diff == null) {
            e.presentation.description = PiAgentBundle.message("availability.noDiff")
        }
    }

    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    /**
     * Reads the current change block out of the diff context.
     *
     * Returns null when the action has nothing to offer - no diff, no
     * change block under the caret, or a side whose content is not
     * readable. The editor text is preferred (it is what the user sees),
     * and the document behind the diff content is the fallback.
     */
    private fun collectDiff(e: AnActionEvent): DiffSnapshot? {
        val project = e.project ?: return null
        val range = e.getData(DiffDataKeys.CURRENT_CHANGE_RANGE) ?: return null
        val content = e.getData(DiffDataKeys.CURRENT_CONTENT) ?: return null
        val editor = e.getData(DiffDataKeys.CURRENT_EDITOR)
        val path = filePath(content, project) ?: return null
        val hunk = hunkText(content, editor, range) ?: return null
        return DiffSnapshot(path, startLine(range), hunk)
    }

    /** The project-relative path of the diff side, when it is a file. */
    private fun filePath(content: DiffContent, project: Project): String? {
        val file = (content as? FileContent)?.file ?: return null
        return projectRelativePath(project, file) ?: file.name
    }

    /**
     * The text of the change block. The editor is used when it is the side
     * in view; otherwise the document behind the diff content is read.
     * Both are 0-based line offsets, so the range is clamped to the
     * document's real line count - a stale range must not throw.
     */
    private fun hunkText(content: DiffContent, editor: Editor?, range: LineRange): String? {
        val document = editor?.document ?: (content as? DocumentContent)?.document ?: return null
        val lineCount = document.lineCount
        if (lineCount == 0) return ""
        // The platform's range is inclusive on both ends; getLineEndOffset
        // stops before the line break, so the block comes out as the exact
        // lines of the change.
        val start = range.start.coerceIn(0, lineCount - 1)
        val end = range.end.coerceIn(start, lineCount - 1)
        val text = document.getText(
            com.intellij.openapi.util.TextRange(
                document.getLineStartOffset(start),
                document.getLineEndOffset(end),
            ),
        )
        return text.trimEnd('\r', '\n')
    }

    /** What the action hands over: the file, where the block starts, the block. */
    private data class DiffSnapshot(
        val path: String,
        val startLine: Int,
        val hunk: String,
    )
}