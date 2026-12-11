# Tasks: JetBrains MCP 会话级临时注册（extension 方案）

**Spec**: [`spec.md`](./spec.md) · **Plan**: [`plan.md`](./plan.md) · **Branch**: `feat/mcp-config-page`

## Phase 1: 可行性验证（先做）

- [ ] T001 用最小 extension 验证 `pi.registerMcpServer({url, exposure})` 在 pi ≥ 0.99.0 真机能连上 `/stream`（0.99.0 release notes 证实 API 存在）；确认 `mcp list` 可见、会话结束失效；并实测 pi < 0.99.0（如旧 `@mariozechner/pi-coding-agent`）下特征检测正确跳过注册。

## Phase 2: extension 与会话状态（P1）

- [ ] T002 新建 `pi-jetbrains-mcp.js`：读 `PI_JETBRAINS_MCP_CONFIG`，调 `registerMcpServer`；`session_shutdown` 兜底注销。
- [ ] T003 `JetBrainsMcpServer` + `PiAgentSettingsJetBrainsMcp`：会话级注册状态、服务名 `jetbrains-mcp-<ideCode>`、临时 config 文件写入、参数变更覆盖、端口 String 无千分位。
- [ ] T004 `Configurable`：取当前 project 传给区块。
- [ ] T005 `PiStartArgs` / `PiProcessManager`：注入 `--extension` 与 `PI_JETBRAINS_MCP_CONFIG`（复用 pi-env 机制）。

## Phase 3: 迁移与文案（P1）

- [ ] T006 `PiMcpConfig`：一次性清理全局 `jetbrains-mcp` 旧条目（备份 + JSON 校验 + 错误呈现）。
- [ ] T007 bundle en/zh 文案；changelog 碎片。

## Phase 4: 测试与真机

- [ ] T008 Kotlin 单测：服务名、会话状态比对、全局清理、无千分位。
- [ ] T009 真机：IDEA / WebStorm 跨 IDE 隔离、全局无残留、会话结束失效。

## Dependencies

T001 阻断 Phase 2；T002~T005 串行；T006~T007 可并行；T008~T009 最后。
