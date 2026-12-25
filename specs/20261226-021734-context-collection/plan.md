# Technical Plan: 上下文采集第一批

**Feature**: [`spec.md`](./spec.md) · **GitHub Issue**: [#40](https://github.com/57ggfk/pi-agent-idea/issues/40)

## 0. 双端契约（唯一真源）

`web/src/store/types.ts` ↔ `src/main/kotlin/dev/pi/agent/bridge/ContextBlocks.kt`：

```ts
export type ContextKind = "terminal" | "problems";
export interface ContextBlock {
  id: string;
  kind: ContextKind;
  source: string;        // 终端名 / 运行配置名 / 当前文件路径 / "Problems"
  content: string;       // 已格式化、已截断的文本
  truncated: boolean;
  note?: string;         // 截断说明（含总数 / 保留数）
  itemCount?: number;    // problems 条数 / terminal 行数
}
```

- Bridge `ide` 事件：`{ t: "event", name: "ide", data: { kind: "context", blocks: ContextBlock[] } }`。
- Kotlin `pushIdeContext(blocks)` 与 `pushIdePrompt` 共用 `currentInstanceId()` 路由、
  `wirePiEvents` 和 `ToolWindowManager.activate`，但**不**写 `pendingPrompt`（不覆盖草稿、不自动发送）。
- 常量：`TERMINAL_MAX_LINES = 200`、`TERMINAL_MAX_CHARS = 16_000`、
  `PROBLEMS_MAX_ITEMS = 50`、`PROBLEMS_MAX_CHARS = 12_000`、`PROBLEMS_MAX_TOKENS ≈ 3_000`
  （`chars/4` 保守估算 → `PROBLEMS_MAX_CHARS` 已覆盖 token 上限，同时显式校验 token 估计）。
- web 侧解析 `toContextBlocks()`：非法 kind / 空 content / 超上限的块一律丢弃或再截断，
  保证任何桥接输入都不会把失控内容塞进 prompt。

## 1. Kotlin 侧采集与格式化（纯逻辑可与 IDE 解耦测试）

- `dev.pi.agent.bridge.ContextBlocks`：
  - `terminalSnapshot(selected: String?, fullText: String?, source: String): ContextBlock`
    —— 有非空选区取选区；否则按行取 `fullText` 末尾 `TERMINAL_MAX_LINES` 行，
    再按 `TERMINAL_MAX_CHARS` 截尾并在 `note` 里写明「已截断：仅保留最近 N 行（共 M 行）」；
  - `problemsSnapshot(entries: List<ProblemEntry>, source: String): ContextBlock`
    —— `ProblemEntry(severity, message, path, line, column, inspectionId)` 均为纯字符串/整数，
    格式化为 `- [ERROR] message (path:line:column, inspection=<id>)`，按三重上限截断；
  - `estimateTokens(chars)`、`sourceLabel(...)` 与 JSON 序列化 `toJson()`。
- `dev.pi.agent.bridge.IdeContextActions`（或 `editor/PiContextActions.kt`）：
  - `AddTerminalToPi`：读取 `JBTerminalWidget.SELECTED_TEXT_DATA_KEY` / `CommonDataKeys.EDITOR`
    选区；无选区时从 `JBTerminalWidget.getText()` 或 `Editor.document.text` 取全部文本；
    来源名从 `JBTerminalWidget.terminalTitle` / `Content.displayName` / `RunContentDescriptor` 取；
    注册到 `ConsoleView.PopupMenu`、`Terminal.OutputContextMenu`、`Terminal.ReworkedTerminalContextMenu`
    （`TerminalToolwindowActionGroup` 是终端工具窗工具栏而非标签页右键菜单，挂上去会变成常驻按钮，故不使用）；
  - `AddProblemsToPi`：从 `PlatformCoreDataKeys.SELECTED_ITEM` 取 `ProblemNode`（多选走
    `PlatformCoreDataKeys.SELECTED_ITEMS`），无选中则通过 `DaemonCodeAnalyzerEx.processHighlights`
    读取当前文件（由 `CommonDataKeys.EDITOR.document` 或 `ProblemsView.getSelectedPanel` 确定），
    `HighlightInfo.getSeverity().myName` / `getDescription()` / `getInspectionToolId()` 与
    `document.getLineNumber(info.startOffset)+1`、列 `+1`；
    注册到 `ProblemsView.ToolWindow.TreePopup`、`EditorPopupMenu`、`InspectionPopup` 候选组
    （若平台组不存在，挂 `EditorPopupMenu` 即可覆盖编辑器右键与 inspection 弹窗的右键来源）。
  - 所有动作 `getActionUpdateThread() = EDT`（读取 Swing/Editor selection），
    缺失可选插件时用 `Throwable` 兜底，不抛进 IDE。

## 2. web 侧上下文列表、移除与发送拼装

- `web/src/store/types.ts`：`ContextBlock` / `ContextKind` / `toContextBlocks` / `CONTEXT_LIMITS` /
  `formatContextBlocks(blocks)`（发送时拼装）。
- `web/src/store/store.ts`：
  - `contextBlocks: ContextBlock[]`，`addContextBlocks(blocks)`、`removeContextBlock(id)`、
    `clearContextBlocks()`；在 `bridge.onEvent` 的 `ide` 分支增加 `kind === "context"`；
  - 发送成功后清空；`newSession` / `switchSession` / `forkSession` 清空；
  - `quoteToComposer` 与 `pendingPrompt` 的 `replace/quote/edit` 语义不变（上下文块独立，不互相覆盖）。
- `web/src/components/ContextBlocksBar.tsx`：Composer 上方的上下文 chip 条，展示 kind 图标/来源/
  截断提示与移除按钮（`data-testid="context-block"`、`data-testid="context-block-remove"`），
  360px 下允许换行且不溢出；挂到 `Composer.tsx`。
- `Composer.doSend()`：把 `formatContextBlocks(contextBlocks)` 附到用户消息末尾后发送，成功后 store 清空；
  若为纯上下文无草稿也允许发送（内容非空）。
- i18n `zh.ts` / `en.ts`：上下文条标签、移除 aria-label、截断提示（新增键成对）。

## 3. 测试策略（红 → 绿）

1. **先写自动化断言（红）**：
   - Kotlin `src/test/kotlin/dev/pi/agent/bridge/ContextBlocksTest.kt`：选区/无选区 200 行截断、
     Problems 50 条/字符/token 上限、来源与字段完整性、JSON 形状；
   - Vitest `web/src/store/contextBlocks.test.ts`：契约解析、上限、格式化、移除/不自动发送/不覆盖草稿；
   - Playwright `web/e2e/context-collection.spec.ts`：注入 `ide` `kind=context`，断言 chip 渲染、
     移除、截断提示、已有草稿不变、发送内容含格式化上下文且消息只发一次、发送后清空；
   - `PiAgentBundleTest` 自动覆盖新 action 的 `action.<id>.text` 键。
2. 再实现，逐条跑绿。

## 4. 真机限制

IDE 右键菜单位置、终端 tab 悬浮入口、Problems 树节点选中态只能真机确认；
本分支不运行 `runIde`，交付报告列出具体验收步骤与未验证项。
