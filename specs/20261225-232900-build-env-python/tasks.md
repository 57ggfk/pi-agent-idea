# Tasks: IDE 构建环境识别 — Python

> 先红后绿：先写断言（失败），再实现到绿；最后跑全量构建与前端检查。

## 阶段 1：规格与契约

- [x] T001 阅读主工作树 `AGENTS.local.md`、`AGENTS.md`、现有 `PiBuildEnv` / `PiIdeEnv` / 诊断页实现与测试
- [x] T002 检查本机 PyCharm / Python 插件公共 API（`javap`）与 `OsProcess` / `PiManage` 契约
- [x] T003 写 `spec.md` / `plan.md` / `tasks.md`

## 阶段 2：Kotlin 断言（红）

- [x] T004 `PiBuildEnvTest` 追加 Python 项目扫描与环境线索用例
      （`pyproject.toml` / `requirements.txt` / `.venv` / `venv` / conda / uv / poetry / 空目录）
- [x] T005 `PiBuildEnvTest` 追加 `combinePython` 用例：IDE 解释器优先、缺插件降级、环境变量回退、
      管理器派生、工具探测失败/缓存、无 Python 项目返回 null
- [x] T006 `PiBuildEnvTest` 追加快照档位与 JSON 契约：`python` 档渲染、来源标注、既有档位顺序不变
- [x] T007 `Issue14EnvironmentProbeTest` 追加 `buildTools` 中 Python 条目与既有字段不变断言
- [x] T008 运行 Kotlin 目标单测，确认新断言失败（红）

## 阶段 3：Kotlin 实现（绿）

- [x] T009 扩展 `PiBuildEnv.ProjectSignals` 与 `scanProject`（Python 标记）
- [x] T010 新增 Python 采集：环境类型/优先级、IDE Python SDK 反射、工具定位与版本探测
- [x] T011 扩展 `BuildEnvSnapshot`、`collect`、`tiers`、`toJson` 支持 `python` 条目且不改 Maven/Gradle 行为
- [x] T012 扩展 `PiEnvSnapshot.ENV_WHITELIST`（conda / uv / poetry 变量，不含凭据）
- [x] T013 运行相关 Kotlin 单测，确认全绿

## 阶段 4：诊断页与前端断言

- [x] T014 `DiagnosticsBuildEnv.test.tsx` 先写 Python 行完整 / 降级 / 空断言
- [x] T015 实现 `DiagnosticsPanel.tsx` 的 Python 行（复用 `EnvPath`，`env-python-*`）
- [x] T016 补齐 en/zh i18n 键
- [x] T017 `web/src/bridge/mock.ts`：`?buildenv=python` / `?buildenv=python-missing`
- [x] T018 更新 `web/e2e/diagnostics-build-env.spec.ts` 或新增 Python 场景（360px 几何）

## 阶段 5：验证与交付

- [x] T019 写 `changelog.d/<timestamp>-build-env-python.added.md`（正好两行）
- [x] T020 运行 `./gradlew test --tests "dev.pi.agent.manage.*"`
- [x] T021 运行 `./gradlew build`
- [x] T022 运行 `cd web && npm test && npm run typecheck`
- [x] T023 运行 `cd web && npx playwright test e2e/diagnostics-build-env.spec.ts`
- [x] T024 自查 diff（不改 Maven/Gradle 字段 / `pi-env.js` / 主工作区；不混入 Air）
- [x] T025 本地提交（固定作者/提交者，conventional commit，不 push、不开 PR）
