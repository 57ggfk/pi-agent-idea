# Implementation Plan: 阅读体验——渲染内容放大、会话选区工具条、Markdown 复制

**Spec**: [spec.md](./spec.md) · **Branch**: `57ggfk/feat-reading-experience` · **Created**: 2026-12-25

## 现状（调研已确认）

- `web/src/components/Markdown.tsx` 用 `marked.parse` + `DOMPurify` 渲染，再在 `useEffect` 里以命令式 DOM 注入代码块标题栏、`.block-actions`、复制为图片/复制源码按钮；`pre` 在 `addCopyButtons` 中包成 `.block-shell`。
- `RENDERABLE_LANGS = {svg, mermaid, csv, tsv, latex, math}`；`applyBlockViewMode` 在渲染模式与源码模式间切换，`showSourceBlock` 目前移除 `.copy-image-btn` / `.copy-source-btn`。
- `MessageActions.tsx` 已有消息级 copy（`itemToMarkdownSource`），但文案是 "Copy message"/"复制消息"；`actionsForItem` 是按钮矩阵唯一真源。
- `ImagePreview.tsx` 已有全屏 portal、遮罩、25%–600% 缩放、ESC/遮罩关闭、焦点陷阱与滚轮缩放；可作为放大查看的交互基线。
- `Composer.tsx` 的 `pendingPrompt` quote 模式已实现「追加到草稿后、不覆盖、不发送」；`quoteMarkdownSource` 负责逐行 `> ` 引用格式。
- 当前没有选区监听/悬浮工具条；没有通用的 Markdown 顶层块源映射。

## 技术方案

### 1. Markdown 源映射（FR-009/010）

- 新增 `web/src/lib/markdownBlocks.ts`：
  - `trimBlockSource(raw)` 只去掉尾部换行，不破坏行尾硬换行空格；
  - `sourceForToken(token, footnoteTokens)`：`code` / `table` / `blockKatex` / `paragraph` / `list` / `blockquote` / `heading` / `html` / `hr` 直接使用 token `raw`；`footnotes` 区块用脚注定义 token 的 `raw` 重新拼装；`space` / `def` / `footnote` 无独立 DOM 源；无源返回 `null`。
  - `countTopLevelHtmlElements(html)` 用 DOMParser 计算一个 `html` token 实际产生的顶层元素数（处理多元素 HTML 块与 DOMPurify 清空的情况）。
  - `sourceEntriesForTokens(tokens, renderHtmlToken)` 输出与顶层 DOM 顺序一致的 `{ source, count }` 列表。
- `Markdown.tsx` 用 `marked.lexer(normalizeFootnoteDefs(text))` 一次 tokenize，`marked.parser(tokens)` 渲染完整 HTML，保留现有 `stripDecorativeNewlines` / DOMPurify 流程。
- 在 `useEffect` 中用 `WeakMap<Element, string>` 把源映射到每个顶层块包装器 `.md-block`（不把长源码塞进 DOM 属性）。

### 2. 块级操作栏与放大入口（FR-001/009/010）

- 顶层块统一包进 `.md-block`；普通块（段落/标题/列表/引用/表格/HTML/脚注等）挂 hover 才出现的 `.block-actions.md-block-actions`：
  - 有源 → `Copy Markdown`（`.copy-markdown-btn`）；
  - 可缩放（非 `hr`、非代码块）→ `Zoom`（`.block-zoom-btn`）。
- 代码块继续使用 `.block-shell > .block-header > .block-actions`：
  - `addCopyButtons` 新增 `Copy Markdown`（读取该 `pre` 所属 `.md-block` 的源），与现有 `Copy` / `Copy source` 区分；
  - 仅 `RENDERABLE_LANGS` 且实际渲染成功时追加 `Zoom`；
  - `showSourceBlock` 同时移除 `.block-zoom-btn`、`.copy-image-btn`、`.copy-source-btn`，保证源码模式没有放大入口；`Copy Markdown` 保留。
- 渲染成功回调（`renderSvgFence` / `renderLatexFence` / `renderMermaidBlock` / `renderDelimitedTable`）统一调用 `addBlockZoomEntry`，目标是对应的 `.svg-figure` / `.latex-figure` / `.mermaid-figure` / `.csv-table-wrap`。
- 普通代码块（source-only）只有 `Copy Markdown`，没有 `Zoom`。
- `addBlockZoomEntry` / `makeBlockZoomButton` 在点击时调用 `buildReadingPreviewPayload`，把目标节点克隆为干净 HTML 后写入 store 的 `readingPreview`。

### 3. 放大查看层（FR-001–004）

- 新增 `web/src/lib/readingPreview.ts`：
  - 复用 `imagePreview.ts` 的 `ZOOM_MIN/ZOOM_MAX/clampScale/scaleByWheel`；
  - `buildReadingPreviewPayload(source, kind, label)`：克隆节点并移除 `.block-actions`、`.inline-math-actions`、`.block-header`、`.code-gutter`、`button`、`input`、`textarea`、`select`、`script`、`style`、`iframe`、`object`、`embed`、`form`，返回 `{ kind, label, html }`。
- Store 新增 `readingPreview: ReadingPreviewPayload | null`、`openReadingPreview(payload)`、`closeReadingPreview()`。
- 新增 `web/src/components/ReadingPreview.tsx`（挂载在 `App.tsx`）：
  - 全屏 portal scrim（z-index 高于图片预览）、`role="dialog"`、`aria-modal`、焦点陷阱；
  - 工具栏：标题/类型、缩小、百分比、放大、重置、关闭；按钮在 360px 下可换行且不溢出；
  - 内容列固定基准宽度，`transform: scale(scale)` + 画布宽高同步，放大后原生滚动条可访问，不实现拖拽平移；
  - 点击内容不关闭；点击遮罩、ESC 关闭；支持 `Ctrl/Cmd + 滚轮` 缩放，普通滚轮用于阅读层内原生滚动；
  - 不阻止文本选择，选中后可触发选区工具条或原生复制。

### 4. 消息级入口与 Markdown 文案（FR-002/008）

- `MessageAction` 增加 `"zoom"`；`actionsForItem` 对含文本的用户/助手消息输出 `zoom`（流式助手仍无工具栏；纯图片仍不提供）。
- `MessageActions.tsx`：
  - `copy` 的 `LABEL`/`TITLE` 改为 `chat.actions.copy` / `copyTitle`（中文「复制 Markdown」，英文 "Copy Markdown"）；
  - `zoom` 点击时取 `[data-item-id] .item-body` 快照并调用 `openReadingPreview({ kind: "message", ... })`；
  - 不新增第二个消息级 copy 按钮。

### 5. 选区工具条（FR-005–007）

- Store 新增 `quoteSelectionToComposer(text)`：非空时 `pushPendingPrompt(quoteMarkdownSource(text), "quote")`，复用 Composer 的追加与尾随换行逻辑。
- 新增 `web/src/components/SelectionToolbar.tsx`（挂载在 `App.tsx`，portal 到 body）：
  - 监听 `selectionchange`、pointerdown/up、keyup、scroll、resize；
  - 仅允许 `.item-user .item-body`、`.item-assistant .item-body`、`.reading-preview-content` 内的非空选区；排除按钮/操作栏/输入控件/标题栏；
  - 工具条仅两个按钮：「复制」（`copyText(selection.toString())`）与「引用」（`quoteSelectionToComposer(selection.toString())`）；
  - `mousedown.preventDefault()` 保住选区；点击外部、选区收起、滚动、resize 关闭；
  - `useLayoutEffect` 按 `.app` 实测边界夹取位置，确保四边在窗口内；
  - 复制成功后短闪 ✓/✗ 反馈，不改变选区。

### 6. 文案、样式、changelog

- `en.ts` / `zh.ts` 新增：`markdown.copyMarkdown`、`markdown.blockActions`、`reading.*`、`chat.selection.*`；更新 `chat.actions.copy` / `copyTitle`。
- `styles.css` 新增 `.md-block` / `.md-block-actions`、`.reading-preview-*`、`.selection-toolbar*`；保持 `.block-action-btn` 统一外观。
- `docs/JCEF_UI_SPEC.md` 先追加 R14/R15/R16（含反例与验证方法）。
- `changelog.d/` 三条 `.added.md`，每条正好两行（中文/英文）。

## 测试

### 先红

- `web/src/lib/markdownBlocks.test.ts`：源映射与尾随换行规则。
- `web/src/lib/readingPreview.test.ts`：快照清理、缩放模型复用。
- `web/src/components/Markdown.reading.test.tsx`：块级复制 Markdown、源码模式无放大、渲染块有放大、无源无死按钮。
- `web/src/store/store.test.ts` / `types.test.ts`：选区引用 store 通道、消息动作矩阵含 zoom。
- `web/e2e/reading-experience.spec.ts`：用户/Agent 块级与整条消息放大、几何、文本选择复制、选区工具条复制/引用/关闭、复制 Markdown 全类型精确值。

### 回归

- 现有 `block-actions.spec.ts`、`message-actions.spec.ts`、`markdown-*.spec.ts`、`layout-regressions.spec.ts`、`image-preview.spec.ts`。
- `cd web && npm test`、`npm run typecheck`、目标 Playwright、尽可能完整 `npx playwright test`。

## 风险与规避

- **token → DOM 映射偏移**：`html` token 可能产生多个顶层元素或被 DOMPurify 清空；对 `html` token 用同一净化管线单独计数，映射失败时剩余节点包成无源 `.md-block`（不显示复制按钮），避免错误源。
- **流式重渲染**：Markdown DOM 每个 delta 重建；按钮在点击时读取当前 DOM/源，状态（如源码模式）继续走现有模块级 key。
- **选区与按钮冲突**：选区工具条监听 capture 阶段，但 pointerdown 命中工具条时直接放行，按钮 mousedown 阻止默认行为；代码块操作栏和滚动监听不 preventDefault。
- **放大后选择失效**：不用拖拽平移、不设置 `user-select:none`；用 transform 缩放真实 DOM 文本，E2E 明确断言选区文本和剪贴板精确值。
- **窄窗溢出**：`.md-block-actions` / `.reading-preview-bar` / `.selection-toolbar` 使用实测 `.app` 边界夹取；360px/430px 几何断言。

## 未验证项 / 真机建议

- 真机 IDEA 2026.2 JCEF 的 CSS transform 文本选区、剪贴板回退（`execCommand`）与滚轮行为需要真机验收；优先在 `untitled` 空项目用 `runIde` 打开会话验证。
- 真机验证项：用户/Agent 块放大、源码模式无放大、整条消息放大、选区工具条边界与引用追加、代码块复制 Markdown/复制源码区分。
