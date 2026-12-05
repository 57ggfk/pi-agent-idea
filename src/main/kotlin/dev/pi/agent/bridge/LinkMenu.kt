package dev.pi.agent.bridge

import java.net.URLDecoder

/**
 * spec 20261204-221808（原生菜单改造）：CEF 原生右键菜单的**决策层**。
 *
 * 这里只有纯逻辑，不碰 CEF、不碰 Swing、不碰文件系统——所以能在单测里跑完
 * 「文件 / 目录 / 能力不足 / 路径不存在」全部分支。真正的 `CefMenuModel` 追加
 * 与命令分发在 `PiAgentPanel` 的 `contextMenuHandler` 里。
 *
 * 参照 `feat/in-app-browser` 的 `PiBrowserHandlers.appendLinkItems`（F-211）：
 * **追加而非清空**——清空 model 会删掉「在新标签打开 / 复制链接地址 / 保存图片」。
 * 这里同样只决定「要不要追加、追哪些项」，从不要求清空。
 */
object LinkMenu {

    /**
     * 链接 `href` 用的自定义 scheme：只为把路径带进 `CefContextMenuParams.linkUrl`
     * （`<span data-path>` 没有 href，CEF 拿不到路径）。
     *
     * 它**不是**可导航的地址：两条通道都必须拦——`onBeforeBrowse`（左键 / 回车）
     * 与 `onBeforePopup`（中键 / Ctrl+点击 / `target=_blank`）。漏掉 popup 那条，
     * 用户中键点一下文件链接就会把 `pi-path:…` 交给系统浏览器。
     */
    const val PI_PATH_SCHEME = "pi-path:"

    /** 这个 URL 是不是我们的 `pi-path:` scheme（前端 `piPathHref` 的逆判定）。 */
    fun isPiPathUrl(url: String?): Boolean = url?.startsWith(PI_PATH_SCHEME) == true

    /**
     * `pi-path:<encoded>` → 原始路径文本；不是这个 scheme、编码坏了或解码为空
     * 都返回 `null`（调用方据此「什么都不追加」）。
     *
     * 前端用 `encodeURIComponent`，这里用 `URLDecoder`：两者对 `&` `?` `#` `+`
     * 的处理一致（`+` 在 `encodeURIComponent` 里是 `%2B`，解码后原样回来）。
     */
    fun decodePiPath(linkUrl: String?): String? {
        if (!isPiPathUrl(linkUrl)) return null
        val encoded = linkUrl!!.removePrefix(PI_PATH_SCHEME)
        val decoded = runCatching { URLDecoder.decode(encoded, Charsets.UTF_8) }.getOrNull() ?: return null
        return decoded.takeIf { it.isNotBlank() }
    }

    /** 菜单项 id：必须落在 CEF 的用户区间（`MENU_ID_USER_FIRST` 起）。 */
    enum class Item(val commandId: Int) {
        REVEAL(0),
        OPEN_DIR(1),
        OPEN_IN_IDE(2),
        COPY_PATH(3),
        ;

        companion object {
            fun of(commandId: Int): Item? = entries.firstOrNull { it.commandId == commandId }
        }
    }

    /**
     * 一条待追加的菜单项。
     *
     * [enabled] 为 false 时仍然**要追加**（FR-8b：能力不足必须显式降级，
     * 绝不「点了没反应」），由调用方用 `CefMenuModel.setEnabled` 置灰。
     */
    data class Entry(
        val item: Item,
        val label: String,
        val enabled: Boolean,
    )

    /**
     * 路径不可用时的结论：不出菜单（FR-11 不拦截 / §7.4 判不出来就不出）。
     */
    data class Decision(
        val entries: List<Entry>,
        val reason: String?,
    ) {
        val shouldAppend: Boolean get() = entries.isNotEmpty()
    }

    /** 语言无关的键；IDE 侧文案由 `PiAgentBundle` 提供。 */
    fun labelKey(item: Item): String = when (item) {
        Item.REVEAL -> "linkMenu.reveal"
        Item.OPEN_DIR -> "linkMenu.openDir"
        Item.OPEN_IN_IDE -> "linkMenu.openInIde"
        Item.COPY_PATH -> "linkMenu.copyPath"
    }

    /**
     * 按归一化结果与平台能力决定菜单项。
     *
     * 口径（与前端自绘版一致，不因换原生菜单而改变语义）：
     * - `kind=NONE`（不存在 / 不合法 / 项目根未知）→ **不出菜单**；
     * - 目录**没有**「在 IDE 中打开」（目录不能在编辑器打开，Q3）；
     * - 文件有「在文件管理器中显示」+「在 IDE 中打开」+「复制路径」；
     * - 能力不足的项**保留但置灰**（FR-8b）。
     */
    fun decide(normalized: Normalized, caps: PathReveal.Capabilities): Decision {
        if (normalized.kind == Kind.NONE) {
            return Decision(emptyList(), normalized.reason?.wire ?: "not-found")
        }
        val entries = when (normalized.kind) {
            Kind.DIR -> listOf(
                Entry(Item.OPEN_DIR, labelKey(Item.OPEN_DIR), caps.canOpenDirectory),
                Entry(Item.COPY_PATH, labelKey(Item.COPY_PATH), true),
            )
            else -> listOf(
                Entry(Item.REVEAL, labelKey(Item.REVEAL), caps.canRevealFile),
                Entry(Item.OPEN_IN_IDE, labelKey(Item.OPEN_IN_IDE), true),
                Entry(Item.COPY_PATH, labelKey(Item.COPY_PATH), true),
            )
        }
        return Decision(entries, null)
    }

    private val Reason.wire: String
        get() = when (this) {
            Reason.EMPTY -> "empty"
            Reason.INVALID -> "invalid"
            Reason.NO_PROJECT_ROOT -> "no-project-root"
            Reason.NOT_FOUND -> "not-found"
        }
}
