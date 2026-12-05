package dev.pi.agent.bridge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * spec 20261204-221808（原生菜单改造）：CEF 原生菜单的决策层。
 *
 * 断言全部是纯数据：不碰 CEF、不碰 Swing、不碰文件系统。
 */
class LinkMenuTest {

    private fun caps(canReveal: Boolean = true, canOpenDir: Boolean = true) =
        PathReveal.Capabilities(canReveal, canOpenDir, "Explorer")

    private fun norm(
        raw: String,
        root: String? = "C:\\proj",
        os: OsKind = OsKind.WINDOWS,
        files: Set<String> = emptySet(),
        dirs: Set<String> = emptySet(),
    ) = PathNormalizer.normalize(
        raw = raw,
        root = root,
        os = os,
        exists = { files.contains(it) || dirs.contains(it) },
        isDirectory = { dirs.contains(it) },
        home = "/home/u",
    )

    // ---- 文件 ------------------------------------------------------------

    @Test
    fun `a file gets reveal, open in IDE and copy`() {
        val d = LinkMenu.decide(norm("src/App.tsx", files = setOf("C:\\proj\\src\\App.tsx")), caps())
        assertTrue(d.shouldAppend)
        assertNull(d.reason)
        assertEquals(
            listOf(LinkMenu.Item.REVEAL, LinkMenu.Item.OPEN_IN_IDE, LinkMenu.Item.COPY_PATH),
            d.entries.map { it.item },
        )
        assertTrue(d.entries.all { it.enabled })
    }

    // ---- 目录 ------------------------------------------------------------

    @Test
    fun `a directory gets open and copy but never open in IDE`() {
        val d = LinkMenu.decide(norm("src", dirs = setOf("C:\\proj\\src")), caps())
        assertEquals(
            listOf(LinkMenu.Item.OPEN_DIR, LinkMenu.Item.COPY_PATH),
            d.entries.map { it.item },
        )
        assertFalse(d.entries.any { it.item == LinkMenu.Item.OPEN_IN_IDE })
    }

    // ---- 能力不足：保留但置灰（FR-8b）------------------------------------

    @Test
    fun `a missing select capability keeps the item but disables it`() {
        val d = LinkMenu.decide(
            norm("src/App.tsx", files = setOf("C:\\proj\\src\\App.tsx")),
            caps(canReveal = false),
        )
        val reveal = d.entries.first { it.item == LinkMenu.Item.REVEAL }
        assertFalse(reveal.enabled)
        // 其它项不受影响。
        assertTrue(d.entries.first { it.item == LinkMenu.Item.OPEN_IN_IDE }.enabled)
        assertTrue(d.entries.first { it.item == LinkMenu.Item.COPY_PATH }.enabled)
    }

    @Test
    fun `a missing open capability keeps the directory item but disables it`() {
        val d = LinkMenu.decide(norm("src", dirs = setOf("C:\\proj\\src")), caps(canOpenDir = false))
        assertFalse(d.entries.first { it.item == LinkMenu.Item.OPEN_DIR }.enabled)
        assertTrue(d.entries.first { it.item == LinkMenu.Item.COPY_PATH }.enabled)
    }

    @Test
    fun `linux can open a directory but cannot select a file`() {
        // 两项能力不等价：Linux 常见「能开目录、不能选中」。
        val c = caps(canReveal = false, canOpenDir = true)
        val file = LinkMenu.decide(norm("/proj/a.tsx", root = "/proj", os = OsKind.LINUX, files = setOf("/proj/a.tsx")), c)
        assertFalse(file.entries.first { it.item == LinkMenu.Item.REVEAL }.enabled)
        val dir = LinkMenu.decide(norm("/proj/src", root = "/proj", os = OsKind.LINUX, dirs = setOf("/proj/src")), c)
        assertTrue(dir.entries.first { it.item == LinkMenu.Item.OPEN_DIR }.enabled)
    }

    // ---- 判不出来就不出菜单 ----------------------------------------------

    @Test
    fun `a missing path never gets a menu`() {
        val d = LinkMenu.decide(norm("src/Gone.tsx"), caps())
        assertFalse(d.shouldAppend)
        assertEquals("not-found", d.reason)
    }

    @Test
    fun `an unknown project root never gets a menu`() {
        val d = LinkMenu.decide(norm("src/App.tsx", root = null), caps())
        assertFalse(d.shouldAppend)
        assertEquals("no-project-root", d.reason)
    }

    @Test
    fun `an illegal path never gets a menu`() {
        val d = LinkMenu.decide(norm("src/Ap?p.tsx"), caps())
        assertFalse(d.shouldAppend)
        assertEquals("invalid", d.reason)
    }

    // ---- 追加而非清空（F-211）--------------------------------------------

    @Test
    fun `decide never asks to clear the native model`() {
        // 决策层只产出「追加哪些项」，清空 model 是 061 那版的缺陷（F-211）：
        // 会删掉「在新标签打开 / 复制链接地址 / 保存图片」。
        val d = LinkMenu.decide(norm("src/App.tsx", files = setOf("C:\\proj\\src\\App.tsx")), caps())
        assertTrue(d.shouldAppend)
        assertEquals(3, d.entries.size)
    }

    // ---- 命令 id 映射 ----------------------------------------------------

    @Test
    fun `command ids round trip and foreign ids are not ours`() {
        for (item in LinkMenu.Item.entries) {
            assertEquals(item, LinkMenu.Item.of(item.commandId))
        }
        // CEF 原生项的 id 落在用户区间之外，必须原样交还 CEF。
        assertNull(LinkMenu.Item.of(-1))
        assertNull(LinkMenu.Item.of(9999))
    }

    @Test
    fun `every item has a label key`() {
        for (item in LinkMenu.Item.entries) {
            assertTrue(LinkMenu.labelKey(item).startsWith("linkMenu."))
        }
    }

    // ---- `pi-path:` 绝不可导航 -------------------------------------------
    //
    // 这个 scheme 只为把路径带进 `CefContextMenuParams.linkUrl` 而存在。两条
    // 通道都必须拦：`onBeforeBrowse`（左键 / 回车）与 `onBeforePopup`
    // （中键 / Ctrl+点击 / `target=_blank`）。漏掉 popup 那条，用户中键点一下
    // 文件链接就会把 `pi-path:…` 交给系统浏览器。

    @Test
    fun `the pi-path scheme is recognised and nothing else is`() {
        assertTrue(LinkMenu.isPiPathUrl("pi-path:src%2FApp.tsx"))
        assertTrue(LinkMenu.isPiPathUrl("pi-path:"))
        assertFalse(LinkMenu.isPiPathUrl("https://example.com/a"))
        assertFalse(LinkMenu.isPiPathUrl("http://127.0.0.1:1234/index.html"))
        assertFalse(LinkMenu.isPiPathUrl("file:///C:/x"))
        assertFalse(LinkMenu.isPiPathUrl(""))
        assertFalse(LinkMenu.isPiPathUrl(null))
        // 前缀必须完整：不能把 `pi-pathx:` 之类误判成我们的。
        assertFalse(LinkMenu.isPiPathUrl("pi-pathx:src"))
    }

    @Test
    fun `a pi-path url decodes back to the original path`() {
        assertEquals("src/App.tsx", LinkMenu.decodePiPath("pi-path:src%2FApp.tsx"))
        assertEquals("C:\\src\\App.tsx", LinkMenu.decodePiPath("pi-path:C%3A%5Csrc%5CApp.tsx"))
        assertEquals("带 空格/中文.txt", LinkMenu.decodePiPath("pi-path:%E5%B8%A6%20%E7%A9%BA%E6%A0%BC%2F%E4%B8%AD%E6%96%87.txt"))
        // 前端用 `encodeURIComponent`：`&` `?` `#` 都被编码，解码后必须原样回来。
        assertEquals("a&b?c#d.txt", LinkMenu.decodePiPath("pi-path:a%26b%3Fc%23d.txt"))
        assertEquals("a+b.txt", LinkMenu.decodePiPath("pi-path:a%2Bb.txt"))
    }

    @Test
    fun `a foreign or broken url decodes to null`() {
        assertNull(LinkMenu.decodePiPath("https://example.com/a"))
        assertNull(LinkMenu.decodePiPath("pi-path:"))
        assertNull(LinkMenu.decodePiPath("pi-path:%E0%A4%A"))
        assertNull(LinkMenu.decodePiPath(null))
    }
}
