# Plan: IDE 构建环境识别 — Python（Issue #41 第二阶段）

> 依据 `spec.md`、Issue #41 验收口径、Maven/Gradle 阶段（041）实现，以及本机
> PyCharm 2026.3.0.2（`plugins/python-ce` / `plugins/python`）的公共 API 反射检查。

## 架构

复用 `PiBuildEnv` 的统一采集 / 渲染链路，不新建平行机制：

```
项目文件（pyproject.toml / requirements.txt / setup.py / Pipfile / environment.yml /
          .venv / venv / env / conda-meta / uv.lock / poetry.lock）
环境变量（VIRTUAL_ENV / CONDA_PREFIX / CONDA_DEFAULT_ENV / UV_PROJECT_ENVIRONMENT /
          POETRY_VIRTUALENVS_PATH / PIP_INDEX_URL / PATH）
IDE Python SDK（PyCharm / Python 插件公共 API，反射，可选插件）
                │
                ▼
PiBuildEnv（纯数据 + 纯函数）
  ├─ ProjectSignals 追加 python 标记
  ├─ scanPythonProject / pythonEnvFromDisk / pythonToolDir
  ├─ combinePython(signals, ide, env, projectSdk, probe, probing, homeDir)
  │     → ToolFacts(id="python", …)
  ├─ tiers(snapshot) 追加 python 档
  ├─ diagnosticsJson(snapshot) → manage.env.buildTools
  └─ async probe（同 Maven/Gradle：池线程 + 超时 + TTL 缓存 + 单飞）
                │
        ┌───────┴────────┐
        ▼                ▼
PiIdeEnv（快照）       PiManage.environment(project)（诊断页）
  collectTiers 追加      buildTools 新条目
        │
        ▼
pi-ide-env.json → pi-env.js ide_environment section（契约不变）
```

## IDE 模型读取（反射公共 API，缺失插件降级）

编译类路径只有 IntelliJ Platform + Terminal 插件，Python 插件类只能反射；目标为公共 API，
不触碰 internal API，保持 `verifyPlugin` 兼容。

| 事实 | 调用（按优先顺序尝试） |
|---|---|
| Python 项目 / 解释器 | `com.jetbrains.python.sdk.PythonSdkUtil.getPythonExecutable(String)` 仅作路径规范；项目 SDK 由 `ProjectRootManager.getProjectSdk()`（已有）与模块 SDK 反射读取 |
| 是否 Python SDK | SDK 的 `getSdkType().getName()` 含 `Python` / `Py` 或 `getSdkType().getId()` 含 `Python`；模块 SDK 通过 `ModuleManager.getInstance(project).getModules()` + `ModuleRootManager.getInstance(module).getSdk()` 反射 |
| Python 版本 | `Sdk.getVersionString()`（IDE 提供）；`pyvenv.cfg` 的 `version` / `version_info`；解释器路径版本；最后异步 `--version` |
| 解释器路径 | SDK `getHomePath()`（IDE 配置解释器优先），否则项目 venv / 环境变量 / PATH |

所有反射读取包在 `runCatching` + `ReadAction.compute` 中；类不存在时 `pluginAvailable=false`，
仍从项目文件、环境变量与项目内虚拟环境产出事实并标 `degraded=true`。

## 环境线索优先级

1. **IDE 配置的 Python 解释器 / SDK**（Python 插件可用且项目配置了解释器时） → 来源 `IDE Python interpreter`；
2. **`VIRTUAL_ENV`** → 来源 `VIRTUAL_ENV`，类型 venv；
3. **`CONDA_PREFIX`** / 项目内 `conda-meta`（`<root>/.conda` / `<root>/conda` / `<root>/envs/*`） →
   来源 `CONDA_PREFIX` / `project conda env`，类型 conda；
4. **项目内 `.venv` / `venv` / `env`**（含 `pyvenv.cfg` 或 `Scripts/python.exe` / `bin/python`） →
   来源 `project .venv` 等，类型 venv；
5. **`environment.yml`**（conda 项目线索） → 类型 conda，`conda` 可执行文件（PATH / `CONDA_EXE`）；
6. **系统 Python**（`PATH` 中 python/python3 可执行文件） → 来源 `PATH`，类型 system。

环境管理器派生（在上述基础上）：

- `uv`：`uv.lock` 存在 / `pyproject.toml` 含 `[tool.uv]` / 环境路径位于 uv 缓存或 `UV_PROJECT_ENVIRONMENT`；
- `poetry`：`poetry.lock` 存在 / `pyproject.toml` 含 `[tool.poetry]` / 环境路径位于 `pypoetry`；
- `conda`：`environment.yml` / conda 环境 / `CONDA_PREFIX`；
- 否则 `venv` / `virtualenv`（`pyvenv.cfg` 含 `virtualenv` 时标 virtualenv）/ `system`。

## 字段映射（复用 `ToolFacts`）

| 字段 | Python 语义 |
|---|---|
| `home` / `homeSource` | 选中的解释器可执行文件路径与来源 |
| `version` / `versionSource` | Python 版本与来源（IDE SDK / `pyvenv.cfg` / 路径 / `python --version`） |
| `wrapper` / `wrapperPath` | 是否识别到虚拟环境（venv/conda）；环境管理器类型（`venv` / `conda` / `uv` / `poetry` / `system`） |
| `wrapperVersion` | 管理器版本（如 `uv 0.11.3` / `poetry 1.8.0`；无则空） |
| `gradleUserHome` / `gradleUserHomeSource` | 环境路径 / 来源（venv 或 conda 前缀） |
| `jdk` / `jdkHome` / `jdkSource` | 环境管理器展示名 / 管理器可执行文件 / 管理器来源 |
| `localRepo` / `localRepoSource` | 工具摘要（`pip 24.0, uv 0.11.3`）/ 工具来源 |
| `modelSource` | `IDE Python model` / `project files` |
| `degraded` / `note` / `probing` | 降级标记 / 可读说明 / 是否后台探测 |

这样既不新增 `BuildToolStatus` 顶层字段，也不改变 Maven / Gradle 的既有字段语义；前端在 `id == "python"`
时按 Python 语义显示标签。

## 异步探测与缓存

- 同步路径（`PiBuildEnv.collect`）只读文件 / 环境 / IDE SDK / 模块 SDK + 读取 `PiIdeEnvState` 缓存，
  **不启动任何进程**。
- 需要探测的条目：解释器（python 版本）、`pip`、`uv`、`poetry`、`conda`（存在可执行文件且版本未知时）。
- 执行线程：`ApplicationManager.getApplication().executeOnPooledThread`（绝不在 EDT 同步执行）；
  超时 10 秒；`OsProcess.launchCommand` 处理 Windows `.cmd`/`.bat`；PATH 前置解释器目录。
- 缓存：`PiIdeEnvState.buildVersionProbes`，key = `python|<toolId>|<executable>`；成功 TTL 10 分钟、
  失败 TTL 2 分钟；`buildProbeInFlight` 单飞。探测完成后若项目未释放，后台调用
  `PiIdeEnv.refreshSnapshot(project)`，下一次对话/快照可见。
- 单元测试注入 `probeVersion` 映射与临时目录，不启动真实 Python 进程。

## 快照与诊断契约

- `PiIdeEnv.collectTiers`：在 Maven/Gradle 档后、shell-env 前追加 `PiBuildEnv.tiers` 中的 `python` 档；
  档位 id `python`，标题 `Python build environment`；无 Python 项目时不产生档位，既有顺序不变。
- `PiManage.environment(project, …)` 的 `buildTools` 数组追加 `id = "python"` 条目；Maven / Gradle 字段不变。
- `DiagnosticsPanel.tsx` 的 `BuildToolLine` 按 `id === "python"` 显示：
  版本 + 解释器路径、环境类型 / 环境路径、环境管理器 + 工具摘要、项目模型、降级 note；
  复用 `EnvPath`，testid 为 `env-python-*`。
- 旧 mock 默认 `buildTools: []` 保持 7 行断言；新增 `?buildenv=python` 与 `?buildenv=python-missing`。

## 风险与降级

- **插件 API 版本漂移**：反射全部 `runCatching`，缺类 / 缺方法 → 字段空 + note，不影响其他档位。
- **IDE 未配置解释器**：从项目 venv / 环境变量 / PATH 回退，`modelSource=project files`，`degraded=true`。
- **工具未安装**：对应工具不出现在摘要；无任何工具时 `localRepo` 为空并标 unknown，不阻塞。
- **探测拉起进程**：仅版本未知时后台执行、10s 超时、成功/失败均缓存；首次打开卡片立即可见同步事实。
- **安全**：环境变量沿用白名单 + 黑名单过滤；不读取凭据、不写项目仓库、不执行安装。

## 验证映射

| spec 验证行 | 落点 |
|---|---|
| 项目扫描 / 环境类型 | `PiBuildEnvTest`（Python 项目临时目录 + 纯 combine） |
| 组合事实 / 降级 / 工具 / 探测 | `PiBuildEnvTest`（注入 probe 与 fake IDE 事实） |
| 快照档位 | `PiBuildEnvTest` + `PiEnvSnapshotTest` |
| `manage.env` 契约 | `Issue14EnvironmentProbeTest`（buildTools 中 python 条目 + 既有字段） |
| 诊断页行 / 降级 / 空 | `DiagnosticsBuildEnv.test.tsx`（vitest）+ `diagnostics-build-env.spec.ts`（Playwright） |
| 构建 | `./gradlew test --tests "dev.pi.agent.manage.*"`、`./gradlew build`、`cd web && npm test && npm run typecheck` |
| 真机 | IDEA / PyCharm 打开 Python 示例项目，核对诊断页与快照 |
