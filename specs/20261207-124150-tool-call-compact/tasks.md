# Tasks：工具调用框紧凑化

> 立项时刻 2026-12-07 12:41:50；目录 specs/20261207-124150-tool-call-compact/

## T001 定位间距真源
- [x] 读 ToolCard.tsx：无内联样式，折叠由 expanded 状态驱动。
- [x] 搜 styles.css：几何唯一真源在 2733 起 prototype 一节；713 起仅 diff 专用。
- [x] 确认 diff 折叠逻辑在 toolDiff.ts 与 ToolCard.tsx，本次不动。

## T002 先补断言（红）
- [x] 新建 web/src/lib/toolCardLayout.test.ts 断言新几何值；改动前运行失败。
- [x] 扩充 web/e2e/tool-card-fold.spec.ts 新增真点击几何断言；改动前运行失败。

## T003 改实现（绿）
- [x] styles.css prototype 一节：.tool-card margin 10px 0 → 6px 0；.tool-card-head padding 7px 10px → 5px 10px、gap 8px → 6px；.tool-icon 22px → 20px；.tool-output padding 9px 12px → 7px 12px、max-height 260px → 200px。
- [x] 不动 diff 区选择器与折叠逻辑；在改动处加功能注释。
- [x] 重跑断言转绿。

## T004 文案碎片
- [x] changelog.d/20261207-124150-tool-call-compact.changed.md，正好两行，中文在前。

## T005 验证
- [x] npm run typecheck（全量）
- [x] npm test（全量 vitest）
- [x] npx playwright test e2e/tool-card-fold.spec.ts

## T006 提交（本地）
- [x] conventional commit，作者 57ggfk，不带 AI/工具标识。
- [x] 不 push、不建 PR、不合 main、不发布。