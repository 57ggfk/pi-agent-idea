# Feature Specification: IDE 构建环境识别 — WebStorm 技术栈

**Feature Branch**: `57ggfk/feat-build-env-webstorm`

**Created**: 2026-12-26

**Status**: In Progress（Issue #41 第三阶段）

**GitHub Issue**: #41

**Input**: Issue #41「IDE 构建环境识别扩展：Maven/Gradle → Python → WebStorm 技术栈」

> 这是既有 IDE 环境识别（spec 032 / 036）及 Maven/Gradle（041）、Python（041 第二阶段）的延续：
> 把 WebStorm 项目的 Node 包管理器、TypeScript 版本与常见前端构建工具纳入同一份 `PiIdeEnv` / `PiEnvSnapshot`
> 快照和诊断页环境卡片，同时保持既有 JDK / Node / Maven / Gradle / Python 输出与契约不变。
> 本规格不引入 JetBrains Air 上下文。

## 调研证据（首批清单依据）

1. **本机 WebStorm 安装**：`C:/Users/Administrator/AppData/Local/Programs/WebStorm`（`product-info.json`：
   WebStorm 2026.2.1，`build.txt`：`WS-262.9437.145`）。自带插件目录含 `nodeJS`、`javascript-plugin`（内含
   `intellij.javascript.backend.jar` 等模块）、`javascript-bun`、`vitejs`、`webpack`、`nextjs`、`typescript` 相关能力、
   `javascript-eslint`、`vuejs-plugin`、`react-plugin` 等。
2. **官方帮助文档（2026.3 Help，HTTP 200 实测）**：
   - `https://www.jetbrains.com/help/webstorm/npm.html`，标题「npm, pnpm, and Yarn」：WebStorm 集成 npm / pnpm /
     Yarn / Yarn 2 / Yarn 3 与 Bun；按 `yarn.lock` / `pnpm-lock.yaml` / `bun.lock` / `bun.lockb` 自动选择项目包管理器；
     `Settings | Languages & Frameworks | JavaScript Runtime` 的 Package manager 字段可指定 npm / yarn / pnpm / bun。
   - `https://www.jetbrains.com/help/webstorm/bun.html`：Bun 为 bundled plugin，路径默认来自 PATH，也可在
     JavaScript Runtime 设置中配置；项目含 `bun.lock` / `bun.lockb` 时建议使用 Bun。
   - `https://www.jetbrains.com/help/webstorm/vite.html`：Vite 集成要求项目或全局安装 `vite` 包，识别 `vite.config.*`。
   - `https://www.jetbrains.com/help/webstorm/webpack.html`：Webpack 集成要求 `package.json` 列出 `webpack`，识别
     `webpack.config.*`。
   - `https://www.jetbrains.com/help/webstorm/typescript-support.html`：识别 `.ts` / `.tsx` 与 `tsconfig.json`，
     提供 TypeScript 编译与问题检查。
3. **IDE 插件公共 API 字节码核对（`javap -public` / `-c`，WebStorm 2026.2.1）**：
   - `com.intellij.javascript.nodejs.npm.NpmManager.getInstance(Project)` → `getPackageRef()` /
     `detectPackageRef()`、`getPackage()`；`detectPackageRef()` 按 `yarn.lock` → `package-lock.json` →
     `pnpm-lock.yaml` → `bun.lock` / `bun.lockb` → 默认 `npm` 检测；
   - `com.intellij.javascript.nodejs.util.NodePackageRef` → `getReferenceName()` / `isConstant()` /
     `getConstantPackage()`；`NodePackage` → `getSystemDependentPath()` / `getName()` / `getVersion()`；
   - `com.intellij.javascript.nodejs.interpreter.NodeJsInterpreterManager.getInstance(Project)` →
     `getInterpreter()`；`NodeJsLocalInterpreter.getInterpreterSystemDependentPath()` / `getCachedVersion()`；
   - `com.intellij.javascript.terminal.backend.PackageManager` 枚举为 `NPM` / `YARN` / `PNPM` / `BUN`；
   - `com.intellij.vite.ViteConfigManager.getInstance(Project)` 与
     `com.intellij.webpack.WebpackConfigManager.getInstance(Project)` 均提供 `getConfiguration()`。

## 问题陈述

### 现状

- `PiIdeEnv` 已有 SDK、Node、shell-env 三档，`PiBuildEnv` 用统一的 `ToolFacts` 结构采集 Maven / Gradle / Python；
  `PiEnvSnapshot` 与诊断页 `manage.env.buildTools` 已消费这些条目。
- Node 档目前只报告项目 Node 解释器主目录与 PATH 上的 `node -v`，并不区分 npm / pnpm / yarn / bun，
  也没有 TypeScript 或前端构建工具的版本 / 配置事实。
- WebStorm 项目（`package.json` / lockfile / `tsconfig.json` / `vite.config.*` / `webpack.config.*` /
  `next.config.*`）目前只能得到一条 `npm install` 命令建议。

### 要回答的问题

用户在 WebStorm 项目里问 pi「用哪个包管理器 / TypeScript 版本 / 构建工具」时，pi 应能从系统提示词里读到：

- 项目是否像 WebStorm 前端项目、由哪些标记文件与 IDE 模型判断；
- 包管理器（npm / pnpm / yarn / bun）及其版本、可执行文件与来源（IDE 设置 / 项目锁文件 / PATH）；
- TypeScript 版本及 `tsconfig.json` / IDE TypeScript SDK 线索；
- 首批常见构建工具（Vite / Webpack / Next.js）的识别、版本与配置文件；
- 缺少 JS/TS 插件、工具未安装或探测失败时的降级说明；不阻塞 UI、不抛异常。

## User Scenarios & Testing

### US1 - WebStorm 项目：快照与诊断页给出包管理器与工具链 (P1)

打开带 `package.json` 的 WebStorm 项目（npm / pnpm / yarn / bun 任一锁文件），环境卡片出现
`WebStorm` 行：包管理器与版本、TypeScript 版本、构建工具摘要、IDE 模型来源。
发消息时系统提示词包含 `WebStorm build environment (tier: webstorm)` 档，事实与卡片一致。

### US2 - 包管理器识别与优先级 (P1)

- IDE 的 `NpmManager.getPackageRef()` / `PackageManager` 设置优先（当可由反射读取时）；
- 否则按 WebStorm 的锁文件口径识别：`yarn.lock` → `package-lock.json` → `pnpm-lock.yaml` →
  `bun.lock` / `bun.lockb`；`packageManager` 字段（Corepack）与 `.npmrc` 中的 `package-manager` 作为补充线索；
- 只有 `package.json` 无锁文件时默认 npm，并标明来源为 `package.json`（不得猜测版本）；
- 版本优先来自 IDE 缓存/包路径、缓存的探测结果，最后异步执行 `<pm> --version`。

### US3 - TypeScript 与构建工具识别 (P1)

- `tsconfig.json` / `tsconfig.*.json` 与 `package.json` 的 `typescript` 依赖表明 TypeScript 项目；
  IDE TypeScript SDK / `node_modules/typescript/package.json` / PATH 上的 `tsc --version` 提供版本；
- 构建工具首批覆盖 Vite / Webpack / Next.js，依据 `package.json` 依赖与配置文件（`vite.config.*`、
  `webpack.config.*`、`next.config.*`）及 IDE 插件模型；版本优先来自 `node_modules/<pkg>/package.json`，
  缺失时按依赖声明展示 `declared` 版本，不执行 `npx` 或安装命令。

### US4 - 缺插件 / 缺工具 / 探测失败时优雅降级 (P1)

- 没有 JS/TS 插件（普通 IDEA / Python 项目）时仍从项目文件、锁文件、`node_modules` 与 PATH 产出事实，
  标注 `JS/TS plugin unavailable`；
- 包管理器、TypeScript 或构建工具不在 PATH 或版本探测失败时，对应字段保持 unknown / 空，其余字段照常；
- 非 WebStorm 项目不出现 WebStorm 行，不新增空档位；同步采集不启动进程，不抛异常、不阻塞 UI。

### US5 - 探测异步、可缓存，不阻塞 UI (P1)

同步采集只读项目文件、`node_modules` 元信息、IDE 模型反射与 `PiIdeEnvState` 缓存。
版本未知时仅在后台池线程执行带超时的 `<pm> --version` / `tsc --version`，成功缓存 10 分钟、失败 2 分钟，
单飞；探测完成后下一次快照刷新/重读可见版本。

### US6 - 保持既有契约兼容 (P1)

- `manage.env` 既有字段与 `buildTools` 数组契约不变，仅允许数组中追加 `id = "webstorm"` 条目；
- 快照既有档位（`sdk` / `node-sdk` / `maven` / `gradle` / `python` / `shell-env`）与顺序不变，只追加
  `webstorm` 档；`pi-env.js` 扩展协议与设置开关不变；
- Agent 继续通过 `pi-ide-env.json` + `pi-env.js` 的 `ide_environment` section 稳定读取，不引入 Air 上下文。

## Requirements

- **FR-001** 识别 WebStorm 项目标记：`package.json`、`package-lock.json`、`yarn.lock`、`pnpm-lock.yaml`、
  `bun.lock`、`bun.lockb`、`tsconfig.json`、`tsconfig.*.json`、`vite.config.*`、`webpack.config.*`、
  `next.config.*`、`node_modules/typescript/package.json`、`node_modules/vite/package.json`、
  `node_modules/webpack/package.json`、`node_modules/next/package.json`。
- **FR-002** 包管理器优先级：IDE 配置 > 项目锁文件（与 WebStorm 检测顺序一致）> `package.json`
  `packageManager` 字段 / `.npmrc` > 默认 `npm`；记录来源与可执行文件。
- **FR-003** 读取 TypeScript 版本与构建工具（Vite / Webpack / Next.js）识别、版本与配置文件来源；
  IDE 模型通过反射读取可选 JS/TS 插件公共 API，不静态依赖。
- **FR-004** 同步采集不得启动外部进程；版本探测仅在必要时异步执行（后台池线程 + 超时 + TTL 缓存 + 单飞）。
- **FR-005** 缺插件 / 缺工具 / 读失败按字段降级并标注来源与 note，不得抛异常或阻塞 UI。
- **FR-006** 快照追加 `webstorm` 档（仅当检测到前端项目、TypeScript 或 IDE JS/TS 模型时），英文、扁平事实、
  标注来源，沿用 `PiEnvSnapshot.Tier` 与 `render` 契约。
- **FR-007** 诊断页环境卡片展示 WebStorm 行（仅当检测到时），包含包管理器、TypeScript、构建工具、模型摘要
  与降级 note，沿用 `EnvPath` 与响应式切换。
- **FR-008** `manage.env.buildTools` 追加 `id = "webstorm"` 条目；既有 Maven / Gradle / Python 条目字段不变；
  `EnvironmentResult` / `BuildToolStatus` 只复用既有可选字段，旧 mock 与测试默认 `buildTools: []` 保持通过。
- **FR-009** 不读取 `npm` / `pnpm` / `yarn` / `bun` 配置中的凭据或 registry token，不把 `NPM_TOKEN` 等变量加入
  快照白名单；只读取非敏感的版本与路径事实。
- **FR-010** 新增用户可见文案双语（en/zh），沿用 testid 规则 `env-webstorm-*`。
- **FR-011** 不执行 `npm install` / `pnpm install` / `yarn` / `bun install` / `npx` 等写操作，不写项目仓库，
  不解析依赖树，不引入 Air 上下文。

## 识别字段（契约）

`manage.env` → `buildTools[]` 中的 WebStorm 条目沿用 `BuildToolStatus` 形状，复用字段语义：

| 字段 | 含义 |
|---|---|
| `id` | `webstorm` |
| `name` | `WebStorm` |
| `detected` | 项目标记或 IDE JS/TS 模型检测到 |
| `home` / `homeSource` | 选中的包管理器可执行文件与来源（IDE 设置 / 锁文件 / PATH） |
| `version` / `versionSource` | 包管理器版本与来源（IDE 缓存 / `<pm> --version`） |
| `wrapper` / `wrapperPath` / `wrapperVersion` | 是否识别到包管理器锁文件；包管理器名（npm / pnpm / yarn / bun）；锁文件声明版本 |
| `jdk` / `jdkHome` / `jdkSource` | TypeScript 版本摘要（`typescript 5.x`）/ `tsc` 可执行文件 / 来源 |
| `localRepo` / `localRepoSource` | 构建工具摘要（`vite 5.4 · webpack 5 · next 15`）/ 来源 |
| `gradleUserHome` / `gradleUserHomeSource` | 项目配置文件列表（配置文件 / 来源） |
| `modelSource` | `IDE JS/TS model` / `project files` |
| `projectCount` / `rootProject` | IDE 模型不可提供时为 null / 空 |
| `degraded` / `note` / `probing` | 是否部分降级、可读说明、是否正在后台探测版本 |

> 取舍：不新增 `BuildToolStatus` 顶层字段，保持 Maven / Gradle / Python 与前端契约不变；WebStorm 专属标签只在
> `id == "webstorm"` 分支使用。快照档位是扁平可读文本，模型可稳定读取。

## 不做的事

- 不做 ESLint / Prettier / Vue / React / Angular / Astro / Turbopack 等更多工具（留待后续阶段）。
- 不执行任何安装/构建/创建命令；不读取凭据；不改 `pi-env.js` 注入协议。
- 不修改 `AGENTS.md` / 主工作区 / 其他工作树；不合并 main。

## 验证计划

| 层 | 用例 | 期望 |
|---|---|---|
| Kotlin 单测 | 项目扫描：npm / pnpm / yarn / bun / tsconfig / vite / webpack / next / 空目录 | 正确识别标记与包管理器 |
| Kotlin 单测 | 组合事实：IDE 模型、缺插件、锁文件优先级、TypeScript、构建工具、探测失败/缓存 | 字段与来源正确，降级标注 |
| Kotlin 单测 | 快照档位渲染 + `PiEnvSnapshot.render` + `manage.env.buildTools` | `webstorm` 档存在且既有档位顺序不变 |
| Web vitest | DiagnosticsPanel WebStorm 行（完整 / 降级 / 空） | 字段与 testid 正确；空数组不渲染 |
| Web 类型 | `npm run typecheck` | 通过 |
| Gradle | `./gradlew test --tests "dev.pi.agent.manage.*"`、`./gradlew build` | 通过 |
| 真机 | WebStorm / IDEA 打开示例前端项目，核对诊断页与「查看环境快照」 | 行与快照事实符合实际，缺插件可读降级 |
