# Feature Specification: 上下文采集第一批——终端/运行控制台 + IDE Problems

**Feature Branch**: `57ggfk/feat-context-collection`
**Created**: 2026-12-26
**Status**: 已实现（待逐项真机验收）

**GitHub Issue**: [#40](https://github.com/57ggfk/pi-agent-idea/issues/40)

**Input**: Issue #40 ——「上下文采集第一批：终端/运行控制台 + IDE Problems」。

## 背景与问题

用户与 pi 讨论构建失败或代码问题时，手工复制终端输出、运行控制台日志、Problems 列表既慢又易丢来源信息。
本批只做**显式手动添加**两类上下文，不做自动注入、不做构建环境识别（#41 另做）。

## 关键设计取舍

1. **上下文块（ContextBlock）而非直接改写草稿**：IDE 侧推送 `ide` 事件的 `kind: "context"`，
   web 端维护一份独立的、可逐条移除的上下文块列表（Composer 上方的 chips），不插入 `@path` 文本 token，
   也不清空/覆盖已有草稿；发送时由 Composer 把块格式化后附在消息正文末尾，不自动发送。
   - 这样「保留来源」「可移除」「不覆盖草稿」「不自动发送」四项是可分别断言的不变量；
   - 上下文块按会话保存（store），切会话/新建分支时清空，避免把上个会话的日志带进新会话。
2. **终端与运行控制台共用一条采集路径**：右键菜单覆盖 `ConsoleView.PopupMenu`（运行/调试控制台）、
   `Terminal.OutputContextMenu` / `Terminal.ReworkedTerminalContextMenu`（新旧终端右键菜单）、
   终端标签页右键沿用通用 `ToolWindowContextMenu`，为避免污染其他工具窗不额外挂载；
   优先读 `JBTerminalWidget.SELECTED_TEXT_DATA_KEY` / `CommonDataKeys.EDITOR` 选区，无选区时取最近 200 行
   （`JBTerminalWidget.getText()` 或控制台 `Document`）并明确标注已截断。
   来源名优先取终端 tab 标题 / 运行配置名，缺失时降级为 `"Terminal"` / `"Run Console"`。
3. **Problems 只做手动、限量、按文件兜底**：Problems 工具窗树右键
   （`ProblemsView.ToolWindow.TreePopup`）与编辑器 Inspection popup / `EditorPopupMenu` 均可触发；
   树中选中 `ProblemNode` 时按选中项采集，无选中或编辑器入口则只采集当前文件的 `HighlightInfo`
   （`DaemonCodeAnalyzerEx.processHighlights`），绝不扫描整个项目，且限制 50 条 / 12 000 字符 / ≈3 000 token。
4. **双端契约唯一真源**：`web/src/store/types.ts` 中的 `ContextBlock` / `ContextKind` / 上限常量
   与 Kotlin `dev.pi.agent.bridge.ContextBlocks` 一一对应；格式化与截断逻辑各端都有纯函数单测。
5. **不碰构建环境识别**：本批不读 Gradle/Maven/npm 环境，不注入系统提示词；`settings.envContext` 保持原样。

## 用户场景与验收

### US1 — 终端 / 运行控制台右键与悬浮入口（P1）

1. **Given** 终端或运行/调试控制台有文本选区，**When** 右键「添加到 Pi Agent」，
   **Then** 选区作为 `terminal` 上下文块加入 Composer，来源为终端名/运行配置名，标明「选区」；
2. **Given** 无选区且输出超过 200 行，**When** 触发同一动作，
   **Then** 只添加最近 200 行，块内标明「已截断：仅保留最近 200 行」及总行数；
3. **Given** 终端工具窗标签页右键或标签栏悬浮按钮，**When** 点击「添加到 Pi Agent」，
   **Then** 同样按「有选区取选区、无选区取最近 N 行」采集，且来源为该终端 tab 名；
4. **Given** 已有 Composer 草稿，**When** 添加上下文，**Then** 草稿逐字符不变，不触发发送；
5. **Given** 已添加多个上下文块，**When** 点击某块的移除按钮，**Then** 只移除该块，其余块与草稿保持不变。

### US2 — IDE Problems / 诊断手动采集（P1）

1. **Given** Problems 工具窗选中了一个或多个问题节点，**When** 右键「添加到 Pi Agent」，
   **Then** 每条包含 `severity`、`message`、`文件路径`、`行:列`（1-based 行 / 0-based 或 1-based 列明确标注）、
   `inspection id`，作为 `problems` 上下文块加入 Composer；
2. **Given** Problems 工具窗无选中，或用户在编辑器 Inspection 弹出/右键触发，**When** 添加，
   **Then** 仅采集当前文件的问题，不扫描项目其它文件；
3. **Given** 当前文件问题超过 50 条，或格式化后超过 12 000 字符 / 约 3 000 token，**When** 添加，
   **Then** 按上限截断并在块中写明「已截断：共 N 条，仅包含前 M 条」或字符/token 上限提示；
4. **Given** 当前文件没有问题，**When** 触发，**Then** 不添加空块，给出「当前文件没有问题」提示；
5. **Given** 已有草稿，**When** 添加 Problems 上下文，**Then** 草稿不变、不自动发送、上下文可移除。

### US3 — 通用行为与双端契约（P1）

1. **Given** IDE 推送 `ide` 事件 `kind: "context"`，**When** web 接收，
   **Then** 校验字段与上限后追加到上下文列表（不覆盖已有块），切到 chat tab 但不发送；
2. **Given** 会话切换/新建分支/发送失败重置前，**When** 会话结束，**Then** 上下文块随会话清空，
   发送成功后也清空（内容已随该条消息送出）；
3. **Given** 同一上下文块重复添加，**When** 添加，**Then** 允许保留但带唯一 id，用户可逐个移除；
4. **Given** 代码格式化/发送，**When** 存在上下文块，**Then** 每块以清晰的标题与围栏包裹附在草稿后，
   标明来源与是否截断，且移除块后发送内容不再包含它。

## 限制与边界

- 终端单次最多 200 行、每块最多 16 000 字符；超过时优先保留末尾行并标注截断。
- Problems 单次最多 50 条、每块最多 12 000 字符、约 3 000 token（`ceil(chars/4)` 保守估计）；
  超出上限先减少条数，再按字符截断末条并标注。
- 不自动注入每次 prompt；不扫描整个项目；不解析/注入构建环境（#41）。
- 凭据零托管：采集内容可能包含终端里的敏感输出，本批只把用户主动选中的内容放进当前会话上下文，
  不写盘、不打印日志内容（只记长度与来源名）。
