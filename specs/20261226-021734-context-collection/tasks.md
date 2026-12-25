# Tasks: 上下文采集第一批

**Feature**: [`spec.md`](./spec.md) · **Plan**: [`plan.md`](./plan.md)

## 1. 自动化断言（先红）

- [x] T101 `ContextBlocksTest.kt`：终端选区/无选区最近 200 行/字符截断、来源名、Problems 条目字段与三重上限、JSON 形状
- [x] T102 `web/src/store/contextBlocks.test.ts`：契约解析、上限、格式化、追加/移除/不覆盖草稿/不自动发送
- [x] T103 `web/e2e/context-collection.spec.ts`：右键/悬浮入口由 Kotlin 单测与 plugin.xml 断言覆盖；web 侧注入 `ide` context 事件断言渲染/截断/移除/草稿保留/不自动发送/发送后清空
- [x] T104 `PiAgentBundleTest` 新增 action 的 i18n 键（由现有测试自动覆盖）

## 2. Kotlin 实现

- [x] T201 `ContextBlocks.kt`：纯数据类、格式化、截断与 JSON 序列化
- [x] T202 `BridgeService.pushIdeContext(blocks)`：按 instance 路由推送 `ide` `kind=context`
- [x] T203 `PiContextActions.kt`：终端/运行控制台与 Problems 采集动作（右键 + 终端标签悬浮入口）
- [x] T204 `plugin.xml` 菜单注册 + `PiAgentBundle*.properties` 中英动作文案

## 3. web 实现

- [x] T301 `types.ts` 契约、`store/types.ts` 与 `store.ts` 上下文列表状态与事件分支
- [x] T302 `ContextBlocksBar.tsx` + `Composer.tsx` 集成（chip 渲染、移除、发送拼装）
- [x] T303 `zh.ts` / `en.ts` 成对文案 + `styles.css` 窄窗布局
- [x] T304 JCEF UI 规范追加规则 R21

## 4. 交付

- [x] T401 `changelog.d/20261226-021734-context-collection.added.md`（正好两行，中上英下）
- [x] T402 运行 Kotlin 单测 / `./gradlew build`、`npm test`、`npm run typecheck`、针对性 Playwright
- [x] T403 本地提交（conventional commits，固定作者/提交者，不 push）
