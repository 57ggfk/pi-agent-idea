package dev.pi.agent.bridge

import java.awt.Toolkit

/**
 * 系统剪贴板上的文件（`javaFileListFlavor`）。
 *
 * **为什么粘贴也要问 IDE 侧**：浏览器在粘贴时同样只给得出文件名——
 * `webkitGetAsEntry().fullPath` 在 Windows 上只是 `/文件名`，绝对路径只有
 * 进程外看得到（与拖拽通道同一类限制，见 `IdeFileDrop.kt` 的注释）。
 * 用户从资源管理器复制文件时，系统剪贴板上的文件列表带着绝对路径，
 * 于是它能补上这一段：**粘贴一个文件 → 变成指向原文件的引用**。
 *
 * 剪贴板可能被别的进程占着，读失败就当没有文件（前端退回可见提示，
 * 绝不静默丢弃）。
 */
object IdeClipboard {

    /**
     * 剪贴板上的文件绝对路径（读不出来就是空列表）。
     *
     * 只取文件列表 flavour：剪贴板上的文本 flavour 是用户随便复制的文本，
     * 不能当路径用。
     */
    fun filePaths(): List<String> {
        val clipboard = runCatching { Toolkit.getDefaultToolkit().systemClipboard }.getOrNull()
            ?: return emptyList()
        val contents = runCatching { clipboard.getContents(null) }.getOrNull() ?: return emptyList()
        return runCatching { DropPaths.fileListOnly(contents) }.getOrDefault(emptyList())
    }

    /**
     * 剪贴板上的文件与用户粘贴的文件名对上（读剪贴板 + 配对）。
     *
     * 桥接的入口：网页只知道用户粘贴了哪些文件名，绝对路径只有进程外
     * 看得到，于是问 IDE 侧要一次。
     */
    fun matchFiles(names: List<String>): List<Pair<String, String>> =
        match(names, filePaths())

    /**
     * 把剪贴板上的文件与用户粘贴的文件名对上。
     *
     * 同名文件可能有一堆（不同目录各有一个 `notes.txt`），那就不配：
     * 指错文件比不指更糟。纯函数，测试里不需要剪贴板。
     */
    fun match(names: List<String>, clipboardPaths: List<String>): List<Pair<String, String>> {
        val out = ArrayList<Pair<String, String>>()
        for (name in names) {
            val hits = clipboardPaths.filter { fileNameOf(it).equals(name, ignoreCase = true) }
            if (hits.size == 1) out.add(name to hits[0])
        }
        return out
    }

    /** 路径的文件名部分（`C:\a\b.txt` → `b.txt`）。 */
    fun fileNameOf(path: String): String {
        val normalized = path.replace('\\', '/')
        return normalized.substringAfterLast('/')
    }
}