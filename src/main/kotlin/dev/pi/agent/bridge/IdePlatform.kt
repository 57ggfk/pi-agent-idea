package dev.pi.agent.bridge

import com.intellij.ide.actions.RevealFileAction
import com.intellij.openapi.util.SystemInfo
import java.nio.file.Path

/**
 * spec 20261204-221808 §7.5：[PathReveal.Platform] 的真实实现。
 *
 * 平台已有正解 `RevealFileAction`，本类只做**能力查询 + 转发**，不自拼进程命令
 * （`explorer /select,` 的引号、`open -R`、`xdg-open` 的差异平台都处理完了）。
 *
 * **233 约束（T0b 取证）**：`RevealFileAction.isDirectoryOpenSupported()` 在
 * 2023.3 **不存在**（2024.3 才有），而 `sinceBuild=233`——所以这里**不能**调它，
 * 改用 `SystemInfo.isWindows || isMac || hasXdgOpen()` 自行判定（233 的
 * `SystemInfo` 有 `hasXdgOpen()`）。
 */
object IdePlatform : PathReveal.Platform {

    override fun canRevealFile(): Boolean = RevealFileAction.isSupported()

    override fun canOpenDirectory(): Boolean =
        SystemInfo.isWindows || SystemInfo.isMac || SystemInfo.hasXdgOpen()

    override fun fileManagerName(): String = RevealFileAction.getFileManagerName()

    override fun revealFile(path: String) {
        RevealFileAction.openFile(Path.of(path))
    }

    override fun openDirectory(path: String) {
        RevealFileAction.openDirectory(Path.of(path))
    }
}
