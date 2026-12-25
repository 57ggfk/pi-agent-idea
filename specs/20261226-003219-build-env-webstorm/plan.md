# Plan: IDE 构建环境识别 — WebStorm 技术栈（Issue #41 第三阶段）

> 依据 `spec.md`、本机 WebStorm 2026.2.1 插件资源公共 API 反射核对，以及 WebStorm 2026.3 官方文档。

## 架构

复用 `PiBuildEnv` 的统一采集 / 渲染链路，不新建平行机制：

```
项目文件（package.json / lockfiles / .npmrc / tsconfig.json / vite.config.* /
          webpack.config.* / next.config.* / node_modules/<pkg>/package.json）
环境变量（PATH / COREPACK_HOME / NVM_DIR 等既有白名单变量）
IDE JS/TS 模型（NpmManager / NodeJsInterpreterManager / ViteConfigManager /
                WebpackConfigManager，反射，可选插件）
                │
                ▼
PiBuildEnv（纯数据 + 纯函数）
  ├─ ProjectSignals 追加 webstorm 标记
  ├─ scanWebProject / parsePackageJson / nodeModuleVersion / lockManager
  ├─ combineWebstorm(signals, ide, env, probes, homeDir) → ToolFacts(id="webstorm")
  ├─ tiers(snapshot) 追加 webstorm 档
  ├─ diagnosticsJson(snapshot) → manage.env.buildTools
  └─ async probe（同 Maven/Gradle/Python：池线程 + 超时 + TTL 缓存 + 单飞）
                │
        ┌───────┴────────┐
        ▼                ▼
PiIdeEnv（快照）       PiManage.environment(project)（诊断页）
  collectTiers 追加      buildTools 新条目
        │
        ▼
pi-ide-env.json → pi-env.js ide_environment section（契约不变）
```

## 首批清单取舍

| 类别 | 首批纳入 | 取舍理由 |
|---|---|---|
| 包管理器 | npm / pnpm / yarn / bun | WebStorm 官方 `npm.html`、`bun.html` 与 `NpmManager.detectPackageRef()`、`PackageManager` 枚举共同确认；覆盖全部主流锁文件 |
| 语言工具 | TypeScript | `typescript-support.html` 与 `tsconfig.json` 是 WebStorm 标配；版本可由 `tsc --version` / `node_modules` 提供 |
| 构建工具 | Vite / Webpack / Next.js | 分别有 `vitejs` / `webpack` / `nextjs` bundled 插件与官方文档；Vite 与 Webpack 有 `WebBundlerConfigManager` 公共 API |
| 暂不纳入 | ESLint / Prettier / Vue / React / Angular / Astro / Turbopack | 属于 lint / 框架层，已有独立插件但不在 Issue #41 首批「包管理器 + TS + 常见构建工具」范围 |

## IDE 模型读取（反射公共 API，缺失插件降级）

编译类路径只有 IntelliJ Platform + Terminal 插件，JS/TS 插件类只能反射；所有读取包在
`runCatching` + `ReadAction.compute` 中，类不存在时 `pluginAvailable=false`。

| 事实 | 调用（按优先顺序尝试） |
|---|---|
| 是否 JS/TS 插件可用 | `com.intellij.javascript.nodejs.npm.NpmManager` 或 `com.intellij.javascript.nodejs.interpreter.NodeJsInterpreterManager` 可加载 |
| 项目包管理器 | `NpmManager.getInstance(project)` → `getPackageRef()` → `getReferenceName()` / `isConstant()` / `getConstantPackage()`；必要时 `detectPackageRef()` |
| 包管理器路径 | `NodePackage.getSystemDependentPath()` / `getName()` / `getVersion()` |
| Node 解释器 | `NodeJsInterpreterManager.getInstance(project)` → `getInterpreter()` → `getReferenceName()` / `getPresentableName()` / `getCachedVersion()`；本地解释器再取 `getInterpreterSystemDependentPath()` |
| 构建工具配置 | `com.intellij.vite.ViteConfigManager.getInstance(project)` / `com.intellij.webpack.WebpackConfigManager.getInstance(project)` → `getConfiguration()`（仅判断 IDE 是否识别配置，不解析依赖树） |

## 包管理器与版本优先级

1. **IDE 配置的包管理器**（`NpmManager.getPackageRef()`）：`npm` / `pnpm` / `yarn` / `bun` 或自定义路径；
2. **锁文件**：`yarn.lock` → `package-lock.json` → `pnpm-lock.yaml` → `bun.lock` / `bun.lockb`（与 WebStorm
   `NpmManager.detectPackageRef()` 字节码一致）；
3. **`package.json` 的 `packageManager` 字段**（Corepack `pnpm@10.4.0` → 包管理器 `pnpm`、声明版本 `10.4.0`）与
   `.npmrc` 的 `package-manager=`；
4. **默认 `npm`**（仅当 `package.json` 存在且无其它线索时）。

版本来源优先级：IDE `NodePackage.getVersion()` / 路径中版本 > 缓存的 `<pm> --version` >
`packageManager` 字段中的声明版本（标注 `declared`）。探测目标可执行文件：
IDE 包路径 > `node_modules/.bin/<pm>`（仅当存在）> PATH 中的 `<pm>` / `<pm>.cmd` / `<pm>.exe`。
**不执行 `npx` / 包装脚本，避免下载**。

## 字段映射（复用 `ToolFacts`）

| 字段 | WebStorm 语义 |
|---|---|
| `home` / `homeSource` | 选中的包管理器可执行文件路径与来源 |
| `version` / `versionSource` | 包管理器版本与来源（IDE model / `<pm> --version` / declared） |
| `wrapper` / `wrapperPath` / `wrapperVersion` | 是否识别到锁文件；包管理器名；`packageManager` 字段声明版本 |
| `jdk` / `jdkHome` / `jdkSource` | TypeScript 摘要（`typescript 5.7.3`）/ `tsc` 路径 / 来源 |
| `localRepo` / `localRepoSource` | 构建工具摘要（`vite 6.0 · webpack 5 · next 15`）/ 来源 |
| `gradleUserHome` / `gradleUserHomeSource` | 项目配置文件列表（逗号分隔）/ 来源 |
| `modelSource` | `IDE JS/TS model` / `project files` |
| `degraded` / `note` / `probing` | 降级标记 / 可读说明 / 是否后台探测 |

## 异步探测与缓存

- 同步路径（`PiBuildEnv.collect`）只读文件 / `node_modules/<pkg>/package.json` / 环境 / IDE 模型 + 读取
  `PiIdeEnvState.buildVersionProbes` 缓存，**不启动任何进程**。
- 需要探测的条目：选中的包管理器（`--version`）、TypeScript `tsc --version`（当版本未知且 `tsc` 存在时）。
- 执行线程：`ApplicationManager.getApplication().executeOnPooledThread`（绝不在 EDT 同步执行）；
  超时 10 秒；`OsProcess.launchCommand` 处理 Windows `.cmd`/`.bat`。
- 缓存：`PiIdeEnvState.buildVersionProbes`，key = `webstorm|<toolId>|<executable>`；成功 TTL 10 分钟、
  失败 TTL 2 分钟；`buildProbeInFlight` 单飞。探测完成后若项目未释放，后台调用
  `PiIdeEnv.refreshSnapshot(project)`，下一次对话/快照可见。
- 单元测试注入 `probeVersion` 映射与临时目录，不启动真实 Node/npm 进程。

## 快照与诊断契约

- `PiIdeEnv.collectTiers`：在 Python 档后、shell-env 前追加 `PiBuildEnv.tiers` 中的 `webstorm` 档；
  档位 id `webstorm`，标题 `WebStorm build environment`；无前端项目时不产生档位，既有顺序不变。
- `PiManage.environment(project, …)` 的 `buildTools` 数组追加 `id = "webstorm"` 条目；Maven / Gradle / Python
  字段不变。
- `DiagnosticsPanel.tsx` 的 `BuildToolLine` 按 `id === "webstorm"` 显示：包管理器与版本、TypeScript、
  构建工具、项目配置文件、模型摘要、降级 note；复用 `EnvPath`，testid 为 `env-webstorm-*`。
- 旧 mock 默认 `buildTools: []` 保持 7 行断言；新增 `?buildenv=webstorm` 与 `?buildenv=webstorm-missing`。

## 风险与降级

- **插件 API 版本漂移**：反射全部 `runCatching`，缺类 / 缺方法 → 字段空 + note，不影响其他档位。
- **IDE 未选包管理器**：从锁文件 / `packageManager` / 默认 npm 回退，`modelSource=project files`，`degraded=true`。
- **工具未安装**：对应版本保持 unknown；`node_modules` 未安装时不读取依赖版本，仅展示配置文件与声明版本。
- **探测拉起进程**：仅版本未知时后台执行、10s 超时、成功/失败均缓存；首次打开卡片立即可见同步事实。
- **安全**：环境变量沿用白名单 + 黑名单过滤；不读取 `.npmrc` 的 `_authToken` 等凭据字段，不写项目仓库，
  不执行安装。

## 验证映射

| spec 验证行 | 落点 |
|---|---|
| 项目扫描 / 包管理器 | `PiBuildEnvTest`（临时目录 + `scanProject`） |
| 组合事实 / 降级 / 探测 | `PiBuildEnvTest`（注入 probe 与 fake IDE 事实） |
| 快照档位 | `PiBuildEnvTest` + `PiEnvSnapshotTest` |
| `manage.env` 契约 | `Issue14EnvironmentProbeTest`（buildTools 中 webstorm 条目 + 既有字段） |
| 诊断页行 / 降级 / 空 | `DiagnosticsBuildEnv.test.tsx`（vitest）+ `diagnostics-build-env.spec.ts`（Playwright） |
| 构建 | `./gradlew test --tests "dev.pi.agent.manage.*"`、`./gradlew build`、`cd web && npm test && npm run typecheck` |
| 真机 | WebStorm / IDEA 打开示例前端项目，核对诊断页与快照 |
