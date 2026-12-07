# spec: 插件实例懒加载（pi 就绪不阻塞首屏）

- 主题 slug：plugin-lazy-load
- 立项时刻：2026-12-07 12:45（本地时间，R4）
- 分支：feat/plugin-lazy-load（worktree .worktrees/plugin-lazy-load）
- 上游引用号：无（直投，R5/R7：本任务未开 issue/PR）

## 1. 用户价值

现在打开插件实例，要等 pi 进程起来、且前端把 pi 的模型表/命令表/当前会话全都拿到，
才看到完整界面。pi 冷启动几秒，这段时间工具窗口是一片 loading，用户觉得「插件很慢」。

目标：**插件实例先出来**（tabs / 输入框 / 状态栏骨架立即可用），pi 的状态与版本信息
晚一点再补上；真正的「等 pi」只发生在用户发消息或切换会话那一刻，而且那时 pi 多半已经
在后台热好了，用户感知不到等待。

## 2. 现状机制（调研结论，是取舍的依据）

- **pi 是否就绪由谁持有**：Kotlin `PiProcessManager` 每实例持有 `PiConnectionState`
  （NotStarted / Starting / Running / Exited）。经 `BridgeService.pushStateEvent` →
  bridge 事件 `pi-state` → web store `piStatus` / `piVersion` / `exitMessage`。
  真源是 Kotlin 状态机 + web `store.ts`（`types.ts` 持 `PiNotice` 等共享形状）。
- **启动时机**：Kotlin `client()` = `start()` 是**按需懒启动**——任何 pi RPC 进来才拉起
  进程。面板挂载（`PiAgentPanel.mountUi`）、首次 poll（`ensureWired`）都**不**启动 pi。
  所以「打开就等 pi」不是 Kotlin 主动启动造成的。
- **真正的阻塞点在前端**：`App` 用 `ready` 门控整个主界面（!ready → 只有 loading）。
  而 `store.init()` 把 `set({ ready: true })` 放在**最后**，前面 `await` 了一串
  **依赖 pi 进程**的 RPC：`get_state` / `get_available_models` /
  `get_available_thinking_levels` / `get_commands` / `get_session_stats` / `get_messages`。
  这些 RPC 一发出，Kotlin `client()` 就同步拉起 pi → `ready` 迟迟不翻 → 界面被 pi
  冷启动时间阻塞。
- **不依赖 pi 的启动读**：`env`、`config.getPrefs`、`approval.getPolicy`
  （分别走 `envInfo` / `PiUserPrefs` / 策略文件，不经 `client()`）。
  这些可以立刻完成，不碰 pi。

## 3. 方案取舍（分叉与选择）

存在两条路，本 spec 选 **A**：

- **A（选定）前端拆 init 时序**：把 `ready: true` 提到「pi 依赖读」之前。
  非依赖 pi 的读（env / prefs / policy / i18n）先完成并 `ready`，界面立即渲染；
  pi 依赖读（get_state/models/thinkingLevels/commands/stats/get_messages/queue）
  在 `ready` 之后继续跑，数据到了再补。pi 的启动由这些后台 RPC 触发（仍按需），
  状态/版本随 `pi-state: running` 事件晚点显示。发消息/切会话本来就会发 pi RPC，
  自然变成「此刻才等 pi」，无需新门控。
  - **为什么**：改动面最小、风险最低；完全复用既有 `piStatus` 作为「pi 未就绪」的
    明确状态；Kotlin 侧语义本就正确，不需要动。
- **B（否决）Kotlin 延迟/改造启动语义**：给 pi 启动加新的延迟阶段或新状态字段。
  - **为什么否决**：Kotlin 启动已经是懒的，问题不在它；新增状态机/字段要同时改
    Kotlin + web 且牵动 `pi-state` 协议，为解决一个前端时序问题引入双端协议变更，
    得不偿失。仓库规矩「跨端默认值/枚举/字段名/状态机同一次一起改」在此**不被触发**：
    本次不改任何共享枚举/字段/状态机，`piStatus` 四值与 `pi-state` 事件形状保持不变。

**关于「pi 未就绪」的状态**：`piStatus` 已经是一个明确状态（notStarted / starting /
running / exited），web 已据此在状态栏/状态面板渲染中性提示（`status-dot` 类、
「未启动 / 启动中」文案），**不是弹错误**。本次不需要新字段，只需保证界面不再用
`ready` 把它整个藏起来，并保证首屏渲染不等 pi。

## 4. 可验收行为（FR）

- **FR-1 快首屏**：打开插件实例，tabs / 输入框 / 状态栏骨架在 pi 起来之前就已渲染，
  不再出现「整片 loading 等 pi」。
- **FR-2 pi 状态晚点显示**：`piStatus` 从 notStarted → starting → running 依次呈现，
  状态栏圆点与状态面板运行态据此更新；版本号在 running 后出现。未就绪时是中性提示，
  不是错误弹窗。
- **FR-3 发消息/切会话才等 pi**：用户发消息或切换会话触发 pi RPC，此刻才等待 pi 就绪；
  pi 在后台已热好的情况下无感。
- **FR-4 数据最终一致**：pi 起来后，模型表 / 命令表 / 当前会话 / 统计照常补齐，
  与改动前一致（不丢、不静默为空）。
- **FR-5 不回归 setup 门**：pi 缺失时的首启引导（exclusive 模式）行为不变。

## 5. 验收方式

- vitest：断言 `init()` 在发出**第一个 pi RPC**之前就已把 `ready` 置真（先红后绿）。
- playwright（真点击）：新 spec，加载页面后**先**断言 tabs/输入框/状态栏可见（此时 pi
  未就绪），再等 pi-state running 后断言版本/运行态出现；并真实点击发送，断言消息走通。
- 真机（单列，不自动跑）：JCEF 里的实际首屏时序、与原生滚动的交互。
