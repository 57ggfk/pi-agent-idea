# Plan: IDE 构建环境识别 — Maven / Gradle（Issue #41 第一阶段）

> 依据 `spec.md`、Issue #41 验收口径，以及本机 IntelliJ IDEA Community 2024.3.1
> （compile baseline）中 `maven.jar` / `gradle.jar` 的公共 API 反射检查。

## 架构

```
项目文件 / 环境变量 / IDE 模型（反射，可选插件）
                │
                ▼
PiBuildEnv（纯数据 + 纯函数）
  ├─ scanProject(root)          pom.xml / build.gradle(.kts) / mvnw / gradlew /
  │                             *.properties → ProjectSignals（含 wrapper 版本）
  ├─ combine(tool, signals, ideModel, env, projectSdk, settingsXml, probe)
  │                             → ToolFacts（统一数据结构，便于后续扩展 Python/WebStorm）
  ├─ tiers(snapshot)            → List<PiEnvSnapshot.Tier>（maven / gradle）
  ├─ diagnosticsJson(snapshot)  → JsonArray（manage.env.buildTools）
  └─ async version probe        → 仅版本未知时，后台线程 + 超时 + 缓存
                │
        ┌───────┴────────┐
        ▼                ▼
PiIdeEnv（快照）       PiManage.environment(project)（诊断页）
  collectTiers 追加      新增 buildTools 数组；旧字段不变
  maven / gradle 档
        │
        ▼
pi-ide-env.json → pi-env.js ide_environment section（既有契约不变）
```

## IDE 模型读取（反射公共 API，缺失插件降级）

编译类路径只有 IntelliJ Platform + Terminal 插件，因此 Maven / Gradle 插件类只能反射；
反射目标均为插件**公共 API**（与 032 的 `NodeJsInterpreterManager` 先例一致），
不触碰 internal API，`verifyPlugin` 不会命中 `INTERNAL_API_USAGES`。

### Maven（`org.jetbrains.idea.maven.*`，可选插件）

| 事实 | 调用 |
|---|---|
| 是否 Maven 项目 / 项目数量 | `MavenProjectsManager.getInstance(project)` → `isMavenizedProject()` / `hasProjects()` / `getProjects()` |
| 根项目标识 | `MavenProject.getMavenId()` → `getGroupId/getArtifactId/getVersion` |
| Maven home | `getGeneralSettings().getMavenHome()`（空则回退 `MAVEN_HOME` → `M2_HOME`） |
| Local repo | `getGeneralSettings().getEffectiveLocalRepository()` / `getLocalRepository()`；回退 `~/.m2/settings.xml` 的 `<localRepository>`；最后默认 `~/.m2/repository` |
| 构建 JDK | `org.jetbrains.idea.maven.execution.MavenRunner.getInstance(project).getSettings().getJreName()`：`#USE_PROJECT_JDK` / `#JAVA_HOME` / `#JAVA_INTERNAL` / 命名 JDK（`ProjectJdkTable` 查找） |

### Gradle（`org.jetbrains.plugins.gradle.*`，可选插件）

| 事实 | 调用 |
|---|---|
| 是否已 link / 项目数量 | `GradleSettings.getInstance(project).getLinkedProjectsSettings()`（按 project basePath 过滤/计数） |
| Gradle home | `GradleProjectSettings.getGradleHome()`（仅在非 wrapper 分发类型时采用）；回退 `GRADLE_HOME` |
| Gradle user home | `GradleSettings.getServiceDirectoryPath()`（IDE 的 Gradle user home）；回退 `GRADLE_USER_HOME`；最后默认 `~/.gradle` |
| Gradle 版本 | `GradleProjectSettings.resolveGradleVersion()` → `getVersion()`（内部读 wrapper/本地分发，无外部进程）；回退 wrapper properties / home 路径 |
| 构建 JDK | `GradleProjectSettings.getGradleJvm()`：`#USE_PROJECT_JDK` / `#JAVA_HOME` / `#GRADLE_LOCAL_JAVA_HOME` / `#JAVA_INTERNAL` / 命名 JDK |

所有反射读取都包在 `runCatching` + `ReadAction.compute`（与现有 SDK 读取一致）里；
类不存在（插件未装）时 `pluginAvailable=false`，仍用项目文件 + 环境变量产出事实并标 `degraded=true`。

## 字段优先级

| 字段 | Maven | Gradle |
|---|---|---|
| `detected` | `pom.xml` 或 wrapper 文件或 IDE 模型 | `build.gradle(.kts)` / `settings.gradle(.kts)` / wrapper 或 IDE linked project |
| `wrapper` / `wrapperVersion` | `mvnw`/`mvnw.cmd` + `.mvn/wrapper/maven-wrapper.properties` 的 `distributionUrl` | `gradlew`/`gradlew.bat` + `gradle/wrapper/gradle-wrapper.properties` 的 `distributionUrl` |
| `home` | IDE `getMavenHome()` → `MAVEN_HOME` → `M2_HOME` | IDE `getGradleHome()`（LOCAL 时）→ `GRADLE_HOME` |
| `gradleUserHome` | — | IDE `getServiceDirectoryPath()` → `GRADLE_USER_HOME` → `~/.gradle` |
| `localRepo` | IDE effective local repo → `~/.m2/settings.xml` → `~/.m2/repository` | — |
| `version` | wrapper 版本 → home 路径中的版本 → 缓存探测 | IDE `resolveGradleVersion()` → wrapper 版本 → home 路径中的版本 → 缓存探测 |
| `jdk` | Maven runner JRE → project SDK → `JAVA_HOME` | Gradle JVM → project SDK → `JAVA_HOME` |
| `projectCount` / `rootProject` | IDE `getProjects()` / 根 `MavenId` | IDE linked projects / basePath 目录名 |

## 异步探测与缓存

- 同步路径（`PiBuildEnv.collect`）只读文件/环境/IDE 模型 + 读取 `PiIdeEnvState` 中的探测缓存，
  **不启动任何进程**。
- 仅当 `version` 仍为空且存在可探测可执行文件（`<home>/bin/mvn|gradle`、PATH 中的 `mvn`/`gradle`）时，
  触发后台探测；**不执行 wrapper 脚本**（`mvnw -v` / `gradlew --version` 在冷缓存下会下载发行包）：
  - Maven：`mvn -v`，解析 `Apache Maven X`；
  - Gradle：`gradle --version`，解析 `Gradle X`。
- 执行线程：`ApplicationManager.getApplication().executeOnPooledThread`（绝不在 EDT 同步执行）；
  超时 10 秒；`OsProcess.launchCommand` 处理 Windows `.cmd`/`.bat`；
  PATH 前置 JDK `bin` 目录（若已解析出 JDK home）。
- 缓存：`PiIdeEnvState.buildVersionProbes: ConcurrentHashMap<String, CachedProbe>`，
  key = `toolId|executablePath`；成功结果 TTL 10 分钟，失败结果 TTL 2 分钟（避免反复拉起 JVM）。
  探测期间 `probing=true`；完成后更新缓存并在项目仍打开时后台调用 `PiIdeEnv.refreshSnapshot`，
  使下一次对话/快照可见。
- 单元测试注入 `probe` 结果与 `scanProject` 临时目录，不启动真实 Maven/Gradle 进程。

## 快照与诊断契约

- `PiIdeEnv.collectTiers`：在 SDK / Node 之后、shell-env 之前追加 `PiBuildEnv.tiers(snapshot)`。
  档位 id：`maven`、`gradle`；标题：`Maven build environment`、`Gradle build environment`。
- 快照文本英文、扁平事实、带来源；无 Maven/Gradle 项目时不产生档位，既有快照行为不变。
- `PiManage.environment(project, ...)` 新增 `buildTools` 字段（`JsonArray`）；旧字段原样保留。
  `BridgeService` 的 `manage.env` 传入 `project`；测试可通过注入 `buildTools` 断言契约。
- 诊断页 `DiagnosticsPanel.tsx` 在 npm 与 plugin 之间按 `env.buildTools` 渲染 `Maven` / `Gradle` 行：
  版本 + home、wrapper + 模型、JDK、local repo / user home、降级 note。
  路径复用 `EnvPath`（宽显全路径、窄显 `~/`）；若 `probing` 且版本未知，最多延迟重读 3 次。
- 旧 mock 默认 `buildTools: []`，`issue14` 的 7 行断言保持成立；新增 `?buildenv=1` / `?buildenv=missing`。

## 扩展性（Python / WebStorm 后续）

`ToolFacts` 是统一工具事实结构，新增工具只需：
1. 在 `PiBuildEnv` 增加一个采集函数（项目文件/IDE 模型/环境变量 → `ToolFacts`）；
2. 在 `tiers` / `diagnosticsJson` 中追加条目；
3. 前端 `BuildToolLine` 按 `id` 显示对应可选字段（`localRepo` / `gradleUserHome` 等）。

快照注入链路（`pi-env.js`、`PiIdeEnvExtension`、设置开关）无需改动。

## 风险与降级

- **插件 API 版本漂移**：反射调用全部 `runCatching`；方法缺失 → 对应字段空 + note，不影响其他档位。
- **Gradle `resolveGradleVersion()` 耗时/异常**：在 ReadAction 外包裹、失败回退 wrapper/home 解析。
- **版本探测拉起 JVM**：仅在版本未知时后台执行、10s 超时、成功/失败均缓存；用户首次打开诊断页
  立即看到 wrapper/home/JDK 等同步事实。
- **多根 / 聚合项目**：按 project basePath 过滤 Gradle linked projects；Maven 取全部 managed projects
  并优先选 directory == basePath 的根项目。
- **安全**：不新增环境变量读取（沿用 `PiEnvSnapshot` 白名单/黑名单），不读取凭据、不写项目仓库。

## 验证映射

| spec 验证行 | 落点 |
|---|---|
| wrapper 解析 / 项目扫描 | `PiBuildEnvTest`（parse + 临时目录 scan） |
| 组合事实 / 降级 / JDK / home / local repo / 探测 | `PiBuildEnvTest`（纯 combine + 注入 probe） |
| 快照档位 | `PiBuildEnvTest` + `PiEnvSnapshotTest` |
| `manage.env` 契约 | `Issue14EnvironmentProbeTest`（新增 buildTools 断言） |
| 诊断页行 / 降级 / 空 | `DiagnosticsBuildEnv.test.tsx`（vitest）+ `diagnostics-build-env.spec.ts`（Playwright） |
| 构建 | `./gradlew build`、`cd web && npm test && npm run typecheck` |
| 真机 | IDEA 打开 Maven / Gradle 示例项目，核对诊断页与快照 |

