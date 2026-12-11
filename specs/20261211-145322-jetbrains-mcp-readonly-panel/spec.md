# Feature Specification: 管理页只读展示本 IDE 的会话级 JetBrains MCP

**Feature Branch**: 20261211-145322-jetbrains-mcp-readonly-panel (on feat/mcp-config-page)
**Created**: 2026-12-11
**Status**: Implemented (2026-12-11)
**GitHub Issue / PR**: 复用 #31（JetBrains MCP 对接事项延续；是否单独发 issue 待用户拍板）

**Input**: 用户原话——「启用之后希望能在插件管理页 MCP 服务器能看到，只读展示，可以只读操作，不能删除、不能禁用不能操作授权。」

## User Scenarios & Testing (mandatory)

### User Story 1 - 启用后能在管理页看到本 IDE 的 MCP (Priority: P1)

用户在 Settings → Tools → Pi Agent 勾选「启用本 IDE 的 MCP」后，打开 Pi Agent 面板的「管理 → MCP 服务器」页，能看到一条属于本 IDE 的 JetBrains MCP 条目（jetbrains-mcp-<ideCode>），并标注它来自「本 IDE 会话」而不是用户级 / 项目级配置。

**Why this priority**: 会话级注册走 pi extension 运行时注册，不写全局 mcp.json，所以 pi mcp list --json 看不到它——用户启用后完全不知道它生效没有。这是可见性缺口。

**Independent Test**: IDEA 启用 → 管理页出现 jetbrains-mcp-iu（本 IDE 会话）→ WebStorm 管理页只看到自己的 jetbrains-mcp-ws（若也启用）；不串台。

**Acceptance Scenarios**:
1. Given 本 IDE 已勾选启用且注册成功，When 打开管理页 MCP 服务器，Then 列表中出现 jetbrains-mcp-<ideCode>，scope 标签为「本 IDE 会话」。
2. Given 本 IDE 未启用，When 打开管理页，Then 不出现该条目（不制造空占位）。
3. Given 本 IDE 已启用但注册失败（旧版 pi / 端口未开），When 打开管理页，Then 出现该条目并标注失败状态，不谎报 connected。

### User Story 2 - 只读展示：不能删除、不能禁用、不能操作授权 (Priority: P1)

该条目是插件运行期提供的，用户不能通过管理页删除它、禁用/启用它、或对它做登录/登出授权——这些写操作要么不渲染、要么 disabled；真正的开关只有 Settings 里的那个复选框。

**Why this priority**: 会话级 MCP 的生命周期由插件控制；删除/禁用按钮写的是 mcp.json，对会话级条目无效甚至会误导（点了没反应或写脏配置）。授权按钮同理：这个 MCP 走 IDE 自身鉴权，不接受 pi 的 OAuth 流程。

**Independent Test**: 管理页该条目行上不存在「删除」「停用」「登录」「登出」按钮（或存在但 disabled 且带说明）；点不动也不会写 mcp.json。

**Acceptance Scenarios**:
1. Given 会话级条目在管理页，When 检查它的操作区，Then 没有删除、toggle、登录、登出按钮。
2. Given 用户尝试其它入口删除该条目，When 操作发生，Then 全局与项目 mcp.json 都不含该条目（本来就没写进去）。
3. Given 全局已有历史 jetbrains-mcp* 条目已被清理，When 管理页刷新，Then 不因本条目重建任何全局文件。

### User Story 3 - 可以只读操作：测试连接、查看工具 (Priority: P2)

该条目允许两个不改动任何状态的只读操作：「测试连接」（initialize + 列工具计数）与「查看工具」（展开工具名/Schema）。二者走直连通道（把会话配置的 url/exposure 传给探测脚本），不从 mcp.json 读配置——因为这个条目根本不在 mcp.json 里。

**Why this priority**: 用户明确说「可以只读操作」；看不到工具体现不出会话级注册的价值，而只读探测又能验证 MCP 确实可用。

**Independent Test**: 对会话级条目点「测试连接」得到工具数 > 0；点「查看工具」列出工具；操作后 mcp.json 不变、设置页开关不变。

**Acceptance Scenarios**:
1. Given 会话级条目，When 点测试连接，Then 返回连接成功与工具数，且不写任何配置文件。
2. Given 会话级条目，When 点查看工具，Then 展开该 MCP 的工具列表，工具来自直连探测而非 mcp.json。
3. Given 探测失败（IDE MCP 端口关了），When 点测试连接，Then 显示失败原因，不改动设置页的启用状态。

### Edge Cases
- 两个 IDE 都启用：各自管理页只注入自己那一条，互不串台。
- 会话配置临时文件被系统清理：面板刷新时按现有 syncSessionConfig 范式重建，不能因文件没了就报错。
- 老版本 pi（< 0.99.0）：marker 报告 unsupported，管理页条目显示注册失败而非 connected。
- IDE 未开 MCP server 时启用：没有 endpoint，条目显示失败态并指向 Settings | Tools | MCP Server。
- 迁移前全局有同名用户级残留：以会话级为准，且迁移逻辑本就负责清理全局残留。

## Requirements (mandatory)

### Functional Requirements
- FR-015: 启用本 IDE 的 JetBrains MCP 后，管理页 MCP 列表 MUST 显示一条对应条目（名称 jetbrains-mcp-<ideCode>），来源标注为「本 IDE 会话」。
- FR-016: 该条目 MUST 只读：不提供删除、禁用/启用、登录/登出（授权）操作；这些按钮不渲染或 disabled，且点击不写 mcp.json。
- FR-017: 该条目 MUST 支持只读操作：测试连接、查看工具；操作走直连（url/exposure），不从 mcp.json 读配置，且不改任何文件与设置状态。
- FR-018: 条目 MUST 由插件侧会话状态（marker/config + PiAgentSettings.jetbrainsMcpEnabled）构造并合并进 mcpList 结果；不得依赖 pi mcp list --json 列出它（它没有加载 extension）。
- FR-019: 合并条目 MUST NOT 写全局或项目 mcp.json；保持会话级隔离不变量。
- FR-020: 前端 scope 标签 MUST 区分第三种来源「本 IDE 会话」（相对现有 用户/项目），并显示注册状态（connected / 失败）。
- FR-021: 未启用时 MUST NOT 显示该条目；启用但注册失败时 MUST 显示并标注失败，不谎报已连接。
- FR-022: 新增的只读操作后端入口 MUST 复用现有直连探测脚本（mcpProbe 的表单通道），不新造探测逻辑。

### Key Design Decisions
- 条目来源：Kotlin 侧在 PiManage.mcpList() 拿到 pi 结果后 append，不写 mcp.json。字段含 name/scope=session/transport=http/url/exposure/state/readonly=true。
- 只读操作数据传递：前端对会话级条目点 probe/tools 时传 url/exposure（或 scope=session）；mcpProbe 已支持直连，mcpTools 扩展为支持直连参数（现有仅 name+scope 从 mcp.json 读）。
- 前端渲染：servers.map 里判定 s.readonly === true 走只读行分支——保留测试连接/查看工具，去掉 toggle/login/logout/remove。
- 真源：会话状态真源仍是 PiAgentSettings + marker 文件；管理页只是展示投影，不引入第二份可写状态。

## Scope / Out of Scope
- In Scope: 管理页只读展示 + 只读操作；scope 标签；状态标注。
- Out of Scope: 不改 Settings 启用开关逻辑；不改会话级注册机制；不动 release/0.5.12、不合 main；不做对会话级条目的写操作。
- 依赖: 沿用本事项已定的端口全自动 + 复选框 + 会话隔离，不重新设计。

## Acceptance Criteria
- [x] 启用后管理页显示 jetbrains-mcp-<ideCode>，标注「本 IDE 会话」
- [x] 该条目无删除/禁用/启用/登录/登出按钮
- [x] 测试连接、查看工具可用且走直连，不改 mcp.json
- [x] 未启用不显示；注册失败显示失败态
- [x] 两个 IDE 互不串台；全局 mcp.json 保持不变
- [x] Kotlin + Web 单测全绿、真机验证通过
