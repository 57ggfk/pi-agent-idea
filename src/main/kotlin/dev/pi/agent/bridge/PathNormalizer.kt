package dev.pi.agent.bridge

/**
 * 运行中的操作系统类别——决定分隔符语义与 bash 虚拟路径映射。
 */
enum class OsKind { WINDOWS, MAC, LINUX }

/** 归一化后的路径类型。 */
enum class Kind { FILE, DIR, NONE }

/** 归一化失败或「不存在」的原因。 */
enum class Reason {
    EMPTY,
    INVALID,
    NO_PROJECT_ROOT,
    NOT_FOUND,
}

/**
 * spec 20261204-221808 §7.2 / §7.3 的归一化结果。
 *
 * [absPath] 是**字符串**而不是 `java.nio.file.Path`：Path 的分隔符与盘符语义由
 * 宿主 JVM 决定，注入 [OsKind] 控制不了它——在 Windows 宿主上 `Path.of("/proj/a")`
 * 会变成 `\proj\a`，三平台分支就无法在同一台机器上单测。调用方（BridgeService）
 * 需要 Path 时自行 `Path.of(absPath)` 并 `runCatching`。
 *
 * [absPath] 在「能构造出路径但磁盘上不存在」时**仍然有值**（`kind=NONE`），
 * 调用方据此区分「路径不合法」与「路径合法但不存在」。
 */
data class Normalized(
    val absPath: String?,
    val kind: Kind,
    val reason: Reason?,
)

/**
 * 路径归一化（spec §7.2）。
 *
 * 纯函数：[os]、[exists]、[isDirectory]、[home] 全部由调用方注入，因此 Windows /
 * macOS / Linux 三种分支与 bash 虚拟路径映射都能在单测里跑完，不依赖真实文件系统
 * 也不依赖宿主 OS。
 *
 * 顺序固定且前一步失败即停：剥行号后缀 → 剥尾分隔符 → bash 虚拟路径（仅 Windows）→
 * 分隔符统一（按 OS）→ `~` 展开 → 相对/绝对 → 字符校验 → 存在性与类型。
 */
object PathNormalizer {

    private val LINE_SUFFIX_RE = Regex(":\\d{1,6}(?::\\d{1,6})?$")
    private val WINDOWS_DRIVE_RE = Regex("^[A-Za-z]:")
    private val WINDOWS_ILLEGAL = charArrayOf('<', '>', '"', '|', '?', '*')

    fun homeFor(os: OsKind): String =
        System.getProperty("user.home") ?: if (os == OsKind.WINDOWS) "C:\\" else "/"

    /**
     * @param raw 链接文本（已由前端判定为文件系统路径）。
     * @param root 项目根；为 null 时相对路径**无法**解析（不退化到 cwd / home，§7.2 第 5 条）。
     */
    fun normalize(
        raw: String,
        root: String?,
        os: OsKind,
        exists: (String) -> Boolean,
        isDirectory: (String) -> Boolean,
        home: String = homeFor(os),
    ): Normalized {
        if (raw.isEmpty()) return Normalized(null, Kind.NONE, Reason.EMPTY)
        if (raw.indexOf('\u0000') >= 0) return Normalized(null, Kind.NONE, Reason.INVALID)

        // 行号后缀（§7.2 第 1 条）：剥掉后的路径存在就用剥掉的；只有「剥掉不存在、
        // 原样存在」才保留原样（保护 Linux 上合法的 `a:42` 文件名）。盘符 `C:` 在
        // 开头，正则只匹配结尾，不会被误剥。
        val stripped = LINE_SUFFIX_RE.replace(raw, "")
        if (stripped != raw && isUsableAfterStrip(stripped, os)) {
            val a = normalizeCandidate(stripped, root, os, exists, isDirectory, home)
            if (a.kind != Kind.NONE) return a
            val b = normalizeCandidate(raw, root, os, exists, isDirectory, home)
            if (b.kind != Kind.NONE) return b
            // 都不存在：按 IDE 语境的压倒性语义采用剥掉后的结果。
            return a
        }
        return normalizeCandidate(raw, root, os, exists, isDirectory, home)
    }

    /** 剥完不能变成空串或只剩一个盘符（`C:`）——那说明剥错了。 */
    private fun isUsableAfterStrip(stripped: String, os: OsKind): Boolean {
        if (stripped.isEmpty()) return false
        if (os == OsKind.WINDOWS && WINDOWS_DRIVE_RE.matches(stripped)) return false
        return true
    }

    private fun normalizeCandidate(
        raw: String,
        root: String?,
        os: OsKind,
        exists: (String) -> Boolean,
        isDirectory: (String) -> Boolean,
        home: String,
    ): Normalized {
        val text = stripTrailingSeparators(raw, os)
        if (text.isEmpty()) return Normalized(null, Kind.NONE, Reason.EMPTY)

        // bash 虚拟路径必须在这个位置判定：它只认**正斜杠**原文（`/c/...`），
        // 一旦先做分隔符统一就与「反斜杠形式」无法区分，而后者按 §7.2 第 6 条
        // **不得**映射。
        if (os == OsKind.WINDOWS && text.startsWith("/")) {
            val mapped = virtualMapping(text)
            if (mapped != null) {
                // 字面解释要先把分隔符统一（`/c/Users/x` → `\c\Users\x`），
                // 否则回退结果会混着正斜杠。
                val literal = resolveAbsolute(unifySeparators(text, os), root, os, home)
                    ?: return Normalized(null, Kind.NONE, Reason.NO_PROJECT_ROOT)
                return when {
                    runCatching { exists(mapped) }.getOrDefault(false) -> probe(mapped, exists, isDirectory)
                    runCatching { exists(literal) }.getOrDefault(false) -> probe(literal, exists, isDirectory)
                    // 两种解释都不存在 → 保持原样，交给存在性判定。
                    else -> probe(literal, exists, isDirectory)
                }
            }
        }

        val unified = unifySeparators(text, os)
        if (!isLegal(unified, os)) return Normalized(null, Kind.NONE, Reason.INVALID)

        val abs = resolveAbsolute(unified, root, os, home)
            ?: return Normalized(null, Kind.NONE, Reason.NO_PROJECT_ROOT)
        return probe(abs, exists, isDirectory)
    }

    // ---- 各步骤 ---------------------------------------------------------

    /** 剥尾分隔符，但保留根路径本身（`/`、`C:\`、`\\`）。 */
    private fun stripTrailingSeparators(raw: String, os: OsKind): String {
        val seps = if (os == OsKind.WINDOWS) charArrayOf('\\', '/') else charArrayOf('/')
        var end = raw.length
        while (end > 0 && raw[end - 1] in seps) end--
        if (end == 0) return raw // 全是分隔符 → 本身就是根
        val kept = raw.substring(0, end)
        // `C:` 剥完要补回分隔符，否则它不再是根。
        if (os == OsKind.WINDOWS && WINDOWS_DRIVE_RE.matches(kept)) return "$kept\\"
        // `\\server` 剥成 `\\server` 没问题；`\\` 已在上面返回。
        return kept
    }

    /**
     * 分隔符统一：Windows 上 `\` 与 `/` **都**是分隔符；macOS / Linux 上 `\` 是
     * **合法文件名字符**，绝不能替换（否则 `a\b.txt` 会被打碎）。
     */
    private fun unifySeparators(path: String, os: OsKind): String =
        if (os == OsKind.WINDOWS) path.replace('/', '\\') else path

    /**
     * 解析成绝对路径字符串。
     *
     * - 绝对路径原样（Windows 的盘符 / UNC；unix 的前导 `/`）。
     * - Windows 上前导 `\` 或 `/` 的路径是**盘符相对**的，借项目根的盘符补全；
     *   项目根未知时无法确定盘符 → 失败（不猜）。
     * - 相对路径以项目根为基准；项目根未知 → 失败（§7.2 第 5 条：不退化到 cwd / home）。
     *
     * **root 与 home 也要按 OS 统一分隔符**：`project.basePath` 在 Windows 上返回
     * 正斜杠（IntelliJ VFS 口径），`user.home` 也可能是正斜杠。若不统一，拼接结果
     * 会是 `C:/proj\untitled\a.txt` 这种混搭——磁盘上能打开，但复制出来的路径不可用。
     * 非 Windows 上 `\` 是合法文件名字符，[unifySeparators] 不会动它。
     */
    private fun resolveAbsolute(path: String, root: String?, os: OsKind, home: String): String? {
        val expanded = expandTilde(path, os, unifySeparators(home, os))
        val base = root?.let { unifySeparators(it, os) }
        if (isAbsolute(expanded, os)) {
            if (os != OsKind.WINDOWS) return collapse(expanded, os)
            // 盘符 / UNC：原样。
            if (WINDOWS_DRIVE_RE.containsMatchIn(expanded) || expanded.startsWith("\\\\")) {
                return collapse(expanded, os)
            }
            // 盘符相对（前导 `\`）：借项目根的盘符。
            val drive = base?.let { WINDOWS_DRIVE_RE.find(it)?.value } ?: return null
            return collapse(drive + expanded, os)
        }
        if (base == null) return null
        val sep = if (os == OsKind.WINDOWS) "\\" else "/"
        return collapse(base.trimEnd('\\', '/') + sep + expanded, os)
    }

    private fun isAbsolute(path: String, os: OsKind): Boolean = when (os) {
        OsKind.WINDOWS -> WINDOWS_DRIVE_RE.containsMatchIn(path) ||
            path.startsWith("\\\\") ||
            path.startsWith("\\") ||
            path.startsWith("/")
        OsKind.MAC, OsKind.LINUX -> path.startsWith("/")
    }

    /** `~` / `~\` 展开；环境变量（`$HOME` / `%USERPROFILE%`）一律不展开（§6.1）。 */
    private fun expandTilde(path: String, os: OsKind, home: String): String {
        if (path != "~" && !path.startsWith("~/") && !path.startsWith("~\\")) return path
        val rest = path.drop(1).trimStart('/', '\\')
        if (rest.isEmpty()) return home
        val sep = if (os == OsKind.WINDOWS) "\\" else "/"
        return home.trimEnd('\\', '/') + sep + rest
    }

    /**
     * bash 虚拟正斜杠路径 → Windows 盘符路径（**仅 Windows**，§7.2 第 6 条）。
     *
     * 只认正斜杠原文：`/c/...`、`/cygdrive/c/...`、`/mnt/c/...`。单字符段后面必须
     * 是分隔符，因此 `/cat/x`、`/cc/x` 都**不**映射。返回 null 表示「不是虚拟路径」。
     */
    private fun virtualMapping(text: String): String? {
        val segments = text.split('/').filter { it.isNotEmpty() }
        if (segments.isEmpty()) return null
        val (drive, rest) = when {
            segments[0].length == 1 && segments[0][0].isLetter() ->
                segments[0].uppercase() to segments.drop(1)
            (segments[0] == "cygdrive" || segments[0] == "mnt") &&
                segments.size >= 2 && segments[1].length == 1 && segments[1][0].isLetter() ->
                segments[1].uppercase() to segments.drop(2)
            else -> return null
        }
        return drive + ":\\" + rest.joinToString("\\")
    }

    /** 折叠重复分隔符与 `.` 段；`..` 保留，由存在性判定决定。 */
    private fun collapse(path: String, os: OsKind): String {
        val sep = if (os == OsKind.WINDOWS) '\\' else '/'
        // Windows 上 `/` 与 `\` 都是分隔符：先统一，折叠才不会漏掉正斜杠段，
        // 也绝不可能把混搭原样漏到结果里。非 Windows 上 `\` 是合法文件名字符，不动。
        val text = if (os == OsKind.WINDOWS) path.replace('/', '\\') else path
        // 裸盘符根（`C:` / `C:\` / `C:/`）必须保留分隔符，否则它不再表示根目录。
        if (os == OsKind.WINDOWS && Regex("^[A-Za-z]:[\\\\/]?$").matches(text)) {
            return text.substring(0, 2) + "\\"
        }
        val uncPrefix = if (os == OsKind.WINDOWS && text.startsWith("\\\\")) "\\\\" else ""
        val body = if (uncPrefix.isNotEmpty()) text.substring(2) else text
        // 只按**当前 OS 的分隔符**切分：非 Windows 上 `\` 是合法文件名字符，
        // 绝不能当分隔符（否则 `a\b.txt` 会被打碎成两段）。
        val parts = body.split(sep).filter { it.isNotEmpty() && it != "." }
        val joined = parts.joinToString(sep.toString())
        return when {
            uncPrefix.isNotEmpty() -> uncPrefix + joined
            // 保留前导分隔符（unix 根 / Windows 盘符相对）。
            text.startsWith(sep) -> sep + joined
            else -> joined
        }
    }

    /** 字符校验：Windows 上 `< > " | ? *` 与冒号（盘符除外）非法；控制字符一律非法。 */
    private fun isLegal(path: String, os: OsKind): Boolean {
        if (path.any { it.code < 0x20 }) return false
        if (os != OsKind.WINDOWS) return true
        if (path.any { it in WINDOWS_ILLEGAL }) return false
        val colonCount = path.count { it == ':' }
        if (colonCount == 0) return true
        // 只允许开头那一个盘符冒号。
        return colonCount == 1 && WINDOWS_DRIVE_RE.containsMatchIn(path)
    }

    /** 存在性与类型（§7.3）：探测失败一律按「不存在」处理，不猜。 */
    private fun probe(
        absPath: String,
        exists: (String) -> Boolean,
        isDirectory: (String) -> Boolean,
    ): Normalized {
        val present = runCatching { exists(absPath) }.getOrDefault(false)
        if (!present) return Normalized(absPath, Kind.NONE, Reason.NOT_FOUND)
        val dir = runCatching { isDirectory(absPath) }.getOrDefault(false)
        return Normalized(absPath, if (dir) Kind.DIR else Kind.FILE, null)
    }
}
