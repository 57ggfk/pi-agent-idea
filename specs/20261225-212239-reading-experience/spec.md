# Feature Specification: 阅读体验——渲染内容放大、会话选区工具条、Markdown 复制

**Feature Branch**: `57ggfk/feat-reading-experience`
**Created**: 2026-12-25
**Status**: In Progress
**GitHub Issue**: #38

**Input**: Issue #38「阅读体验：渲染内容放大、会话选区工具条、Markdown 复制」。

## User Scenarios & Testing (mandatory)

### User Story 1 - 放大查看渲染内容与整条消息 (Priority: P1)

用户在对话里阅读长回复、宽表格、Mermaid/SVG 图形或 LaTeX 公式时，可以直接放大查看单个渲染块，也可以放大查看整条消息。查看层沿用现有图片预览的交互：全屏遮罩、放大、缩小、重置、ESC/点击遮罩关闭；放大后仍能选中并复制文本。

**Why this priority**: 阅读是聊天面板的第一任务。窄工具窗里图形和宽表格经常难以辨认，现有图片预览只覆盖图片，缺少文本/图形块的统一阅读放大入口。

**Independent Test**: 在用户消息和 Agent 消息中分别打开块级放大与整条消息放大；验证遮罩、缩放按钮、重置、ESC/遮罩关闭、文本选择与复制。

**Acceptance Scenarios**:
1. Given 消息里有段落、标题、列表、引用、表格、Mermaid、SVG、CSV/TSV、LaTeX 围栏、`$$…$$` 公式或普通代码块，When 查看各渲染块，Then 可渲染块有「放大查看」入口；普通代码块源码模式与可渲染块的源码模式没有放大入口。
2. Given 用户或 Agent 消息有文本内容，When 悬停消息并点击放大入口，Then 打开整条消息的全屏查看层。
3. Given 放大查看已打开，When 点击放大/缩小/重置、按 ESC 或点击遮罩，Then 缩放/关闭行为与现有图片预览一致；点击内容本身不关闭。
4. Given 内容已放大，When 用户拖选文本并复制，Then 选区与复制结果保持原文，不被拖拽平移劫持。
5. Given 工具窗宽度为 360px / 430px，When 打开放大查看，Then 查看层与操作按钮都在窗口内，不产生页面级横向溢出。

### User Story 2 - 在用户/Agent 消息中选中文本后复制或引用 (Priority: P1)

用户在用户消息或 Agent 消息正文里选中一段文本后，选区旁出现悬浮工具条，只提供「复制」「引用」两个动作。复制精确等于选区；引用把选中内容追加到 Composer，不覆盖已有草稿、不自动发送。

**Why this priority**: 当前只能复制/引用整条消息，用户想引用回复中的一句话必须手动拼接，破坏阅读与追问节奏。

**Independent Test**: 在用户和 Agent 消息正文中拖选一段文本，分别点击复制、引用；检查剪贴板、Composer 草稿与消息数量；验证选区收起、外部点击、滚动和代码块按钮不互相干扰。

**Acceptance Scenarios**:
1. Given 用户在用户消息或 Agent 消息正文中选中非空文本，When 松开鼠标/键盘选择，Then 选区附近出现悬浮工具条，且只有「复制」「引用」两个按钮。
2. Given 选区工具条显示，When 点击「复制」，Then 剪贴板内容与浏览器选区字符串完全一致（Windows 换行归一化除外），选区仍保留。
3. Given Composer 已有草稿，When 点击「引用」，Then 选中内容以引用块形式追加在草稿之后，原草稿保留，Composer 获得焦点且不自动发送。
4. Given 选区工具条显示，When 选区收起、点击外部、滚动消息列表或点击代码块现有操作，Then 工具条关闭且原生选择/滚动/代码块操作不被阻断。
5. Given 放大查看层内选中文本，When 使用选区工具条复制/引用，Then 同样可用；放大后文本复制不被禁用。

### User Story 3 - 明确且完整地复制 Markdown (Priority: P1)

用户需要复制消息或单个块的 Markdown 源，而不是渲染后的纯文本。消息悬浮工具条现有 copy 入口明确命名为「复制 Markdown」；块级 `.block-actions` 新增「复制 Markdown」，复制该块完整 Markdown 写法，并与现有「复制源码」区分。

**Why this priority**: 代码块、表格、Mermaid/SVG、LaTeX 的「复制源码」只给内容体；用户粘贴到文档/Issue 时需要完整围栏或公式定界符，且需要明确入口语义。

**Independent Test**: 对用户和 Agent 消息中的段落、代码块、GFM 表格、Mermaid、SVG、LaTeX 围栏、`$$…$$` 公式逐一复制 Markdown，与原文精确比对；同时验证「复制源码」仍只复制内容体。

**Acceptance Scenarios**:
1. Given 用户或 Agent 消息有 Markdown 文本，When 悬停消息工具条，Then 现有 copy 按钮的标签/提示为「复制 Markdown」，没有重复的第二个消息级复制按钮。
2. Given 代码块/表格/Mermaid/SVG/LaTeX 块，When 点击块级「复制 Markdown」，Then 剪贴板得到完整 Markdown 写法：代码块保留语言围栏、表格保留 Markdown 表格、Mermaid/SVG 保留围栏、LaTeX 保留围栏或公式定界符。
3. Given 渲染块同时有「复制源码」与「复制 Markdown」，When 分别点击，Then 前者只给内容体/图形源，后者给完整 Markdown 块，两者内容可区分。
4. Given 某个渲染块没有 Markdown 源，When 查看块操作栏，Then 不显示「复制 Markdown」死按钮。
5. Given 块位于用户消息或 Agent 消息，When 点击块级「复制 Markdown」，Then 两种角色行为一致。

### Edge Cases

- 选区跨越两个消息、进入按钮/输入框/操作栏、或选区为空白：不显示选区工具条。
- 选区在代码块文本内：可复制/引用选中代码；代码块标题栏的复制、打开 IDE、源码/换行、复制为图片等既有操作保持可用。
- 选区工具条靠近窗口边缘：按 `.app` 实测边界夹取位置，不越界、不覆盖 Composer；滚动后关闭，不留下错位浮层。
- 放大查看中的长内容：使用原生滚动条访问放大后的区域；不实现会与文本拖选冲突的拖拽平移。
- 流式回复中：块级按钮随 React 重建；打开放大/复制时读取当前 DOM/当前源码，不复制陈旧前缀。
- 脚注区块：有脚注定义时复制其定义源；没有 Markdown 源时不显示复制按钮。
- 主题：放大查看层沿用当前面板的亮/暗主题变量，不出现白底黑字或不可读代码块。

## Requirements (mandatory)

### Functional Requirements

- FR-001: 所有可渲染 Markdown 块（段落/标题/列表/引用/表格/图形/公式/渲染块）必须提供放大查看入口；普通代码块及可渲染块的源码模式不提供放大入口。
- FR-002: 用户消息与 Agent 消息必须提供整条消息的放大查看入口。
- FR-003: 放大查看必须是全屏遮罩层，提供放大、缩小、重置、ESC 关闭、遮罩点击关闭；点击内容不关闭；缩放范围与现有图片预览一致（25%–600%）。
- FR-004: 放大查看不得用拖拽平移劫持文本选择；放大后文本必须仍可被原生选中并复制。
- FR-005: 用户/Agent 消息正文选区后必须显示悬浮工具条，且仅含「复制」「引用」两个动作。
- FR-006: 选区「复制」必须写入精确选区文本；选区「引用」必须以引用格式追加到 Composer，保留已有草稿且不自动发送。
- FR-007: 选区收起、点击外部、滚动时工具条必须关闭；工具条不得拦截原生选区、消息滚动、代码块现有操作。
- FR-008: 消息悬浮工具条现有 copy 入口必须明确标注为「复制 Markdown」，用户与 Agent 消息均覆盖，不新增重复消息级复制按钮。
- FR-009: 块级操作栏必须新增「复制 Markdown」，从原始 Markdown 源精确复制该块完整写法（代码语言围栏、Markdown 表格、Mermaid/SVG 围栏、LaTeX 围栏或 `$$` 定界符）。
- FR-010: 「复制 Markdown」必须与现有「复制源码」区分；没有 Markdown 源的块不显示死按钮；用户与 Agent 消息内的块均适用。
- FR-011: 放大查看、选区工具条、块操作栏在 360px / 430px 窄窗口下必须在 `.app`/视口内，不产生页面级横向溢出。
- FR-012: 不改 #37 的字号/宽度偏好，不改 Kotlin 后端契约，不新增凭据或文件写入路径。

### Key Design Decisions

- **放大模型**：沿用 `ImagePreview` 的全屏 portal + 遮罩 + 25%–600% 缩放模型；文本内容不做拖拽平移，放大区域使用原生滚动条，优先保证文本选择/复制。
- **缩放实现**：查看层把已渲染 DOM 快照放入固定基准宽度的内容列，再用 `transform: scale()` 缩放并同步画布尺寸，从而放大时不改变原始换行、不丢失文本选择。
- **选区工具条**：全局单实例监听 `selectionchange` / pointer / keyup / scroll，只对用户/Agent `.item-body` 与放大查看内容生效；通过 portal 定位并按 `.app` 实测边界夹取。
- **引用通道**：复用现有 Composer 的 `pendingPrompt` quote 模式与 `quoteMarkdownSource`，保证不覆盖草稿、统一尾随换行且不发送。
- **Markdown 源真源**：用 `marked.lexer()` 顶层 token 的 `raw` 作为块级 Markdown 源，按 token 渲染出的顶层元素数映射到 DOM 块；不通过渲染后的 `textContent` 反推 Markdown。
- **入口归属**：消息级 copy 继续由 `MessageActions` 的 `copy` 动作承担，只改文案；块级入口由 Markdown 注入的 `.block-actions` 承担；消息级放大新增 `zoom` 动作。
- **无后端改动**：全部能力在 `web/src` 内完成，不修改 Kotlin/桥接协议。

## Scope / Out of Scope

- In Scope: 渲染块与整条消息放大；用户/Agent 消息选区工具条；消息级与块级 Markdown 复制；i18n、样式、单测与 Playwright 覆盖。
- Out of Scope: 图片预览既有行为重写；字号/行宽偏好（#37）；消息编辑/分叉/重生成逻辑；服务端或剪贴板桥协议变更；拖拽平移文本查看层。

## Acceptance Criteria

- [ ] 可渲染块与整条消息可打开放大查看；源码模式无放大入口；全屏/缩放/重置/ESC/遮罩关闭正常。
- [ ] 放大后文本可原生选中并复制；无拖拽平移与文本选择冲突。
- [ ] 用户/Agent 消息选区后仅出现「复制」「引用」工具条；复制精确、引用追加不覆盖草稿不自动发送。
- [ ] 选区收起/外部点击/滚动关闭工具条；不干扰原生选区、滚动与代码块操作。
- [ ] 消息级 copy 明确为「复制 Markdown」；块级「复制 Markdown」精确保留围栏/表格/定界符并与「复制源码」区分。
- [ ] 无 Markdown 源的块不显示复制按钮；用户与 Agent 消息均覆盖。
- [ ] 360px/430px 几何断言通过；`npm test`、`npm run typecheck`、目标与完整 Playwright 验证记录完整。
