# 技术方案：文件 / 目录链接右键菜单

> 立项时间：2026-12-04 · 目录：`20261204-221808-link-context-menu`
> 对应 issue：[#19](https://github.com/57ggfk/pi-agent-idea/issues/19)
> 口径唯一来源：`spec.md` §7（路径）与 §6.1（已定稿项）

## 1. 调研结论（本机取证）

### 1.1 平台能力：`RevealFileAction` 是现成的正解

本机 Gradle 缓存里有平台**源码** jar（`ideaIC-243.22562.145-sources.jar`），
已解压并逐行读过 `com/intellij/ide/actions/RevealFileAction.java`（378 行）。
它就是 IDE 自身「Show in Explorer / Reveal in Finder」的实现：

| 成员 | 位置 | 用途 |
|---|---|---|
| `openFile(Path)` | `:176` | 打开父目录**并选中**该文件 |
| `openDirectory(Path)` | `:194` | 打开该目录 |
| `isSupported()` | `:111` | 能否「开目录 + 选中文件」 |
| `isDirectoryOpenSupported()` | `:116` | 能否「只开目录」 |
| `getFileManagerName()` | `:143` | 平台本地化的文件管理器名（Explorer / Finder / …） |

三平台分支（源码事实，`:198`–`:238`）：

- **Windows**：JNA 已加载 → `SHOpenFolderAndSelectItems`（`:254`）；
  否则 `explorer /select,"<path>"`（`:283`）。开目录走 `ShellExecute("explore", dir)`（`:247`），
  失败回退 `explorer /root,"<dir>"`。
- **macOS**：选中 `open -R <file>`（`:213`）；开目录 `open <dir>`（`:216`）。
- **Linux**：探测 `xdg-mime query default inode/directory`（`:323`），受支持列表
  `nautilus / pantheon-files / dolphin / nemo / thunar / dde-file-manager`（`:311`）；
  只有 `dolphin --select`、`dde-file-manager --show-item` 能选中，其余**只开不选中**（`:219`–`:228`）；
  无受支持管理器且需要选中 → **只发一条 WARNING 通知**（`:233`）。
  `isSupported()` = `isWindows || isMac || fileManagerApp != null`，
  `isDirectoryOpenSupported()` = `isWindows || isMac || fileManagerPresent` —— **两者不等价**。

**三个必须写进实现的结论**：

1. 能力必须**分两项**判定（能否选中 / 能否开目录），不能用一个布尔。
2. `canonicalize()`（`:272`）用 `toRealPath()`，失败退化成 `toAbsolutePath()` ——
   所以「文件已删除」与「文件存在」走的是**不同分支**，行为必须真机确认。
3. `spawn()`（`:294`）是**异步**的（`ProcessIOExecutorService`），且 `catch` 里**只 `LOG.warn`**（`:304`）——
   **调用方拿不到任何成功/失败信号**。因此桥接层绝不能把「调用返回」当作成功。

### 1.2 插件侧现状与复用点

| 事实 | 位置 |
|---|---|
| 文件链接 span（`data-path` / `data-line`） | `web/src/components/Markdown.tsx:84` `markFileLink` |
| 正文识别正则（**都要求扩展名**） | `Markdown.tsx:73` `INLINE_FILE_RE`、`:77` `TEXT_FILE_RE` |
| `isLinkablePath`（只排除 `https?:` 与空格） | `Markdown.tsx:80` —— **需扩展到全部 scheme** |
| 委托点击 → `openFile` | `Markdown.tsx:1256` → `store.ts:3308` → `BridgeService.kt:806` |
| diff 头路径链接 | `Markdown.tsx:633` `linkifyDiffHeaders` + `lib/diffPaths.ts` |
| 工具卡片路径按钮 | `ToolCard.tsx:189` `.tool-file-link`（`stopPropagation` 已在） |
| Composer `@路径` chip（带 `data-path`） | `Composer.tsx:372` `.ref-token` |
| 路径解析（`~` 展开 / 绝对 / 相对项目根） | `BridgeService.kt:940` `resolveIoFile`、`:975` `resolveFile` |
| 相对路径基准 | `BridgeService.kt:946`、`IdeFileDrop.kt:101`（`project.basePath`） |
| 存在性探测（已有批量接口） | `BridgeService.kt:1642` `filesExist`（`Files.exists`，**不区分文件/目录**） |
| 桥接方法联合 / mock | `web/src/bridge/types.ts:25`、`web/src/bridge/mock.ts:959` |
| 剪贴板（失败不假装成功） | `web/src/lib/clipboard.ts` |
| 跨平台进程工具（`isWindows` 等） | `src/main/kotlin/dev/pi/agent/process/OsProcess.kt` |
| i18n | `web/src/i18n/locales/{zh,en}.ts` |
| **无**任何 `contextmenu` 处理 | 全仓零命中；`PiAgentPanel.kt:353` 未注册 context-menu handler |

### 1.3 决策

- **D1 平台动作用 `RevealFileAction`，不自拼进程命令。**
  `explorer /select,` 的引号、`open -R`、`xdg-open` 的差异平台已处理完；
  自建分支只会重复这些坑。**风险**见 §1.4。
- **D2 新增 3 个桥接方法**（宪法 I：双端契约同一次改动同步）：
  - `ide.revealPath` `{ path, kind: "file" | "dir" }` → `{ ok, mode, absPath?, reason? }`
    `kind=file` 定位并选中；`kind=dir` 打开目录。
  - `ide.probePaths` `{ paths: string[] }` → `{ results: [{ path, exists, kind: "file"|"dir"|"none", absPath? }] }`
    批量存在性 + 类型探测（供目录链接识别与菜单项分支）。
  - `ide.pathCapabilities` `{}` → `{ canRevealFile, canOpenDirectory, fileManagerName }`
    前端据此决定菜单项是否展示 / 如何标注（**能力不足显式降级**，FR-8b）。
- **D3 归一化放后端，前端只做「分类」。**
  前端负责「是不是文件系统路径」（§7.1：scheme / `//` / 空格 / 明显非路径），
  后端负责「归一 + 存在性 + 类型」（§7.2、§7.3）。
  理由：分隔符语义、bash 虚拟路径、UNC、`~` 展开都**依赖运行 OS 与项目根**，
  前端拿不到权威信息；把归一化放前端必然出现双端各判一套。
  前端仍保留**纯函数**的分类与「行号后缀剥除」用于**显示与预筛**，
  但最终口径以 `ide.probePaths` 返回的 `absPath` / `kind` 为准。
- **D4 路径归一化独立成 Kotlin 对象 `PathNormalizer`**（新文件），
  纯函数 + 可注入接缝：
  ```kotlin
  data class Normalized(val absPath: String?, val kind: Kind, val reason: Reason?)
  object PathNormalizer {
      fun normalize(
          raw: String, root: String?, os: OsKind,
          exists: (String) -> Boolean, isDirectory: (String) -> Boolean,
          home: String = homeFor(os),
      ): Normalized
  }
  ```
  `os` / `exists` / `isDirectory` / `home` 都是**参数**（不是 `SystemInfo` / `Files`
  直读），这样 Windows / macOS / Linux 三种分支与 bash 虚拟路径映射**全部可在单测里
  跑**，不需要真机或真文件系统（spec §7.6 的硬要求）。

  **实现时的口径修正（重要）**：`absPath` 是**字符串**而不是 `java.nio.file.Path`。
  `Path` 的分隔符与盘符语义由**宿主 JVM** 决定，注入 `OsKind` 控制不了它——在
  Windows 宿主上 `Path.of("/proj/a")` 会变成 `\proj\a`，三平台分支就无法在同一台
  机器上单测（第一版按 `Path` 写，10 个用例因此失败）。探测函数同样接字符串；
  调用方需要 `Path` 时自行 `Path.of(absPath)` + `runCatching`（`IdePlatform` 即如此）。
- **D5 存在性探测必须去重 + 限量**（FR-8d）：
  `ide.probePaths` 单批上限（默认 64），前端按「归一后字面串」去重；
  探测失败（IO / 权限）一律按 `none` 处理，不猜。
- **D6 目录链接识别走「候选 → 探测 → 回填」**（Q1 默认口径）：
  前端在正文里额外圈出「无扩展名但含分隔符」的候选 token，
  调 `ide.probePaths` 后**只把 `kind=dir` 的**标成目录链接；
  探测未返回前**不**加链接样式（避免闪烁与假链接）。
  异步回填要能容忍 React 重挂载（参考 `Markdown.tsx` 现有 effect 的重入处理）。
- **D7 右键菜单 = 前端自绘**（非目标已排除 IDE 原生菜单）：
  新组件 `web/src/components/LinkContextMenu.tsx`，
  挂在三处链接上（`.file-link` / `.tool-file-link` / `.ref-token`），
  `onContextMenu` 里 `preventDefault()` 拦掉 CEF 默认菜单；
  **非链接处不拦截**（FR-11）。
  菜单项按 `kind` + `capabilities` 分支；能力不足时**不展示**或**明确标注**
  （FR-8b），绝不「点了没反应」。
- **D8 失败可见**（FR-7、FR-8c）：`ide.revealPath` 在**调用平台 API 之前**
  同步判定：归一失败 / 不存在 / 无权限 / 能力不支持 / 远程后端 → 返回
  `{ ok:false, reason }`，前端据此出提示或 ✗ 闪烁；
  平台 API 的异步结果**不作为**成功依据（§1.1 结论 3）。
- **D9 复制路径**（Q4 默认）：复制 `ide.probePaths` 给出的**绝对路径**（剥掉行号后缀）；
  复制走 `lib/clipboard.ts` 的 `copyText`，失败可见。
  **2026-12-05 修正**：用**开菜单时**已解析的 `absPath`（存进菜单状态），
  复制时**不再发第二次 `ide.probePaths`**——原实现多一次桥接往返，且菜单打开后
  路径若不再可探测会退回链接原文（复制出相对路径）。**成功即关菜单**，
  只有失败才留着显示原因（FR-4 / FR-7）。
- **D10 远程后端显式提示**：`project` 处于远程/WSL 后端时（平台 API 在后端执行、
  用户本地不可见），`ide.revealPath` 返回 `reason="remote"`，前端提示而非假装成功。
- **D11 左键口径**（FR-10，**2026-12-05 用户定稿，反转了原默认**）：
  **能用 IDE 打开才触发，不能用 IDE 打开就完全不触发**。文件链接左键仍是
  `ide.openFile`，但 IDE 拒绝时**不留任何痕迹**（`ToolCard` 的 `openFailed` ✗ 闪烁已移除）；
  目录链接左键**不做任何事**（不打开系统目录、不闪 ✗），右键菜单仍可用。

### 1.4 风险与前置验证（**已在 T0 完成取证**）

### T0 实际结论（2026-12-04，证据来自本机缓存的平台 jar 与源码 jar）

| 项 | 结论 | 证据 |
|---|---|---|
| **T0a** `RevealFileAction` 是否 internal API | **否，可用。** 类上、方法上**均无** `@ApiStatus.Internal` / `Experimental` / `ScheduledForRemoval`（字节码常量池里 `ApiStatus` 出现 **0** 次）；`com.intellij.ide.actions` 包**没有** `package-info.class`（无包级 internal 标注）。唯一的 `@Deprecated` 是 `showDialog(...)`（`forRemoval`），本功能**不用**它 | `javap -v` on 233 + 243 的 `app-client.jar`；243 源码 `RevealFileAction.java:360` |
| **T0b** `isDirectoryOpenSupported()` 在 233 是否可用 | **不可用。** 233（2023.3.1）的 `RevealFileAction` **没有**这个方法（`javap` 方法表无此项，字节码里该字符串 **0** 次）；243（2024.3.1）有。`sinceBuild=233` → **必须不用它** | `javap -p` 233 vs 243 对比 |
| **T0b 处置** | 能力查询改为：`canRevealFile = RevealFileAction.isSupported()`（233 有）；`canOpenDirectory` **自行判定**：`SystemInfo.isWindows \|\| SystemInfo.isMac \|\| SystemInfo.hasXdgOpen()`（233 的 `SystemInfo` 有 `hasXdgOpen()` / `hasXdgMime()`） | 233 `SystemInfo` 方法表 |
| **远程后端判定** | 平台**没有**公开的 `project.isRemote`（`Project` / `Application` 接口均无；`Application` 只有 `isHeadlessEnvironment()`）。可用的公开判定是**路径层面**的 `com.intellij.ide.impl.ProjectUtil.isRemotePath(path)`（含 `://` 或 `\\`，且排除 WSL UNC）与 `WslPath.isWslUncPath(...)`，两者 233 都有。真正的 Gateway 容器后端**无法**从插件侧可靠判定 → 该情形靠「能力不足显式降级」兜底：后端是 Linux 容器时 `isSupported()` 多为 false，前端收到 `canRevealFile=false` 就**显式标注/不展示**，不会假装成功 | `javap` `Project` / `Application`；243 源码 `ProjectUtil.kt:382` |

> **T0a 的静态证据已足够**（无 internal 标注），且 **T12b 的 `./gradlew verifyPlugin`
> 已最终复核通过**：5 个 IDE（233.11799.300 / 233.15619.7 / 241.19416.15 /
> 242.26775.15 / 243.22562.145）全部 `Compatible`，`failureLevel` 含
> `INTERNAL_API_USAGES` 但报告里**零条 internal API 问题**，`RevealFileAction`
> 在任何一份报告里都不出现。BUILD SUCCESSFUL。
> 唯一残留是既有的 deprecated API（`HttpConfigurable` / `StatusBarWidget` /
> `TerminalView`），与本功能无关。

## 2. 文件清单

| 文件 | 改动 |
|---|---|
| `src/main/kotlin/dev/pi/agent/bridge/PathNormalizer.kt` | **新建**：分类后归一（行号后缀 / 尾分隔符 / 按 OS 判 `\` / `~` / 相对绝对 / bash 虚拟路径 / UNC），纯函数 + 可注入 `os` / `exists` |
| `src/main/kotlin/dev/pi/agent/bridge/PathReveal.kt` | **新建**：能力查询 + 定位/打开（封装 `RevealFileAction`，含远程后端判定与同步前置校验） |
| `src/main/kotlin/dev/pi/agent/bridge/BridgeService.kt` | 分发 +3（`ide.revealPath` / `ide.probePaths` / `ide.pathCapabilities`） |
| `web/src/bridge/types.ts` | BridgeMethod +3 与结果类型 |
| `web/src/bridge/mock.ts` | 3 方法的 mock（含「不存在 / 不支持 / 远程」分支，用 query 参数触发） |
| `web/src/lib/linkPaths.ts` | **新建**：前端分类（scheme / `//` / 空格 / 非路径 token）与行号后缀剥除 |
| `web/src/lib/linkPaths.test.ts` | **新建**：spec §7.6 的分类与后缀用例 |
| `web/src/components/LinkContextMenu.tsx` | **新建**：自绘右键菜单（几何夹取、Esc / 外部关闭、按 kind + capabilities 分支） |
| `web/src/components/Markdown.tsx` | `isLinkablePath` 扩展到全部 scheme；目录候选识别 + `probePaths` 回填；链接上挂 `onContextMenu` |
| `web/src/components/ToolCard.tsx` | 路径按钮挂 `onContextMenu`（不触发折叠） |
| `web/src/components/Composer.tsx` | `.ref-token` 挂 `onContextMenu`（不破坏输入框既有右键） |
| `web/src/store/store.ts` | 3 个新动作（`revealPath` / `probePaths` / `pathCapabilities`），失败返回可断言结果 |
| `web/src/i18n/locales/{zh,en}.ts` | 菜单项与提示文案 |
| `web/e2e/link-context-menu.spec.ts` | **新建**：三处位置、菜单分支、几何、关闭、非链接不受影响 |
| Kotlin 测试 | `PathNormalizerTest`（三 OS × 全部归一化分支）、`PathRevealTest`（前置校验与能力分支，不真调进程） |
| `changelog.d/20261204-221808-link-context-menu.added.md` | 两行碎片（中文在前、英文在后） |

## 3. 测试策略（先红后绿）

1. **Kotlin `PathNormalizerTest`（最高价值，spec §7.6）**：注入 `os` + `exists`，
   覆盖：行号后缀（含 `C:` 不被剥）、尾分隔符、Windows 三种斜杠写法等价、
   **非 Windows 上 `\` 不当分隔符**（`a\b.txt` 不被拆）、`~` 展开、
   **环境变量不展开**（§6.1）、相对/绝对、项目根为 null、bash 虚拟路径
   （`/c/…`、`/cygdrive/c/…`、`/mnt/c/…` 映射；`/cat/x`、`/cc/x` 不映射；
   两种解释都存在时优先映射；非 Windows 不改写）、UNC 原样、
   `InvalidPathException` / 空串。
2. **Kotlin `PathRevealTest`**：能力组合（可选中 / 仅可开目录 / 都不行）、
   前置校验失败（不存在 / 归一失败 / 远程后端）、**不真调系统进程**
   （平台调用走可注入接缝）。
3. **web `linkPaths.test.ts`**：分类正负向（各 scheme、`//`、`file://`、
   `mailto:`、裸域名、含空格、`C:` 盘符）、行号后缀剥除。
4. **组件 / store**：菜单项随 `kind` + `capabilities` 分支；失败可见；
   mock 的四种探测结果（file / dir / none / 不支持）。
5. **e2e**：三处位置都出菜单；菜单四边在窗口内（**几何断言**，不用 `toBeVisible`）；
   Esc / 外部点击关闭；非链接处右键不受影响；复制路径可断言。
6. **门禁**：`cd web && npm run typecheck && npm test`；`./gradlew test`；
   `./gradlew verifyPlugin`（§1.4 前置风险）。
7. **真机（不可连续跳过两版）**：spec §7.6 的 5 项 + 「文件已删除」的实际表现 +
   符号链接选中口径。

## 4. 不做（对齐 spec §4 非目标）

IDE 原生右键菜单、破坏性文件操作、`file://` URI、归档内路径（`jar:…`）、
环境变量展开、批量多选、菜单排序 / 记忆、hover 预览。
