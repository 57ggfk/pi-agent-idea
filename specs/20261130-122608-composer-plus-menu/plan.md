# 技术方案：Composer 「+」加号菜单（第一版）

> 立项时间：2026-11-30 · 目录：`20261130-122608-composer-plus-menu`
> 范围拍板：**统一菜单**（后续已扩展：新增 `ide.pickFiles` / `files.takeClipboard` 两个桥接方法，见 §2.8）

## 1. 调研结论（2026-11-30，本机读码 + 官方文档取证）

### 1.1 竞品对照

完整证据见 `out/plus-menu-research/competitors-all.json`（37 条结论，36 条 verified）。
下表是提炼后的对照，**每条都有文件:行号或文档 URL 支撑**。

| 竞品 | 入口 | 形态与类别 | 证据 |
|---|---|---|---|
| **JetBrains AI Assistant** | **Add attachment button** | 「按类别 → 再选具体项」两级：Files and Folders / Add Image / **Add context from UI**（终端、工具窗、控制台输出）/ Database Schema；菜单带 Search 字段，字段既搜条目也触发「context-related actions」 | `jetbrains.com/help/ai-assistant/ai-chat.html`：「Add attachment button – allows you to manually add files, folders, images, symbols, or other elements as context」；`chat-mode.html`：「select the category of attachment, and the item you want to add」 |
| **ZCode** | **+ 按钮**（lucide `plus`，aria「添加上下文」/「Add context」） | **一个多 section 弹层**：section1「添加」= 附件(paperclip) / 目标 / 工作流；随后 section「插件」「文件」「会话」。每个 section 是独立异步 provider，有 loading/errorText/emptyText，**空 section 不渲染** | `C:/Users/Administrator/.zcode/zcode-renderer.js` @3390081（section 数组）、@3394380（+ 按钮）、@3390081 `var nen={goal:{id:'add-goal',...},workflow:{id:'add-workflow',...}}`；i18n `chat.composer.actionMenu`=添加上下文 |
| **MiniMax Code** | **+ 按钮**（testid `attach-button`） | 参考类（**添加文件或图片**〔文件与图片合并一项〕/ 资料空间 / 添加到项目 / 技能 / 插件）+ 操作类（压缩 / 目标模式 / 计划模式 / 环境变量）。技能、插件做成二级子菜单（`plus-menu-skills-trigger`） | app.asar `out/_next/static/chunks/56983-760574f16cb5adfc.js` @276042/@276400/@276700/@276900/@278600/@434034；i18n `message.input.add_files_or_photos`=添加文件或图片 |
| **Cursor** | 回形针「Add files」 | **没有 + 按钮**。引用全走 @ 菜单，分类原文：**Files & Folders / Docs / Terminals / Past Chats / Branch (Diff with Main) / Browser / Projects** + 动作型 Summarize / Agent Review / Open Browser。有 `composer.openAddContextMenu` 命令但**无 UI 消费者**（死命令） | `workbench.desktop.main.js` @2871780（标签映射 `W5={...files_and_folders:"Files & Folders",terminal:"Terminals",composer:"Past Chats",playwright_mcp:"Browser",projects:"Projects"}`）、@22517870-22520000（分区构造）、@27728842（死命令）；`cursor.com/docs/context/@-symbols` 双向确认 |
| **Claude Code** | 无（CLI/TUI） | @ 走多类型扁平列表（file/directory/mcp_resource/mcp_resource_template/agent/peer）；斜杠命令按 **config/action/info/agent/skill 五类**分桶；**skill 用 / 调用**（`/skill-name`），不进 @ | `claude.exe` @369882368/@369881978/@347378005、@331064913（分类注册表 + `KQl(e){if(e.type==="prompt")return"skill"}`）；`code.claude.com/docs/en/skills`：「You invoke a bundled skill by typing / followed by the skill name」 |
| **Codex CLI** | 无 | **统一提及弹窗**（`mentions_v2`）：类别 Plugin/Skill/Task/File/Dir + **三个过滤页签**（All Results / Filesystem Only / Plugins）；`$`=skill、`@`=plugin/task；图片**只能粘贴**（无菜单） | `codex-rs/tui/src/bottom_pane/mentions_v2/candidate.rs` 的 `enum MentionType` + `fn label`、`search_mode.rs` 的 `enum SearchMode`、`mod.rs` 注释「The unified mention popup used by default in the TUI」；`developers.openai.com/codex/skills`：「type $ to mention a skill」 |
| **Claude Code 桌面端** | + 菜单 | 已知只有「Add folder」一项 | `claude.exe` @171672927：「ask them to use \"Add folder\" beside the message box (it may be in the \"+\" menu)」 |
| Qoder / Trae CN / Zed / WorkBuddyAI | — | **本机无法取证**（安装物无可 grep 的 UI 产物），标 reported | 见 `competitors-all.json` 最后一条 |

### 1.2 从竞品学到的六条（直接影响设计）

1. **三入口分工是行业共识，不是我们的发明**：
   `@` = 把什么交给模型；`/` = 让模型做什么动作；**`+` = 改变会话/输入状态的操作**。
   证据：JetBrains 官方把 / 命令定义为「对当前上下文做某种动作」且明确「可与 @mentions 组合使用」；
   Claude Code 把 skill 放斜杠；Codex 把 skill 放 `$`。
   → **本 spec 的 `+` 菜单只放「加东西 / 换模式」，不放「引用项目文件」以外的引用语义。**
2. **「一个菜单混装多类别」是被公认的问题，解法是分区 + 过滤**：
   Codex 为此专门做了 `mentions_v2` 统一弹窗 + 三个 `SearchMode` 页签；
   ZCode 用多 section；MiniMax 的 **`@` 面板**用 8 个 `role="group"` 分组
   （注意：是 @ 面板的结构证据，不是它 + 菜单的证据）。
   → **本 spec 采纳 section 分区（FR-11），不做页签过滤（留到条目多起来时）。**
3. **技能不占 @ 的分类位**：Claude Code（/skill-name）、Codex（$skill）、
   JetBrains（agent 配置层）三家一致。
   **但要诚实记录一个反例**：Claude Code 的 `@` 补全里 **Skill 与 agent 同级出现**
   （见 `competitors-all.json` 中 Claude Code 那条的 items）——即它并非完全一致。
   本项目的取舍是「技能只从 `+` 菜单进，`@` 菜单不设技能分类」，
   这与 MiniMax Code 一致（它的 @ 面板也没有 skill 分组），但与 Claude Code 不同。
   → **`+` 菜单可以有「引用 Skill」（同 MiniMax），但 `@` 菜单里不加技能分类。**
4. **空分组必须不渲染**：ZCode 的 section 数组显式过滤空项。
   → FR-11。
5. **非图片文件的失败必须可见且要给出路**：Claude Code 对图片做前置格式校验
   （「File has an image extension but its content is not a valid PNG/JPEG/GIF/WebP」）；
   Codex 区分「传输层 32MiB 超限」与「格式不支持」两类失败；
   JetBrains 标出「20MB 上限」。
   → FR-4 给出明确提示**并指向可用路径**，不是只说「失败」。
6. **Windows 路径误触是真实痛点**：MiniMax 显式排除「/ 后跟路径形状」的误触
   （`if(/^[A-Za-z]/.test(i)&&/^\/[^/\s]+[\\/]/.test('/'+i))return eN`）。
   → 本 spec 的 `+` 菜单是**按钮触发**，天然没有这个问题；但若将来在菜单里加搜索框，
   搜索框输入不能触发 `@`/`/` 菜单（见 §3.4）。

### 1.3 本插件能力盘点（复用 vs 缺口）

完整盘点见 `out/plus-menu-research/local-capabilities.md`。摘要：

| 能力 | 现状 | 复用方式 | 本期缺口 |
|---|---|---|---|
| 添加文件/图片 | ✅ 浏览器 FileReader + 拖拽通道 | **新增** `ide.pickFiles`（IDE 原生选择器） | 非图片静默丢弃 → **变成 `@path` 引用**（FR-4 翻案） |
| 引用项目文件 | ✅ `Composer.tsx:1021-1036`/`1085-1107` | `insertRefTokens` / `resolveRefs` / 打开 @ 补全 | 无 |
| 执行 pi 命令 | ✅ `Composer.tsx:892-913` | `runBuiltinCommand`（`store.ts:1555`） | 8 条截断（`Composer.tsx:913`）、无分类 → FR-7 |
| 引用 Skill | ⚠️ 数据有、UI 无 | `manageApi.skillsList()`（`manage.ts:467`） | store 无 skill 列表 → 需新增 store 字段 |
| 非图片**附件**（直送模型） | ❌ | — | **pi 协议不支持** → 非目标；本期用**引用**代替 |
| 终端输出 / 项目结构 / 未提交改动 | ❌ | — | 需新桥接 → 非目标 |
| 网页抓取 | ❌ | — | 需抓取器 → 非目标 |
| 弹层基础设施 | ✅ `OptionsPopover.tsx:86-127` | 定位与关闭逻辑可复用 | 样式与键盘导航需新建 |

### 1.4 关键约束：pi 协议只支持图片附件

- `web/src/store/store.ts:1917-1924`：`{ type: "prompt", message: text }` +
  `command["images"] = [{ type: "image", data, mimeType }]`。
- `web/src/store/types.ts:41-49`：`ContentBlock` 只有 `text` / `thinking` / `image` / `toolcall`，
  **没有 document / file 成员**。
- → 「插入 PDF/Word 让模型直接看到」不是加个 Kotlin 桥接方法就能发出去的：
  要么 pi 上游先支持，要么转成文本走 message（那是 044 的折叠粘贴路径，已有）。
  **这是「非图片附件进非目标」的真正理由，必须写进 spec。**
- **但「非图片 → 文件引用」不需要新协议**：pi 自己会读 `@path` 指向的文件
  （045/018 的既有通道），引用要的是**磁盘上的绝对路径**，
  而网页的 `<input type="file">` 拿不到它（Chromium 不把路径暴露给渲染进程）。
  → 所以走 **IDE 原生选择器**（FR-3 翻案，见 §2.8）。

## 2. 设计

### 2.1 前端组件结构

```
web/src/components/PlusMenu.tsx        新组件：+ 按钮 + 弹层
web/src/lib/plusMenu.ts                纯逻辑：条目装配、分类、过滤、描述预算
web/src/lib/plusMenu.test.ts           对应单测
web/src/store/store.ts                 新增 skills 列表 state + loadSkills()
web/src/store/types.ts                 CommandInfo 等真源类型（必要时加 PlusMenuItem）
web/src/i18n/locales/{zh,en}.ts        新增 plus.* 键
web/src/styles.css                     .plus-menu 系列样式
```

**为什么新建组件而不是塞进 Composer.tsx**：`Composer.tsx` 已 1673 行，
再塞菜单会让它失控；且弹层有独立的定位/关闭/键盘生命周期。

### 2.2 菜单数据模型

```ts
// web/src/lib/plusMenu.ts（纯函数，无 React）
export type PlusMenuKind = "image" | "file-ref" | "skill" | "command";

export interface PlusMenuSection {
  /** 分类标题的 i18n 键（FR-11）。 */
  titleKey: string;
  /** 该分类下的条目。 */
  items: PlusMenuItem[];
}

export interface PlusMenuItem {
  kind: PlusMenuKind;
  /** 稳定标识（skill 名、命令名、文件路径）。 */
  id: string;
  /** 主标签（已本地化或原文）。 */
  label: string;
  /** 用途说明，受描述预算约束（FR-13）。 */
  description: string;
  /** 图标名（Icon.tsx 的 IconName）。 */
  icon: IconName;
  /** 可搜索的关键词（小写，用于过滤）。 */
  keywords: string;
}
```

**装配规则**（`buildPlusMenuSections` 纯函数，输入 store 快照，输出 sections）：

| Section | 内容 | 数据源 | 空时 |
|---|---|---|---|
| 「添加」 | 添加文件/图片 / 引用项目文件 | 静态 | 不空 |
| 「技能」 | `SkillInfo[]`（已启用、`!duplicate`） | `manage.skillsList` | **不渲染该 section** |
| 「命令」 | `BUILTIN_COMMANDS`（7 条）+ pi `get_commands` | `lib/builtinCommands.ts` + store | 不空 |

**section 分组拍板**：采用 **ZCode 的形态**——第一个 section 叫「添加」放**动作型**条目
（插图 / 引用文件），后面是**引用型** section（技能 / 命令）。
理由：ZCode 的 section1 是混合动作时用了动词性标题「添加」；若第一 section 里
同时有「插图」和「引用文件」和「技能」，标题就不能叫「附件」。

### 2.3 弹层定位与关闭（复用 OptionsPopover 的模式）

`web/src/components/OptionsPopover.tsx:86-127` 已经解决了本仓库最麻烦的弹层问题：

- 打开时 `document.querySelector(".app")` 实测容器 rect（宪法 III：不按滚动条宽度猜），
  再 `minLeft/maxLeft` 钳制 `left`，用 `maxHeight` 限制顶部不越界；
- `document` 级 `mousedown` 关闭 + `keydown` Esc 关闭（`OptionsPopover.tsx:69-77`）；
- `resize` + `ResizeObserver` 重新定位。

`PlusMenu` **沿用这套逻辑**，差别只在：
- **锚点是 `.composer-inner` 的顶边**（`OptionsPopover.tsx:111-114` 的真实做法：
  `inner.getBoundingClientRect().top`），**不是**触发按钮本身——触发按钮在
  控制行底部，锚它会把菜单压到输入框上；也不是 `.composer-inner` 的左下角
  （那是整个输入框盒子，会让菜单从输入框左侧升起、盖住输入框）；
- 高度向上生长（`bottom: calc(100% + 6px)` 那种），宽度自适应内容但有 `max-width`；
- 触发点在左下角 → 菜单**向左上**展开，需钳制 `left >= bounds.left + margin`；
- **窄窗口降级**：`OptionsPopover.tsx:98` 的宽度下限 `Math.max(160, bounds.width - margin*2)`
  在 `.app` 宽 < 176px 时必然溢出——`PlusMenu` 的下限改为
  `Math.min(300, bounds.width - margin*2)`，**下限永远小于可用宽度**，
  并允许条目换行（FR-9）。

**不复用**的部分：`OptionsPopover` 的 `.options-row` 样式是开关行，
菜单项是「图标 + 标题 + 说明」的两行结构，需要新样式。

### 2.4 键盘与焦点（FR-8）

- 打开菜单时**输入框保持焦点**（不在菜单里放输入框，第一版靠点击定位）；
- 焦点保持靠「+」按钮的 `onMouseDown` + `preventDefault()`
  （沿用 `Composer.tsx:161-165` 的既有做法）；
- 菜单容器 `role="menu"`，条目 `role="menuitem"`；高亮用 `aria-activedescendant`
  指向当前项（焦点始终在 textarea，**不移动 DOM 焦点**）；
- **键盘处理只有一处**：`↑/↓/Enter/Esc` 全部放在 **textarea 的 `onKeyDown`**
  （`Composer.tsx:1509`）最前面，**不另起 document 级键盘监听器**。
  理由：textarea 的 onKeyDown 在 @/`/` 菜单命中时会拦 ArrowDown/ArrowUp/Enter 并
  `preventDefault()`（`Composer.tsx:1512-1526` / `:1537-1551`），
  但**不 `stopPropagation()`**——document 级监听器仍会收到同一事件，
  导致**一次 Enter 同时执行菜单项并发送消息**（`Composer.tsx:1582-1585` 的 `doSend()`）；
- 关闭后焦点回到输入框（`taRef.current?.focus()`）。

**为什么不在菜单里放搜索框**（对齐 §1.2 第 6 条）：搜索框会引入
「输入 `@`/`/` 触发既有菜单」的冲突，需要额外的输入源区分逻辑。
第一版用「点菜单项 → 打开既有的 @ 补全菜单」来提供文件搜索能力（FR-5），
skill 搜索推到第二版（tasks T12）。

> **注**：FR-5 的实现要点——`+` 菜单选「引用项目文件」后，需要让 `@` 补全菜单打开。
> 现有 `@` 菜单由 `atOpen = atQuery !== null && !fileDismissed` 驱动
> （`Composer.tsx:915-917`），即**必须先有 `@query` 文本**，且 `AT_QUERY_RE`
> （`Composer.tsx:81`）要求 `@` 在**文本末尾**且前一字符**非单词字符**。
> 因此插入的必须是 `@ `（**末尾带一个空格**）而不是裸 `@`——
> 若草稿是 `hello`，插成 `hello@` **匹配不上**（`o` 是 `\w`），必须插成 `hello @`。
> 这条路径**复用**既有 @ 菜单的全部逻辑（加载态、失败重试、空态），不新写。

### 2.5 插入语义的等价性（US2）

每类条目选中后的动作，全部**调用既有函数**，不新写插入逻辑：

| 菜单项 | 调用 | 与打字路径的关系 |
|---|---|---|
| 添加文件/图片 | `store.pickFiles()` → `ide.pickFiles`（IDE 原生选择器） | 图片进附件、非图片进 `@path` 引用 |
| 引用项目文件 | 插入 `@ ` → 既有 @ 补全 → `insertFile` | 与手打 `@` 完全相同 |
| 引用 Skill | 插入 `/skill:<name> ` 文本 | pi 侧 `parseSkillInvocation` 解析（见下） |
| 执行命令（内置） | `runBuiltinCommand(action)` | 与斜杠菜单选中内置命令完全相同 |
| 执行命令（pi 命令） | 插入 `/<name> ` 文本 | 与斜杠菜单选中该命令完全相同 |

**skill 插入的精确文本**：`/skill:<name> ` —— 末尾**一个**空格。

**真源是 pi 的 `parseSkillInvocation`，不是本仓库的 `skillDisplay.ts`**：
- pi 侧：`pi-coding-agent/src/extensibility/skills.ts:435-480`
  （首部形态 + `MID_PROMPT_SKILL_RE = /(^|\s)\/skill:([^\s/]+)(\s|$)/` 的中途形态；
  草稿以别的 `/` 命令或 `!`/`$` 本地执行前缀开头时**中途形态被禁用**），
  消费方 `src/modes/rpc/rpc-mode.ts:118-135` 的 `tryRunRpcSkillCommand`；
- 本仓库的 `lib/skillDisplay.ts:33-45` 的 `parseSkillBlock` 解析的是
  **pi 展开后**的 `<skill name="…" location="…">…</skill>` 块（用于显示与折叠），
  **不是**插入格式——不能拿它当插入格式的依据。
- 展开只对 **pi 已加载的 skill** 生效：`tryRunRpcSkillCommand` 用
  `session.skills.find(c => c.name === parsed.name)` 找，
  找不到就不展开、原文直送模型 → 插件的列表以 pi 的 skill 集合为准
  （`manage.skillsList` 返回的就是它）。

**去重**：`get_commands` 也会返回 `source:"skill"` 的条目
（`pi-coding-agent/src/extensibility/extensions/get-commands-handler.ts:55-67`，
条件 `skillsSettings.enableSkillCommands`，默认 `true`——
`src/config/settings-schema.ts:5135-5137`），名字是 `skill:<name>`。
「命令」section 必须过滤掉 `source === "skill"`，否则同一 skill 在两个 section
各出现一次、插入文本还完全相同（FR-6）。

### 2.6 非图片文件 → 文件引用（FR-4 / FR-15 翻案）

**关键事实**：三条通道里，**拖拽通道的非图片今天就已经是 `@path` 引用**
（`handleDrop` 把图片与非图片分开过滤，非图片走 `resolveAndInsert`）。
所以「非图片 → 引用」不是新发明，**只是把另外两条通道对齐到既有行为**。

| 通道 | 非图片怎么拿到**真实路径** | 本期结果 |
|---|---|---|
| 选择器（菜单） | `ide.pickFiles` → IDE 原生选择器直接给绝对路径 | **`@path` 引用** |
| 粘贴 | 浏览器只给文件名 → `files.takeClipboard` 读**系统剪贴板**的文件列表，按文件名唯一匹配 | **`@path` 引用** |
| 拖拽 | `files.takeDrop` 已有真路径 | **`@path` 引用**（不变） |

→ 改造要分三处：
1. **移除网页的 hidden file input**：它拿不到路径，留着只会让人以为能用；
2. `attachImages` 只收图片；非图片一律走引用通道；
3. 粘贴分支：非图片**不再 filter 掉**，改问 IDE 侧要路径。

- **图片判定**：选择器通道归 **IDE 侧**（`Files.probeContentType` + 扩展名兜底——
  Windows 认不出 heic，没有兜底它会被当成普通文件）；粘贴通道走浏览器给的 MIME
  （`judgeImageFile`）。**两条通道各认各的源头，互不覆盖**。
- **8MB 内联上限**：超过就不回传 bytes（图片太大不该被 base64 搬一遍）→ 给出提示。
- **配不上就提示**：剪贴板上没有那个文件名（或同名多个）→ 内联提示条，
  **列文件名，不列 MIME**（用户要知道**哪个**文件没放进去）。
- **不要**用 `alert`；用与 `tempRefWarning` / `bigPasteHint` 同一套内联提示条
  （`.paste-big-hint`），因为宪法要求错误可见且不打断。

### 2.7 store 变更

```ts
// web/src/store/store.ts
skills: SkillInfo[];                    // 来自 manage.skillsList
skillsStatus: "idle" | "loading" | "ready" | "failed";
loadSkills(): Promise<void>;
```

- `SkillInfo` 是 `web/src/manage.ts:237` 已有的类型——**直接复用，不新建**；
- `loadSkills()` 在 `+` 菜单**打开时**调用（不预先加载——skill 列表可能上百个，
  预加载会拖慢启动）；
- **「命令」section 同样需要三态**：数据源是 `get_commands`，状态在
  `commandsSource.status`（`Composer.tsx:933-940` 的 `slashMenuState` 已用它）。
  另注：pi 的扩展是**延迟加载**的（`store.ts:2851-2853` 注释：扩展加载完之前 pi 没有命令），
  菜单打开时命令列表**可能为空**——必须显示「暂无可用命令」而不是空白分组；
- **「技能」与「命令」两处都要用 `MenuNotice` 的三态，但 `MenuNotice` 目前是
  `Composer.tsx:123` 的模块内私有函数、且文案硬编码二元分支
  （`Composer.tsx:139` 的 `label === "files" ? ... : "composer.menu.commands"`）**
  → 必须先把它导出或抽到共享文件，并把 label 分支扩展到支持「技能」/「命令」
  （tasks T1b）。重试按钮沿用 `onMouseDown` + `preventDefault()`
  （`Composer.tsx:162-165`，注释明说「textarea must not lose focus first」）。

### 2.8 双端契约同步（宪法 I）

**本期新增两个 Kotlin 桥接方法**——FR-3 已翻案，理由见 spec §4 的「范围」行：

| 能力 | 桥接方法 | 状态 |
|---|---|---|
| 项目文件列表 | `files.list` | 已存在（`bridge/types.ts:35`） |
| 路径解析 | `files.relpath`（`resolveRefs`） | 已存在且**已补进** `BridgeMethod` 联合 |
| **文件选择器** | `ide.pickFiles` | **新增**（Kotlin `IdeFilePicker.kt`） |
| **剪贴板上的文件路径** | `files.takeClipboard` | **新增**（Kotlin `IdeClipboard.kt`） |
| skill 列表 | `manage.skillsList`（`bridge/types.ts:81`） | 已存在 |
| pi 命令 | `rpc.request` → `get_commands` | 已存在 |

**为什么必须有 IDE 侧**：网页里的 `<input type="file">` 只给得出文件名，
Chromium 出于安全不把绝对路径暴露给渲染进程（`IdeFileDrop.kt` 的注释记着同一件事，
那正是拖拽通道要另开一条 IDE 侧路径的原因）。而「非图片 → 文件引用」要的
**正是磁盘上的真实路径**——引用要能被 agent 读到、也能被 agent 改。

**契约形状（两边字段名严格一致，宪法 I）**：

```
ide.pickFiles   → { files: [{ path, name, mimeType, size, image, data? }] }
files.takeClipboard ( { names: string[] } )
                → { matches: [{ name, path }] }
```

- `path`：磁盘上的绝对路径（引用指向它）。
- `image`：**操作系统**的判定（`Files.probeContentType` + 扩展名兜底）。
- `data`：图片的 base64（不带 `data:` 前缀）；超过 8MB 内联上限就没有这个字段。
- `files.takeClipboard` 按文件名**唯一匹配**：同名多个就**不配**
  （指错文件比不指更糟）。

> **注（既有契约漏洞，已顺带修复）**：`files.relpath` 曾是**裸字符串调用**，
> 不在 `bridge/types.ts` 的 `BridgeMethod` 联合里。本期补进去了。

## 3. 测试策略（断言先行，红→绿）

### 3.1 单元测试（vitest）

- `web/src/lib/plusMenu.test.ts`
  - `buildPlusMenuSections`：四类条目的产出、section 顺序、空 skill 时不渲染 section、
    内置 7 条命令全在、pi 命令**不受 8 条截断**（造 12 条 pi 命令，断言 12 条都在）。
  - **命令 section 过滤 `source === "skill"` 的条目**（FR-6 去重）。
  - 描述预算：100 字描述被截断到预算长度；**条目不裁剪**（全部保留、靠滚动到达）。
  - 文件类型判定：`.txt` / `.pdf` / `.png` / MIME 空但扩展名 `.jpg` 各自的判定与提示键。
  - **合并条目**：`attach` 一条覆盖文件与图片（关键词含 file/image/photo/picture）。
  - skill 过滤：`name` 大小写不敏感匹配；`enabled=false` 与 `duplicate=true` 被排除。
  - **弹层层级状态机**（`activeMenu`）：`plus > file > slash` 的裁决、
    Esc 只关最上层、层级外的键盘事件被忽略（FR-8 / FR-10）。

### 3.2 e2e（playwright）

新增 `web/e2e/plus-menu.spec.ts`：

- 加号图标渲染；点击弹出菜单；≥4 条且各有 `data-testid` 与 aria-label；
  触发按钮有 `aria-expanded`。
- 键盘：↓↑ 移动高亮、Enter 执行、Esc 关闭、点外部关闭；**输入框保持焦点**。
- **Enter 不双发**：菜单开着按 Enter **只执行菜单项**，**不发送消息**
  （FR-8 —— 现状 document 级监听会双触发）。
- 「添加文件/图片」：菜单路径 → 图片卡 → 发送后 transcript 有图（与粘贴路径一致）。
- 「添加文件/图片」选**非图片**文件 → **变成 `@path` 引用**（断言输入框里有 `@路径`，且没有提示条）。
- 粘贴**非图片**文件 → 同样变成 `@path` 引用。
- **粘贴非图片文件** → 同样出现提示（FR-15）。
- 「引用项目文件」：菜单路径的 token 与 @ 路径的 token **逐字相同**
  （两个空格尾随，FR-5a）。
- 「引用 Skill」：列出 skill，选中后输入框文本 === `/skill:<name> `（**一个**空格）。
- 「执行命令」：造 12 条 pi 命令，断言菜单里能选到第 9 条之后的那条。
- **几何断言（宪法 II）**：菜单 rect 的 left/top/right/bottom 四边界都落在 `.app` 内；
  `.app` rect 宽 320px 时成立；`.app` rect 宽 200px 时**不溢出**（FR-9 降级）；
  菜单 rect 不与输入框 rect 相交（不遮挡）。
- 互斥：@ 菜单开着点 + → @ 菜单消失；+ 菜单开着打字 → + 菜单消失且字符进输入框；
  **OptionsPopover / ModelPicker / ThinkingPicker 与 + 菜单互斥**（FR-10）；
  输入 `"/@foo"` 时**只有一个**菜单可见（FR-10 修既有缺陷）。

### 3.3 真机（MANUAL_TEST.md）

- JCEF 下菜单定位（CEF 滚动条宽度差异不能让它越界）；
- 真实 IDE 里 `manage.skillsList` 在非 manage tab 能取到 skill；
- 浅色/深色主题下图标与说明可读。

### 3.4 回归

既有 e2e 全量（chat / composer-refs / slash-builtin / model-picker / image-preview /
queue / ui-polish 等）必须全绿——本次动了 `Composer.tsx` 的 addFiles 与控制行。

## 4. 风险与边界

| 风险 | 缓解 |
|---|---|
| 菜单越出工具窗口（历史上 UI_ISSUES.md 出现过「菜单被画到工具窗口外」） | 打开时实测 `.app` rect 再钳制（§2.3），e2e 断言四边界；**窄窗口降级**用 `Math.min(300, bounds.width - 2*margin)` 而非 `OptionsPopover` 那个会溢出的 `Math.max(160, ...)` 下限 |
| 菜单遮挡输入框 | 锚 `.composer-inner` **顶边**（`OptionsPopover.tsx:111-114` 的真实做法）而非触发按钮；e2e 断言 rect 不相交 |
| skill / 命令列表把菜单撑爆 | 描述预算 + **不裁剪、全滚动**（FR-13）；菜单有 `max-height` 与滚动 |
| 命令列表为空（pi 扩展延迟加载，`store.ts:2851-2853`） | 显示「暂无可用命令」而不是空白分组（FR-13b） |
| `@` 菜单与 `+` 菜单同时开；`@` 与 `/` 本身就能同时开（既有缺陷） | `activeMenu` 单一真源（FR-10）；e2e 覆盖 `"/@foo"` 只显一个菜单 |
| Enter 双发（菜单执行 + 发送消息） | 键盘只留 textarea 的 `onKeyDown` 一处（FR-8）；e2e 断言菜单开着时 Enter 不发送 |
| `addFiles` 改造影响既有粘贴/拖拽路径 | 三个通道各自预筛情况不同，逐条区分（§2.6）；**非图片统一变成引用**；既有 image e2e 全绿为门禁 |
| 网页的 hidden file input 被移除 | 网页的 `<input type="file">` 拿不到绝对路径，而引用需要它——留着会让人以为能用。既有 13 处 e2e 的 `setInputFiles` 改走 mock 的 `ide.pickFiles`（`e2e/helpers/attach.ts`） |
| skill 在「命令」与「技能」两处重复 | 「命令」section 过滤 `source === "skill"`（FR-6） |
| 与 018 的历史决定冲突 | spec §4 已记录重新打开的理由；issue 里写明 |

## 5. i18n 键清单（FR-12：先列清单再实现，不许随手起名）

| 键 | 用途 |
|---|---|
| `plus.button.aria` | 加号按钮的 aria-label / tooltip（「添加内容」类语义，不暗示只收附件） |
| `plus.section.add` | section 标题「添加」 |
| `plus.section.skill` | section 标题「技能」 |
| `plus.section.command` | section 标题「命令」 |
| `plus.item.attach.label` / `.desc` | 「添加文件/图片」的标题与用途说明（图片与任意文件**合并为一条**） |
| `plus.item.fileRef.label` / `.desc` | 「引用项目文件」的标题与用途说明 |
| `plus.item.skill.label` / `.desc` | 「引用 Skill」的标题与用途说明 |
| `plus.item.command.label` / `.desc` | 「执行命令」的标题与用途说明 |
| `plus.state.loading` | 加载中提示行 |
| `plus.state.failed` | 加载失败提示行 |
| `plus.state.retry` | 重试按钮 |
| `plus.state.noCommands` | 「暂无可用命令」 |
| `plus.error.unsupportedType` | **位置未知**的非图片文件的提示正文（列文件名，不列 MIME） |
| `plus.error.imageTooLarge` | 图片大到装不下时的提示正文 |

zh/en 必须同步落键（`web/src/i18n/locales/en.ts` 为基准字典，`satisfies` 强制同步）。
