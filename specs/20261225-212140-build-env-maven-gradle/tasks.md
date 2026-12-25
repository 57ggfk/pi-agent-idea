# Tasks: IDE 构建环境识别 — Maven / Gradle

> 先红后绿：先写断言（失败），再实现到绿；最后跑全量构建与前端检查。

## 阶段 1：规格与契约

- [x] T001 阅读主工作树 `AGENTS.local.md`、`AGENTS.md`、现有环境识别代码与测试
- [x] T002 检查 IntelliJ 2024.3.1 Maven / Gradle 插件公共 API（`javap`）
- [x] T003 写 `spec.md` / `plan.md` / `tasks.md`

## 阶段 2：Kotlin 断言（红）

- [x] T004 新建 `PiBuildEnvTest`：wrapper 版本解析（Maven/Gradle 正常/异常）
- [x] T005 覆盖 `scanProject`：Maven、Gradle、wrapper、空目录、仅有 wrapper 的项目
- [x] T006 覆盖 `combine`：Maven/Gradle 有/无 IDE 模型、缺插件降级、env 兜底、
      JDK 宏与命名 JDK、local repo（IDE/settings.xml/默认）、探测失败/缓存
- [x] T007 覆盖 `tiers` 与 `PiEnvSnapshot.render`：档位存在/缺席、来源标注
- [x] T008 更新 `Issue14EnvironmentProbeTest`：既有字段保持 + `buildTools` 契约
- [x] T009 运行 Kotlin 目标单测，确认新断言失败（红）

## 阶段 3：Kotlin 实现（绿）

- [x] T010 新建 `PiBuildEnv.kt`：`ProjectSignals` / `ToolFacts` / `BuildEnvSnapshot`、
      `scanProject`、wrapper 解析、home 版本解析、`combine`、JDK 解析、probe 解析
- [x] T011 IDE 适配：反射读取 Maven `MavenProjectsManager` / `MavenRunner` 与
      Gradle `GradleSettings` / `GradleProjectSettings`；缺插件/异常降级
- [x] T012 异步探测与缓存：`PiIdeEnvState` 增加探测缓存；后台线程 + 超时 + TTL；
      完成后刷新快照
- [x] T013 `PiIdeEnv.collectTiers` 接入 `PiBuildEnv.tiers`，保持既有档位与顺序兼容
- [x] T014 `PiManage.environment(project, ...)` 增加 `buildTools`；`BridgeService` 传入 `project`
- [x] T015 运行相关 Kotlin 单测，确认全绿

## 阶段 4：诊断页与前端断言

- [x] T016 `web/src/manage.ts` 增加 `BuildToolStatus` 与 `EnvironmentResult.buildTools`
- [x] T017 先写 `DiagnosticsBuildEnv.test.tsx`（完整 / 降级 / 空数组）
- [x] T018 实现 `DiagnosticsPanel.tsx` 的 Maven / Gradle 行与 `styles.css` 堆叠布局
- [x] T019 补齐 en/zh i18n 键（含复数键）
- [x] T020 `web/src/bridge/mock.ts`：`?buildenv=1` / `?buildenv=missing`，默认 `buildTools: []`
- [x] T021 新增 `web/e2e/diagnostics-build-env.spec.ts`（内容 + 360px 几何）

## 阶段 5：验证与交付

- [x] T022 写 `changelog.d/<timestamp>-build-env-maven-gradle.added.md`（正好两行）
- [x] T023 运行 `./gradlew test --tests "dev.pi.agent.manage.*"`（或可行目标）
- [x] T024 运行 `./gradlew build`
- [x] T025 运行 `cd web && npm test && npm run typecheck`
- [x] T026 运行 `cd web && npx playwright test e2e/diagnostics-build-env.spec.ts`
- [x] T027 自查 diff（不改 #36 状态栏 / #40 上下文采集 / pi-env.js）
- [x] T028 本地提交（固定作者/提交者，conventional commit，不 push）
