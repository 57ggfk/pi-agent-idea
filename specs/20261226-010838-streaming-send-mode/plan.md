# Technical Plan: 发送模式仅用于流式

**Feature**: [`spec.md`](./spec.md) · **GitHub Issue**: [#39](https://github.com/57ggfk/pi-agent-idea/issues/39)

## 0. 真源与双端契约

- `web/src/store/store.ts`: `export type SendMode = "immediate" | "steer" | "followUp"`；
  `DEFAULT_SEND_MODE = "steer"`，`isSendMode` 校验枚举；
- `src/main/kotlin/dev/pi/agent/process/PiUserPrefs.kt`: `KEY_SEND_MODE = "dev.pi.agent.sendMode"`，
  `sendMode(): String?` 只接受 `immediate|steer|followUp`；旧 `auto` 读作 null（→ 默认 steer）；
  `setSendMode(value: String)`；
- `BridgeService.getPrefs / setPrefs` 增加 `sendMode` 字段（与 `autoRetry`/`theme`/`language` 同一通道）；
- `web/src/bridge/mock.ts` 的 mock 偏好镜像同步支持 `sendMode`（localStorage 兜底键 `pi-agent.send-mode`）；
- `web/src/store/types.ts` 中的 `QueueMode` 仍为 `"steer" | "followUp"`（pi 的线协议），
  `immediate` 不是队列模式，**不进** `queue.enqueue`。

## 1. 发送状态机

`store.sendImages(text, images, mode)`：

1. `piStatus === "exited"` → 错误提示，返回（现有逻辑不变）。
2. 读 `isStreaming`：
   - **空闲**：无论 `mode` 为何（包括遗留调用方传 `auto`），走 `sendPromptDirect`，
     不读偏好、不调 abort、不入队。
   - **流式 + `steer` / `followUp`**：现有 `queue.enqueue` 路径，steer 另插 ephemeral 轨迹。
   - **流式 + `immediate`**：走 `sendImmediate`，状态机：
     - `requestSeq = ++immediateSeq`（每次新的立即发送自增，旧请求以地址/代次比较后作废）；
     - `await abort()`；失败 → 显示 `t("error.sendImmediate.abortFailed")` 并返回，不发 prompt；
     - 等 `agent_settled`（`isStreaming === false`），每 50ms 轮询并带 `IMMEDIATE_IDLE_TIMEOUT_MS = 15_000` 超时；
       在等待期间每次检查 `requestSeq !== immediateSeq` 或 `sessionEpoch !== immediateEpoch` → 静默退出；
       超时 → 显示 `t("error.sendImmediate.timeout")` 并返回；
     - 再次检查 seq / epoch；发 `prompt`（复用 `sendPromptDirect` 的乐观 user item + 错误呈现），
       任何错误都只呈现错误，不重试、不入队。
3. `sessionEpoch` 在 `init` / `switchSession` / `newSession` / `reconnect` 时自增，
   保证等待中的 `immediate` 不会把旧消息发进新会话。
4. 快速连点：`++immediateSeq` 使前一次等待在 `abort` 后或等待循环中被取消；
   每次 `immediate` 只触发一次 `abort`，最新一次负责发 `prompt`。

## 2. 队列与 abort 语义

- Kotlin `PiMessageQueue.onAborted()` 与 mock 的 `pauseQueueOnAbort()` 已经是
  `pauseReason = "aborted"` + 保留条目；`abort` RPC 本身不携带新消息，
  因此「立即发送」不会破坏队列镜像。
- 等待 idle 时若 `agent_settled` 已带 `aborted: true`，store 的 `refreshQueue()` 会得到
  `paused: true, pauseReason: "aborted"`；前端 QueueBar 显示既有提示，不静默清空。
- `prompt` 在新 run 启动后会重新触发 `agent_start`，不影响已暂停的队列；用户按既有
  `queue.resume` / `queue.clear` 自行处置。

## 3. UI 与偏好

- `Composer` 从 store 读 `sendMode` 与 `setSendMode`（不再本地 `useState<SendMode>("auto")`），
  删除 `SendButton` 中 `isStreaming && mode === "auto" → setMode("steer")` 的副作用；
- `SendButton` 菜单固定三项 `immediate / steer / followUp`，`disabled={!isStreaming}`；
  空闲时 caret 禁用并提示 `send.queueModeHint`；active 标签取当前 `mode`；
  `data-testid="send-mode-immediate"` 替代 `send-mode-auto`；
- `setSendMode(m)`：写 store + `config.setPrefs({ sendMode: m })` + localStorage 兜底；
  只在流式菜单选择时调用，空闲发送完全不触碰它。
- `init()` 的 `config.getPrefs` 分支读取 `sendMode`（`isSendMode` 校验；旧 `auto` 或缺失 → `steer`）
  并同步 store；localStorage 兜底仅在 IDE 偏好缺失时生效。

## 4. i18n

- 中文 `zh.ts`：`send.mode.immediate = "立即发送"`、
  `send.mode.immediateHint = "打断当前运行并发送新消息"`、
  `send.queueMode = "发送模式"`、`send.queueModeHint = "发送模式仅在代理运行时生效"`；
  `send.mode.steerHint` 改为「插话进当前运行（不打断）」；
- 英文 `en.ts`：`send.mode.immediate = "Send now"`、
  `send.mode.immediateHint = "Interrupt the current run and send a new message"`、
  `send.queueMode = "Send mode"`、`send.queueModeHint = "Send mode applies only while the agent is running"`；
  `send.mode.steerHint = "Steer into the current run without interrupting"`；
- 新增错误文案 `error.sendImmediate.abortFailed` / `error.sendImmediate.timeout`（中英成对）。

## 5. 测试策略（红 → 绿）

- **Vitest 单测**（`web/src/store/store.sendMode.test.ts`）：空闲发送与模式无关、
  默认 steer、记忆持久化与旧 `auto` 迁移、immediate 的 abort→idle→prompt 顺序、
  abort 失败 / 空闲超时 / prompt 失败、快速连点、会话切换取消、队列保留。
- **SendButton 组件/菜单断言**（通过 Playwright E2E）：
  - 更新 `web/e2e/chat.spec.ts` 中旧 `send-mode-auto` 断言；
  - 新增 `web/e2e/streaming-send-mode.spec.ts`：三选项、默认 steer、immediate 打断后发送、
    菜单记忆跨刷新、队列保留 `pauseReason=aborted`。
- **Kotlin 单测**：若 Gradle 环境可运行，补 `PiUserPrefs` 对 `auto` 迁移与非法值拒绝的测试。

## 6. 风险

- 真实 pi 的 `abort` 响应与 `agent_settled` 的顺序可能跨实例/重连交错；用 `sessionEpoch` +
  超时兜底而不是无限等待。
- `prompt` 在 pi 仍未完全 idle 时可能返回 `agent is streaming`；该错误原样呈现，不静默重试。
