# Tasks: JetBrains MCP 会话级临时注册（extension 方案）

**Spec**: [`spec.md`](./spec.md) · **Plan**: [`plan.md`](./plan.md) · **Branch**: `feat/mcp-config-page`

## Phase 1: 可行性验证（先做）

- [x] T001 用最小 extension 验证 `pi.registerMcpServer({url, exposure})` 在 pi ≥ 0.99.0 真机能连上 `/stream`（0.99.0 release notes 证实 API 存在）；确认 `mcp list` 可见、会话结束失效；并实测 pi < 0.99.0（如旧 `@mariozechner/pi-coding-agent`）下特征检测正确跳过注册。

## Phase 2: extension 与会话状态（P1）

- [x] T002 新建 `pi-jetbrains-mcp.js`：读 `PI_JETBRAINS_MCP_CONFIG`，调 `registerMcpServer`；`session_shutdown` 兜底注销。
- [x] T003 `JetBrainsMcpServer` + `PiAgentSettingsJetBrainsMcp`：会话级注册状态、服务名 `jetbrains-mcp-<ideCode>`、临时 config 文件写入、参数变更覆盖、端口 String 无千分位。
- [x] T004 `Configurable`：取当前 project 传给区块。
- [x] T005 `PiStartArgs` / `PiProcessManager`：注入 `--extension` 与 `PI_JETBRAINS_MCP_CONFIG`（复用 pi-env 机制）。

## Phase 3: 迁移与文案（P1）

- [x] T006 `PiMcpConfig`：一次性清理全局 `jetbrains-mcp` 旧条目（备份 + JSON 校验 + 错误呈现）。
- [x] T007 bundle en/zh 文案；changelog 碎片。

## Phase 4: 测试与真机

- [x] T008 Kotlin 单测：服务名、会话状态比对、全局清理、无千分位。
- [x] T009 真机：IDEA / WebStorm 跨 IDE 隔离、全局无残留、会话结束失效。

## Phase 5: 第二轮——端口全自动 + 启用开关（FR-010 ~ FR-014）

- [x] T010 `JetBrainsMcpServer.currentIdeEndpoint()`：按 `ProcessHandle.current().pid()` 只读本 IDE 的 discovery 记录（`properties.mcpServerUrl`）+ 本 IDE 的 `options/mcpServer.xml`；不再看别的 IDE。
- [x] T011 `PiAgentSettingsJetBrainsMcp`：端口字段改只读自动检测，删除手填端口与 `portEdited` latch；`resolveEndpoint(detected)` 收敛为单参。
- [x] T012 `PiAgentSettings`：新增 `jetbrainsMcpEnabled/Name/Exposure` 持久化（PropertiesComponent）。
- [x] T013 「注册」按钮改「启用」复选框：勾选 = 本 IDE 的 pi 会话带上该 MCP；取消 = 移除会话配置；变更后立刻重启本 IDE 的 pi 会话（FR-012）。
- [x] T014 `syncSessionConfig()`：每次 pi 启动前重建会话配置（临时目录会被清理，不依赖文件还在）。
- [x] T015 单测：仅本 IDE 的 discovery 生效、无 MCP server 时无 endpoint、会话配置写入与清除、注册状态与端点/暴露方式比对。
- [x] T016 真机自测：IDEA 2026.2.3（端口 64342）与 WebStorm 2026.2.1（端口 64542）各自自动认出自己的端口，服务名 `jetbrains-mcp-iu` / `jetbrains-mcp-ws` 互不干扰；勾选→注册 ok、取消→配置清除；pi 会话内出现 20 个 `mcp__jetbrains_mcp_iu__*` 工具并实际调用；全局 `~/.pi/agent/mcp.json` 始终为空。

## Dependencies

T001 阻断 Phase 2；T002~T005 串行；T006~T007 可并行；T008~T009 最后。
