package dev.pi.agent.bridge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * spec 20261204-221808 §7.5 / FR-7 / FR-8b：定位与能力判定。
 *
 * 平台调用走**可注入接缝**（[PathReveal.Platform]），单测**不真调系统进程**。
 * 能力两项必须分开：Linux 上常见「能开目录、不能选中」。
 */
class PathRevealTest {

    private class FakePlatform(
        private val canReveal: Boolean = true,
        private val canOpenDir: Boolean = true,
        private val fileManager: String = "Explorer",
    ) : PathReveal.Platform {
        var revealed: String? = null
        var openedDir: String? = null

        override fun canRevealFile(): Boolean = canReveal
        override fun canOpenDirectory(): Boolean = canOpenDir
        override fun fileManagerName(): String = fileManager
        override fun revealFile(path: String) { revealed = path }
        override fun openDirectory(path: String) { openedDir = path }
    }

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

    // ---- 能力 ------------------------------------------------------------

    @Test
    fun `capabilities report the two abilities separately`() {
        val caps = PathReveal.capabilities(FakePlatform(canReveal = false, canOpenDir = true))
        assertFalse(caps.canRevealFile)
        assertTrue(caps.canOpenDirectory)
        assertEquals("Explorer", caps.fileManagerName)
    }

    // ---- 成功路径 --------------------------------------------------------

    @Test
    fun `revealing a file asks the platform to select it`() {
        val p = FakePlatform()
        val r = PathReveal.reveal(
            raw = "src/App.tsx",
            kind = Kind.FILE,
            normalized = norm("src/App.tsx", files = setOf("C:\\proj\\src\\App.tsx")),
            platform = p,
            remote = false,
        )
        assertTrue(r.ok)
        assertEquals("C:\\proj\\src\\App.tsx", p.revealed)
        assertEquals("C:\\proj\\src\\App.tsx", r.absPath)
    }

    @Test
    fun `opening a directory asks the platform to open it`() {
        val p = FakePlatform()
        val r = PathReveal.reveal(
            raw = "src",
            kind = Kind.DIR,
            normalized = norm("src", dirs = setOf("C:\\proj\\src")),
            platform = p,
            remote = false,
        )
        assertTrue(r.ok)
        assertEquals("C:\\proj\\src", p.openedDir)
    }

    // ---- 前置校验：必须同步返回可断言的失败 ------------------------------

    @Test
    fun `normalization failure is reported without touching the platform`() {
        val p = FakePlatform()
        val r = PathReveal.reveal(
            raw = "src/A?p.tsx",
            kind = Kind.FILE,
            normalized = norm("src/A?p.tsx"),
            platform = p,
            remote = false,
        )
        assertFalse(r.ok)
        assertEquals("invalid", r.reason)
        assertEquals(null, p.revealed)
    }

    @Test
    fun `a missing path is refused before the platform is called`() {
        // 平台 API 异步且自己吞异常（plan §1.1 结论 3），所以必须在调用前判存在性。
        val p = FakePlatform()
        val r = PathReveal.reveal(
            raw = "src/Gone.tsx",
            kind = Kind.FILE,
            normalized = norm("src/Gone.tsx"),
            platform = p,
            remote = false,
        )
        assertFalse(r.ok)
        assertEquals("not-found", r.reason)
        assertEquals(null, p.revealed)
    }

    @Test
    fun `unknown project root is reported as such`() {
        val p = FakePlatform()
        val r = PathReveal.reveal(
            raw = "src/App.tsx",
            kind = Kind.FILE,
            normalized = norm("src/App.tsx", root = null),
            platform = p,
            remote = false,
        )
        assertFalse(r.ok)
        assertEquals("no-project-root", r.reason)
    }

    @Test
    fun `a kind mismatch is refused`() {
        // 文本说是文件、探测说是目录（或反过来）→ 不猜，直接失败。
        val p = FakePlatform()
        val r = PathReveal.reveal(
            raw = "src",
            kind = Kind.FILE,
            normalized = norm("src", dirs = setOf("C:\\proj\\src")),
            platform = p,
            remote = false,
        )
        assertFalse(r.ok)
        assertEquals("kind-mismatch", r.reason)
        assertEquals(null, p.revealed)
    }

    @Test
    fun `missing select capability refuses a file reveal`() {
        // Linux 常见：能开目录、不能选中 → 必须显式失败，不能静默降级。
        val p = FakePlatform(canReveal = false, canOpenDir = true)
        val r = PathReveal.reveal(
            raw = "src/App.tsx",
            kind = Kind.FILE,
            normalized = norm("src/App.tsx", files = setOf("C:\\proj\\src\\App.tsx")),
            platform = p,
            remote = false,
        )
        assertFalse(r.ok)
        assertEquals("select-unsupported", r.reason)
        assertEquals(null, p.revealed)
    }

    @Test
    fun `missing open capability refuses a directory open`() {
        val p = FakePlatform(canReveal = true, canOpenDir = false)
        val r = PathReveal.reveal(
            raw = "src",
            kind = Kind.DIR,
            normalized = norm("src", dirs = setOf("C:\\proj\\src")),
            platform = p,
            remote = false,
        )
        assertFalse(r.ok)
        assertEquals("open-unsupported", r.reason)
        assertEquals(null, p.openedDir)
    }

    @Test
    fun `a remote backend is reported instead of pretending to succeed`() {
        // 平台动作在后端执行，用户本地看不到（§7.4 最后一行）。
        val p = FakePlatform()
        val r = PathReveal.reveal(
            raw = "src/App.tsx",
            kind = Kind.FILE,
            normalized = norm("src/App.tsx", files = setOf("C:\\proj\\src\\App.tsx")),
            platform = p,
            remote = true,
        )
        assertFalse(r.ok)
        assertEquals("remote", r.reason)
        assertEquals(null, p.revealed)
    }

    @Test
    fun `a platform failure is surfaced rather than swallowed`() {
        val p = object : PathReveal.Platform {
            override fun canRevealFile() = true
            override fun canOpenDirectory() = true
            override fun fileManagerName() = "Explorer"
            override fun revealFile(path: String) = throw IllegalStateException("boom")
            override fun openDirectory(path: String) = throw IllegalStateException("boom")
        }
        val r = PathReveal.reveal(
            raw = "src/App.tsx",
            kind = Kind.FILE,
            normalized = norm("src/App.tsx", files = setOf("C:\\proj\\src\\App.tsx")),
            platform = p,
            remote = false,
        )
        assertFalse(r.ok)
        assertEquals("platform-failed", r.reason)
    }

    // ---- 远程判定 --------------------------------------------------------

    @Test
    fun `remote paths are detected by scheme or unc`() {
        assertTrue(PathReveal.isRemotePath("ssh://host/proj"))
        assertTrue(PathReveal.isRemotePath("\\\\server\\share"))
        assertFalse(PathReveal.isRemotePath("C:\\proj"))
        assertFalse(PathReveal.isRemotePath("/home/u/proj"))
    }

    @Test
    fun `wsl unc paths are not treated as remote`() {
        // WSL UNC 在本机可见，不算「用户看不到的远程后端」。
        assertFalse(PathReveal.isRemotePath("\\\\wsl$\\Ubuntu\\home\\u"))
    }
}
