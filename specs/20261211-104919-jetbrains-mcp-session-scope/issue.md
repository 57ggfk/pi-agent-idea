# Issue #31（已发 GitHub）

**URL**: https://github.com/57ggfk/pi-agent-idea/issues/31

**Title**: JetBrains MCP 注册作用域隔离：从全局改为 IDE 会话级临时配置

**Labels**: `mcp` `settings` `enhancement`

## Problem

用户在 IDEA 注册一次、WebStorm 注册一次，两条 MCP server 都写进全局 `~/.pi/agent/mcp.json`，
导致所有 IDE 的所有 pi agent 会话都能看到这两条。用户要求「只在运行时有效、只在当前项目的
当前打开的 IDE 有效，不影响其他 IDE」。

## User decisions（2026-12-11 拍板）

1. 注册作用域：仅当前 IDE 运行期（进程级临时配置）
2. 服务名与旧条目：按 IDE 区分服务名 + 清理全局旧条目
3. 生命周期：pi 会话结束即失效
4. 未信任项目：自动走进程级临时配置

## Solution（已调研验证 2026-12-11）

pi 1.7.0 的 extension API 原生提供 `registerMcpServer(name, config)` / `unregisterMcpServer` /
`getMcpServers()`（`dist/core/extensions/types.d.ts:1441-1445`）。插件自带一个 JS extension，
经现有 `pi --extension <path>` 机制注入（与 `pi-env.js` 同一路径），加载时注册
`jetbrains-mcp-<ideCode>`，endpoint 通过临时 JSON + `PI_JETBRAINS_MCP_CONFIG` 环境变量传入。

- 不写全局 `~/.pi/agent/mcp.json`，也不写项目 `.pi/mcp.json` → 不污染其他 IDE / 终端 pi，
  不受 project trust 门禁限制；
- 注册只存在于 pi 进程内存 → pi 会话结束自然失效，无需清理钩子；
- 各 IDE 只注入自己那份 endpoint → 天然隔离，服务名带 IDE code 不重名。

已废弃 `--agent-dir` 方案：它把 settings/auth/extensions 一起隔离，用户明确拒绝
「复制 auth 进去」与「接受重新登录」两种缓解。

迁移时一次性清理旧全局 `jetbrains-mcp` 条目（备份 + JSON 校验）。

## Acceptance Criteria

- [ ] IDEA 注册只在该 IDE 的 pi 会话可见；WebStorm 看不到
- [ ] 全局 `~/.pi/agent/mcp.json` 无 `jetbrains-mcp*` 残留
- [ ] 两个 IDE 服务名不同（如 `jetbrains-mcp-iu` / `jetbrains-mcp-ws`）
- [ ] pi 会话结束后注册失效
- [ ] 参数变更按钮恢复可用并覆盖旧注册（延续已定事项）
- [ ] Kotlin 单测 + 真机（2026.2.3 / 2026.2.1）通过

## Links

- spec / plan / tasks: `specs/20261211-104919-jetbrains-mcp-session-scope/`
- 分支: `feat/mcp-config-page`（MCP 长期任务，不合 release/0.5.12、不合 main）
