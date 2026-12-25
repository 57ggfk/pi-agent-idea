# Feature Specification: 发送模式仅用于流式——立即发送（打断）/插话/追加，默认插话

**Feature Branch**: `57ggfk/feat-streaming-send-mode`
**Created**: 2026-12-26
**Status**: 已实现（2026-12-26；提交 `836281c`）

**GitHub Issue**: [#39](https://github.com/57ggfk/pi-agent-idea/issues/39)

**Input**: Issue #39 ——「发送模式仅用于流式：立即发送（打断）/插话/追加，默认插话」。

## 背景与问题

现行 `SendMode = "auto" | "steer" | "followUp"` 把「空闲时的直接发送」和「流式时的队列投递」
塞进同一个设置里：

- 空闲时三个选项全部退化为直接发送，`auto` 只是冗余选项；
- 流式时 `auto` 非法，UI 用 `useEffect` 临时把 `auto` 改成 `steer`，用户从未明确设置过默认值；
- 流式时三个模式全是「入队」，没有「打断当前运行并立即发新消息」的能力；
- 「立即发送」这个名字在空闲态是普通发送，语义含混。

## 关键设计取舍

1. **空闲发送与模式设置解耦**：空闲时发送固定走 `prompt`，既不读取也不依赖任何模式值，
   caret 禁用且提示「发送模式仅在代理运行时生效」。不引入空闲态的模式菜单。
2. **删除 `auto`，不把「立即发送」改名成 steer**：`SendMode = "immediate" | "steer" | "followUp"`。
   中文「立即发送」标签保留，但语义改为**打断当前运行并发送新消息**；`steer`（插话）成为新的默认值，
   `followUp`（追加）保持原语义。
3. **「立即发送」不是队列操作**：它走 `abort → 等 agent_settled（session idle）→ prompt`，
   不往 pi 队列里塞消息；原有队列按 abort 语义保留并暂停（`pauseReason = "aborted"`），
   不静默清空。
4. **模式记忆**：选择流式模式后持久化到 `PiUserPrefs`（与主题/语言同一套双端偏好通道），
   web 侧以 `localStorage` 兜底，默认 `steer`；空闲发送不受记忆值影响。
5. **fail-fast 与幂等**：abort 失败、等待 idle 超时、prompt 失败都在会话里显示明确错误，
   绝不队列化或重复发送；快速连点由请求序号 gate 串行化，只有最后一次点击生效。

## 用户场景与验收

### US1 — 空闲发送与模式设置无关（Priority: P1）

1. **Given** 代理空闲（未流式），**When** 输入并发送，**Then** 直接发 `prompt`，
   不读模式、不调 `abort`、不入队；
2. **Given** 空闲，**When** 查看发送按钮，**Then** caret 可见但禁用，
   提示「发送模式仅在代理运行时生效」；
3. **Given** 用户此前在流式时选过 `followUp` 或 `immediate`，**When** 回到空闲发送，
   **Then** 仍然是直接 `prompt`，不受记忆值影响。

### US2 — 流式模式选项与默认值（Priority: P1）

1. **Given** 代理正在流式，**When** 首次打开模式菜单，**Then** 只有三个选项：
   立即发送（打断当前运行并发送新消息）/ 插话 / 追加；**没有**旧 `auto` 选项；
2. **Given** 用户从未显式选择过模式，**When** 流式发送，**Then** 默认 `steer`（插话），
   不打断当前运行，消息标记为「插话（排队中）」；
3. **Given** 流式，**When** 选 `followUp` 并发送，**Then** 消息进入 followUp 队列，等运行结束后送出；
4. **Given** 流式，**When** 选「立即发送」并发送，**Then** 先 `abort`、等当前运行结束
   （`agent_settled` / `isStreaming === false`），再发新的 `prompt`；不把消息加入队列。

### US3 — 流式选择可记住（Priority: P1）

1. **Given** 用户在流式时选了 `followUp`（或 `immediate`），**When** 刷新 webview / 重启 IDE
   / 切换会话，**Then** 再次流式时仍保持该选择；
2. **Given** 用户从未选择，**When** 读取偏好，**Then** 返回 `steer`；
3. **Given** 偏好里存有已删除的旧值 `auto`，**When** 加载，**Then** 一次性迁移为默认 `steer`，
   不报错也不丢失其他偏好。

### US4 — 立即发送的时序、失败与队列保留（Priority: P1）

1. **Given** 流式且队列里有条目，**When** 选「立即发送」并发送，**Then**
   `abort` 后队列按现有 abort 语义暂停保留（`paused = true`, `pauseReason = "aborted"`），
   队列渲染显示「运行已中断，队列已暂停」，不清空、不自动重放；
2. **Given** `abort` RPC 失败，**When** 用户点「立即发送」，**Then** 显示明确错误，
   不发送 `prompt`、不把消息入队；
3. **Given** `abort` 成功但等待 idle 超时，**When** 超时，**Then** 显示明确错误，
   不发送 `prompt`、不把消息入队；
4. **Given** abort 后 `prompt` RPC 失败，**When** 失败，**Then** 显示发送失败错误
   （与空闲发送失败同口径），不重试、不队列化；
5. **Given** 快速连点「立即发送」两次，**When** 两次先后触发，**Then** 只有最新一次消息
   被发送，旧请求被取消，不出现重复 prompt 或重复 abort；
6. **Given** 在等待 idle 期间切换会话 / 重连 pi，**When** 会话代次变化，**Then** 旧的等待被取消，
   不把上一条消息发进新会话。

### US5 — 双端契约与 i18n（Priority: P2）

1. `SendMode` 在 `web/src/store/types.ts`（或唯一真源导出处）与 Kotlin 偏好读写/桥接字段一致；
2. 中英文文案同步：中文「立即发送」保留，英文用 `Send now (interrupt)` 或等价明确表述；
   提示文案说明「打断当前运行并发送新消息」；
3. caret 的 active 标签与菜单勾选项始终反映当前模式，菜单项在空闲时不渲染为可选状态。

## 范围外

- 不改造 pi 自身的 abort / queue RPC 协议；
- 不提供空闲态的模式选择（空闲固定直接发送）；
- 不自动清空或重放已暂停的队列（沿用 spec 005 的手动 resume/clear 机制）。
