# Spec：工具调用框紧凑化

> 立项时刻：2026-12-07 12:41:50（本地时间）
> 目录：specs/20261207-124150-tool-call-compact/
> 关联 issue/PR：暂无（内部体验改动，未开 issue）

## 背景与用户价值

会话里每次工具调用都渲染一张卡片（ToolCard）。当前卡片偏高、上下留白偏大：折叠态标题行 padding 7px、卡片外边距 10px、图标 22×22，展开态输出区 padding 9px、max-height 260px。连续多次工具调用时把会话挤得很长，浏览成本高。

目标：把工具调用框纵向收窄，并把与之相关的内外间距一并调一致（卡片外边距、标题行 padding 与 gap、图标尺寸、输出区 padding 与最大高度），整体更紧凑。只影响纵向观感，不改变折叠/展开行为，也不改变 diff 内容区的折叠逻辑（tool diff fold）与可读性。

## 用户可验收行为

1. 折叠态更矮：一张折叠态工具卡渲染高度不高于 34px（改动前约 36px = 7px + 22px + 7px）。断言读取 getBoundingClientRect().height。
2. 标题行内边距与图标收敛：.tool-card-head 纵向 padding 从 7px 降到 5px；.tool-icon 从 22×22 降到 20×20。断言读取 getComputedStyle 的 padding-top 与图标宽高。
3. 卡片外边距收敛：.tool-card 的 margin 从 10px 0 降到 6px 0，相邻卡片的竖直间距一并收窄。
4. 展开态输出区更紧凑：.tool-output 的 padding 从 9px 12px 降到 7px 12px，max-height 从 260px 降到 200px。
5. 折叠行为不变：点标题行空白仍展开/收起（aria-expanded 切换）；点输出框文字与空白仍不折叠；点路径文字打开文件、点路径右侧空白只折叠。沿用并扩充既有 e2e。
6. diff 折叠逻辑不变：edit 默认折叠、write 默认展开；diff 超过 500 行仍显示「显示全部」并可展开（沿用 toolDiff 单测与既有断言）。

## 非目标（本次不做）

- 不改工具卡以外的公共容器（.message-list / .composer / 消息气泡）间距。
- 不改 lib/toolDiff.ts 的折叠算法与 MAX_DIFF_LINES。
- 不改字号（.tool-name / .tool-args 保持 --fs-sm / --fs-xs）。
- 本批不启动 IDE 真机验收；真机差异项在回传中单列。

## 验收方式

- 先补自动化断言（vitest CSS 契约断言 + e2e 真点击几何断言），改动前红、改动后绿。
- cd web && npm run typecheck（全量）、cd web && npm test（全量 vitest）。
- cd web && npx playwright test e2e/tool-card-fold.spec.ts（只跑相关文件，避免与并行任务抢资源）。