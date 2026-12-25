# Tasks: 阅读体验——渲染内容放大、会话选区工具条、Markdown 复制

**Spec**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md) · **Branch**: `57ggfk/feat-reading-experience`

## Phase 1: 规范与红测
- [x] T001 读主工作树 `AGENTS.local.md`、`AGENTS.md`、`docs/JCEF_UI_SPEC.md`，确认提交身份/真机约定
- [x] T002 在 `docs/JCEF_UI_SPEC.md` 追加 R14（放大查看）、R15（选区工具条）、R16（Markdown 复制）规则、反例与验证方法
- [x] T003 写 `markdownBlocks` 单测（代码围栏/表格/Mermaid/SVG/LaTeX/`$$`/脚注/无源）
- [x] T004 写 `readingPreview` 单测（快照清理/缩放复用）
- [x] T005 写 `Markdown.reading` DOM 单测（块级复制、源码模式无放大、渲染块放大、无死按钮）
- [x] T006 写 store/types 单测（`quoteSelectionToComposer`、消息动作含 zoom）
- [x] T007 写 `web/e2e/reading-experience.spec.ts`（放大、选区工具条、Markdown 复制、360/430 几何）
- [x] T008 运行目标红测，确认断言因功能缺失失败

## Phase 2: 实现
- [x] T009 新增 `lib/markdownBlocks.ts` 顶层 token → Markdown 源映射与纯函数测试
- [x] T010 新增 `lib/readingPreview.ts` 快照清理与缩放复用
- [x] T011 Store 增加 `readingPreview` 状态/动作与 `quoteSelectionToComposer`
- [x] T012 `MessageAction` 增加 `zoom`，更新 `actionsForItem` 与既有矩阵测试
- [x] T013 `MessageActions.tsx` 改 copy 文案为「复制 Markdown」并接入消息级 zoom
- [x] T014 `Markdown.tsx` 包 `.md-block`、注入块级 Copy Markdown / Zoom，补代码块 Copy Markdown 与渲染块 Zoom，源码模式隐藏 Zoom
- [x] T015 新增 `ReadingPreview.tsx`（全屏/缩放/重置/ESC/遮罩/文本可选/焦点陷阱）并挂载 App
- [x] T016 新增 `SelectionToolbar.tsx`（仅 Copy/Quote、边界定位、外部/滚动/收起关闭）并挂载 App
- [x] T017 更新 en/zh 文案与 `styles.css`

## Phase 3: 绿测与收尾
- [x] T018 运行 `npm test`、`npm run typecheck`、目标 Playwright 用例
- [x] T019 运行现有相关回归（block-actions/message-actions/markdown-*/layout-regressions/image-preview）
- [x] T020 尽可能运行完整 `npx playwright test`，记录实际结果与截图/量测证据
- [x] T021 写 3 条 changelog 碎片（放大、选区工具条、Markdown 复制，各两行）
- [x] T022 本地提交（conventional commits，作者/提交者 `57ggfk <57ggfk@users.noreply.github.com>`，不 push）
- [x] T023 整理交付报告：spec/plan/tasks、实现位置、测试命令/结果、commit SHA、真机建议与未验证项
