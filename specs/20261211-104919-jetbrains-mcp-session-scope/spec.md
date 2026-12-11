# Feature Specification: JetBrains MCP 注册改为 IDE 会话级临时配置

**Feature Branch**: `20261211-104919-jetbrains-mcp-session-scope` (on `feat/mcp-config-page`)

**Created**: 2026-12-11

**Status**: Draft

**GitHub Issue / PR**: [#31](https://github.com/57ggfk/pi-agent-idea/issues/31)

**Input**: 用户反馈「IDEA 中注册一次、WebStorm 中注册一次，所有 pi agent 插件都能看到两个」——当前注册写进全局 `~/.pi/agent/mcp.json`，跨 IDE、跨项目、跨会话泄漏。

## User Scenarios & Testing *(mandatory)*

### User Story 1 - 注册只存在于当前 IDE 会话 (Priority: P1)

用户在 IDEA 的 Pi Agent 设置页点「注册到 pi」后，当前 IDE 里启动的 pi 会话能调用 IDE 的 MCP 工具；换到 WebStorm（或另一个项目）的 pi 会话，看不到这条注册，除非它自己也注册过。

**Why this priority**: 这是用户报告的核心缺陷——全局注册导致串台，同一台机器上多个 IDE 的 pi 会话互相污染。

**Independent Test**: 在 IDEA 注册 → 在该 IDE 的 pi 会话 `mcp list` 看到条目 → 在 WebStorm 的 pi 会话 `mcp list` 看不到 → IDEA 关掉 pi 会话后条目消失。

**Acceptance Scenarios**:

1. **Given** 全局 `~/.pi/agent/mcp.json` 里没有 `jetbrains-mcp*` 条目，**When** 在 IDEA 注册，**Then** 只在该 IDE 启动的 pi 进程里看到该 MCP，全局文件与项目 `.pi/mcp.json` 都不新增该条目。
2. **Given** IDEA 已注册且 pi 会话运行中，**When** WebStorm 打开同一项目并启动 pi，**Then** WebStorm 的 pi 会话看不到 IDEA 注册的 MCP。
3. **Given** IDEA 注册的 pi 会话，**When** 会话结束（pi 进程退出）后新开 pi 会话，**Then** 该 MCP 注册不再存在（无需手动清理）。

### User Story 2 - 按 IDE 区分服务名 (Priority: P1)

每个 IDE 注册时用自己独立的服务名（如 `jetbrains-mcp-idea` / `jetbrains-mcp-ws`），互不覆盖、互不误认。

**Why this priority**: 用户明确要求「按 IDE 区分服务名」；同名会导致后注册的覆盖先注册的，无法判断当前生效的是哪个 IDE。

**Independent Test**: 分别用 IDEA / WebStorm 注册，两个 pi 进程各自 `mcp list` 看到的服务名不同且与 IDE 对应。

**Acceptance Scenarios**:

1. **Given** 两个 IDE 都打开同一项目，**When** 各自点注册，**Then** 服务名分别是 `jetbrains-mcp-<ide-code>`，不重名。
2. **Given** 旧全局文件里有历史条目 `jetbrains-mcp`，**When** 新的会话级注册生效，**Then** 旧的全局条目被清理（不残留、不污染其他 pi 会话）。

### User Story 3 - 未信任项目也能注册 (Priority: P2)

项目没被 pi 信任时，注册仍然可用——因为会话级临时配置不写项目 `.pi/mcp.json`，不触发 pi 的 trust 门禁。

**Why this priority**: 用户明确选择「未信任时自动走进程级临时配置」，不能因为项目未信任就拒绝注册。

**Independent Test**: 用未信任的项目，点注册仍成功，且当前 pi 会话能看到 MCP。

**Acceptance Scenarios**:

1. **Given** 项目未出现在 `~/.pi/agent/trust.json`，**When** 点注册，**Then** 注册成功、不写任何项目文件、不需先信任项目。

### Edge Cases

- 同一个 IDE 换了端口/暴露方式再注册：旧会话级注册被新值替换（同名覆盖），不能叠加。
- 两个 IDE 同时运行、同时注册：各自进程注入各自的临时配置，互不干扰。
- pi 会话结束/崩溃：临时配置文件随会话销毁，不留残留。
- 旧版本遗留的全局 `jetbrains-mcp` 条目：迁移时清理一次，之后不再写全局。
- pi < 0.99.0（无 `registerMcpServer`）：不注册 + marker + 设置页明示版本要求（FR-009）。

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: 注册 MUST 只影响当前 IDE 启动的 pi 进程，不得写全局 `~/.pi/agent/mcp.json` 或项目 `.pi/mcp.json`。
- **FR-002**: 注册 MUST 通过 pi 进程启动时的注入机制生效（候选：临时配置路径 + 环境变量 / 启动参数），pi 会话结束即失效。
- **FR-003**: 服务名 MUST 带 IDE 标识（如 `jetbrains-mcp-idea` / `jetbrains-mcp-ws`），不同 IDE 不重名。
- **FR-004**: 已存在的全局 `jetbrains-mcp` 历史条目 MUST 被一次性清理（带备份，遵循 AGENTS.md「写 pi 生态文件必须可回滚」）。
- **FR-005**: 注册状态判断 MUST 基于当前 IDE 会话的临时注册值（不是全局文件），参数变更仍要恢复按钮可用并覆盖旧值。
- **FR-006**: 未信任项目 MUST 仍能注册（会话级配置不经过 trust 门禁）。
- **FR-007**: 注册/清理操作 MUST 可回滚：清理全局旧条目前备份，注入失败要原样呈现错误。
- **FR-008**: 端口文案 MUST 不加千分位分隔符（延续已定事项）。
- **FR-009**: 旧版 pi 降级 MUST 显式：**pi < 0.99.0 没有 `registerMcpServer`**（查证：0.99.0
  release notes 原文「MCP servers … come from mcp.json … or pi.registerMcpServer()」，该包
  自 2026-09-29 起存在）。extension 加载时做运行时特征检测（`typeof pi.registerMcpServer
  === "function"`），缺失则**不注册任何 MCP**、写 marker 文件，插件侧在设置页明示
  「当前 pi 版本不支持会话级注册（需 pi ≥ 0.99.0），本次注册未生效，请升级 pi」——
  **不静默失败、不退回写全局**（用户已拒绝全局写入；旧版做不到隔离就不做，而不是污染）。

### Key Decisions（用户已拍板 2026-12-11）

| 议题 | 决定 |
| --- | --- |
| 注册作用域 | 仅当前 IDE 运行期（进程级临时配置） |
| 服务名与旧条目 | 按 IDE 区分服务名 + 清理全局旧条目 |
| 生命周期 | pi 会话结束即失效 |
| 未信任项目 | 自动走进程级临时配置 |

## Technical Context（已调研定案 2026-12-11）

- **方案 B：pi extension 运行时注册**。pi 1.7.0 的 `ExtensionAPI` 原生提供
  `registerMcpServer(name, config)` / `unregisterMcpServer(name)` / `getMcpServers()`
  （见 `dist/core/extensions/types.d.ts:1441-1445`）。插件自带 extension 经现有
  `--extension <path>` 机制注入（与 `pi-env.js` 相同），在加载时注册
  `jetbrains-mcp-<ideCode>`，不写任何配置文件。
- **已废弃 `--agent-dir` 方案**：该参数把 settings/auth/extensions 全部隔离，用户明确拒绝
  「复制 auth 进去」和「接受重新登录」两种缓解，故不采用。
- **调研佐证（2026-12-11，子 Agent）**：
  - pi `types.d.ts:1433-1436` 明确「The registration is not saved; register again on every load.
    A server of the same name in `mcp.json` takes precedence.」→ 会话级成立，且**同名文件条目优先**，
    所以清掉全局 `jetbrains-mcp` 旧条目是注册生效的**功能前提**，不只是整洁问题。
  - pi `extensions/mcp/index.js:1112-1118` 在 `session_shutdown` 断开并清空 servers → 会话结束失效
    由 pi 原生保证；`mcp_servers_change` 事件(:1076-1111)支持运行时注册即连。
  - JetBrains 自家：IDEA 内置 MCP 只写本 IDE `options/mcpServer.xml`；AI Assistant 配置在 per-IDE
    `options/llm.mcpServers.xml`；Junie `~/.junie/instances/<实例>_<pid>.json`；Air
    `air/session-mcp/session-mcp.json` 按 session 记录 —— 全部 per-IDE/项目级，从不写跨 IDE 全局文件。
  - **Air 设置页实证（用户 2026-12-11 截图）**：Other settings → Agent Workbench → MCP Servers
    明确分两组：「Your servers (0) from `~/.jetbrains/mcp/mcp.json`」（用户全局静态配置）与
    「From plugins (1) — `jetbrains_air_ide` [Local] [Air plugin]，IDE tools of the project that
    owns the session」（插件按 session/project 提供，勾选启用）。页首原文：
    「Air passes the enabled servers to every **new agent session**. A change applies to the **next
    session**.」——即 Air 把「静态用户配置」与「插件按会话提供的 MCP」彻底分开，后者不是写进全局
    mcp.json 的。这正是我们要模仿的范式：插件在运行时把当前 IDE/project 的 MCP 提供给本次会话。
  - Claude Code / Codex / Cursor 均只有文件级作用域；pi 的 `registerMcpServer` 是少数原生会话级方案。
- endpoint 通过临时 JSON（系统临时目录，仅含 url/exposure/serverName，无凭据）+ 环境变量
  `PI_JETBRAINS_MCP_CONFIG` 传给 extension（沿用 `PI_IDE_ENV_SNAPSHOT` 模式）。
- 服务名 IDE 标识：`ApplicationInfo.getInstance().getBuild().getProductCode()`（IU/WS/PY…）。
- 测试：Kotlin 单测覆盖「服务名生成」「状态比对」「全局旧条目清理」；真机覆盖
  「跨 IDE 隔离」「会话结束失效」。

## Dependencies / Assumptions

- pi 1.7.0 的 `registerMcpServer` 运行时注册路径已由本机类型定义与源码证实（见上）；T001 真机冒烟仍需做。
- 清理全局旧条目涉及用户 `~/.pi/agent/mcp.json`，必须备份 + JSON 校验（constitution IV）。

## Out of Scope

- 不改 release/0.5.12、不合 main（MCP 长期任务约定）。
- 不做 IDE 关闭自动注销（生命周期定为 pi 会话结束即失效）。


## 补充需求（2026-12-11 用户追加：全自动 + 复选框）

用户在真机验证后提出两点，本节为其口径：

- **端口全自动检测，不再让用户填**：当前 IDE 的 MCP 端口可 100% 自动检测到——discovery 记录
  就是 `<本进程 PID>-ide-instance.json`，其 `properties.mcpServerUrl` 正是本 IDE 自己的端口
  （实测：IDEA PID 31808 → 64342、WebStorm PID 19928 → 64542）。插件跑在 IDE 进程内，
  `ProcessHandle.current().pid()` 即可锁定「我自己」，不必扫别的 IDE、也不必按项目猜。
  **唯一检测不到的情况是本 IDE 的 MCP server 还没开**（此时 config 里只有 `enableMcpServer`，
  端口压根不存在）→ 提示用户去 `Settings | Tools | MCP Server` 开启，而不是让用户猜数字。
- **「注册」动作换成复选框「启用」**：注册已被改造成插件能力（pi extension 运行时注册），
  「注册」这个词与实现不符；改为复选框「启用 IDE MCP 服务器」，勾选=本 IDE 的 pi 会话带上
  这条 MCP，取消勾选=不帶。它天然可反复切换，不需要「已注册/参数已变更/再注册」状态机。
- **检测范围收窄到当前 IDE**：不再关心别的 IDE（用户明确要求），`multipleIdes` 提示随之移除。

### 新增功能需求

- **FR-010**: 端口 MUST 自动检测当前 IDE 自己的 MCP 端口，**不提供手填入口**；检测来源为
  本进程 PID 的 discovery 记录（`properties.mcpServerUrl`），其次为本 IDE config 的
  `options/mcpServer.xml`（端口属性，若有）。检测不到时提示「请先在 Settings | Tools |
  MCP Server 开启本 IDE 的 MCP 服务器」。
- **FR-011**: 启用状态 MUST 是复选框「启用 IDE MCP 服务器」，持久化在 `PiAgentSettings`
  （沿用 `PropertiesComponent` 范式，新增 key）。勾选=本 IDE 的 pi 会话注册该 MCP；
  取消勾选=注销。
- **FR-012**: 生效时机 MUST 是**立刻重启本 IDE 的 pi 会话**（用户 2026-12-11 拍板）——
  语义最清楚，且与「启用」开关的直觉一致。
- **FR-013**: 暴露方式（deferred/direct）保留为下拉，仍由用户选择（模型侧策略，与端口无关）。
- **FR-014**: 端口来源标签 MUST 随检测结果实时更新（读自正在运行的 IDE / 读自本 IDE 配置）；
  **不得**再出现「另一个 IDE 的端口」提示。
