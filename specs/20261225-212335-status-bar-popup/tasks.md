# Tasks: IDE 原生状态栏 Pi 图标改为 MCP 风格状态弹层

**Spec**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md) · **Branch**: `57ggfk/feat-status-bar-popup`

## Phase 1: 规格与先红测试

- [x] T001 创建 spec / plan / tasks 三件套并核对 2023.3 平台 API。
- [x] T002 [P] Kotlin 红测：`PiStatusSnapshotTest`（四态映射、白名单 codec、来源回退、只读展示数据、未知占位）。
- [x] T003 [P] Kotlin 红测：`PiStatusSnapshotStoreTest`（按实例发布/清理、离开 Running 清瞬态、监听者通知）。
- [x] T004 [P] Kotlin 红测：`PiPopupPlacementTest`（IDE 边界/窄窗口/屏幕交集/上下翻转）与 `PiStatusActionsTest`（设置目标、工具窗目标、plugin.xml 契约）。
- [x] T005 [P] Web 红测：`statusSnapshot.test.ts`（白名单、非 Running 清瞬态、凭据字段不外泄）与 `statusPublish.test.ts`（`status.publish` 初始化与变更/回滚）。

## Phase 2: Kotlin ↔ web 快照契约

- [x] T006 实现 `PiStatusSnapshot.kt`：模型、状态枚举、白名单 codec、resolver、presenter 与 `PiStatusSnapshotStore`。
- [x] T007 实现项目级 `PiStatusSync` 服务；`BridgeService` 接入 `status.publish`、连接状态清理与 `closeInstance` 清理。
- [x] T008 `PiProcessManager` 增加项目级状态监听与实例集合监听，保证任意实例变化可刷新状态栏。
- [x] T009 Web：`statusSnapshot.ts`、`store.ts` 订阅发布、`bridge/types.ts` 方法声明、`bridge/mock.ts` 记录快照。

## Phase 3: 状态栏弹层与动作

- [x] T010 实现 `PiPopupPlacement`、`PiStatusPopupPanel` 与 `PiStatusPopupView` 的只读展示（无主题/语言/开关）。
- [x] T011 改造 `PiStatusWidget`：保留原生 `TextPresentation`，点击打开/切换弹层，ESC/外部点击关闭，实时刷新文本与已打开弹层。
- [x] T012 实现齿轮跳转 `Settings → Tools → Pi Agent` 与「打开 Pi Agent」激活工具窗。
- [x] T013 补充 en/zh bundle 文案，保持 key 集合一致。
- [x] T014 更新 `MANUAL_TEST.md` 的状态栏验收步骤，并写两行 changelog 碎片。

## Phase 4: 验证与交付

- [x] T015 运行相关 Kotlin 单测（红 → 绿）。
- [x] T016 运行 `cd web && npm test` 与 `npm run typecheck`。
- [x] T017 运行 `./gradlew.bat build`（或记录实际环境阻塞）。
- [x] T018 检查 `git diff --check`、工作区状态、作者/提交者与提交信息；文档与代码分开提交。
- [ ] T019 真机 IDEA 验收（未执行，见下）。

## 真机验收清单（Swing / JCEF，待人工执行）

使用 disposable 项目 `C:/Users/Administrator/IdeaProjects/untitled`，安装本分支构建的插件：

- [ ] 底部状态栏显示原生 Pi widget；启动、运行、退出时文本与 tooltip 实时变化。
- [ ] 点击 widget 打开 MCP 风格只读弹层；显示 Running / Starting / Exited / NotStarted、版本、`当前实例 / 实例总数`、当前模型、自动压缩、自动重试、工具批准模式（自动批准/询问）。
- [ ] 弹层打开时切换 Pi 实例标签，弹层与状态栏立即跟随；关闭实例后实例总数更新。
- [ ] 弹层中不存在主题、语言、自动压缩/自动重试/工具批准开关；三项只读展示。
- [ ] 按 ESC 关闭；点击弹层外部关闭；打开其他 IDE 窗口/弹窗时关闭；关闭后立即点击 widget 不会误重开。
- [ ] 在宽窗口、极窄窗口、屏幕右下角与多显示器 DPI 缩放下，弹层四边均不溢出 IDE 窗口和屏幕。
- [ ] 点击右上角齿轮：弹层关闭并打开 `Settings → Tools → Pi Agent`，不是插件管理页 Settings tab。
- [ ] 点击「打开 Pi Agent」：弹层关闭并激活 `Pi Agent` 工具窗。
- [ ] 在 Options 里切换自动压缩、自动重试、工具批准模式、模型后，状态栏弹层实时反映新值；失败回滚后弹层回到原值。
- [ ] 中文与英文 IDE 语言包下文案正确；亮色与暗色主题下可读。
- [ ] 关闭工具窗/刷新 JCEF 页面后，模型与自动压缩显示未知占位；自动重试与审批模式仍可从 Kotlin 侧回退。

## 自动化验证记录

### 2026-12-25 22:20–22:37（Asia/Shanghai）

- Web 红测：`cd web && npx vitest run src/store/statusSnapshot.test.ts src/store/statusPublish.test.ts` → 修复前 2 文件失败（模块缺失/未发布），修复后 7/7 通过。
- Kotlin 红测 → 绿：`./gradlew.bat test --tests "dev.pi.agent.toolwindow.PiStatusSnapshotTest" --tests "dev.pi.agent.toolwindow.PiStatusSnapshotStoreTest" --tests "dev.pi.agent.toolwindow.PiPopupPlacementTest" --tests "dev.pi.agent.toolwindow.PiStatusActionsTest" --tests "dev.pi.agent.PiAgentBundleTest"` → 28 项全部 PASSED，BUILD SUCCESSFUL。
- 全量 Web：`cd web && npm test` → 83 文件 / 1094 用例全部通过；`npm run typecheck` → 通过。
- 完整构建：`./gradlew.bat build` → BUILD SUCCESSFUL（1m 39s，含全量 Kotlin 测试与 node extension tests）。
- 插件兼容性：`./gradlew.bat verifyPlugin` → BUILD SUCCESSFUL；IC-233.11799.300、IC-233.15619.7、IC-241.19416.15、IC-242.26775.15、IC-243.22562.145 全部 Compatible（另有实验性/废弃 API 提示，不影响兼容结论）。
- 真机项：Swing 弹层外观、ESC/外部点击、窄窗口边界、设置跳转、工具窗激活未执行人工验收；自动化仅覆盖纯逻辑/文案/契约。
