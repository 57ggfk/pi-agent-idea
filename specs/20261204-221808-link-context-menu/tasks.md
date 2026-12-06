# 任务清单：文件 / 目录链接右键菜单

> 分支建议：`feat/link-context-menu` · 目录 `20261204-221808-link-context-menu`
> issue：[#19](https://github.com/57ggfk/pi-agent-idea/issues/19)
> 规则：先补断言再改实现（断言红 → 实现绿）；每个任务标注覆盖的 FR / spec 章节。
> 口径来源：`spec.md` §7（路径）、§6.1（已定稿：环境变量不展开）。

## T0 前置验证（**已完成，结论见下**）

- [x] **T0a** `RevealFileAction` **不是** internal API：类与方法均无 `@ApiStatus.Internal`，
  `com.intellij.ide.actions` 无 `package-info.class`（`javap -v` 233 + 243）。
  唯一 `@Deprecated(forRemoval)` 是 `showDialog(...)`，本功能不用。
  → **D1 成立，不走自建三平台分支**。T12b 仍会跑 `verifyPlugin` 复核。
- [x] **T0b** `isDirectoryOpenSupported()` 在 **233 不存在**（243 有）。
  → **不用它**。`canRevealFile = RevealFileAction.isSupported()`（233 有）；
  `canOpenDirectory` 自行判定：`isWindows || isMac || SystemInfo.hasXdgOpen()`（233 均有）。
- [x] **T0c** 结论已写回 `plan.md` §1.4（含远程后端判定：平台无 `project.isRemote`，
  用 `ProjectUtil.isRemotePath` + `WslPath.isWslUncPath` 做路径层判定，
  Gateway 容器后端靠「能力不足显式降级」兜底）。

## T1 契约（双端同步，一次改动）

- [x] **T1** `web/src/bridge/types.ts` BridgeMethod +3（`ide.revealPath` /
  `ide.probePaths` / `ide.pathCapabilities`）与结果类型（`ProbeResult` /
  `PathCapabilities` / `RevealResult`）；`BridgeService.kt` 分发 +3
  （`revealPath` / `probePaths` / `pathCapabilities`）。（FR-1、FR-8、D2）

## T2 Kotlin 路径归一化（先断言，红→绿）

- [x] **T2** 新建 `PathNormalizer.kt` + `PathNormalizerTest`（**28 项全绿**）。
  `normalize(raw, root, os, exists, isDirectory, home)` 纯函数，
  `os` / `exists` / `isDirectory` / `home` **都是注入参数**。
  覆盖 spec §7.6 全部用例：
  - 行号后缀 `:42` / `:42:7` 剥除；**`C:` 盘符不被误剥**
  - 尾分隔符剥除；根路径（`/`、`C:\`）保留
  - Windows 反斜杠 / 正斜杠 / **混合**三种写法等价
  - **非 Windows 上 `\` 不当分隔符**（`a\b.txt` 不被拆成两段）
  - `~` / `~\` 展开；**`$HOME` / `$VAR` / `%USERPROFILE%` 不展开**（§6.1）
  - 相对 → 项目根；绝对原样；**项目根为 null → 解析失败**（不退化 `user.home`）
  - bash 虚拟路径（**仅 Windows**）：`/c/…`、`/cygdrive/c/…`、`/mnt/c/…` 映射；
    `/cat/x`、`/cc/x` 不映射；两种解释都存在时**优先映射结果**；
    非 Windows 一律不改写；反斜杠形式不映射
  - UNC `\\server\share\file` 原样，不做盘符映射
  - 非法字符 / NUL / 空串 → 明确失败原因，不抛
  （FR-8、FR-8a、spec §7.1–§7.3、D3、D4）

  > **实现口径修正（写回 plan D4）**：`Normalized.absPath` 是**字符串**而不是
  > `java.nio.file.Path`。Path 的分隔符与盘符语义由**宿主 JVM** 决定，注入 `OsKind`
  > 控制不了它——在 Windows 宿主上 `Path.of("/proj/a")` 会变成 `\proj\a`，三平台分支
  > 就无法在同一台机器上单测。探测函数同样接字符串。调用方需要 Path 时自行
  > `Path.of(absPath)`。

## T3 Kotlin 定位 / 能力（先断言，红→绿）

- [x] **T3** 新建 `PathReveal.kt` + `PathRevealTest`（**13 项全绿**）：能力查询
  （`canRevealFile` / `canOpenDirectory` / `fileManagerName`，**两项能力分开**）；
  `revealPath` 的**同步前置校验**（归一失败 / 不存在 / 类型不符 / 能力不支持 /
  远程后端 / 平台抛异常 → `{ ok:false, reason }`）；平台调用走**可注入接缝**
  （`PathReveal.Platform`），单测**不真调系统进程**。真实接缝 `IdePlatform.kt`
  按 T0b 结论**不调** `isDirectoryOpenSupported()`（233 没有）。
  （FR-1、FR-7、FR-8b、FR-8c、D1、D8、D10、plan §1.1）

## T4 bridge mock（先断言，红→绿）

- [x] **T4** `web/src/bridge/mock.ts` 3 方法实现 + `mock-paths.test.ts`（**10 项全绿**）：
  四种探测结果（`file` / `dir` / `none` / 不支持）由 `setPathKnobs` 注入
  （vitest 是 node 环境、`query()` 返回 null，所以不能只靠 query 参数）；
  `revealPath` 的失败分支（not-found / kind-mismatch / select-unsupported /
  open-unsupported / remote）全部可断言；去重 + 64 上限已验证。
  浏览器里另有 `window.__piMockPathKnobs` 供 e2e 注入。（FR-1、FR-7、FR-8b）

## T5 前端分类纯函数（先断言，红→绿）

- [x] **T5** 新建 `web/src/lib/linkPaths.ts` + `linkPaths.test.ts`（**15 项全绿**）：
  `classifyLink(text)`（任意 scheme / `//` 协议相对 / `file://` / `mailto:` /
  裸域名 / 邮箱 / 含空格 / **单字符盘符 vs 多字符 scheme** / 无路径形状的 token）、
  `stripLineSuffix(text)`。（FR-8a、spec §7.1、D3）

  > **口径说明**：`and/or` 这类含斜杠的 prose 与真目录 `src/components` 在前端
  > **无法可靠区分**，一律放行为候选——不产生假链接的责任在后端（只有 `kind=dir`
  > 才成链接）。硬造前端启发式只会误杀真目录。

## T6 store 动作（先断言，红→绿）

- [x] **T6** `web/src/store/store.ts`：`probePaths`（**去重 + 单批上限 64**，
  失败按 `none`）、`pathCapabilities`（缓存）、`revealPath`
  （返回可断言结果，失败不吞）。（FR-7、FR-8c、FR-8d、D5、D8）

## T7 右键菜单组件（先断言，红→绿）

- [x] **T7** 新建 `LinkContextMenu.tsx` + 测试（**12 项全绿**）：
  菜单项按 `kind` + `capabilities` 分支（文件：打开所在目录 / 在 IDE 中打开 /
  复制路径；目录：打开目录 / 复制路径，**无** openInIde）；**能力不足显式降级**
  （禁用 + 标注，**不得**点了没反应）；Esc / 外部点击关闭；**几何夹取**
  （四边在窗口内，含窄于菜单的窗口）；**失败在菜单内可见**（`error` 区，
  关闭权交给 hook——只有成功才关）。（FR-2、FR-3、FR-4、FR-5、FR-7、FR-8b、D7）

## T8 三处接入

- [x] **T8a** `Markdown.tsx`：`isLinkablePath` 改用 `classifyLink`（扩展到**全部
  scheme**）；链接上挂委托 `onContextMenu`；**非链接处不拦截**（FR-11）。
- [x] **T8b** `Markdown.tsx`：目录候选识别（`collectDirCandidates`）+ `probePaths`
  **异步回填**（只把 `kind=dir` 的标成目录链接；探测返回前不加链接样式；
  用 `el.isConnected` 容忍 React 重挂载 / 流式重渲染）。（FR-6、D6、spec §7.3）
- [x] **T8c** `ToolCard.tsx`：路径按钮挂 `onContextMenu`，`stopPropagation`
  **不触发卡片折叠**（FR-12，e2e 已断言 `aria-expanded` 不变）。
- [x] **T8d** `Composer.tsx`：`.ref-token` 挂 `onContextMenu`，
  **不破坏输入框既有右键行为**（只在 chip 上接管）（FR-12）。
- [x] **T8e** 目录链接左键 = **不做任何事**（2026-12-05 用户定稿，**反转了 Q2 原默认**）；
  文件链接左键在 IDE 拒绝时同样**不留痕迹**（`ToolCard` 的 ✗ 闪烁已移除）。（FR-10）

  > **T8c/T8d 口径**：chip 与工具卡片的路径来自 IDE / 工具参数，是**权威路径**
  > （可含空格、可无分隔符），所以 `open(path, true)` **跳过正文分类器**，只走探测；
  > 正文自动识别仍走 `classifyLink`。

## T9 i18n

- [x] **T9** `web/src/i18n/locales/{zh,en}.ts`：菜单项、降级标注（`noSelect` /
  `unsupported`）、失败提示（8 个 reason）中英齐全。（FR-9）

## T10 e2e

- [x] **T10** 新建 `web/e2e/link-context-menu.spec.ts`（**18 项全绿**）：三处位置都出
  菜单；菜单项按类型分支；**几何断言**（四边在窗口内，rect 数值，不用 `toBeVisible`）；
  Esc / 外部点击关闭；非链接处右键不受影响；互联网路径（`https://…`）**不出**本菜单；
  缺失路径不成链接；能力不足显式禁用；reveal 成功回显路径；reveal 被拒时菜单留着
  并显示原因；复制成功关菜单且**用开菜单时的绝对路径**（T13b 红用例转绿）；
  目录链接左键无痕迹；IDE 拒绝的文件链接不闪 ✗；http 链接以 OS 浏览器打开。（spec §7.6）

## T13 用户反馈修正（2026-12-05，真机走查后）

- [x] **T13a** 复制路径**成功即关菜单**（失败才留着显示原因）。
  用户反馈：点了「复制路径」菜单还留在原地，不符合使用习惯。（FR-4）
- [x] **T13b** 复制路径**不再二次探测**：改用开菜单时已解析的 `absPath`。
  原实现多一次 `ide.probePaths` 往返，且菜单打开后路径不再可探测时会退回链接原文
  （复制出相对路径而非绝对路径）。**先写红用例**（e2e：菜单打开后把探测改成 `none`，
  断言剪贴板仍是绝对路径 → 实测退回 `src/App.tsx` 而失败），再改实现。（D9）
- [x] **T13c** 左键口径反转：目录链接左键**不做任何事**；文件链接 IDE 拒绝时
  **不留痕迹**（移除 `ToolCard` 的 `openFailed` ✗ 闪烁）。
  用户口径：能用 IDE 打开就触发，不能用 IDE 打开就**不要触发**。（FR-10 / Q2）
- [x] **T13d** URL 超链接**以操作系统打开**：前端只加 `target="_blank"` 不拦截，
  由 Kotlin `popupHandler` / `linkHandler` 交给 `BrowserUtil.browse`。（FR-10a）
- [x] **T13e** 三件套同步：spec §6.1（Q2 定稿 + 菜单关闭 + 复制口径）、§3 FR-4/FR-10/FR-10a、
  plan D9/D11、tasks T8e 全部按**已落地行为**改写（原文档仍写着「左键=打开目录」）。

## T11 changelog 碎片

- [x] **T11** `changelog.d/20261204-221808-link-context-menu.added.md`：
  正好两行（中文在前、英文在后）。
- [x] **T11b** `changelog.d/20261204-221808-link-context-menu.fixed.md`：
  T13 的用户可见修正（菜单动作成功即关闭 / 左键仅在 IDE 可打开时触发），两行。

## T14 真机验收发现的两处缺陷（2026-12-05，PyCharm 2026.3）

真机验收（`scripts/verify-link-menu-real.mjs`，真实 JCEF 桥接 + 真实文件系统）暴露了两处
mock e2e 覆盖不到的前端缺陷——**同一个根因**：`classifyLink` 要求路径里有分隔符/盘符/`~`，
而它被用在了**已经确认存在**的路径上。

- [x] **T14a** 已渲染的链接右键不出菜单。`.file-link` / `.dir-link` 只在
  `ide.probePaths` 确认磁盘存在后才被加上 class 与 `data-path`
  （`Markdown.tsx:1311`），但 `onContainerContextMenu` 仍把它交给
  `classifyLink` 判一次 → `hello.py`（无分隔符）被判成 `not-a-path` → 右键不出菜单。
  修法：已渲染的链接走 **trusted** 通道（与 chip / 工具卡片同一口径），
  **不放宽分类器**（否则 `README` / `v1.2` 会变成候选）。抽出可测纯函数
  `shouldInterceptContextMenu`，新增 `useLinkContextMenu.test.tsx`（5 例）。
- [x] **T14b** 反引号里的单文件名不成链接。`` `hello.py` `` 已被 `INLINE_FILE_RE`
  严格锚定（`^...$` + 必须带扩展名），却又被 `classifyLink` 挡掉，而后端探测
  完全正确（`hello.py` → `kind=file`）。修法：新增 `inlineCodePath`
  （`lib/linkPaths.ts`）——反引号 token **不要求分隔符**，但仍排除互联网路径
  （scheme / 协议相对 / 带路径的裸域名 / 邮箱，且先剥行号后缀再判，
  否则 `hello.py:12` 会被 scheme 规则误杀）。新增
  `Markdown.inlinePath.test.ts`（7 例）；`Markdown.tsx` 里的 `INLINE_FILE_RE` /
  `isLinkablePath` 死代码已删。
- [x] **T14c** 门禁：`npm run typecheck` 干净；`npm test` **868 全绿**（64 文件）；
  `npx playwright test link-context-menu` **18 全绿**；`./gradlew test` 全绿。
- [x] **T14d** 复制出的路径是分隔符混搭（用户真机反馈）。复制到的是
  `C:/Users/u/IdeaProjects/untitled\file-one.txt`——**项目根带正斜杠、拼接用反斜杠**。
  根因：`resolveAbsolute` 只对链接文本做 `unifySeparators`，**没对 `root` / `home`
  做**；而 `project.basePath` 在 Windows 上返回正斜杠（IntelliJ VFS 口径），
  `collapse` 又只按 `\` 切分，混搭被原样保留。磁盘上能打开（Windows 接受混搭），
  但复制出来的路径不可用。修法：`resolveAbsolute` 对 `root` / `home` 先按 OS 统一；
  `collapse` 在 Windows 上先 `replace('/', '\\')` 再折叠（防御：任何漏网的正斜杠
  都不会进结果）。**非 Windows 上 `\` 仍不改动**（合法文件名字符）。
  新增 6 条单测（正斜杠 root / 混合+尾分隔符 root / 非 Windows root 不改写 /
  UNC root / 正斜杠 home / 正斜杠 root 取盘符），先红后绿；
  `./gradlew test` 全绿（`PathNormalizerTest` 34 + `PathRevealTest` 13）。

## T12 门禁与真机

- [x] **T12a** `cd web && npm run typecheck` 干净；`npm test` **868 全绿**（64 文件）；
  `npx playwright test link-context-menu` **18 全绿**（含 T13 的 4 条新用例）。
- [x] **T12b** `./gradlew test` 全绿（含新增 28 + 13）；
  `./gradlew verifyPlugin` 见本轮结论（复核 T0a）。
- [x] **T12c** 真机验收（PyCharm 2026.3，真实 JCEF 桥接 + 真实文件系统）：
  `node scripts/verify-link-menu-real.mjs --cdp http://127.0.0.1:9223` **17/17 全绿**。
  覆盖：插件加载与工具窗可用、桥接为真实 `jcef`、文件链接右键三项菜单、
  Windows 上「在文件管理器中显示」可用（真实平台能力 `canRevealFile=true`、
  文件管理器「资源管理器」）、菜单四边在视口内、点完菜单项即关闭、
  目录链接两项菜单（无「在 IDE 中打开」）、目录左键不做任何事、
  不存在的路径不成链接、复制路径后菜单关闭、非链接处右键不拦截。
  真实 `ide.revealPath` 返回：`hello.py` → `{ok:true, mode:"select"}`、
  `.idea` → `{ok:true, mode:"open"}`、不存在 → `not-found`、
  类型不符 → `kind-mismatch`。
  **未做**：资源管理器窗口的**视觉**确认（Windows 下 `SHOpenFolderAndSelectItems`
  在已有 explorer 进程内开窗口，不新增进程；本会话拿不到窗口标题，
  已用桥接返回值证明动作被发起并成功返回）；Linux 降级提示（Windows 上不适用）。
- [ ] **T12d** 全绿后提交（conventional commits，引用 `(#19)`）；
  **推送前问用户**（提交纪律）。**未提交，等用户发话。**

## T15 改成 CEF 原生右键菜单（2026-12-05 用户定稿）

用户口径：右键菜单改用**原生**。参照 `feat/in-app-browser` 的 URL 链接菜单。

- [x] **T15a** 取证：浏览器分支用 `CefContextMenuHandlerAdapter` 往 `CefMenuModel`
  **追加**条目（F-211 教训：清空 model 会删掉「在新标签打开 / 复制链接地址 /
  保存图片」），路径来自 `params.linkUrl`。但我们的链接是 `<span data-path>`
  （**无 href**）——`javap` 取证 `CefContextMenuParams` 全部字段里**没有任何**
  能给出 `data-path` 的，照搬 `onBeforeContextMenu` 必然拿不到路径。
  结论：给链接补 `href="pi-path:<encoded>"`（自定义 scheme），路径才进得了 `linkUrl`。
- [x] **T15b** Kotlin 决策层 `LinkMenu`（纯函数，可单测）：`decide(normalized, caps)`
  → 文件三项（显示 / 在 IDE 打开 / 复制路径）、目录两项（打开目录 / 复制路径，
  **无**「在 IDE 中打开」）、`kind=NONE` **不出菜单**、能力不足**保留但置灰**（FR-8b）。
  新增 `LinkMenuTest`（11 例）全绿。
- [x] **T15c** `PiAgentPanel`：`contextMenuHandler` 追加条目（`addSeparator` +
  `addItem` + `setEnabled`），`onContextMenuCommand` 按 `commandId` 分发，
  未知 id 返回 `false` 交还 CEF；`linkHandler` 见到 `pi-path:` 一律**取消导航**；
  复制走 IDE 侧 `CopyPasteManager`（不再依赖 JCEF 的 `execCommand` 激活窗口）。
  注册 / 注销成对。
- [x] **T15d** 失败反馈改用 **IDE 气球通知**：原生菜单点完即消失，无法「留在菜单里
  显示原因」。文案走 `PiAgentBundle`（en + zh_CN 各 13 键）。
- [x] **T15e** 前端：三处链接（正文 / 工具卡片 / Composer chip）改为
  `<a href="pi-path:…">`；反引号 token 外层包 `<a>`（`<code>` 挂不了 href）；
  右键**不再拦截**（拦截 = 没有菜单）；左键 `preventDefault` 拦住 `pi-path:` 导航。
  删除 `LinkContextMenu.tsx` / `useLinkContextMenu.tsx` 及样式。
  新增 `piPathHref` / `parsePiPathHref` + 4 例往返测试（含中文 / 空格 / UNC / 反斜杠）。
- [x] **T15f** 门禁：`npx tsc --noEmit` 干净；`npx vitest run` **851 全绿**（62 文件）；
  `npx playwright test link-context-menu ui-hardening tool-card-fold` **20 全绿**；
  `./gradlew test` 全绿。`ui-hardening` 的「真 button」断言按新形态改写
  （`<a href>` 同样可 Tab 聚焦 + Enter 触发，键盘可达性未退化）。
- [x] **T15g** 真机验收（**已做，2026-12-06 用户手动确认通过**）：菜单外观、置灰项、
  真实动作（选中文件 / 开目录 / 复制）在真 IDE 里人工点过一遍，全部正常。
  （原生菜单不在 DOM 里，CDP 看不到，只能真机确认——2026-12-06 由用户手动完成。）
- [x] **T15i** 复核改造引入的三处回归（改成 `<a href>` 之后的连带影响），按 TDD 修：
  1. **`pi-path:` 在 popup 通道未被拦截**（真实缺陷）：`onBeforePopup` 只判了
     localhost，中键 / Ctrl+点击会把 `pi-path:…` 交给 `BrowserUtil.browse` →
     系统浏览器收到不认识的 scheme。把 scheme 判定与解码收进 `LinkMenu`
     （`PI_PATH_SCHEME` / `isPiPathUrl` / `decodePiPath`），**两条通道共用**，
     面板里重复的私有解码与常量删除。新增 3 例（scheme 识别 / 往返解码 /
     外来的与坏编码返回 null）。
  2. **`.ref-token` 多出下划线**：chip 从 `<span>` 换 `<a>` 后继承 UA 的
     `text-decoration: underline`，而 `.ref-token` 从未声明 `text-decoration`。
  3. **`button.tool-file-link` 整条规则失配**：元素已不是 `<button>`，
     `padding: 0` / `text-align: left` 静默丢失。搬到 `.tool-file-link`。
  新增 `web/src/lib/linkStyles.test.ts`（4 例 CSS 文本断言，仓库无 DOM 环境）。
  门禁：typecheck 干净；vitest **855**（63 文件）；e2e **20**；`gradlew test` 绿；
  `verifyPlugin` 5 个 IDE 全 Compatible。
- [ ] **T15h** 提交（等用户发话）。

## 后续迭代（不在本轮）

- `file://` URI 支持（需百分号解码）。
- 归档内路径（`jar:…`）。
- 环境变量展开（已定稿不做，如需另开 issue）。
- IDE 项目树定位（Q7）。
