# Feature Specification: Composer 「+」加号菜单（第一版）

**Feature Branch**: `[20261130-122608-composer-plus-menu]`

**Created**: 2026-11-30

**Status**: Draft（立项）

**GitHub Issue**: [#17](https://github.com/57ggfk/pi-agent-idea/issues/17)

**Input**: User description: "左下角的附加按钮功能太简陋，改成加号，支持添加很多种类别的内容，比如说插入附件、插入图片，执行/命令 引用skill等等，执行@符 引用项目文件等等。"

## 1. 问题

composer 左下角只有一个回形针按钮（`web/src/components/Composer.tsx:1603-1611`），
点了打开一个 `accept="image/*"` 的原生文件选择器（`Composer.tsx:1356-1366`），
只能插图片。三处具体的简陋：

1. **能力面窄**：插件已有的引用文件、斜杠命令、skill 三条通道都得靠**打字前缀**发现
   （`@` / `/` / `/skill:`），没有统一的「我能往这条消息里加什么」的入口。
2. **静默失败**：挑到非图片文件时 `addFiles()` 直接 `continue`
   （`Composer.tsx:1041`），**没有任何用户可见提示**——用户以为插进去了，其实被丢了。
3. **语义错位**：回形针只暗示「贴附件」，但插件真正的价值在「把项目上下文交给 agent」。

竞品对照（本机取证，证据见 `plan.md` §1）：

| 竞品 | composer 附加入口 | 形态 |
|---|---|---|
| JetBrains AI Assistant | **Add attachment button** | 按钮 → 选类别（Files and Folders / Add Image / Add context from UI / Database Schema）→ 选具体项 |
| ZCode | **+ 按钮**（lucide `plus`，aria「添加上下文」） | 一个多 section 弹层：section1「添加」（附件/目标/工作流）+ 引用型 section（插件/文件/会话） |
| MiniMax Code | **+ 按钮**（testid `attach-button`） | 参考类（文件或图片/资料空间/项目/技能/插件）+ 操作类（压缩/目标模式/计划模式/环境变量） |
| Cursor | 回形针「Add files」 | **没有 + 按钮**；引用全走 @ 菜单（Files & Folders / Docs / Terminals / Past Chats / Branch / Browser / Projects） |
| Claude Code CLI | 无 | @ 走文件引用，/ 走命令与 skill，/mention 走文件 |
| Codex CLI | 无 | @ 统一提及弹窗（Plugin/Skill/Task/File/Dir + 三个过滤页签），/ 走命令，$ 走 skill |

**JetBrains AI Assistant 与 pi-agent-idea 同构**（IDE 内嵌 AI + 按类别选附件），
ZCode 与 MiniMax Code 都已落地「一个 + 按钮 + 多类别菜单」。Cursor 与两个 CLI
刻意不做——因为纯终端里「打字唤起」就够了；IDE 里有文件树、选区、终端输出，
手动挑文件的价值不如「一次性表达多意图」。

## 2. 用户故事与验收行为

### US1 一眼看到「能加什么」（Priority: P1）

用户在 composer 左下角看到一个**加号**按钮。点开是一个**统一菜单**，
列出当前能加进这条消息的所有类别——图片、项目文件、skill、命令——
每项带图标与一句用途说明。用户不必先知道该打 `@` 还是 `/`。

**为什么是 P1**：这是本需求的核心价值。用户原话「支持添加很多种类别的内容」，
指的就是这个菜单；换图标只是形态，菜单才是功能。

**独立可测**：点开 + 菜单，能看到 ≥4 个类别条目，每条有图标与说明；关闭后输入框内容不变。

**验收场景**：

1. **Given** 一个空闲的 composer，**When** 点加号，**Then** 弹出一个菜单，
   至少包含「添加文件/图片」「引用项目文件」「引用 Skill」「执行命令」四项，每项有图标与说明文字。
2. **Given** 菜单已打开，**When** 按 Esc，**Then** 菜单关闭、输入框内容不变、焦点回到输入框。
3. **Given** 菜单已打开，**When** 点击菜单外部，**Then** 菜单关闭。
4. **Given** 菜单已打开，**When** 按 ↓/↑，**Then** 高亮项随之移动，
   **When** 按 Enter，**Then** 选中项被执行。

### US2 加进去的东西真的能发出去（Priority: P1）

用户从菜单里加的东西，和打字加的东西**完全等价**——图片进图片通道，
文件引用进 `@path` token，skill 进 skill 展开，命令进 pi 的命令通道。
没有「从菜单加的」和「打字加的」两套行为。

**为什么是 P1**：这是「统一菜单」能否取代分散入口的前提。若两套行为不一致，
用户会踩坑，菜单反而成了负资产。

**独立可测**：对每一类，菜单路径与打字路径产出的 transcript 一致。

**验收场景**：

1. **Given** 用户从菜单选了「添加文件/图片」并挑了一张 PNG，**When** 发送，
   **Then** transcript 里出现该图片，与粘贴图片的产物一致。
1b. **Given** 用户从菜单选了「添加文件/图片」并挑了一个 `.md`，**When** 选择完成，
   **Then** 输入框里出现指向该文件的 `@路径` 引用（**不是**失败提示），
   agent 读到的是那个文件本身。
2. **Given** 用户从菜单选了「引用项目文件」并挑了 `src/store/store.ts`，
   **When** 发送，**Then** transcript 里出现 `@src/store/store.ts` token，
   与手打 `@` 选中的产物一致。
3. **Given** 用户从菜单选了某个 Skill，**When** 发送，
   **Then** pi 收到的消息里该 skill 被展开，与 `/skill:<name>` 的产物一致。
4. **Given** 用户从菜单选了某条命令，**When** 选中，
   **Then** 该命令在插件内执行（行为与斜杠菜单选中同一条一致）。

### US3 非图片文件也能加进去（Priority: P1）

用户挑到**非图片文件**时，它**不是错误**——它变成一个指向磁盘原文件的引用，
agent 既能读它也能改它。这与拖拽通道今天的行为**完全一致**
（拖进来的 .md 早就是 `@path` 引用），也与 MiniMax Code 的
「添加文件或图片」一致（一个入口，文件自己决定自己去处）。

**为什么是 P1**：本需求点名的「简陋」就是「只能加图片」。
让非图片变成引用，用户要的「加任意文件」才真的成立。

**独立可测**：选一个 .txt 文件，输入框里出现 `@路径` 引用，且**没有**失败提示。

**验收场景**：

1. **Given** 用户在「添加文件/图片」里挑了一个非图片文件，**When** 选择完成，
   **Then** 输入框里出现该文件的 `@路径` 引用，**不**出现失败提示。
2. **Given** 用户**粘贴**了一个非图片文件，**When** 粘贴完成，
   **Then** 同样变成 `@路径` 引用（与选择器同义——见 FR-15）。
3. **Given** 用户挑了一个**支持**的文件（图片），**When** 选择完成，
   **Then** 出现图片卡，**不**出现任何失败提示。
4. **Given** 一个**位置未知**的文件（粘贴的、剪贴板上也找不到它），
   **When** 处理完成，**Then** 出现本地化提示，且提示里是**文件名**（不是 MIME 类型）。

### US4 三个入口互不打架（Priority: P2）

`+` 菜单、`@` 补全菜单、`/` 斜杠菜单三者并存。任何时刻只有一个菜单打开；
关闭优先级明确；`+` 菜单不劫持输入框的打字。

**为什么是 P2**：不做的话会出现两个菜单叠在一起、或 Esc 关错层的问题——
但这属于交互打磨，可以在本期做对，不必单独成一个 MVP。

**独立可测**：六个弹层两两组合地开关，断言任一时刻最多一个可见。

**验收场景**：

1. **Given** `@` 补全菜单打开，**When** 用户点加号，**Then** `@` 菜单关闭、`+` 菜单打开。
2. **Given** `+` 菜单打开，**When** 用户在输入框打字，**Then** `+` 菜单关闭，
   字符正常进入输入框（不被菜单劫持）。
3. **Given** `+` 菜单打开，**When** 按 Esc，**Then** 先关 `+` 菜单；
   **And** 再按一次 Esc，**Then** 才轮到 `@`/`/` 菜单（若它们开着）。
4. **Given** `OptionsPopover` / `ModelPicker` / `ThinkingPicker` 中任一个开着，
   **When** 用户点加号，**Then** 那一个关闭、`+` 菜单打开。
5. **Given** `+` 菜单打开，**When** 用户点 `OptionsPopover` 的按钮，
   **Then** `+` 菜单关闭、`OptionsPopover` 打开（**不得**两个同时可见）。
6. **Given** 输入框内容为 `"/@foo"`，**When** 渲染，
   **Then** **只有一个**菜单可见（现状 `@` 与 `/` 会同时为真——见 FR-10）。

### US5 菜单知道自己的边界（Priority: P2）

用户在窄工具窗口里打开菜单，菜单不越出工具窗口、不遮挡输入框；
skill 很多时菜单可滚动、描述会被截断而不是把菜单撑爆。

**为什么是 P2**：仓库宪法 II/III 明确要求弹层必须实测容器 rect 再定位，
且不允许用 `overflow:hidden` 掩盖溢出——这条必须落地，但它是几何正确性而非主功能。

**独立可测**：把 `.app` 的 rect 宽度**钳到 320px**（用 Playwright 设 viewport 宽度，
`.app` 是工具窗口容器、宽度随 viewport 变——断言直接量 `.app` 的 rect 宽，
不要用 viewport 宽度代替），打开菜单，断言菜单 rect 完全落在 `.app` 内。

**验收场景**：

1. **Given** `.app` 的 rect 宽度为 320px，**When** 打开 `+` 菜单，
   **Then** 菜单的四个边界都在 `.app` 的 rect 内，且菜单不覆盖输入框区域。
2. **Given** `.app` 的 rect 宽度为 200px（小于菜单最小宽度），**When** 打开 `+` 菜单，
   **Then** 菜单宽度被钳到 `.app` 宽减去两侧 margin，条目换行，**不溢出**。
3. **Given** 存在 50 个 skill，**When** 打开「引用 Skill」，
   **Then** 菜单可滚动、**50 条全部可达**、每条描述被截断到设定长度、菜单高度不超过上限。
4. **Given** 存在 40 条 pi 命令，**When** 打开「执行命令」，
   **Then** **40 条全部可滚动到达**（不因超限而整段不渲染、不裁剪）。

## 3. 功能需求

**FR-1** 回形针按钮改为**加号**按钮（`Icon name="plus"`，`web/src/components/Icon.tsx:162-167`
已有该图标），tooltip/aria-label 语义为「添加内容 / 添加上下文」类，
**不得**继续暗示「只收附件」。

**FR-2** 点击加号打开**统一菜单**（新组件 `web/src/components/PlusMenu.tsx`），
至少包含四类能力：**添加文件/图片**（图片与任意文件合并为一条）、
**引用项目文件**、**引用 Skill**、**执行命令**。
每条带图标 + 一句本地化用途说明。

**FR-3**（**已翻案**）菜单**新增两个 Kotlin 桥接方法**：
`ide.pickFiles`（IDE 原生文件选择器）与 `files.takeClipboard`（系统剪贴板上的文件路径）。
**理由**：网页里的 `<input type="file">` 只给得出文件名，拿不到绝对路径——
Chromium 出于安全不把路径暴露给渲染进程（仓库 `IdeFileDrop.kt` 的注释记着同一件事，
那正是拖拽通道要另开一条 IDE 侧路径的原因）。而「非图片 → 文件引用」要的**正是磁盘上的真实路径**：
引用要能被 agent 读到、也能被 agent 改。因此这条能力**必须**由 IDE 侧提供路径。
两个方法都必须同时声明在 `BridgeService.kt` 与 `web/src/bridge/types.ts` 的
`BridgeMethod` 联合里，字段名两边严格一致（宪法 I / V）。
其余三类条目仍复用既有通道：
项目文件 → `insertRefTokens` / `resolveRefs`；
Skill → `manageApi.skillsList()`（`web/src/manage.ts:467`，桥接方法 `manage.skillsList` 已存在）；
命令 → `store.runBuiltinCommand` 与 pi 的 `get_commands` 结果。

**FR-4**（**语义已反转**）「添加文件/图片」选到**非图片文件**时，它**不是错误**，
而是变成一个 **`@path` 文件引用**——指向磁盘上的原文件，agent 能读也能改。
**不得**再报「不能作为图片附件插入」。
图片 → 图片附件（pi 的 image block，协议零改动）；
非图片 → `@path` 引用（与拖拽通道**完全同义**，走既有的 `resolveRefs` + `insertRefTokens`）。
**唯一剩下的失败**：图片大到装不下（>8MB 内联上限）→ 给出本地化提示。
**适用范围**：文件选择器通道与粘贴通道**都**适用；
拖拽通道本来就是这个行为（`handleDrop` 把图片与非图片分开过滤，
非图片走 `resolveAndInsert`），不改动。

**FR-5** 「引用项目文件」第一版**只有一条路径**：打开现成的 `@` 补全菜单，
让用户搜索项目文件。实现上是在输入框末尾插入 `@ `（**末尾追加一个空格**，
保证 `AT_QUERY_RE`（`Composer.tsx:81`）能匹配——`@` 必须在行首或非单词字符之后），
然后由既有的 @ 菜单接管。
**「IDE 文件选择器」已在本期落地**（见 FR-3 的翻案）：`ide.pickFiles` 走
IDEA 原生的 `FileChooser`（EDT 上跑模态对话框，只选文件、可多选），
回传每个文件的绝对路径、名字、MIME 与（图片的）base64 内容。
**「目录选择器」仍不做** → 见 §5 非目标。

**FR-5a** 两条文件引用路径（@ 补全选中 `insertFile`、拖拽/粘贴 `insertRefTokens`）
**必须产出逐字相同的 token**：现状二者**不一致**——
`insertFile`（`Composer.tsx:1025`）产出 `@path `（**一个**空格），
`insertRefTokens`（`Composer.tsx:1088`）产出 `@path  `（**两个**空格）。
本期统一到 spec 045 的规则（单行内容 → **两个**空格），
即**修正 `insertFile` 的尾随**；这是对既有路径的行为变更，需配回归断言与 changelog 碎片。

**FR-6** 「引用 Skill」必须从 `manage.skillsList` 取列表，按 `name` 过滤搜索，
选中后插入的文本为 `/skill:<name> `（**一个**尾随空格，使 pi 解析出的 args 为空）。
**pi 的真实解析规则**（`pi-coding-agent/src/extensibility/skills.ts:435-480`
的 `parseSkillInvocation`）——这是插入格式的真源，**不是** `lib/skillDisplay.ts`：
- 首部形态 `/skill:foo bar` → name=`foo`、args=`bar`；
- **中途形态也支持**：`fix the bug /skill:foo focus on auth` → name=`foo`、
  args=`fix the bug focus on auth`（正则 `MID_PROMPT_SKILL_RE = /(^|\s)\/skill:([^\s/]+)(\s|$)/`）；
- 例外：草稿以别的斜杠命令开头（`/compact /skill:foo`）或以本地执行前缀开头
  （`!cmd` / `$ cmd`）时，**中途形态被禁用**，不解析为 skill 调用。
→ 因此插件插入 `/skill:<name> ` **在文本首部与中途都有效**；
但若草稿以 `/` 或 `!` / `$` 开头，**必须插在首部**才有效。
→ 插件的**列表**以 pi 已加载的 skill 集合为准（`manage.skillsList` 返回的就是
pi 的 skill 集合）；被 settings 排除的 skill pi 找不到，原文会直送模型。

**技能条目只在「技能」section 出现一次**：pi 的 `get_commands` 也会返回
`source:"skill"` 的条目（`get-commands-handler.ts:55-67`，条件是
`skillsSettings.enableSkillCommands`，默认 `true`——`settings-schema.ts:5135-5137`），
名字形如 `skill:pdf-tools`。若同时列出，用户会在「命令」section 看到
`/skill:pdf-tools`、在「技能」section 看到 `pdf-tools`，两条指向同一功能。
→ 「命令」section 必须**过滤掉 `source === "skill"` 的条目**，技能只从 `manage.skillsList` 出。

**FR-7** 「执行命令」必须列出**两类**：(a) pi 的 7 条内置命令
（`web/src/lib/builtinCommands.ts` 的 `BUILTIN_COMMANDS`）+ pi RPC `get_commands`
返回的 extension/prompt 模板命令（**过滤掉 `source === "skill"` 的条目**，见 FR-6）；
(b) **不受斜杠菜单当前 8 条截断限制**
（现状 `Composer.tsx:913` 的 `.slice(0, 8)`）。选中内置命令走
`store.runBuiltinCommand`，其余命令按斜杠菜单的既有语义插入文本。

**FR-8** 菜单项必须支持**键盘操作**：↑/↓ 移动高亮、Enter 执行、Esc 关闭；
打开菜单**不得**让输入框失去焦点到不可编辑状态（输入框仍可打字）。
**键盘处理必须只有一处**：↑/↓/Enter/Esc 全部放在 **textarea 的 `onKeyDown`**
（`Composer.tsx:1509`）最前面，**不得**另起 document 级键盘监听器。
理由：textarea 的 `onKeyDown` 在 @/`/` 菜单命中时会拦 ArrowDown/ArrowUp/Enter
并 `preventDefault()`（`Composer.tsx:1512-1526` / `:1537-1551`），
但**不 `stopPropagation()`**——document 级监听器仍会收到同一事件，
导致**一次 Enter 同时执行菜单项并发送消息**（`Composer.tsx:1582-1585` 的 `doSend()`）。
焦点保持靠「+」按钮的 `onMouseDown` + `preventDefault()`
（沿用 `Composer.tsx:161-165` 的既有做法）。
无障碍：高亮项用 `aria-activedescendant` 指向当前项（焦点仍在 textarea），
不靠移动 DOM 焦点（仓库既有的 listbox/option 先例见 `SessionOutline.tsx:80-85`）。

**FR-9** 菜单必须**不越出工具窗口**：打开时实测 `.app` 的 rect 再定位并钳制
（复用 `OptionsPopover.tsx:86-127` 的实测—钳制模式），**不得**用固定断点猜位置，
**不得**用 `overflow: hidden` 掩盖溢出。
**窄窗口降级**：`.app` 宽度小于菜单最小宽度时，菜单宽度必须**钳制到
`bounds.width - 2 * margin`**（`margin` = 8）并允许条目换行，
**不得**沿用 `OptionsPopover.tsx:98` 的 `Math.max(160, ...)` 下限——
那个下限在 `.app` 宽 < 176px 时必然溢出。

**FR-10** 菜单必须与**所有**其它弹层互斥，任一时刻最多一个可见：
`@` 补全菜单、`/` 斜杠菜单、`OptionsPopover`、`ModelPicker`、`ThinkingPicker`
（后三者各有独立的 document 级 mousedown 关闭，互不知道对方存在：
`OptionsPopover.tsx:63-77`、`ModelPicker.tsx:258-269`、`ThinkingPicker.tsx:36-39`）。
必须引入**显式的弹层层级状态**作为单一 truthy 源（层级顺序
`plus > file > slash`），由它决定谁可见、谁能响应键盘。
**单一真源的形态**：Composer 内一个 `activeMenu: "none" | "plus" | "at" | "slash"`
字段；`@`/`/` 菜单的**文本推导**（`atQuery` / `slashQuery`）只作候选，
最终可见性一律由 `activeMenu` 裁决——否则「推导」与「显式」混写无法保证互斥。
**Esc 分层关闭**：一次 Esc 只关**最上层**一个菜单（`plus` → `at` → `slash`）。
（注：现状 `@` 与 `/` 菜单**今天就能同时为真**——输入 `"/@foo"` 时
`atOpen="foo"` 且 `slashOpen=true`，`Composer.tsx:1224` 与 `:1269` 是两个独立 `if`。
本 FR 同时修正这个既有缺陷，US4 的验收覆盖它。）

**FR-11** 菜单的每条命令/文件/skill 条目必须带**分类标题**（section），
标题文案本地化；空分类**不渲染**（不留空分组）。

**FR-12** 新增的所有文案必须 zh/en **双语同步落键**，键前缀 `plus.*`，
并遵守现有的编译期强制同步机制（`web/src/i18n/locales/en.ts` 为基准字典）。
**键清单必须先列在 plan 里**（section 标题 ×4、4 个菜单项、每个菜单项的用途说明、
按钮 aria-label 与 tooltip、错误提示、loading/failed/empty 三态文案），
不允许实现时随手起名。

**FR-13** 菜单条目的**描述必须有长度预算**：超长截断（不换行撑高菜单）。
**条目数量策略（第一版无搜索框，故不裁剪）**：菜单**滚动**展示全部条目，
**不裁剪**——裁掉的条目用户无从找到（第一版搜索框见 §5 后续迭代）。
「命令」section 条目天然可能 30–60 条，**必须全部可滚动到达**，
不得因超限而整段不渲染。

**FR-13a** 「技能」section 的**加载态 / 失败态 / 空态**必须有明确约定：
- 加载中：section 标题**不渲染**，只在菜单底部显示一行 loading 提示
  （避免出现「只有标题没有内容」的半吊子分组）；
- 失败：显示可重试的提示行，重试按钮必须用 `onMouseDown` + `preventDefault()`
  （沿用 `Composer.tsx:162-165` 的既有做法——否则 textarea 先失焦）；
- 空：section **不渲染**（与 FR-11 一致）。

**FR-13b** 「命令」section 的数据源是 pi 的 `get_commands`，它有
**独立的 loading / failed / empty 三态**（`Composer.tsx:933-940` 的 `slashMenuState`，
数据源 `commandsSource.status`），**必须与 skill 一样处理**——
不能只给 skill 设计三态。
另外 pi 的扩展是**延迟加载**的（`store.ts:2851-2853` 注释：pi 在扩展加载完之前没有命令），
菜单打开时命令列表**可能为空**，必须显示明确的「暂无可用命令」提示而不是空白分组。

**FR-14** 菜单的每个可交互元素必须有**可访问名**（`aria-label` 或文本），
并有稳定的 `data-testid`（供 e2e 断言，不依赖 CSS 类名）。
**触发按钮本身**也必须有 `aria-expanded`（沿用 `OptionsPopover.tsx:137` 的做法）
与 `aria-haspopup`。

**FR-15**（**语义已反转**）粘贴**非图片**文件时，它也**变成 `@path` 引用**，
不是失败提示。粘贴路径与选择器路径**必须给出同一种结果**——
用户在两条路上做了同一件事（把一个文件交给 agent），不能一条成引用、一条报错。
**关键约束**：浏览器在粘贴时同样只给得出文件名
（`webkitGetAsEntry().fullPath` 在 Windows 上只是 `/文件名`），
绝对路径**只有进程外看得到**——所以粘贴通道改问 IDE 侧：
`files.takeClipboard` 读**系统剪贴板**上的文件列表（用户从资源管理器复制文件时，
绝对路径就在那里），按文件名**唯一匹配**。
**同名文件不配**（指错文件比不指更糟）→ 配不上就给出本地化提示，
告诉用户**哪个文件**没放进去（列文件名，不列 MIME 类型）。
（拖拽路径**不受影响**：拖拽的非图片本来就走 `resolveAndInsert` 的 `@path` 通道，
`Composer.tsx:1148-1158` 已把图片与非图片分开。）

## 4. 取舍（已拍板）

| 决策 | 选择 | 理由 |
|---|---|---|
| 范围 | **已扩展**：新增两个 Kotlin 桥接方法（`ide.pickFiles` / `files.takeClipboard`） | 用户拍板（原话：「那你倒不如一口气直接实现了得了」）。网页的 `<input type="file">` 拿不到绝对路径，而「非图片 → 文件引用」要的正是绝对路径——没有 IDE 侧就没有引用可做 |
| 非图片文件 | **变成 `@path` 引用**（不是错误提示） | 用户拍板：「如果添加的不是图片的话，就是文件引用，就像 MiniMax 那种效果」。pi 协议只吃 text/image，但**引用不需要新协议**——pi 读 `@path` 是既有能力（045/018 已在用） |
| 形态 | **统一菜单**：一个 `+` 弹层，菜单内分区 | 用户拍板。对齐 JetBrains AI Assistant 的「按类别选」与 ZCode/MiniMax 的多 section 弹层 |
| 非图片**附件**（直送模型） | **不做** | **pi 协议不支持**：`store.ts:1917-1924` 的 prompt 只带 `images`；`types.ts:41-49` 的 `ContentBlock` 没有 document/file 成员。本期用**引用**代替附件——pi 自己读文件，协议零改动 |
| 终端输出 / 项目结构 / 未提交改动 / 终端输出命令回填 | **不做** | 需新增 Kotlin 桥接方法与新的执行语义，超出「零桥接」边界。JetBrains 有 @problems/@localChanges/@projectStructure，是明确的下一版候选 |
| 网页快照 | **不做** | 需抓取器与安全边界（任意 URL 抓取），与「零桥接」冲突 |
| 选区 / 当前文件 chip 化 | **不做** | IDE 右键已有推文本通道（`PiEditorActions.kt`），先把已有通道暴露到菜单即可，chip 化留待下一版 |
| skill 放哪 | 放 `+` 菜单，**不占 `@` 分类** | Claude Code（主用 `/skill-name`）、Codex（`$skill`）、JetBrains（agent 配置层）三家以斜杠/配置为主；**但 Claude Code 的 @ 补全里 Skill 与 agent 同级出现**（不完全一致）。本项目与 MiniMax Code 一致（其 @ 面板无 skill 分组），与 Claude Code 不同 |
| 技能在菜单里只出现一次 | 「命令」section 过滤 `source === "skill"` | pi 的 `get_commands` 也会返回 `skill:<name>` 条目（`get-commands-handler.ts:55-67`），不去重会让同一 skill 在两个 section 各出现一次、插入文本还完全相同（FR-6） |
| 与 018 的历史决定 | **重新打开**「文件选择器入口」 | 018 当时定的是「回形针维持只收图片」；现在用户诉求变了，且竞品对照给出 JetBrains/ZCode/MiniMax 三个同构先例。本次范围更大但仍不含非图片附件 |

## 5. 非目标（后续迭代）

- **IDE 目录选择器**——`ide.pickFiles` 只选**文件**（`chooseFolders = false`）；
  文件选择器已在本期落地（FR-3 的翻案），目录留给下一版。
- **在菜单里引用目录**——@ 补全的数据源 `files.list`
  （Kotlin 侧 `BridgeService.kt` 的项目文件缓存）**跳过目录**
  （`isDirectory` 被排除），且有 5000 条上限；
  目录要走 IDE 既有的「Add Directory to Pi」右键通道
  （`PiEditorActions.kt` 的 `AddDirectoryToPi` → `pushIdeRefs` → `@path` 通道），
  不能从 + 菜单里选。
- **非图片附件**（PDF / Word / 代码文件作为附件**直送模型**）——**pi 协议不支持**：
  `store.ts:1917-1924` 的 prompt 只带 `images`；`types.ts:41-49` 的 `ContentBlock`
  没有 document/file 成员。本期用**引用**代替：agent 自己去读那个文件，协议零改动。
- **IDE 内部上下文类别**：终端输出、项目结构、IDE 诊断、未提交改动——需新增 Kotlin 桥接方法。
- **执行终端命令并把输出带回 composer**——需新桥接 + 执行沙箱 + 输出上限。
- **网页抓取 / 网页快照**——需抓取器与安全边界。
- **选区 / 当前文件的 chip 化引用**——IDE 右键已有推文本通道，先在菜单暴露。
- **多选与批量插入**（一次选多个文件）——**已支持**：`ide.pickFiles` 的 chooser
  `chooseMultiple = true`，选中的文件按「图片进附件、其余进引用」分流。
- **菜单内搜索框**——第一版不做（搜索推到后续迭代）；因此条目**不裁剪**、全部滚动可达。
- **菜单项自定义排序 / 用户收藏**——不做。
- **跨会话记忆菜单偏好**——不做。

## 6. 验收

### 单元测试（vitest）

- **菜单条目装配**（`web/src/lib/plusMenu.test.ts`）：四类条目在数据源为空/有值时的产出；
  skill 按 `name` 过滤；命令分类标题正确；内置命令 7 条与 pi 命令并存且不受 8 条截断。
- **描述预算**（`web/src/lib/plusMenu.test.ts`）：超长描述被截断到预算长度；
  skill 列表超上限时的裁剪规则。
- **非图片文件的判定与提示文案键**（纯函数）：MIME 与扩展名判定 → 对应的 i18n 键。
- **桥接契约的解析器**（`web/src/store/pickedFiles.test.ts`）：`ide.pickFiles` 与
  `files.takeClipboard` 的畸形应答必须被丢掉，而不是半截保留——
  没有 path 的条目变不成引用，没有 bytes 的条目变不成图片。
- **IDE 侧的纯逻辑**（Kotlin，`IdeFilePickerTest` / `IdeClipboardTest`）：
  图片判定（OS MIME + 扩展名兜底）、8MB 内联上限、剪贴板同名不配。
- **双语文案键同步**：既有 `web/src/i18n/i18n.test.ts` 的编译期机制兜底。

### e2e（playwright）

- `+` 按钮渲染为加号图标；点击打开菜单；菜单项 ≥4 条且各有 aria-label。
- 键盘：↓ 移动高亮、Enter 执行、Esc 关闭、点击外部关闭。
- 「添加文件/图片」：菜单路径选图 → 图片卡出现 → 发送后 transcript 有图。
- 「添加文件/图片」选**非图片**文件 → **变成 `@path` 引用**（不再是失败提示）。
- 粘贴**非图片**文件 → 同样变成 `@path` 引用（与选择器同义）。
- 粘贴一个**位置未知**的非图片文件 → 出现提示，且提示里是**文件名**（不是 MIME）。
- 「引用项目文件」：菜单路径产出的 token 与 @ 路径产出的 token 文本一致。
- 「引用 Skill」：菜单列出 store 里的 skill，选中后输入框文本与 `/skill:x` 一致。
- 「执行命令」：菜单里能选到斜杠菜单前 8 条之外的命令。
- **几何断言**（宪法 II）：菜单 rect 的四个边界都落在 `.app` 内；
  320px 窄窗口下仍成立；菜单不覆盖输入框。
- 互斥：@ 菜单开着时点 + → @ 菜单关闭；+ 菜单开着时打字 → + 菜单关闭且字符进入输入框。

### 真机验收（MANUAL_TEST.md 新增条目）

- JCEF 下菜单定位与 `OptionsPopover` 一致（CEF 的滚动条宽度差异不能让它越界）。
- 真实 IDE 里 skill 列表能取到（`manage.skillsList` 在非 manage tab 的调用路径）。
- 图标与 tooltip 在真实主题（浅/深）下都可读。
- **「添加文件/图片」真的弹出 IDEA 原生选择器**：选一张图 → 图片卡出现；
  选一个 .md → 输入框出现 `@路径` 引用（不是报错）。
- **从资源管理器复制一个文件再粘贴** → 变成 `@路径` 引用（剪贴板通道）。

## 7. 与既有 spec 的关系

- **018-composer-inline-chips**：本次重新打开其「文件选择器入口」的决定，范围更大。
- **045-injection-trailing-newline**：FR-5 的 token 尾随遵守统一尾随规则（两空格）。
- **044-paste-large-text**：`@path` token 与折叠 chip 的共存由既有 `scanPasteTokens` 保证，本 spec 不改。
- **20261128-123521-slash-builtin-commands**：FR-7 复用其 `BUILTIN_COMMANDS` 与
  `runBuiltinCommand`，不新增命令，只解除列表截断。
