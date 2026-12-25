# Feature Specification: IDE 构建环境识别 — Python

**Feature Branch**: `57ggfk/feat-build-env-python`

**Created**: 2026-12-25

**Status**: In Progress（Issue #41 第二阶段）

**Input**: Issue #41「IDE 构建环境识别扩展：Maven/Gradle → Python → WebStorm 技术栈」

> 这是既有 IDE 环境识别（spec 032 / 036）和 Maven/Gradle 阶段（041）的延续：把 Python 项目的解释器、
> 虚拟环境、包管理工具与版本纳入同一份环境快照和诊断页环境卡片，同时保持既有 JDK / Node / Maven / Gradle
> 输出与契约不变。本规格不引入 JetBrains Air 上下文。

## 问题陈述

### 现状

- `PiIdeEnv` 已有 SDK、Node、shell-env 三档，`PiBuildEnv` 已用统一的 `ToolFacts` 结构采集 Maven / Gradle。
- 诊断页环境卡片按 `manage.env.buildTools` 渲染 Maven / Gradle 行，字段模型可容纳新工具。
- Python 项目（`pyproject.toml` / `requirements.txt` / `setup.py` / `Pipfile` / `environment.yml`）目前只会
  产生命令建议，没有读取项目配置的解释器、虚拟环境或 `uv` / `poetry` / `conda` 事实。

### 要回答的问题

用户在 Python 项目里问 pi「用哪个解释器 / 怎么装依赖 / 怎么跑测试」时，pi 应能从系统提示词里读到：

- 项目是否像 Python 项目，以及由哪些标记文件 / IDE 模型判断；
- IDE 配置的 Python 解释器与 SDK（PyCharm / Python 插件可用时优先），或回退到项目内 `.venv` /
  `VIRTUAL_ENV` / conda 线索；
- 环境管理器类型（venv / virtualenv / conda / uv / poetry / system）与路径；
- python / pip / uv / poetry / conda 等工具可得的版本和路径，异步探测、缓存、超时；
- 缺少 Python 插件、工具缺失或探测失败时的降级说明；不阻塞 UI、不抛异常。

## User Scenarios & Testing

### US1 - Python 项目：快照与诊断页给出解释器与环境 (P1)

打开带 `pyproject.toml` / `requirements.txt` 的 Python 项目，环境卡片出现 Python 行：
版本、解释器、环境类型、环境路径、工具（pip / uv / poetry）、IDE 模型来源。
给 pi 发消息时，系统提示词包含 `Python build environment (tier: python)` 档，事实与卡片一致。

### US2 - venv / virtualenv / conda / uv / poetry 线索识别 (P1)

- 项目内 `.venv` / `venv` / `env`（或 `VIRTUAL_ENV`）识别为 venv，带 `pyvenv.cfg` 时读取版本；
- `conda-meta` / `CONDA_PREFIX` / `environment.yml` / `PYTHONPATH` 中的 conda 线索识别为 conda；
- `uv.lock` / `[tool.uv]` / 环境路径指向 uv 缓存 → 环境管理器 uv；
- `poetry.lock` / `[tool.poetry]` / 环境路径指向 `pypoetry` → poetry；
- `Pipfile` / `.virtualenv` / `VIRTUAL_ENV` 等线索尽力识别，不可判定时保持降级而不猜测。

### US3 - 缺插件 / 缺工具 / 探测失败时优雅降级 (P1)

- 没有 Python 插件（普通 IDEA / WebStorm）或项目未被 IDE 识别为 Python 项目时，仍从项目文件、项目内虚拟环境和
  环境变量给出可得事实，并标注 `Python plugin unavailable` / `not configured in the IDE`；
- Python / pip / uv / poetry 不在 PATH 或版本探测失败时，对应字段显示 unknown / 空，其余字段照常；
- 非 Python 项目不出现 Python 行，不新增空档位；不抛异常、不阻塞 UI。

### US4 - 探测异步、可缓存，不阻塞 UI (P1)

同步采集只做项目文件存在性、IDE SDK / 模型反射读取与 `pyvenv.cfg` 读取（无外部进程）。
版本无法从 IDE / 解释器路径 / 配置文件得到时，仅在后台池线程执行一次带超时的 `python --version` /
`pip --version` / `uv --version` / `poetry --version` / `conda --version` 探测并缓存结果；
UI 首屏不等待，探测完成后下一次刷新/重读可见版本。同一可执行文件的成功结果缓存 10 分钟、失败 2 分钟。

### US5 - 保持既有契约兼容 (P1)

- `manage.env` 既有字段与 `buildTools` 数组契约不变，仅允许数组中出现 `id = "python"` 的新条目；
- 快照既有档位（`sdk` / `node-sdk` / `maven` / `gradle` / `shell-env`）与顺序不变，只在已有 `maven`/`gradle` 后
  追加 `python` 档；`pi-env.js` 扩展协议与设置开关不变；
- Agent 继续通过 `pi-ide-env.json` + `pi-env.js` 的 `ide_environment` section 稳定读取，不引入 Air 上下文。

## Requirements

- **FR-001** 识别 Python 项目标记：`pyproject.toml`、`requirements.txt`、`setup.py`、`setup.cfg`、`Pipfile`、
  `environment.yml`、`uv.lock`、`poetry.lock`，以及 IDE Python SDK / 模型。
- **FR-002** 识别环境类型：`venv` / `virtualenv` / `conda` / `uv` / `poetry` / `system`；优先级：
  IDE 配置解释器 > `VIRTUAL_ENV` > `CONDA_PREFIX` / 项目内 conda 环境 > 项目内 `.venv`/`venv`/`env` >
  `environment.yml` 的 conda > 系统 Python。
- **FR-003** 读取解释器与工具事实：解释器路径、Python 版本、pip / uv / poetry / conda 的路径与版本、
  IDE 项目模型（PyCharm / Python 插件公共 API，反射，不静态依赖）。
- **FR-004** 同步采集不得启动外部进程；版本探测仅在必要时异步执行（后台池线程、超时、TTL 缓存、单飞）。
- **FR-005** 缺插件 / 缺工具 / 读失败按字段降级并标注来源与 note，不得抛异常或阻塞 UI。
- **FR-006** 环境快照新增 `python` 档位（仅当检测到 Python 项目或 SDK 时），英文、扁平事实、标注来源，
  沿用 `PiEnvSnapshot.Tier` 与 `render` 契约。
- **FR-007** 诊断页环境卡片展示 Python 行（仅当检测到时），包含版本、解释器、环境类型/路径、工具、模型摘要
  与降级 note，沿用 `EnvPath` 与响应式切换。
- **FR-008** `manage.env.buildTools` 新增 `id = "python"` 条目；既有 Maven / Gradle 条目字段不变；
  `EnvironmentResult` / `BuildToolStatus` 只追加可选字段，旧 mock 与测试默认 `buildTools: []` 保持通过。
- **FR-009** Python 相关环境变量只从既有白名单（`VIRTUAL_ENV`、`PIP_INDEX_URL`）与新白名单项
  （`CONDA_PREFIX`、`CONDA_DEFAULT_ENV`、`UV_PROJECT_ENVIRONMENT`、`POETRY_VIRTUALENVS_PATH`、`VIRTUAL_ENV_PROMPT`）
  读取；不加入任何凭据类变量。
- **FR-010** 新增用户可见文案双语（en/zh），沿用 testid 规则 `env-python-*`。
- **FR-011** 不执行 `pip install` / `uv sync` / `poetry install` / `conda` 等写操作，不创建/修改虚拟环境，
  不写入项目仓库，不解析依赖树，不引入 Air 上下文。

## 识别字段（契约）

`manage.env` → `buildTools[]` 中的 Python 条目沿用 `BuildToolStatus` 形状，并使用下列字段：

| 字段 | 含义 |
|---|---|
| `id` | `python` |
| `name` | `Python` |
| `detected` | 项目标记或 IDE Python SDK / 解释器检测到 |
| `home` / `homeSource` | 选中的解释器路径及来源（IDE 配置 / 项目 venv / 环境变量 / PIP/PATH） |
| `version` / `versionSource` | Python 版本及来源（IDE SDK / `pyvenv.cfg` / 解释器路径 / `python --version`） |
| `wrapper` / `wrapperPath` / `wrapperVersion` | 是否识别到虚拟环境；环境类型；环境管理器版本（如可得） |
| `gradleUserHome` / `gradleUserHomeSource` | 复用为「环境路径 / 来源」（venv / conda 前缀） |
| `jdk` / `jdkHome` / `jdkSource` | 复用为「环境管理器」与「工具摘要」（`pip` / `uv` / `poetry` / `conda` 版本） |
| `localRepo` / `localRepoSource` | 复用为「Python 工具」与「工具来源」 |
| `modelSource` | `IDE Python model` / `project files` |
| `projectCount` / `rootProject` | IDE 项目模型不可提供时为 null / 空 |
| `degraded` / `note` / `probing` | 是否部分降级、可读说明、是否正在后台探测版本 |

> 取舍：不新增顶层 `BuildToolStatus` 字段（保持 Maven/Gradle 与前端契约不变），通过既有可选字段承载
> Python 语义，并在 `id == "python"` 的分支中使用 Python 专属标签。快照档位仍是扁平可读文本，模型可稳定读取。

## 不做的事

- 不做 WebStorm 技术栈（后续独立任务）。
- 不执行任何安装/同步/创建环境命令；不解析依赖树；不读取 `pip.conf` 凭据。
- 不更改 Maven / Gradle 已有字段与输出顺序；不改 `pi-env.js` 注入协议。
- 不修改 `AGENTS.md` / 主工作区 / 其他工作树；不合并 main。

## 验证计划

| 层 | 用例 | 期望 |
|---|---|---|
| Kotlin 单测 | 项目扫描：`pyproject.toml` / `requirements.txt` / 空目录 | 正确识别标记与 Python 项目 |
| Kotlin 单测 | 环境优先级：IDE 解释器、`VIRTUAL_ENV`、`.venv`、conda、uv、poetry | 类型与来源正确 |
| Kotlin 单测 | 组合事实：有/无 IDE 模型、缺插件、工具缺失、探测失败/缓存 | 字段与来源正确，降级标注 |
| Kotlin 单测 | 快照档位渲染 + `PiEnvSnapshot.render` + `manage.env.buildTools` | `python` 档存在且既有档位顺序不变 |
| Web vitest | DiagnosticsPanel Python 行（完整 / 降级 / 空） | 字段与 testid 正确；空数组不渲染 |
| Web 类型 | `npm run typecheck` | 通过 |
| Gradle | `./gradlew test --tests "dev.pi.agent.manage.*"`、`./gradlew build` | 通过 |
| 真机 | IDEA / PyCharm 打开 Python 示例项目，核对诊断页与「查看环境快照」 | 行与快照事实符合实际，缺插件可读降级 |
