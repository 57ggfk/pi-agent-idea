# 技术方案：MCP 配置页（MCP 配置区块 + IDE 固定板块）

> 立项时间：2026-12-09 · 目录：`20261209-110300-mcp-config-page`
> 范围：设置页 MCP 区块收口 + 动态表单 + 连接测试 + 工具目录 + 列表工具数量 + deferred 提示。
> 不改 pi 侧；不改 MCP 数据去向（仍是 `mcp.json`）。

## 1. 现状取证（本机实测，pi 1.7.0 / 本仓库 feat/mcp-config-page）

### 1.1 pi 侧事实

| 件 | 证据 | 结论 |
|---|---|---|
| MCP 配置来源 | `docs/mcp.md:32`「Pi reads user-level servers from `~/.pi/agent/mcp.json` and project servers from `.pi/mcp.json`」；`dist/extensions/mcp/config.d.ts` `loadMcpConfig({agentDir, cwd, projectTrusted})` | **文件是真源**，不是 session 参数 |
| session/new 的形状 | `docs/rpc-commands.md:130-150`，请求体只有 `{"type":"new_session"}` 或 +parentSession | **没有 mcpServers 参数** |
| 插件起 pi 的参数 | `src/main/kotlin/.../process/PiProcessManager.kt:57-77` `PiStartArgs.build` → --mode rpc --provider --model --extension --approve | **没有任何 MCP 通道** |
| 协议层 | `docs/ARCHITECTURE.md:228` ADR-1：「子进程 RPC（`pi --mode rpc`）而非 SDK（Node 进程内）… ACP 需额外适配器且功能面窄」 | **本项目没有 ACP 层** |
| 两种传输 | `docs/mcp.md:62-64`：stdio = command/args/env/cwd；HTTP = url/headers/oauth，**旧 SSE 不支持**；`type` 可选，出现时须为 stdio/http/streamable-http | 参考提示词的「两种协议」**属实** |
| 条目校验器 | `@earendil-works/pi-mcp` `dist/config.js` `validateMcpServerConfig`：名字 ^[A-Za-z0-9_-]+$；`type:"sse"` 拒绝；`enabled` 须 boolean；`timeout` 须正数；env/headers 须字符串映射；**未知字段保留不报错** | 表单产出必须过这一关 |
| 暴露方式真义 | `docs/mcp.md:191-206`：codemode（默认）= 只能从 codemode 脚本调，不进系统提示词；deferred = 由 `tool_search` 加载后才声明；direct = 像内置工具一样声明；hidden = 注册但不可达 | 参考提示词说的 deferred 含义**属实但需细化** |
| tool_search 是真机制 | `docs/mcp.md:198,206`；`dist/extensions/tool-search/tool.js:5-6,220-239`（BM25 搜索 + 加载命中项） | **不是设想**，是 pi 的内置扩展 |
| registerMcpServer | `dist/core/extensions/loader.js:387-412`；`docs/extensions.md:2119,2802-2809` | **存在**，但是**会话级、不落盘**、扩展 API；mcp.json 同名优先 |
| pi mcp list --json 的形状 | 本机实跑（`~/.pi/agent/mcp.json` 已注册 jetbrains-mcp）：键 = name/scope/source/enabled/exposure/transport/state/tools，tools 是**字符串数组**（59 个），**没有 toolCount 键** | 列表工具数必须取 tools.length |
| pi mcp list 的代价 | `docs/mcp.md:96`；`dist/extensions/mcp/cli.js:406-449` 逐个 connection.getClient() | 每次刷新都会真的连一遍所有服务器 |
| 工具 Schema 的来源 | `@earendil-works/pi-mcp` `dist/protocol/types.d.ts` Tool.inputSchema；`dist/client.d.ts` McpClient.connect(transport) → InitializeResult，request("tools/list") | Schema 只在**握手后的连接**里有，CLI 的 JSON 不给 |
| 可用的传输类 | `pi-mcp` `dist/index.d.ts` 导出 McpClient / StdioTransport / StreamableHttpTransport / McpHttpError / McpAuthRequiredError / McpTimeoutError / McpError | **连接测试与工具目录可以在插件侧自己实现** |
| pi-mcp 能否被插件引用 | 实测：`import '@earendil-works/pi-mcp'` 只有脚本位于 pi 包目录内才可解析；CJS require 不行（ESM only） | 连接测试要**用用户自己的 pi 安装**跑（与 pi-login.mjs 同套路） |

### 1.2 插件侧复用点

| 复用 | 位置 |
|---|---|
| MCP 文件读写 + 备份 + 原子写 | `src/main/kotlin/.../manage/PiMcpConfig.kt`（fileFor:81、entries:91、servers:111、setEnabled:134、addServer:244、remove:353、commit:461） |
| CLI 调 pi | `src/main/kotlin/.../manage/PiCliRunner.kt:36`（run(args, timeoutSeconds, workingDir, extraEnv)） |
| pi 路径 / node 解释器 | `src/main/kotlin/.../process/PiLocator.kt:202`（spawnCommand）、:212（nodeBinDirFor） |
| 「用用户自己的 pi 跑 node 脚本」样板 | `src/main/resources/pi-login/pi-login.mjs` + `manage/PiLoginSupport.kt`（JSON-lines 协议、资源解包、node 解释器解析） |
| 设置页 MCP 区块 | `settings/PiAgentSettingsMcpSection.kt`（toAddParams:83、parseLines:54、serverList:135、ListHolder:212） |
| 设置页 IDE 板块 | `settings/PiAgentSettingsJetBrainsMcp.kt`（buildParams:52、resolveEndpoint:70） |
| IDE 端点探测 | `manage/JetBrainsMcpServer.kt`（detectEndpoint:105、readPort:122、ideConfigRoots:153、isConfigured:181） |
| 设置页装配 | `settings/PiAgentSettingsConfigurable.kt:80-95`（当前两个独立折叠面板） |
| 折叠面板 | `settings/PiAgentSettingsCollapsiblePanel.kt`（MutableCollapsiblePanel） |
| web 管理页 MCP 面板 | `web/src/components/manage/McpPanel.tsx`（表单字段全平铺 :143-200、工具数读 s["toolCount"] :235） |
| web 表单纯函数 | `web/src/lib/mcpAddForm.ts`（buildMcpAddPayload:89、keyValueLines:56） |
| web API 层 | `web/src/manage.ts:435`（manageApi）、:449-460（mcp* 方法） |
| 桥接方法联合 | `web/src/bridge/types.ts:64-69` |
| 桥接分发 | `src/main/kotlin/.../bridge/BridgeService.kt:192-197` |
| bridge mock | `web/src/bridge/mock.ts:495-499`（mcpServers 夹具）、:1434（manage.mcpList） |
| i18n（Kotlin 侧） | `src/main/resources/messages/PiAgentBundle.properties:43-89`、`PiAgentBundle_zh_CN.properties` |
| i18n（web 侧） | `web/src/i18n/locales/zh.ts:771-810`、en.ts |
| 状态面板的 MCP 解析 | `web/src/store/types.ts:972-1014`（mcp__<server>__<tool> 命名） |
| e2e 既有覆盖 | `web/e2e/manage.spec.ts:25-40,128-182`（列表 / 启停 / 覆盖 / 失败） |

### 1.3 已定位的既有缺陷（本 spec 顺带修）

| # | 缺陷 | 证据 | 影响 |
|---|---|---|---|
| D1 | 列表页工具数读 `s["toolCount"]`，pi 1.7.0 的 JSON **没有这个键** | McpPanel.tsx:235 vs 本机实跑 pi mcp list --json | 真机永远不显示工具数量；mock 假数据掩盖了它 |
| D2 | mock 状态名 `needs-login`，pi 实际是 `needs-auth` | mock.ts:497 vs dist/extensions/mcp/runtime.js:248 | 状态文案对不上 |
| D3 | 添加表单 command 与 url 同时可见 | PiAgentSettingsMcpSection.kt:243-248 | 用户可能两边都填，提交后才被拒 |
| D4 | IDE 板块与 MCP 区块是两个独立折叠面板 | PiAgentSettingsConfigurable.kt:80-95 | 用户要在两处找；IDE 整合没有固定板块 |
| D5 | deferred 文案没说「要靠 tool_search 加载」 | PiAgentBundle.properties:89 | 用户以为工具不可用 |
| D6 | web 表单的 exposure 集合含 codemode，Kotlin 侧设置页下拉只有 deferred/direct/hidden | mcpAddForm.ts:53 vs PiAgentSettingsMcpSection.kt:253 | 两端口径不一致（宪法 I 违反） |
| D7 | `settings.mcp.added` 文案说 new servers are exposed as direct | PiAgentBundle.properties:78 | 但默认已是 deferred（PiMcpConfig.kt:406），文案过期 |


## 2. 方案（含取舍）

### 2.1 配置数据去向（US3）—— 选定：**直写 mcp.json**

| 方案 | 做法 | 取舍 |
|---|---|---|
| **A（选定）直接写 mcp.json** | 设置页直写 <agentDir>/mcp.json 或 <project>/.pi/mcp.json | ✅ 与 pi 真源一致，改完 pi mcp list 立刻认；✅ 与现有 PiMcpConfig 同一条路，不引入第二真源；❌ 写盘有风险 → 用宪法 IV 的备份 + 校验 + 原子写 |
| B 草稿本 + 生成会话参数 | 页面存草稿，会话启动时传给 pi | ❌ **pi 没有这个入口**（session/new 无 mcpServers 参数；PiStartArgs 无 MCP 通道）→ 技术上不成立 |
| C 走 pi.registerMcpServer() | 扩展在会话内注册 | ❌ 不落盘、每次 load 要重注册、mcp.json 同名优先 → 只能做「临时注册」，不能当配置真源 |

**兼容方案**：
- 保留 PiMcpConfig 作为**唯一写盘通道**（addServer / setEnabled / remove 已有备份与原子写），动态表单只负责组装参数。
- 项目级写入继续走 trust 门（PiMcpConfig.addServer:257 已拒未信任项目）。
- 新增字段一律走 mcp.json **已存在的** pi 字段：exposure / description / enabled / timeout。不引入 pi 不认识的字段（pi-mcp 保留未知字段不报错，但那是「不被解释」，不是「被支持」）。

### 2.2 连接测试的实现路径（US4）—— 选定：**插件侧用用户自己的 pi 跑一个 node 脚本**

| 方案 | 做法 | 取舍 |
|---|---|---|
| **A（选定）node 辅助脚本 + pi-mcp** | 插件资源里放 pi-mcp-probe.mjs，用 node + 用户的 pi 安装（解析 @earendil-works/pi-mcp）做 initialize + tools/list，JSON-lines 回结果 | ✅ 拿到**真正的 inputSchema**（CLI 不给）；✅ 两种传输同一套代码；✅ 不依赖 pi 进程在跑；❌ 需要 node → 用 PiLocator.nodeInterpreterFor 解析，缺失时明确报错 |
| B 调 pi mcp list --json | 用 CLI 探测 | ❌ 只能测**已保存**的条目，不能测表单里的配置；❌ **不给 Schema**（D1 同源问题）；❌ 会把**所有**启用的服务器都连一遍 |
| C 在会话里通过 tool_search 反查 | 让 pi 自己去搜 | ❌ 依赖会话存在、需要模型配合、无法区分超时/鉴权/格式错误 |

**为什么不用 pi 的 SDK 从 Kotlin 直连**：pi-mcp 是 ESM-only 且只从 pi 安装目录可解析（实测），Kotlin 侧无法内嵌；必须借 node。node 脚本必须**放在 pi 包目录内或用 createRequire 指向它**——pi-login.mjs 已经解决了「从 pi 二进制路径反推包根」这件事，照抄即可。

**握手时序**（pi-mcp 的 McpClient）：
1. new McpClient({name, version}) → connect(transport)（内部做 initialize 握手，返回 InitializeResult，含 serverInfo / protocolVersion / instructions）
2. await client.request("tools/list") → {tools: Tool[]}，每个 Tool 带 name/description/inputSchema
3. 无论成败：await client.close()（stdio 传输会关 stdin、SIGTERM、SIGKILL 进程组）

**错误分类**（映射到 UI 文案）：

| kind | 判据（异常 / 现象） | UI 文案方向 |
|---|---|---|
| timeout | McpTimeoutError 或整体超过上限 | 「连接超时（N 秒内无响应）」+ 实际等待时长 |
| auth | HTTP 401 / McpAuthRequiredError | 「需要鉴权」+ 指向「登录」按钮（pi 的 pi mcp login） |
| spawn | stdio 子进程启动失败 / 命令不存在（ENOENT） | 「无法启动该命令」+ stderr 尾部 |
| format | tools/list 返回的不是合法 MCP 结构 / initialize 结果缺字段 | 「响应格式错误」+ 原始响应片段（截断） |
| protocol | McpError（JSON-RPC 层错误码） | 「协议错误」+ 错误码与消息 |
| unknown | 其它异常 | 「未知错误」+ 异常消息原样 |

**耗时与工具数**：在脚本里量 connect 开始到 tools/list 返回的毫秒数；工具数 = tools.length。

**临时连接销毁**：脚本 finally 里 client.close()；插件侧进程用 PiCliRunner.runProcess 的超时强杀路径（PiCliRunner.kt:70 已有 descendants 强杀逻辑）兜底。

### 2.3 工具目录（US5）—— 与连接测试共用同一条通道

一次探测同时拿到：工具名、描述、inputSchema。Schema 展示规则：
- 取 inputSchema.properties（JSON Schema）→ 每个属性的 name（键）、type（type 字段，或 anyOf/oneOf 折叠）、required（父对象的 required 数组里是否含该键）。
- 嵌套对象（type:"object" 且有 properties）默认折叠，显示一行「N 个子参数」。
- Schema 可能很大 → 单工具 Schema 截断（例如前 4 KB）并在 UI 标明「已截断」。

### 2.4 列表页工具数量（US6）—— 取 tools.length

- 后端 PiManage.mcpList 把 pi 的 tools（字符串数组）转成 toolCount（数字）再返回，**双端契约统一为一个显式字段**，web 侧不再猜键名。
- 未连接 / 停用 → toolCount 缺失（不是 0），UI 显示状态。
- **D2 修正**：mock 的 needs-login 改成 pi 真实的 needs-auth。

### 2.5 deferred 提示（US7）

- 触发条件：服务器的 exposure ∈ {deferred, codemode}（这两个都不进系统提示词）。
- 位置：工具目录顶部 + 暴露方式选择器旁（常驻一行）。
- 文案要点：「这些工具的说明不常驻在每次对话的上下文里；模型需要时用 tool_search 搜索加载（codemode 还需先激活 codemode 工具）」。
- direct 不显示该提示（工具直接进系统提示词）。

### 2.6 IDE 固定板块（US1）

- 把 PiAgentSettingsJetBrainsMcp.build(agentDir) 从「独立折叠面板」改成 **MCP 区块内的一个固定子板块**（不折叠、不移除），位置在「已配置服务器」区之后。
- 不复用 MutableCollapsiblePanel——固定板块直接用 JPanel + 标题 JLabel，避免「折叠后用户以为没有这功能」。
- 端口探测逻辑（JetBrainsMcpServer.detectEndpoint）不动；端口读不到时区分「IDE 没开 MCP server」与「开了但端口未落盘」（de33463 已修的部分保留）。

## 3. 组件结构（前后端接口）

### 3.1 Kotlin 侧

| 类 | 位置 | 职责 | 状态来源 | 变更 |
|---|---|---|---|---|
| PiAgentSettingsMcpSection | settings/PiAgentSettingsMcpSection.kt | MCP 区块主体：已配置服务器列表 + 动态表单 + 固定板块的容器 | PiMcpConfig.servers(projectPath, agentDir)（读文件） | 重构表单为协议切换；抽出列表区供固定板块并列 |
| PiAgentSettingsMcpForm（新） | settings/PiAgentSettingsMcpForm.kt | 协议选择 + 按协议渲染字段 + 组装参数 | 同上 | 新增；纯逻辑（协议→字段可见性、必填判定）抽出可单测 |
| PiAgentSettingsJetBrainsMcp | settings/PiAgentSettingsJetBrainsMcp.kt | IDE 固定板块：端口、暴露方式、注册按钮、说明 | JetBrainsMcpServer.defaultEndpoint() + isConfigured() | 从「独立面板」改为「区块内子板块」；补连接测试入口 |
| JetBrainsMcpServer | manage/JetBrainsMcpServer.kt | 端点探测与条目生成 | %APPDATA%/JetBrains/*/options/mcpServer.xml | 不改逻辑 |
| PiMcpConfig | manage/PiMcpConfig.kt | mcp.json 读写（唯一写盘通道） | 文件 | Entry 补 transport/exposure 字段 |
| PiMcpProbe（新） | manage/PiMcpProbe.kt | 调用 node 探针脚本，解析结果 | 探针脚本输出 | 新增 |
| pi-mcp-probe.mjs（新） | resources/pi-mcp-probe/pi-mcp-probe.mjs | 插件资源：node 探针脚本 | — | 新增（照 pi-login.mjs 套路：资源解包 + node 解释器 + JSON-lines） |
| PiManage | manage/PiManage.kt | 管理页 MCP 桥接 | pi mcp list --json | mcpList 输出补 toolCount；新增 mcpProbe / mcpTools |
| BridgeService | bridge/BridgeService.kt:192-197 | 桥接分发 | — | 新增 2 个方法 |

**新增桥接方法**（宪法 I，四处同步）：
- manage.mcpProbe → 参数 {name, scope?, command?, args?, url?, env?, headers?, cwd?, timeoutMs?}；返回 {ok, state, toolCount, durationMs, errorKind?, error?, tools?}。
- manage.mcpTools → 参数 {name, scope?}（已保存条目）；返回 {ok, exposure?, tools: [{name, description, inputSchema}], errorKind?, error?}。

### 3.2 web 侧

| 组件 | 位置 | 职责 |
|---|---|---|
| McpPanel（改） | web/src/components/manage/McpPanel.tsx | 管理页 MCP tab：列表（名称/协议徽章/状态/工具数）、动态表单、测试连接、工具目录 |
| McpServerForm（新） | web/src/components/manage/McpServerForm.tsx | 协议切换的动态表单（复用 mcpAddForm.ts 的纯函数） |
| McpToolCatalog（新） | web/src/components/manage/McpToolCatalog.tsx | 工具目录 + Schema 展开 + deferred 提示 |
| McpSchemaView（新） | web/src/components/manage/McpSchemaView.tsx | 单个工具的输入参数表（名称/类型/必填） |
| lib/mcpAddForm.ts（改） | web/src/lib/mcpAddForm.ts | 协议字段可见性规则、必填判定、exposure 集合与 Kotlin 对齐（修 D6） |
| lib/mcpTools.ts（新） | web/src/lib/mcpTools.ts | Schema → 参数列表的纯函数（名称/类型/必填/嵌套） |
| manage.ts（改） | web/src/manage.ts:449-460 | 新增 mcpProbe / mcpTools；类型加 McpProbeResult / McpToolsResult |
| bridge/types.ts（改） | web/src/bridge/types.ts:64-69 | 新增两个方法名 |
| bridge/mock.ts（改） | web/src/bridge/mock.ts:495-499,1434 | 修 D2；新增两个方法的 mock（含失败态与工具目录夹具） |
| i18n/locales/{zh,en}.ts（改） | web/src/i18n/locales/ | 全部新文案 |

### 3.3 状态来源一览

| UI 元素 | 状态来源 | 刷新时机 |
|---|---|---|
| 服务器列表 | manage.mcpList（pi mcp list --json） | 进入 tab / 点刷新 / 写操作后 |
| 工具数量 | 列表结果里的 toolCount（后端从 tools.length 算） | 同上 |
| 工具目录 | manage.mcpTools | 点开某个服务器时**按需**拉取 |
| 连接测试结果 | manage.mcpProbe | 点「测试连接」时，按需 |
| 设置页列表 | PiMcpConfig.servers（读文件） | 打开设置页 / 写操作后 |
| IDE 端点 | JetBrainsMcpServer.defaultEndpoint()（读 IDE 配置文件） | 打开设置页 |

## 4. 关键交互实现逻辑

### 4.1 连接测试（US4）

**入口**：管理页每个服务器行的「测试连接」按钮；设置页表单里的「测试连接」按钮（测的是**表单当前值**，未保存也测）。

**时序**：
1. 前端收集配置（已保存条目 → name+scope；表单 → 当前字段值）。
2. manage.mcpProbe → PiMcpProbe.probe(config)：
   - 解析 node 解释器（PiLocator.nodeInterpreterFor(piPath)）；没有 → 直接返回 errorKind=unknown + 文案「未找到 Node，无法运行连接测试」。
   - 解包探针脚本到临时目录（照 PiLoginSupport 的资源解包）。
   - 起 node pi-mcp-probe.mjs，stdin 传一行 JSON（配置 + timeoutMs），stdout 读一行 JSON 结果。
   - 超时上限（默认 15s，可配）→ PiCliRunner.runProcess 的强杀路径兜底。
3. 探针脚本内：
   - import { McpClient, StdioTransport, StreamableHttpTransport } from '@earendil-works/pi-mcp'（**脚本须放在 pi 包目录内**才能解析）。
   - 建传输：stdio → new StdioTransport({command, args, cwd, env, stderr:"pipe"})；http → new StreamableHttpTransport({url, headers})。
   - await client.connect(transport) → 握手。
   - await client.request("tools/list") → {tools}。
   - finally { await client.close() }。
   - 输出 {ok, state, toolCount, durationMs, tools, errorKind, error}。
4. 分类（见 §2.2 表）→ i18n 文案。

**耗时**：脚本内 Date.now() 差值；前端也记一次端到端时间（用于「用户实际等了多久」）。

**临时连接销毁**：脚本 finally；插件侧进程超时强杀（连同子进程树）；stdio 传输 close 时按 pi-mcp 的语义关 stdin → SIGTERM → SIGKILL。

### 4.2 工具目录（US5）

- 点服务器行的「工具」→ manage.mcpTools → 返回工具数组 + Schema。
- 每行：工具名 + 描述（截断）+「展开」。
- 展开：McpSchemaView 渲染参数表：名称 / 类型 / 必填（父 required 数组命中则显示「必填」）。
- 未连接：后端返回 errorKind + 文案，前端显示原因，不显示空列表。
- deferred 提示：服务器 exposure ∈ {deferred, codemode} 时，目录顶部显示提示条（前端判；后端也在 tools 响应里带 exposure 以免前端再猜）。

### 4.3 列表页工具数量（US6）

- 后端：PiManage.mcpList 把 pi 的每个 server 对象的 tools（数组）转 toolCount: tools.length；缺 tools（停用/失败）→ 不给该键。
- 前端：McpPanel.tsx:235 改读 s.toolCount（数字）；缺失则不显示数量。
- 修 D2：mock 的 needs-login → needs-auth。

## 5. 宪法检查

| 条款 | 是否满足 | 说明 |
|---|---|---|
| I 双端契约同步 | ✅ | 新增桥接方法四处同步（types.ts / manage.ts / BridgeService.kt / mock.ts）；exposure 集合与默认值双端统一（修 D6） |
| II 断言含几何与行为 | ✅ | e2e 用 toHaveCount / 文本断言，不靠 toBeVisible |
| III 布局不靠环境假设 | ✅ | 区块与固定板块用 GridBagLayout 显式值 |
| IV 写操作可回滚可解释 | ✅ | 全部写盘走 PiMcpConfig.commit（备份 + JSON 校验 + 原子写），失败原样呈现 |
| V JCEF 单向 | ✅ | 只加 HTTP bridge 方法，不注入 JS |
| VI 凭据零托管 | ✅ | 探针只回传工具名/描述/Schema，**不回传 env/headers 的值**；错误信息里的 header 值必须脱敏 |
| 技术约束（pi 交互） | ✅ | 连接测试是独立 node 进程，不污染 pi 会话 |

## 6. 项目结构

~~~text
src/main/kotlin/dev/pi/agent/
├── settings/
│   ├── PiAgentSettingsConfigurable.kt      # 改：一个 MCP 区块（去掉独立 IDE 折叠面板）
│   ├── PiAgentSettingsMcpSection.kt        # 改：列表区 + 动态表单 + 固定板块容器
│   ├── PiAgentSettingsMcpForm.kt           # 新：协议切换的动态表单（纯逻辑可单测）
│   └── PiAgentSettingsJetBrainsMcp.kt      # 改：固定板块（非独立面板）
├── manage/
│   ├── PiMcpConfig.kt                      # 改：Entry 带 transport/exposure
│   ├── PiMcpProbe.kt                       # 新：调 node 探针、解析结果
│   └── PiManage.kt                         # 改：mcpList 补 toolCount；新增 mcpProbe/mcpTools
└── bridge/BridgeService.kt                 # 改：分发两个新方法

src/main/resources/pi-mcp-probe/pi-mcp-probe.mjs   # 新：node 探针脚本

src/test/kotlin/dev/pi/agent/
├── settings/PiAgentSettingsMcpFormTest.kt  # 新：动态表单纯逻辑
├── manage/PiMcpProbeTest.kt                # 新：错误分类与结果解析
└── manage/PiMcpConfigTest.kt               # 改：Entry 结构

web/src/
├── components/manage/McpPanel.tsx          # 改：列表/表单/测试/目录
├── components/manage/McpServerForm.tsx     # 新
├── components/manage/McpToolCatalog.tsx    # 新
├── components/manage/McpSchemaView.tsx     # 新
├── lib/mcpAddForm.ts                       # 改：协议字段可见性、exposure 对齐
├── lib/mcpAddForm.test.ts                  # 改
├── lib/mcpTools.ts                         # 新：Schema → 参数表
├── lib/mcpTools.test.ts                    # 新
├── manage.ts                               # 改：新 API + 类型
├── bridge/types.ts                         # 改：新方法名
├── bridge/mock.ts                          # 改：修 needs-auth、加新方法夹具
└── i18n/locales/{zh,en}.ts                 # 改：新文案

web/e2e/mcp-config-page.spec.ts             # 新：区块结构/动态表单/数量/deferred 提示
~~~

## 7. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| pi-mcp 只在 pi 包目录内可解析 | 连接测试在某些安装形态下不可用 | 探针脚本落盘到 pi 包目录（临时子目录）或用 createRequire 指向 pi 的 dist/index.js；两者都失败时给出明确文案而非静默 |
| 探针脚本执行 = 跑用户机器上的任意 command（stdio） | 安全 | 只在用户**显式点「测试连接」**时执行；命令来自用户自己填的表单；执行后立即销毁 |
| pi mcp list 会连所有启用的服务器 | 列表刷新有延迟与副作用 | 列表沿用现状（不新增副作用）；工具目录与连接测试走按需探针，不复用 list |
| 探针 stdout 混进 node 的日志 | 解析失败 | 脚本内 console.log = console.error（照 pi-login.mjs 的做法），stdout 只走协议行 |
| 59 个工具的 IDE server 的 Schema 很大 | 传输与渲染重 | 单工具 Schema 截断 + 目录按需加载 + 折叠 |
| 用户 pi 版本升级改变 JSON 形状 | 列表字段失效 | 后端解析层容错（tools 缺失 / 类型变了都降级为「未知」，不崩） |