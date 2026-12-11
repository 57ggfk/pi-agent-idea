# Implementation Plan: 管理页只读展示本 IDE 的会话级 JetBrains MCP

**Spec**: spec.md · **Branch**: feat/mcp-config-page · **Created**: 2026-12-11

## 现状（调研已确认）

- 管理页 MCP 列表数据来自 web/src/manage.ts 的 McpListResult.raw.servers，后端 PiManage.mcpList() 跑 pi mcp list --json。
- 会话级 JetBrains MCP 走 pi extension 运行时 registerMcpServer，只存在 pi 进程内存 + 临时 JSON（%TEMP%/pi-jetbrains-mcp-<ideCode>.json）+ marker；不写全局/项目 mcp.json，所以 mcp list 永远看不到它。
- 会话状态真源：PiAgentSettings.jetbrainsMcpEnabled()（PropertiesComponent）+ JetBrainsMcpServer.sessionRegistration(ideCode)（marker）+ sessionConfigFile（url/exposure/serverName）。
- 前端操作按钮集中在 web/src/components/manage/McpPanel.tsx 的 servers.map 里：toggle / probe / tools / login / logout / remove。
- mcpProbe 已支持直连表单通道（传 command/url/args/env/headers/cwd）；mcpTools 目前仅 name+scope 从 mcp.json 读配置。

## 技术方案

### 1. Kotlin：PiManage.mcpList() 合并会话级条目（FR-015/018/019/021）
- 在 mcpList() 拿到 pi 的 parsed JsonObject 后，读 PiAgentSettings.getInstance().jetbrainsMcpEnabled()。
- 若启用，取 ideCode = JetBrainsMcpServer.ideCodeOrUnknown()、sessionRegistration(ideCode)、sessionConfigFile(ideCode)：
  - 读 config JSON 得 url/exposure/serverName；读 marker 得 ok/message。
  - 构造一条 McpServerInfo：name=serverName（jetbrains-mcp-<ideCode>）、scope="session"、state=(ok ? "connected" : "unregistered")、transport="http"、url、exposure、readonly=true、source="本 IDE 会话"、error=(失败 message)。
- 若未启用，不追加。
- append 到 raw.servers 的 JsonArray；不触碰 mcp.json；pi 结果里若有同名全局残留也不改写。
- 注意：mcpList() 当前在后台线程通过 BridgeService 调用，PiAgentSettings/PathManager 在该上下文可用（参照 PiAgentSettingsJetBrainsMcp 的读取方式）。

### 2. Kotlin：mcpTools 支持直连（FR-017/022）
- 给 PiMcpProbe.mcpTools() 增加直连分支：params 带 url（非空）时，不再走 PiMcpConfig.entryConfig(name, scope, projectPath)，改为直接把 url/exposure 传给 probe()。
- 这样会话级条目点「查看工具」能列出工具，且完全不读 mcp.json。
- 现有 name+scope 分支保持不变，向后兼容。

### 3. Web：类型 + 渲染（FR-016/020/021）
- web/src/manage.ts：McpServerInfo 增加可选字段 readonly?: boolean、url?: string、exposure?: string、sourceLabel?: string。Scope 类型不变（会话级是展示层概念，不写回 bridge）。
- web/src/components/manage/McpPanel.tsx：servers.map 里计算 const readonly = s.readonly === true；scopeLabel 用 s.sourceLabel（会话级为「本 IDE 会话」）。
  - 只读行：保留「测试连接」与「查看工具」两个按钮；去掉 toggle / login / logout / remove。
  - testRow 对只读行传 { name, url: s.url, exposure: s.exposure, session: true }；loadTools 对只读行传 { name, scope: "session", url: s.url, exposure: s.exposure }。
  - 只读行 state 显示：失败时展示 error 文案；connected 时照常显示工具数（由 tools 数组提供）。
- 空状态判断：showsEmptyState(loading, servers.length) 用合并后的 servers，会话级条目算一条，不会出现「有条目却显示空」。

### 4. 文案（en/zh）
- web/src/i18n/locales/zh.ts 与 en.ts 新增 manage.mcp.scopeSession=本 IDE 会话、manage.mcp.sessionHint=由本 IDE 会话提供，开关在 Settings → Tools → Pi Agent；只读操作不改配置。
- 给只读行加 title=sessionHint，让「为什么没有删除/禁用按钮」有解释。

### 5. changelog 碎片
- changelog.d/<时间戳>-jetbrains-mcp-readonly-panel.added.md：两行，中文在前英文在后。

## 测试
- Kotlin 单测：PiManage.mcpList 合并会话条目（启用追加/未启用不追加/marker 失败标注）；PiMcpProbe.mcpTools 直连分支。
- Web 单测：mcpPanelStates 增加只读行相关断言（可选，仓库无 jsdom 交互层时以纯函数断言为准）。
- 真机：IDEA 2026.2.3 启用 → 管理页显示 jetbrains-mcp-iu（本 IDE 会话、只读行、无删除/禁用/授权），测试连接与查看工具可用；取消启用 → 条目消失；WebStorm 隔离；mcp.json 全程不变。

## 风险与规避
- mcpList 的会话条目 state 来自 marker，可能是上一次会话的陈旧值：以 config 存在 + enabled 为准，marker 缺失时标注「状态未知」而非 connected。
- 直连 probe 需要 url；若 config 读不到 url（临时文件被清），面板显示失败态而非崩溃——沿用 PiProcessManager 每次启动前 syncSessionConfig 的重建范式。
- 前端 readonly 行绝不能调用 mcpSetEnabled/mcpRemove/mcpLogin/mcpLogout；代码评审重点检查。
