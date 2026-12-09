# Feature Specification: MCP 配置页（MCP 配置区块 + IDE 固定板块）

**Feature Branch**: `[20261209-110300-mcp-config-page]`

**Created**: 2026-12-09

**Status**: Draft（立项）

**GitHub Issue**: [#24](https://github.com/57ggfk/pi-agent-idea/issues/24)（父 issue，跟踪用）

**子 issue**：#25 区块收口 + IDE 固定板块 · #26 动态表单 · #27 连接测试 · #28 工具目录 · #29 列表工具数量 · #30 deferred 提示

**Input**: User description: "针对MCP配置页面的实现和强化：参考提示词，对MCP功能实现的完整周全。另外MCP是长大任务，不急着合并到版本分支。要做长期实现和完善。包括IDE的MCP整合也是。而且我希望IDE的MCP整合也做到MCP配置区块上去，在这里占用固定板块。"

## 0. 本 spec 与参考提示词的偏差（先说结论，不假设）

参考提示词里有三条前提与本仓库 / pi 1.7.0 的真实情况**不符**，本 spec 按真实情况写：

| 参考提示词的说法 | 真实情况 | 本 spec 的口径 |
|---|---|---|
| "Agent 是通过 session/new 接收 mcpServers 列表来加载工具的" | **不属实**。pi 的 MCP 服务器来自 `mcp.json` 文件（用户级 `~/.pi/agent/mcp.json` + 受信任项目的 `.pi/mcp.json`），pi 自己读；`session/new` 的 RPC 请求体只有 `parentSession` 一个可选字段，没有 mcpServers 参数（pi `docs/rpc-commands.md:130-150`）。插件启动 pi 的参数也没有任何 MCP 通道（`PiProcessManager.kt:57-77` 只传 `--mode rpc --provider --model --extension --approve`）。 | 配置页是**唯一真源**，直接写 `mcp.json`；不存在"生成 ACP 会话参数"这条路 |
| "确保页面保存的配置格式能无缝对接 Pi 的注册方法（如 pi.registerMcpServer()）" | **前提错误**。`pi.registerMcpServer(name, config)` 是**扩展 API**，给扩展在会话内注册临时服务器用（pi `docs/extensions.md:2802-2809`），它的 config 形状确实与 `mcpServers` 条目同形，但**注册不落盘**、每次 load 都要重注册、且 `mcp.json` 同名条目优先。插件当前没有走这条路。 | 页面保存的目标是 `mcp.json`（落盘、pi 原生读取）。`registerMcpServer` 仅作为"配置形状兼容 pi 校验器"的约束，不作为数据去向 |
| "ACP 在本项目里的实际角色" | **本项目没有 ACP 层**。`docs/ARCHITECTURE.md:228` 明确记录 ADR-1：选子进程 RPC（`pi --mode rpc`）而非 SDK / ACP。插件与 pi 的协议是 JSONL 分帧的 RPC，不是 ACP。 | 全部设计基于 RPC + 文件，不用 ACP 概念 |

另外两条**属实**的：

- `pi.registerMcpServer()` 真实存在：pi `dist/core/extensions/loader.js:387-412`（`registerMcpServer` / `unregisterMcpServer` / `getMcpServers`），扩展 API 文档 `docs/extensions.md:2119, 2802-2809`。
- 插件的 MCP 配置页**已经存在**（不是从零新建）：Kotlin 侧 `PiAgentSettingsMcpSection`（设置页区块）+ `PiAgentSettingsJetBrainsMcp`（IDE 板块），web 侧 `McpPanel.tsx`（管理页 tab）。本 spec 是**补齐 + 强化**，不是重写。

## 1. 问题

现状（本机取证，pi 1.7.0 + 本仓库 `feat/mcp-config-page`）：

1. **设置页的 MCP 区块与 IDE 板块是两个独立的折叠面板**（`PiAgentSettingsConfigurable.kt:80-95`），用户要在两处来回找；IDE 的 MCP server 只是"再加一个名为 `jetbrains-mcp` 的普通条目"，没有固定位置。
2. **添加表单不是动态表单**：`PiAgentSettingsMcpSection.kt:243-254` 同时渲染 name / command / args / url / cwd / description / env / headers 八个字段，command 与 url 同时可见，用户可能两边都填（后端会拒，但那是提交后才拒）。
3. **没有连接测试**：插件只能通过 `pi mcp list --json` 间接看到状态（`PiManage.kt:35-53`），那会**真的连接每一个启用的服务器**并列出全部工具名，无法针对"表单里还没保存的配置"做测试。
4. **没有工具目录**：`pi mcp list --json` 只给工具**名字**数组，不给 `inputSchema`（本机实测 `pi mcp list --json` 输出键为 `name/scope/source/enabled/exposure/transport/state/tools`，`tools` 是 59 个字符串），所以"展开看某个工具的输入参数 Schema"目前做不到。
5. **列表页的工具数量在真实数据里取不到**：web 侧 `McpPanel.tsx:235` 读的是 `s["toolCount"]`，但 pi 1.7.0 的 JSON 输出里**没有 `toolCount` 这个键**（真实键是 `tools` 数组）。mock 里写了 `toolCount: 11`（`web/src/bridge/mock.ts:496`），于是 mock 绿、真机不显示数量——这是一个已存在的实 bug。
6. **deferred 的提示缺失**：插件把 deferred 解释成"按需加载，更省 token"（`PiAgentBundle.properties:89`），但没说清"工具 Schema 不常驻上下文、要靠 `tool_search` 现搜"，用户会以为工具不可用。真实机制见 pi `docs/mcp.md:191-206`。

## 2. 用户故事与验收行为

### US1 一个区块管完 MCP 配置（Priority: P1）

设置页里 MCP 相关的东西收敛成**一个**「MCP」区块，IDE 自带的 MCP server 是这个区块里的一个**固定板块**（不是另起一个折叠面板）。用户在一个地方看到：所有已配置的服务器 + IDE 板块。

**验收场景**：

1. **Given** 打开 Settings → Tools → Pi Agent，**When** 查看，**Then** 只有一个「MCP」标题，下面依次是「已配置服务器」区与「JetBrains IDE MCP server」固定板块；旧的 "JetBrains IDE MCP server" 独立折叠面板不再出现。
2. **Given** 未配置任何服务器，**When** 打开设置页，**Then** 「已配置服务器」区显示空态文案 + 「添加服务器」入口，IDE 板块仍在其下方可见。
3. **Given** 展开 IDE 板块，**When** 查看，**Then** 端口、暴露方式、注册按钮、说明都在同一板块内，不需要滚出区块。

### US2 按协议切换的动态表单（Priority: P1）

添加 / 编辑服务器时先选协议（stdio / Streamable HTTP），表单按协议只显示该协议的字段，并标出必填。

**验收场景**：

1. **Given** 协议选了 stdio，**When** 表单渲染，**Then** 只显示 command（必填）、args、env、cwd；不显示 url 与 headers。
2. **Given** 协议选了 Streamable HTTP，**When** 表单渲染，**Then** 只显示 url（必填）、headers；不显示 command / args / env / cwd。
3. **Given** 两个协议都没选，**When** 点添加，**Then** 拒绝并提示先选协议；不写盘。
4. **Given** 协议选了 stdio 但 command 为空，**When** 点添加，**Then** 拒绝并指出 command 必填。
5. **Given** 协议选了 HTTP 但 url 不是 http(s) 开头，**When** 点添加，**Then** 拒绝并提示 URL 格式。

### US3 保存的条目 pi 真能加载（Priority: P1）

页面保存的条目落在 pi 真正读的文件里，格式与 pi 的校验器兼容。

**验收场景**：

1. **Given** 在设置页添加一个 stdio 服务器，**When** 保存成功，**Then** `~/.pi/agent/mcp.json`（或 `PI_CODING_AGENT_DIR` 指向的目录）里出现该条目，且 `pi mcp list --json` 能列出它。
2. **Given** 保存后的条目，**When** 交给 pi 的条目校验器，**Then** 通过（名字只含字母数字 `_-`，command/url 二选一，env/headers 为字符串映射）。
3. **Given** 用户在终端用 `pi mcp add` 加了同名服务器，**When** 打开设置页，**Then** 看到的是同一个条目，插件不会另建一份。

### US4 连接测试（Priority: P1）

对**尚未保存**的表单配置做一次连接测试：完成 initialize 握手后调用 tools/list，按真实返回给出工具数量与耗时，并区分失败原因。

**验收场景**：

1. **Given** 一个可连的 stdio 配置，**When** 点「测试连接」，**Then** 显示成功、工具数量、耗时毫秒。
2. **Given** 一个命令不存在的 stdio 配置，**When** 点「测试连接」，**Then** 显示失败，错误分类为「无法启动 / 命令不存在」，并附 stderr 尾部原文。
3. **Given** 一个返回 401 的 HTTP 配置，**When** 点「测试连接」，**Then** 显示失败，错误分类为「需要鉴权」，并提示用「登录」按钮走 OAuth。
4. **Given** 一个超时无响应的配置，**When** 点「测试连接」，**Then** 在超时上限后显示失败，错误分类为「超时」，并给出实际等待时长。
5. **Given** 一个响应了但 tools/list 不是合法 MCP 结构的配置，**When** 点「测试连接」，**Then** 显示失败，错误分类为「格式错误」并附上原始响应片段。
6. **Given** 测试进行中，**When** 测试结束（无论成败），**Then** 临时连接被销毁，本机不残留该服务器进程 / 会话。

### US5 工具目录（Priority: P1）

每个服务器能查看它暴露的全部工具，展开看输入参数 Schema（名称、类型、是否必填）。

**验收场景**：

1. **Given** 一个已连接且有工具的服务器，**When** 打开它的工具目录，**Then** 列出全部工具名与描述。
2. **Given** 展开某个工具，**When** 查看，**Then** 显示它的输入参数：名称、类型、是否必填。
3. **Given** 该服务器未连接（停用或连接失败），**When** 打开工具目录，**Then** 显示明确的不可用原因，而不是空白列表。

### US6 列表页的工具数量（Priority: P1）

列表页每个服务器显示真实工具数量。

**验收场景**：

1. **Given** 列表里有 59 个工具的服务器，**When** 渲染，**Then** 显示「59 个工具」。
2. **Given** 服务器未连接或已停用，**When** 渲染，**Then** 不显示工具数量（未知不是 0），改显状态。
3. **Given** `pi mcp list --json` 的输出里没有 `toolCount` 键，**When** 渲染，**Then** 数量取自 `tools` 数组长度（这是当前实 bug 的修复）。

### US7 deferred 的显式提示（Priority: P2）

工具目录页与暴露方式控件旁，明确告诉用户"部分工具在会话中可能需要通过 tool_search 加载"。

**验收场景**：

1. **Given** 服务器的 exposure 是 `deferred` 或 `codemode`，**When** 打开工具目录，**Then** 顶部显示显眼提示，说明这些工具的 Schema 不常驻上下文、模型要用 `tool_search` 加载。
2. **Given** exposure 是 `direct`，**When** 打开工具目录，**Then** 不显示该提示（direct 的工具直接进系统提示词）。
3. **Given** 暴露方式选择器，**When** 用户把 exposure 从 direct 改成 deferred，**Then** 选择器旁出现同一句提示。

## 3. 功能需求

- **FR-001** 设置页的 MCP 相关内容收敛到**一个**「MCP」折叠区块；区块内含「已配置服务器」区与「JetBrains IDE MCP server」固定板块两部分。
- **FR-002** IDE 板块是**固定板块**（不可移除、不折叠隐藏），位置固定在「已配置服务器」区之后。
- **FR-003** 新增 / 编辑服务器表单按协议（stdio / Streamable HTTP）动态切换字段，必填项在 UI 上标出。
- **FR-004** 表单保存写到 pi 真正读的文件：用户级 `<agentDir>/mcp.json`，项目级 `<project>/.pi/mcp.json`（受信任项目）；写入前备份、写入前 JSON 校验、失败原样呈现（宪法 IV）。
- **FR-005** 保存的条目必须通过 pi 的条目校验（名字 `[A-Za-z0-9_-]+`、command XOR url、env/headers 为字符串映射、`timeout` 为正数）。
- **FR-006** 新增**连接测试**能力：对给定配置（不论是否已保存）建立一次临时连接，完成 initialize 后调用 tools/list，返回 {ok, state, toolCount, durationMs, errorKind, error}。
- **FR-007** 连接测试的错误分类至少覆盖：`timeout` / `auth` / `format` / `spawn`（命令不存在或启动失败）/ `protocol`（JSON-RPC 层错误）/ `unknown`。
- **FR-008** 临时连接在测试结束（含超时与异常）后必须销毁，不残留子进程与 HTTP 会话。
- **FR-009** 工具目录列出服务器全部工具（名称 + 描述），可展开查看每个工具的输入参数 Schema（参数名、类型、是否必填）。
- **FR-010** 工具目录在服务器未连接时显示明确原因（停用 / 连接失败 / 尚未连接）。
- **FR-011** 列表页的工具数量取自 `tools` 数组长度（不再依赖不存在的 `toolCount` 键）；未连接时显示状态而非数量。
- **FR-012** deferred / codemode 暴露的服务器，工具目录顶部显示显式提示：工具 Schema 不常驻上下文，模型需通过 `tool_search` 加载。
- **FR-013** 暴露方式选择器旁常驻一句同口径提示，说明 direct 与 deferred 的上下文代价。
- **FR-014** MCP 区块与 IDE 板块的所有新增文案进 `PiAgentBundle.properties` / `PiAgentBundle_zh_CN.properties` 与 web 侧 `i18n/locales/{zh,en}.ts`，中英各一份。
- **FR-015** 新增桥接方法必须在 `web/src/bridge/types.ts`、`web/src/manage.ts`、`src/main/kotlin/.../bridge/BridgeService.kt`、`web/src/bridge/mock.ts` **四处同一次改动**同步（宪法 I）。
- **FR-016** 所有失败原样呈现（stderr 尾部、HTTP 状态码、原始响应片段），不吞错、不静默降级。

## 4. 非目标

- 不改 pi 侧任何代码（不新增 pi 扩展、不改 `mcp.json` 格式）。
- 不做通用 mcp.json 编辑器（只做表单化的增删改查）。
- 不做 MCP 服务器的 OAuth 客户端配置表单（`oauth.clientId` / `clientSecret` / `callbackPort` 等）——pi 已有 `pi mcp login` 与 `/mcp login`，插件沿用现成的登录 / 登出按钮。
- 不做 `toolExposure`（单工具级暴露）表单——先做服务器级 exposure。
- 不做资源（resources）浏览，只做 tools。
- 不做 codemode 脚本调试器（另立事项）。

## 5. 验收与边界

- **Kotlin 单测**：连接测试的时序与错误分类、临时连接销毁、配置校验、`mcp.json` 读写与备份。
- **web 单测**：动态表单的字段可见性规则、工具数量取值、deferred 提示的条件渲染、Schema 展开的必填判定。
- **e2e**：设置页 MCP 区块结构（一个区块 + IDE 固定板块）、动态表单切换、列表工具数量、deferred 提示可见。
- **真机**：JCEF 下设置页区块渲染、IDE 端口探测的真机取值；连接测试对真实 IDE MCP server（59 工具）跑通并显示数量与耗时。
- **基线**：typecheck 干净、vitest 全绿、playwright 相关全绿、`./gradlew test` 全绿。

## 6. 待用户拍板

- **Q1（连接测试的落点）**：连接测试放在**设置页的 MCP 区块**里，还是同时/只放在**管理页 MCP tab**？两个页面现在都能改配置（设置页直写文件、管理页走 `pi mcp` CLI），测试放在哪边决定了"测试的对象"是设置页的表单还是管理页的已保存条目。倾向：**两个入口都放，同一个后端方法**（设置页传未保存的表单配置，管理页传已保存条目的 name+scope）。
- **Q2（工具目录的落点）**：工具目录放在设置页区块内（与 IDE 固定板块同层），还是管理页 MCP tab 内？设置页是对话框，59 个工具 + Schema 展开塞进去会很挤。倾向：**管理页 MCP tab 为主**，设置页区块只放"查看工具数量 + 展开前 N 个"。
- **Q3（IDE 板块是否走连接测试）**：IDE 板块测的是 IDE 自己的 MCP server（127.0.0.1:64342/stream），失败多半是"IDE 没开 MCP server"。要不要给这个板块一个专属提示而不是通用错误文案？
- **Q4（列表工具数量的缓存策略）**：`pi mcp list --json` 会真的连每一个启用的服务器（59 个工具的 IDE server 连一次不便宜）。列表页是每次刷新都探测，还是缓存 N 秒？
- **Q5（是否把 MCP 整块从设置页搬到管理页）**：用户要求"IDE 的 MCP 整合做到 MCP 配置区块上"，但没说 MCP 区块本身在设置页还是管理页。当前 MCP 区块在**设置页**，而管理页也有一个 MCP tab。两处并存是否保留？
