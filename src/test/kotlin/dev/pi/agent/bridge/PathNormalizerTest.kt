package dev.pi.agent.bridge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * spec 20261204-221808 §7.2 / §7.6：路径归一化的全部口径。
 *
 * `os` / `exists` / `isDirectory` / `home` 都是**注入参数**，所以 Windows / macOS /
 * Linux 三种分支与 bash 虚拟路径映射都能在这一个测试里跑完——不碰真实文件系统，
 * 也不依赖宿主 OS（断言全部是字符串）。
 */
class PathNormalizerTest {

    /** 假文件系统：`files` 里有的算文件，`dirs` 里有的算目录。 */
    private class FakeFs(
        private val files: Set<String> = emptySet(),
        private val dirs: Set<String> = emptySet(),
    ) {
        fun exists(p: String): Boolean = files.contains(p) || dirs.contains(p)
        fun isDirectory(p: String): Boolean = dirs.contains(p)
    }

    private fun norm(
        raw: String,
        root: String? = "C:\\proj",
        os: OsKind = OsKind.WINDOWS,
        fs: FakeFs = FakeFs(),
        home: String = "/home/u",
    ) = PathNormalizer.normalize(
        raw = raw,
        root = root,
        os = os,
        exists = fs::exists,
        isDirectory = fs::isDirectory,
        home = home,
    )

    // ---- 行号后缀 -------------------------------------------------------

    @Test
    fun `trailing line suffix is stripped`() {
        val fs = FakeFs(files = setOf("C:\\proj\\src\\App.tsx"))
        assertEquals("C:\\proj\\src\\App.tsx", norm("src/App.tsx:42", fs = fs).absPath)
        assertEquals("C:\\proj\\src\\App.tsx", norm("src/App.tsx:42:7", fs = fs).absPath)
    }

    @Test
    fun `drive letter colon is never stripped`() {
        val fs = FakeFs(files = setOf("C:\\src\\App.tsx"))
        assertEquals("C:\\src\\App.tsx", norm("C:\\src\\App.tsx", fs = fs).absPath)
    }

    @Test
    fun `a file whose name really ends with colon-digits survives when stripping loses it`() {
        // Linux 允许文件名含冒号：`a:42` 是合法文件名。剥掉后不存在、不剥存在 → 不剥。
        val fs = FakeFs(files = setOf("/proj/a:42"))
        val r = norm("/proj/a:42", root = "/proj", os = OsKind.LINUX, fs = fs)
        assertEquals("/proj/a:42", r.absPath)
        assertEquals(Kind.FILE, r.kind)
    }

    @Test
    fun `line suffix wins when the stripped path exists`() {
        val fs = FakeFs(files = setOf("/proj/a", "/proj/a:42"))
        val r = norm("/proj/a:42", root = "/proj", os = OsKind.LINUX, fs = fs)
        assertEquals("/proj/a", r.absPath)
    }

    @Test
    fun `when neither exists the line suffix is still stripped`() {
        // IDE 语境下 `path:42` 的语义压倒性更强。
        val r = norm("src/Gone.tsx:42", fs = FakeFs())
        assertEquals("C:\\proj\\src\\Gone.tsx", r.absPath)
        assertEquals(Kind.NONE, r.kind)
    }

    // ---- 尾分隔符 -------------------------------------------------------

    @Test
    fun `trailing separator is dropped but roots survive`() {
        val fs = FakeFs(dirs = setOf("C:\\proj\\src\\components"))
        assertEquals("C:\\proj\\src\\components", norm("src/components/", fs = fs).absPath)

        val rootFs = FakeFs(dirs = setOf("C:\\"))
        assertEquals("C:\\", norm("C:\\", fs = rootFs).absPath)

        val unixFs = FakeFs(dirs = setOf("/"))
        assertEquals("/", norm("/", root = "/proj", os = OsKind.LINUX, fs = unixFs).absPath)
    }

    // ---- 分隔符 ---------------------------------------------------------

    @Test
    fun `windows accepts backslash forward slash and mixed`() {
        val fs = FakeFs(files = setOf("C:\\proj\\src\\components\\ui\\Btn.tsx"))
        val expected = "C:\\proj\\src\\components\\ui\\Btn.tsx"
        assertEquals(expected, norm("src\\components\\ui\\Btn.tsx", fs = fs).absPath)
        assertEquals(expected, norm("src/components/ui/Btn.tsx", fs = fs).absPath)
        assertEquals(expected, norm("src\\components/ui\\Btn.tsx", fs = fs).absPath)
    }

    @Test
    fun `non-windows never treats backslash as a separator`() {
        // macOS / Linux 上 `\` 是合法文件名字符：`a\b.txt` 是一个文件，不是两段。
        val fs = FakeFs(files = setOf("/proj/a\\b.txt"))
        val r = norm("a\\b.txt", root = "/proj", os = OsKind.LINUX, fs = fs)
        assertEquals("/proj/a\\b.txt", r.absPath)
        assertEquals(Kind.FILE, r.kind)
    }

    // ---- ~ 展开与环境变量 ----------------------------------------------

    @Test
    fun `tilde expands to the home directory`() {
        val fs = FakeFs(files = setOf("/home/u/notes/a.md"))
        val r = norm("~/notes/a.md", root = "/proj", os = OsKind.LINUX, fs = fs)
        assertEquals("/home/u/notes/a.md", r.absPath)
        assertEquals(Kind.FILE, r.kind)
    }

    @Test
    fun `environment variables are never expanded`() {
        // §6.1 已定稿：$HOME / %USERPROFILE% 一律当字面路径。
        val r = norm("\$HOME/notes", root = "/proj", os = OsKind.LINUX, fs = FakeFs())
        assertEquals(Kind.NONE, r.kind)
        assertEquals("/proj/\$HOME/notes", r.absPath)

        val w = norm("%USERPROFILE%\\notes", fs = FakeFs())
        assertEquals(Kind.NONE, w.kind)
        assertEquals("C:\\proj\\%USERPROFILE%\\notes", w.absPath)
    }

    // ---- 项目根 / home 自身的分隔符 --------------------------------------

    @Test
    fun `project root with forward slashes is unified on windows`() {
        // `project.basePath` 在 Windows 上返回**正斜杠**（IntelliJ 的 VFS 口径），
        // 拼接出的绝对路径绝不能是 `C:/proj\untitled\a.txt` 这种混搭。
        val fs = FakeFs(files = setOf("C:\\Users\\u\\IdeaProjects\\untitled\\file-one.txt"))
        val r = norm("file-one.txt", root = "C:/Users/u/IdeaProjects/untitled", fs = fs)
        assertEquals("C:\\Users\\u\\IdeaProjects\\untitled\\file-one.txt", r.absPath)
        assertEquals(Kind.FILE, r.kind)
    }

    @Test
    fun `project root with mixed separators and trailing slash is unified`() {
        val fs = FakeFs(files = setOf("C:\\proj\\src\\App.tsx"))
        val r = norm("src/App.tsx", root = "C:/proj/", fs = fs)
        assertEquals("C:\\proj\\src\\App.tsx", r.absPath)
        assertEquals(Kind.FILE, r.kind)

        val mixed = norm("src\\App.tsx", root = "C:\\proj/sub/", fs = fs)
        assertEquals("C:\\proj\\sub\\src\\App.tsx", mixed.absPath)
    }

    @Test
    fun `project root separators are never rewritten off windows`() {
        // 非 Windows 上 root 里的 `\` 是合法文件名字符，绝不能替换。
        val fs = FakeFs(files = setOf("/proj/a\\b/c.txt"))
        val r = norm("c.txt", root = "/proj/a\\b", os = OsKind.LINUX, fs = fs)
        assertEquals("/proj/a\\b/c.txt", r.absPath)
        assertEquals(Kind.FILE, r.kind)
    }

    @Test
    fun `unc project root is unified and keeps its double leading backslash`() {
        val fs = FakeFs(files = setOf("\\\\server\\share\\a.txt"))
        val r = norm("a.txt", root = "//server/share", fs = fs)
        assertEquals("\\\\server\\share\\a.txt", r.absPath)
        assertEquals(Kind.FILE, r.kind)
    }

    @Test
    fun `home with forward slashes is unified on windows`() {
        val fs = FakeFs(files = setOf("C:\\Users\\u\\notes\\a.md"))
        val r = norm("~/notes/a.md", root = "C:\\proj", fs = fs, home = "C:/Users/u")
        assertEquals("C:\\Users\\u\\notes\\a.md", r.absPath)
        assertEquals(Kind.FILE, r.kind)
    }

    @Test
    fun `drive relative path borrows the drive from a forward slash root`() {
        // 盘符相对（前导 `\`）要能从正斜杠 root 里取到盘符。
        val fs = FakeFs(files = setOf("D:\\data\\x.txt"))
        val r = norm("\\data\\x.txt", root = "D:/proj", fs = fs)
        assertEquals("D:\\data\\x.txt", r.absPath)
        assertEquals(Kind.FILE, r.kind)
    }

    // ---- 相对 / 绝对 ----------------------------------------------------

    @Test
    fun `relative paths resolve against the project root`() {
        val fs = FakeFs(files = setOf("C:\\proj\\src\\App.tsx"))
        assertEquals("C:\\proj\\src\\App.tsx", norm("src/App.tsx", fs = fs).absPath)
        assertEquals("C:\\proj\\src\\App.tsx", norm("./src/App.tsx", fs = fs).absPath)
    }

    @Test
    fun `absolute paths are used as-is`() {
        val fs = FakeFs(files = setOf("D:\\other\\x.tsx"))
        assertEquals("D:\\other\\x.tsx", norm("D:\\other\\x.tsx", fs = fs).absPath)
    }

    @Test
    fun `unknown project root fails a relative path instead of falling back to home`() {
        // §7.2 第 5 条：不得退化成 cwd 或 user.home。
        val r = norm("src/App.tsx", root = null, fs = FakeFs())
        assertNull(r.absPath)
        assertEquals(Reason.NO_PROJECT_ROOT, r.reason)
    }

    @Test
    fun `unknown project root still resolves an absolute path`() {
        val fs = FakeFs(files = setOf("D:\\other\\x.tsx"))
        assertEquals("D:\\other\\x.tsx", norm("D:\\other\\x.tsx", root = null, fs = fs).absPath)
    }

    // ---- bash 虚拟正斜杠路径（仅 Windows）-------------------------------

    @Test
    fun `msys drive paths map on windows`() {
        val fs = FakeFs(dirs = setOf("C:\\Users\\x"))
        assertEquals("C:\\Users\\x", norm("/c/Users/x", fs = fs).absPath)
        assertEquals("C:\\Users\\x", norm("/C/Users/x", fs = fs).absPath)
    }

    @Test
    fun `cygwin and wsl prefixes map on windows`() {
        val fs = FakeFs(dirs = setOf("C:\\Users\\x", "D:\\data"))
        assertEquals("C:\\Users\\x", norm("/cygdrive/c/Users/x", fs = fs).absPath)
        assertEquals("D:\\data", norm("/mnt/d/data", fs = fs).absPath)
    }

    @Test
    fun `multi character first segment is not a drive letter`() {
        // `/cat/x` 不是 `C:\at\x`；`/cc/x` 也不是。两者都保持原样（盘符相对）。
        val fs = FakeFs(dirs = setOf("C:\\at\\x", "C:\\c\\x"))
        val a = norm("/cat/x", fs = fs)
        assertEquals("C:\\cat\\x", a.absPath)
        assertEquals(Kind.NONE, a.kind)
        val b = norm("/cc/x", fs = fs)
        assertEquals("C:\\cc\\x", b.absPath)
        assertEquals(Kind.NONE, b.kind)
    }

    @Test
    fun `mapped result wins when both interpretations exist`() {
        // `/c/Users/x` 原样 = 盘符相对 `C:\c\Users\x`；映射后 = `C:\Users\x`。
        // 两者都存在 → 优先映射结果（§7.2 第 6 条歧义口径）。
        val fs = FakeFs(dirs = setOf("C:\\Users\\x", "C:\\c\\Users\\x"))
        assertEquals("C:\\Users\\x", norm("/c/Users/x", fs = fs).absPath)
    }

    @Test
    fun `unmapped result falls back to the literal interpretation`() {
        // 映射后不存在、原样存在 → 用原样。
        val fs = FakeFs(dirs = setOf("C:\\c\\Users\\x"))
        assertEquals("C:\\c\\Users\\x", norm("/c/Users/x", fs = fs).absPath)
    }

    @Test
    fun `virtual paths are never rewritten off windows`() {
        val fs = FakeFs(dirs = setOf("/c/Users/x"))
        val r = norm("/c/Users/x", root = "/proj", os = OsKind.LINUX, fs = fs)
        assertEquals("/c/Users/x", r.absPath)
        assertEquals(Kind.DIR, r.kind)
    }

    @Test
    fun `backslash virtual paths are not mapped`() {
        // bash 不产出 `\c\Users\x`，映射它只会制造误判。
        val fs = FakeFs(dirs = setOf("C:\\Users\\x", "C:\\c\\Users\\x"))
        assertEquals("C:\\c\\Users\\x", norm("\\c\\Users\\x", fs = fs).absPath)
    }

    @Test
    fun `drive relative path without a project root cannot pick a drive`() {
        val r = norm("/c/Users/x", root = null, fs = FakeFs())
        assertNull(r.absPath)
        assertEquals(Reason.NO_PROJECT_ROOT, r.reason)
    }

    // ---- UNC ------------------------------------------------------------

    @Test
    fun `unc paths stay literal and get no drive mapping`() {
        val fs = FakeFs(files = setOf("\\\\server\\share\\file.txt"))
        val r = norm("\\\\server\\share\\file.txt", fs = fs)
        assertEquals("\\\\server\\share\\file.txt", r.absPath)
        assertEquals(Kind.FILE, r.kind)
    }

    // ---- 失败路径 -------------------------------------------------------

    @Test
    fun `empty input fails with a reason and does not throw`() {
        val r = norm("", fs = FakeFs())
        assertNull(r.absPath)
        assertEquals(Reason.EMPTY, r.reason)
    }

    @Test
    fun `illegal characters fail with a reason and do not throw`() {
        // Windows 上 `?` / `*` 非法 → 必须被接住，不能抛。
        val r = norm("src/Ap?p.tsx", fs = FakeFs())
        assertNull(r.absPath)
        assertEquals(Reason.INVALID, r.reason)

        val nul = norm("src/A\u0000pp.tsx", fs = FakeFs())
        assertEquals(Reason.INVALID, nul.reason)

        // 非盘符位置的冒号在 Windows 上非法。
        val colon = norm("src/a:b.tsx", fs = FakeFs())
        assertEquals(Reason.INVALID, colon.reason)
    }

    @Test
    fun `missing path reports NONE with a normalized absolute path`() {
        val r = norm("src/Gone.tsx", fs = FakeFs())
        assertEquals(Kind.NONE, r.kind)
        assertEquals(Reason.NOT_FOUND, r.reason)
        assertNotNull(r.absPath)
    }

    // ---- 类型判定 -------------------------------------------------------

    @Test
    fun `directories and files are told apart by the injected probe`() {
        val fs = FakeFs(files = setOf("C:\\proj\\a.tsx"), dirs = setOf("C:\\proj\\src"))
        assertEquals(Kind.FILE, norm("a.tsx", fs = fs).kind)
        assertEquals(Kind.DIR, norm("src", fs = fs).kind)
    }

    @Test
    fun `a probe failure is treated as not existing`() {
        val r = PathNormalizer.normalize(
            raw = "src/App.tsx",
            root = "C:\\proj",
            os = OsKind.WINDOWS,
            exists = { throw java.io.IOException("boom") },
            isDirectory = { false },
        )
        assertEquals(Kind.NONE, r.kind)
        assertTrue(r.reason == Reason.NOT_FOUND)
    }
}
