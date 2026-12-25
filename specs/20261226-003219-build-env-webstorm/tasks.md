# Tasks: IDE 构建环境识别 — WebStorm 技术栈

> 先红后绿：先写断言（失败），再实现到绿；最后跑全量构建与前端检查。

## 阶段 1：规格与调研

- [x] T001 阅读主工作树 `AGENTS.local.md`、`AGENTS.md`、现有 `PiBuildEnv` / `PiIdeEnv` / 诊断页实现与测试
- [x] T002 核对本机 WebStorm 2026.2.1 插件资源与官方文档，记录证据与首批清单取舍
- [x] T003 写 `spec.md` / `plan.md` / `tasks.md`

## 阶段 2：Kotlin 断言（红）

- [x] T004 `PiBuildEnvTest` 追加 WebStorm 项目扫描与包管理器 / TypeScript / 构建工具标记用例
- [x] T005 `PiBuildEnvTest` 追加 `combineWebstorm` 用例：IDE 模型优先、缺插件降级、锁文件优先级、
      TypeScript、Vite / Webpack / Next、探测失败与缓存、非前端项目返回 null
- [x] T006 `PiBuildEnvTest` 追加快照档位与 JSON 契约：`webstorm` 档渲染、既有档位顺序不变
- [x] T007 `Issue14EnvironmentProbeTest` 追加 `buildTools` 中 WebStorm 条目与既有字段不变断言
- [x] T008 运行 Kotlin 目标单测，确认新断言失败（红）

## 阶段 3：Kotlin 实现（绿）

- [x] T009 扩展 `PiBuildEnv.ProjectSignals` 与 `scanProject`（WebStorm 标记与 `package.json` 解析）
- [x] T010 新增 WebStorm 采集：包管理器优先级、TypeScript、构建工具、IDE 反射、异步探测与缓存
- [x] T011 扩展 `BuildEnvSnapshot`、`collect`、`tiers`、`toJson` 支持 `webstorm` 且不改既有工具行为
- [x] T012 运行相关 Kotlin 单测，确认全绿

## 阶段 4：诊断页与前端断言

- [x] T013 `DiagnosticsBuildEnv.test.tsx` 先写 WebStorm 行完整 / 降级 / 空断言
- [x] T014 实现 `DiagnosticsPanel.tsx` 的 WebStorm 行（复用 `EnvPath`，`env-webstorm-*`）
- [x] T015 补齐 en/zh i18n 键
- [x] T016 `web/src/bridge/mock.ts`：`?buildenv=webstorm` / `?buildenv=webstorm-missing`
- [x] T017 更新 `web/e2e/diagnostics-build-env.spec.ts` 的 WebStorm 场景（360px 几何）

## 阶段 5：验证与交付

- [x] T018 写 `changelog.d/20261226-011853-build-env-webstorm.added.md`（正好两行）
- [x] T019 运行 `./gradlew test --tests "dev.pi.agent.manage.*"` 与 `./gradlew build`
- [x] T020 运行 `cd web && npm test && npm run typecheck`
- [x] T021 运行 `cd web && npx playwright test e2e/diagnostics-build-env.spec.ts`（可行时）
- [x] T022 自查 diff（不改既有工具字段 / `pi-env.js` / 主工作区；不混入 Air）
- [x] T023 本地提交（固定作者/提交者，conventional commit，不 push、不开 PR）
