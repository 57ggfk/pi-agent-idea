# Implementation Plan: JetBrains MCP 注册改为 IDE 会话级临时配置

**Spec**: [`spec.md`](./spec.md) · **Branch**: `feat/mcp-config-page` · **Created**: 2026-12-11 · **Revised**: 2026-12-11（方案 A → 方案 B）

## Technical Decision（调研已验证，2026-12-11）

### 废弃方案 A：`--agent-dir` 隔离

`pi --help` 确有 `--agent-dir <dir>`，但查证发现它把 **settings、auth、extensions、skills 全部**隔离到新目录
（`Config directory for settings, auth, and resources`）。用户明确拒绝两个缓解方案（复制 auth 进去 / 接受重新登录），
故废弃——它要么丢登录态，要么要求复制用户凭据，两者都不可接受。

### 采用方案 B：extension 运行时注册（pi 原生 API）

查 pi 1.7.0 类型定义 `dist/core/extensions/types.d.ts`：

```ts
registerMcpServer(name: string, config: McpServerConfig): void;
unregisterMcpServer(name: string): void;
getMcpServers(): RegisteredMcpServer[];
on(event: "mcp_servers_change", handler: ...): () => void;
```

`McpServerConfig = McpStdioServerConfig | McpHttpServerConfig`，HTTP 形态支持 `url` / `exposure` / `headers`（与 `/stream` 端点匹配）。

**做法**：写一个插件自带 extension（类似 `src/main/resources/pi-env/pi-env.js`），
通过现有 `PiStartArgs` 的 `--extension <path>` 注入（该机制已用于 pi-env，**无需改启动逻辑**）。
extension 在加载时调 `pi.registerMcpServer("jetbrains-mcp-<ideCode>", { url, exposure })`。

**为什么不写任何配置文件**：
- 不碰全局 `~/.pi/agent/mcp.json` → 不污染其他 IDE / 终端 pi；
- 不写项目 `.pi/mcp.json` → 无需 project trust，未信任项目也能注册；
- 注册只存在于该 pi 进程的内存里 → **pi 会话结束自然失效**，无需清理钩子；
- IDE 之间天然隔离：每个 IDE 启动 pi 时只注入自己那份 endpoint。

**endpoint/参数怎么传给 extension**：沿用 `PI_IDE_ENV_SNAPSHOT` 模式，IDE 启动时写一份小 JSON
（临时目录，如 `<temp>/pi-jetbrains-mcp-<ideCode>.json`，含 url/exposure/serverName），
通过环境变量 `PI_JETBRAINS_MCP_CONFIG=<path>` 告诉 extension；extension 读取后注册。
文件随系统临时目录清理，不含凭据，不写用户配置目录。

## Files to touch

| 文件 | 改动 |
| --- | --- |
| `src/main/resources/pi-jetbrains-mcp/pi-jetbrains-mcp.js`（新） | 扩展：读 `PI_JETBRAINS_MCP_CONFIG`，调 `registerMcpServer`；`session_shutdown` 时 `unregisterMcpServer`（兜底） |
| `src/main/kotlin/dev/pi/agent/manage/JetBrainsMcpServer.kt` | `serverName(ideCode)`；`registeredEntry` 改读会话状态（或内存标记）；保留 endpoint 探测 |
| `src/main/kotlin/dev/pi/agent/settings/PiAgentSettingsJetBrainsMcp.kt` | 注册改为写临时 config 文件 + 标记本会话已注册；状态比对基于会话值；服务名带 IDE code；端口 String 传参无千分位 |
| `src/main/kotlin/dev/pi/agent/settings/PiAgentSettingsConfigurable.kt` | 取当前 project 传给区块（用于 endpoint 探测与 IDE code） |
| `src/main/kotlin/dev/pi/agent/process/PiStartArgs` / `PiProcessManager` | 追加 `--extension <pi-jetbrains-mcp.js>` 与 `PI_JETBRAINS_MCP_CONFIG` 环境变量（复用 pi-env 注入点） |
| `src/main/kotlin/dev/pi/agent/manage/PiMcpConfig.kt` | 一次性清理全局 `jetbrains-mcp` 旧条目（备份 + JSON 校验） |
| `src/main/resources/messages/PiAgentBundle*.properties` | 会话级/服务名/迁移提示文案（en + zh） |
| `src/test/kotlin/` | 服务名、会话状态比对、全局清理、无千分位测试 |
| `changelog.d/` | 一条 changed 碎片 |

## Risks / Mitigations

- **旧版 pi**：`registerMcpServer` 自 pi 0.99.0（2026-09-29）起存在；更早版本（尤其已废弃的
  `@mariozechner/pi-coding-agent` ≤ 0.73.1）没有。extension 用运行时特征检测降级（见 T002 / FR-009），
  不静默失败、不退回写全局。
- **extension 加载顺序**：`registerMcpServer` 在 extensions 绑定阶段调用，pi 在 `session_start` 用
  `getMcpServers()` 读取 —— 查证类型定义已确认这条路径，实现后真机验证 `mcp list`。
- **session_shutdown 兜底注销**：进程退出本就清空内存注册，兜底 `unregisterMcpServer` 仅防 reload 残留。
- **全局旧条目清理**涉及用户文件：遵循 constitution IV（备份 + 校验 + 错误原样呈现）。

## Validation

1. Kotlin 单测：服务名、会话状态比对、全局清理、无千分位 —— 全绿。
2. 真机（本机 IDEA 2026.2.3 / WebStorm 2026.2.1，各自独立空项目）：
   - IDEA 注册 → 该 IDE pi 会话 `mcp list` 见 `jetbrains-mcp-iu`；
   - WebStorm 同项目 pi 会话看不到该条目；
   - 全局 `~/.pi/agent/mcp.json` 无 `jetbrains-mcp*`；
   - pi 会话结束后新会话看不到注册。
