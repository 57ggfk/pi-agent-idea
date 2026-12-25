# Feature Specification: IDE 构建环境识别 — Maven / Gradle

**Feature Branch**: `57ggfk/feat-build-env-maven-gradle`

**Created**: 2026-12-25

**Status**: In Progress（Issue #41 第一阶段）

**Input**: Issue #41「IDE 构建环境识别扩展：Maven/Gradle → Python → WebStorm 技术栈」

> 这是既有 IDE 环境识别（spec 032 / 036）的延续：把 Maven / Gradle 的项目、wrapper、
> 版本、home、JDK、local repo 与 IDE 项目模型信息纳入同一份环境快照和诊断页环境卡片。
> Python 与 WebStorm 技术栈后续按优先级另开任务；本规格不引入 JetBrains Air 上下文。

## 问题陈述

### 现状

- `PiIdeEnv` 已有 A 档（project SDK + Java language level）、Node 档（JS 插件反射 + PATH 兜底）、
  B 档（白名单环境变量 + 登录 shell PATH）与 `PiEnvSnapshot.suggestedCommands` 的 marker 命令建议。
- `pom.xml` / `build.gradle(.kts)` 目前**只用于给命令建议**，没有读取实际 Maven / Gradle 版本、
  home、JDK、local repo、wrapper 或 IDE 项目模型。
- 诊断页环境卡片（`DiagnosticsPanel.tsx`）只显示 pi / node / npm / 插件与构建信息，
  看不到构建工具链。

### 要回答的问题

用户在 Java / Kotlin 项目里问 pi「怎么构建 / 用哪个 JDK / 依赖在哪」时，pi 应能从系统提示词里读到：

- 这个项目是 Maven 还是 Gradle（或两者都有）；
- 有没有 wrapper（`mvnw` / `gradlew`），wrapper 锁定的版本是多少；
- IDE 实际使用的 Maven home / Gradle home / Gradle user home / Maven local repo；
- 构建工具使用的 JDK（Maven runner JRE / Gradle JVM，缺省回退 project SDK / `JAVA_HOME`）；
- 构建工具版本（IDE 模型 / wrapper properties / home 路径 / 缓存的异步 CLI 探测）；
- IDE 项目模型是否可用（项目数量、根项目标识）；插件缺失或项目未导入时明确标注降级。

## User Scenarios & Testing

### US1 - Maven 项目：快照与诊断页给出完整工具链 (P1)

打开带 `pom.xml` 的 Maven 项目，进入 Manage → 诊断页，环境卡片出现 Maven 行：
版本、Maven home、JDK、local repo、wrapper、项目模型来源。给 pi 发消息时，
系统提示词快照包含 `Maven build environment (tier: maven)` 档，事实与诊断页一致。

### US2 - Gradle 项目：识别 wrapper 与 IDE 模型 (P1)

打开带 `build.gradle(.kts)` 与 `gradlew` 的项目，环境卡片出现 Gradle 行：
Gradle 版本、Gradle home / user home、JDK、wrapper、linked projects 数量。
快照包含 `Gradle build environment (tier: gradle)` 档。

### US3 - 缺插件 / 缺工具 / 探测失败时优雅降级 (P1)

- 在没有 Maven / Gradle 插件的 IDE（或项目未导入/未 link）里，仍从项目文件与环境变量给出
  可得的 wrapper、home、JDK 信息，并标注「facts from project files and environment only」；
  不抛异常、不阻塞 UI。
- `mvn` / `gradle` 不在 PATH、home 不可用或版本探测失败时，对应字段显示「未知 / 未找到」，
  其余字段照常显示；不出现空白、`?` 或整卡片失败。
- 非 Maven / Gradle 项目不出现构建工具行，快照不新增空档位（保持既有行为兼容）。

### US4 - 探测异步、可缓存，不阻塞 UI (P1)

同步采集只做文件存在性/属性读取 + IDE 模型反射读取（无外部进程）。
仅当版本无法从 IDE 模型 / wrapper / home 路径得到时，才在后台线程执行一次带超时的
`mvn -v` / `gradle --version` 探测并缓存结果；UI 首屏不等待探测，探测完成后下一次
刷新/重读可见版本。同一可执行文件的结果有 TTL 缓存，失败结果短 TTL 缓存以避免反复拉起 JVM。

### US5 - 保持既有契约兼容 (P1)

- `manage.env` 既有字段（`ok/found/path/version/agentDir/node/npm/homeDir/pluginVersion/buildTime/commitId`）
  不删不改；新增 `buildTools` 数组。
- 快照既有档位（`sdk` / `node-sdk` / `shell-env`）、`pi-env.js` 扩展契约与设置开关行为不变；
  Agent 继续通过 `pi-ide-env.json` + `pi-env.js` 的 `ide_environment` section 稳定读取。

## Requirements

- **FR-001** 识别 Maven 项目（`pom.xml`、`mvnw`/`mvnw.cmd`、`.mvn/wrapper/maven-wrapper.properties`）
  与 Gradle 项目（`build.gradle`、`build.gradle.kts`、`settings.gradle(.kts)`、`gradlew`/`gradlew.bat`、
  `gradle/wrapper/gradle-wrapper.properties`）。
- **FR-002** 读取可得信息：Maven home、Gradle home、Gradle user home、JDK（名称/版本/home 与来源）、
  工具版本、Maven local repo、wrapper 路径与版本、IDE 项目模型（项目数量与根项目）。
- **FR-003** 优先使用 IDE 项目模型（Maven `MavenProjectsManager` / `MavenRunner`；
  Gradle `GradleSettings` / `GradleProjectSettings`），通过反射访问可选插件公共 API，
  不得静态依赖插件类，不得使用 internal API（`verifyPlugin` 硬拒项）。
- **FR-004** 同步采集不得启动外部进程；版本探测仅在必要时异步执行（后台线程、超时、缓存）。
- **FR-005** 缺失插件 / 未 link 项目 / 探测失败时按字段降级并标注来源与 note，不得抛异常或阻塞 UI。
- **FR-006** 环境快照新增 `maven` / `gradle` 档位（仅当检测到对应项目时），文本英文、扁平事实、
  标注来源；沿用 `PiEnvSnapshot.Tier` 与 `render` 契约。
- **FR-007** 诊断页环境卡片展示构建工具行（仅当检测到项目时），包含版本、home、JDK、local repo /
  user home、wrapper、模型摘要与降级提示；沿用 `EnvPath` 的主目录缩写与响应式切换。
- **FR-008** `manage.env` 新增 `buildTools` 数组字段；既有字段与 `manage.envSnapshot` 契约保持不变。
- **FR-009** 设计可扩展：工具事实为统一的数据结构（`ToolFacts`），后续 Python / WebStorm 技术栈
  可新增工具条目或档位，不改变快照注入链路与诊断卡片骨架。
- **FR-010** 新增用户可见文案双语（en/zh），保留既有 testid；新增 testid 采用 `env-<tool>-*`。
- **FR-011** 不读取构建工具依赖树、不触发 Gradle/Maven 同步、不写入项目仓库、不引入 Air 上下文。

## 识别字段（契约）

`manage.env` → `buildTools[]`（每项）：

| 字段 | 含义 |
|---|---|
| `id` | `maven` / `gradle` |
| `name` | `Maven` / `Gradle` |
| `detected` | 项目文件或 IDE 模型检测到 |
| `wrapper` / `wrapperPath` / `wrapperVersion` | 是否有 wrapper、主脚本相对路径、wrapper properties 中的版本 |
| `home` / `homeSource` | Maven home 或 Gradle distribution home 及来源 |
| `gradleUserHome` | Gradle user home（Maven 为空） |
| `localRepo` | Maven local repository（Gradle 为空） |
| `version` / `versionSource` | 工具版本及来源（IDE 模型 / wrapper properties / home path / 缓存探测） |
| `jdk` / `jdkHome` / `jdkSource` | 构建工具使用的 JDK 名称/版本、home、来源 |
| `projectCount` / `rootProject` | IDE 项目模型中的项目数量与根项目标识（可空） |
| `modelSource` | `IDE Maven model` / `IDE Gradle model` / `project files` |
| `degraded` / `note` / `probing` | 是否部分降级、可读说明、是否正在后台探测版本 |

快照档位 `maven` / `gradle` 的每行与上述字段一一对应，并带 `(from …)` 来源说明。

## 不做的事

- 不做 Python 解释器/venv/conda/uv/poetry（后续独立任务）。
- 不做 WebStorm 技术栈（Node 包管理器、webpack/Vite 等；后续独立任务）。
- 不把 JetBrains Air 上下文混入本任务。
- 不解析依赖树、不执行构建/同步、不读取 run configuration 的 env。
- 不修改 #36 状态栏、#40 上下文采集或 `pi-env.js` 扩展协议。

## 验证计划

| 层 | 用例 | 期望 |
|---|---|---|
| Kotlin 单测 | wrapper 版本解析（Maven/Gradle 正常/异常） | 正确提取版本；异常返回 null |
| Kotlin 单测 | `scanProject`（Maven、Gradle、wrapper、空目录） | 正确识别文件与 wrapper 版本 |
| Kotlin 单测 | 组合事实：Maven/Gradle 有/无 IDE 模型、缺插件、环境变量兜底、JDK 宏/命名 JDK、local repo 设置文件、探测失败/缓存 | 字段与来源正确，降级标注，不抛异常 |
| Kotlin 单测 | 快照档位渲染 + `PiEnvSnapshot.render` | 含 tier 标签、版本/home/JDK/local repo/wrapper/模型；无项目不出现档位 |
| Kotlin 单测 | `PiManage.environment` 契约 | 既有字段不变；`buildTools` 存在且可注入 |
| Web vitest | DiagnosticsPanel 构建工具行（完整 / 降级 / 空） | 字段与 testid 正确；空数组不渲染新行 |
| Web 类型 | `npm run typecheck` | 通过 |
| Web e2e | `?buildenv=1` / `?buildenv=missing` / 360px 几何 | 行可见、无溢出、降级可见、默认不出现 |
| Gradle | `./gradlew build` | 单测与打包通过 |
| 真机 | IDEA 打开 Maven 与 Gradle 示例项目，诊断页与「查看环境快照」 | 行与快照事实符合实际；无插件/未导入场景降级可读 |

