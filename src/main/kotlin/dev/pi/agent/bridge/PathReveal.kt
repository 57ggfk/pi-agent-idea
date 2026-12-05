package dev.pi.agent.bridge

/**
 * spec 20261204-221808 §7.5 / FR-7 / FR-8b：定位与能力判定。
 *
 * 平台动作本身是**异步**的，且 `RevealFileAction.spawn()` 失败时只 `LOG.warn`
 * （plan §1.1 结论 3）——调用方拿不到任何成功/失败信号。因此这里把「能不能做」
 * 与「做了没有」严格分开：
 *
 * - 能力（[capabilities]）在**调用前**同步判定；
 * - 存在性 / 类型在**调用前**同步判定（[PathNormalizer]）；
 * - 平台动作只当作「已发起」，它的返回值**不作为**成功依据。
 */
object PathReveal {

    /**
     * 平台接缝。真实实现是 [IdePlatform]；单测注入假实现，**不真调系统进程**。
     *
     * 两项能力必须分开：Linux 上常见「能开目录、不能选中」
     * （`isSupported()` 与 `isDirectoryOpenSupported()` 不等价）。
     */
    interface Platform {
        fun canRevealFile(): Boolean
        fun canOpenDirectory(): Boolean
        fun fileManagerName(): String
        fun revealFile(path: String)
        fun openDirectory(path: String)
    }

    data class Capabilities(
        val canRevealFile: Boolean,
        val canOpenDirectory: Boolean,
        val fileManagerName: String,
    )

    data class Result(
        val ok: Boolean,
        val absPath: String?,
        val mode: String?,
        val reason: String?,
    )

    fun capabilities(platform: Platform): Capabilities = Capabilities(
        canRevealFile = runCatching { platform.canRevealFile() }.getOrDefault(false),
        canOpenDirectory = runCatching { platform.canOpenDirectory() }.getOrDefault(false),
        fileManagerName = runCatching { platform.fileManagerName() }.getOrDefault(""),
    )

    /**
     * 定位文件（`kind=FILE`，选中）或打开目录（`kind=DIR`）。
     *
     * [normalized] 必须来自 [PathNormalizer.normalize]——存在性与类型以它为准，
     * 这里**不再**自己碰文件系统。
     */
    fun reveal(
        raw: String,
        kind: Kind,
        normalized: Normalized,
        platform: Platform,
        remote: Boolean,
    ): Result {
        // 远程后端：平台动作在容器/远端执行，用户本地看不到 → 显式提示。
        if (remote) return failure("remote")

        val abs = normalized.absPath
            ?: return failure(normalized.reason?.wire ?: "invalid")

        if (normalized.kind == Kind.NONE) {
            return failure(normalized.reason?.wire ?: "not-found", abs)
        }
        // 文本声明的类型与磁盘实际类型不一致 → 不猜。
        if (normalized.kind != kind) return failure("kind-mismatch", abs)

        return when (kind) {
            Kind.FILE -> {
                if (!runCatching { platform.canRevealFile() }.getOrDefault(false)) {
                    return failure("select-unsupported", abs)
                }
                runCatching { platform.revealFile(abs) }
                    .fold(
                        onSuccess = { Result(true, abs, "select", null) },
                        onFailure = { failure("platform-failed", abs) },
                    )
            }
            Kind.DIR -> {
                if (!runCatching { platform.canOpenDirectory() }.getOrDefault(false)) {
                    return failure("open-unsupported", abs)
                }
                runCatching { platform.openDirectory(abs) }
                    .fold(
                        onSuccess = { Result(true, abs, "open", null) },
                        onFailure = { failure("platform-failed", abs) },
                    )
            }
            Kind.NONE -> failure("not-found", abs)
        }
    }

    /**
     * 路径层面的远程判定。
     *
     * 平台**没有**公开的 `project.isRemote`（T0 取证），可用的公开判定是
     * `ProjectUtil.isRemotePath` 的同口径：含 `://` 或 `\\`，但排除 WSL UNC
     * （WSL 路径在本机可见）。真正的 Gateway 容器后端无法从插件侧可靠判定，
     * 由「能力不足显式降级」兜底。
     */
    fun isRemotePath(path: String): Boolean {
        val looksRemote = path.contains("://") || path.contains("\\\\")
        return looksRemote && !isWslUnc(path)
    }

    private fun isWslUnc(path: String): Boolean {
        val lower = path.lowercase()
        return lower.startsWith("\\\\wsl$") ||
            lower.startsWith("\\\\wsl.localhost") ||
            lower.startsWith("\\\\wsl.localhost\\")
    }

    private fun failure(reason: String, absPath: String? = null) =
        Result(false, absPath, null, reason)

    private val Reason.wire: String
        get() = when (this) {
            Reason.EMPTY -> "empty"
            Reason.INVALID -> "invalid"
            Reason.NO_PROJECT_ROOT -> "no-project-root"
            Reason.NOT_FOUND -> "not-found"
        }
}
