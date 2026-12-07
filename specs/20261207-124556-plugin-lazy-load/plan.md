# plan: 插件实例懒加载

## 0. 结论先行

选 spec §3 的 **A 前端拆 init 时序**。Kotlin 不改（启动已按需，状态机/`pi-state` 协议
不变，双端契约未被触发）。

## D1. store.init() 拆时序（web/src/store/store.ts）

现 `init()` 顺序：wiring → detectSetup → env → `await Promise.all([get_state, models,
thinkingLevels, policy, prefs, refreshCommands, refreshStats])` → i18n → get_messages
replay → refreshQueue → setAutoRetry → `set({ready:true})`。

改为：

1. wiring（`bridge.onEvent`）→ `detectSetup`（void）→ `env` request（非 pi）——不动。
2. **先跑非 pi 读**：把 `approval.getPolicy`、`config.getPrefs` 两个**非 pi** 的
   `loadSource` 单独成一个 `await Promise.all`（它们只读策略文件 / PiUserPrefs，
   不经 `client()`，不会拉起 pi），随后照旧 `initI18n` 解析语言（FR-017：首屏前定语言）。
3. **`set({ ready: true })` 提到这里**——此刻界面立即渲染，早于任何 pi RPC。
4. **之后**再 `await` pi 依赖读：`get_state` / models / thinkingLevels / commands /
   stats 的 `Promise.all`，然后 get_messages replay、refreshQueue、setAutoRetry。
   init() 仍 `await` 它们，故 `await init()` 返回时数据齐全（保持既有测试语义）；
   但 `ready` 已先翻真，渲染不被 pi 冷启动阻塞。

要点：
- 非依赖 pi 的读（policy/prefs）必须在 `ready` 前完成，因为 theme/language 影响首屏。
- pi 依赖读放在 `ready` 后，触发 Kotlin `client()` 按需启动 pi；pi 起来后 `pi-state:
  running` 事件把 `piStatus/piVersion` 补上（D1 之外既有逻辑，already 存在）。
- 不引入兜底超时（仓库规矩）：pi RPC 自带 `DEFAULT_TIMEOUT_MS`，就绪判定靠
  `pi-state` 事件，不靠定时器猜。

## D2. 「pi 未就绪」呈现（复用 piStatus，不加字段）

- 状态栏 / 状态面板已按 `piStatus` 渲染中性态（notStarted/starting → 「未启动/启动中」，
  running 后显示版本）。确认这些态在首屏可见且非错误样式；不新增字段、不改枚举。
- 不用 `overflow/超时` 掩盖：未就绪是正常中间态，界面据 `piStatus` 提示即可。

## D3. 发消息/切会话等待 pi（复用按需启动）

- `sendImages` / `runNewSession` / `switchSession` 本就发 pi RPC（prompt / new_session /
  switch_session），`client()` 按需启动并在 RPC 内等待响应——这已是「此刻才等 pi」。
- pi 已后台热好（D1 的 `ready` 后 pi 依赖读触发启动）→ 用户发消息时多半已 running，
  无感。不改这些函数的门控逻辑，避免动公共路径。

## D4. 测试

- **vitest 先红后绿**：在 store.test.ts 记录桥（`h.state.rpc`）上，令 `get_state`
  处理器在**被调用那一刻**快照 `usePiStore.getState().ready`。改前 get_state 早于
  ready → 快照 false（红）；改后 ready 先翻 → 快照 true（绿）。
- **playwright 真点击**：新 e2e `web/e2e/lazy-load.spec.ts`：
  1. 打开页面（mock 桥，默认不报 pi-state → piStatus 停在 notStarted）；
  2. 立刻断言 tabs / 输入框 / 状态栏 **可见**（FR-1：pi 未就绪也出界面）；
  3. 真实点击发送一条消息，断言乐观 user 项出现（FR-3：此刻才等 pi，走通不报错）。
  另用 `?pistate=1` 变体断言 running 后版本/运行态出现（FR-2）。
  （仅跑本文件，不跑全量 playwright。）

## D5. changelog

一条 `changelog.d/20261207-124556-plugin-lazy-load.changed.md`，两行：中文在前、英文在后。

## 风险

- 首屏与 pi 数据之间有一段「模型表/命令表为空」的窗口；既有代码已有 `refreshMeta` 在
  running 后补齐空源，风险可控。若某 e2e 依赖「init 后立刻有模型」，因 init 仍 await
  pi 读，语义不变。
- 不动 styles.css 公共容器（同批任务约定）：本次无样式新增，仅复用既有状态类。
