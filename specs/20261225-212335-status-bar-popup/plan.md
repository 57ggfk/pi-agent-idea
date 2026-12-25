# Implementation Plan: IDE 原生状态栏 Pi 图标改为 MCP 风格状态弹层

**Spec**: [spec.md](spec.md) · **Branch**: `57ggfk/feat-status-bar-popup` · **Created**: 2026-12-25

## 现状调研

- `PiStatusWidget` 目前是 `StatusBarWidget.TextPresentation`，只监听实例 1 的状态，点击直接 `ToolWindowManager.getToolWindow("Pi Agent")?.activate(null)`。
- `PiProcessManager` 按实例保存 `PiConnectionState`（NotStarted / Starting / Running / Exited），但只有 per-instance 状态监听器，没有项目级任意实例变化通知。
- 多实例由 `PiAgentToolWindowFactory` 的 `PiAgentPanel.id` 标识，最近选中的 Pi 实例记录在 `lastSelectedPiInstanceId(project)`。
- `PiUserPrefs` 只持久化 `autoRetry`；`autoCompaction` 与 `model` 来自 pi RPC `get_state`，工具批准模式来自 bundled extension 的 `PiApprovalSupport.policy()`。
- 前端 `web/src/store/store.ts` 已持有 `model`、`autoCompaction`、`autoRetry`、`approvalMode`，但没有把它们同步给 Kotlin。
- 2023.3.1 平台 jar 已核实：`JBPopupFactory.createComponentPopupBuilder`、`ComponentPopupBuilder` 的取消/焦点/定位方法、`PopupState`、`JBPopup.setLocation/setSize`、`ShowSettingsUtil.showSettingsDialog(Project, Class)`、`IconLabelButton`、`AllIcons.General.Gear` 均存在。

## 技术方案

### 1. Kotlin ↔ web 状态快照契约

新增桥接请求 `status.publish`（HTTP 请求自身已带 `instance=N`，因此按当前实例落桶）：

```json
{
  "model": { "id": "…", "name": "…", "provider": "…" },
  "autoCompaction": true,
  "autoRetry": false,
  "approvalMode": "ask"
}
```

约束：
- `model` 可为 `null`；`name` 可缺省；`autoCompaction` / `autoRetry` 可为 `null`；`approvalMode` 只接受 `"ask"` / `"yolo"` 或 `null`。
- Kotlin `PiStatusSnapshotCodec` 只读取白名单字段；未知字段、错误类型、凭据样式字段一律丢弃，不保留原始 JSON。
- `BridgeService.dispatch` 处理 `"status.publish"`，写入项目级 `PiStatusSync` 并按实例通知监听者；不记录参数内容。
- `PiStatusSync` 内部 `PiStatusSnapshotStore` 以 `instanceId -> PiWebStatusSnapshot` 保存；`closeInstance` 时清理；连接状态变化时清空模型/自动压缩等瞬态字段。
- Web 侧 `buildStatusSnapshot(state)` 是唯一构造入口；`store` 订阅相关字段变化并去重后发送 `status.publish`，`init()` 完成后也会发布一次。快照不含任何凭据字段。

### 2. 数据来源矩阵

| 展示项 | 主来源 | 回退 | 说明 |
|---|---|---|---|
| 运行状态 | `PiProcessManager.stateOf(active)` | — | 四态一一映射 |
| 版本 | Running / Starting 的 `PiInstallation.version` | `PiDiskVersionWatcher` 最近缓存 | 不在 EDT 主动探测磁盘 |
| 当前实例 / 总数 | 当前选中 Pi Content（或最近选中） | 首个 live 实例 / `1 / 1` | 监听 Content 选择与实例集合 |
| 当前模型 | web `status.publish.model` | 无（显示 `—`） | 仅 Running 且模型可得 |
| 自动压缩 | web `status.publish.autoCompaction` | 无（显示 `—`） | 仅 Running；不假设默认开启 |
| 自动重试 | web `status.publish.autoRetry` | `PiUserPrefs.autoRetry()` | 未知仍显示 `—` |
| 工具批准模式 | `PiApprovalSupport.policy()` | web `status.publish.approvalMode` | policy 文件是 bundled extension 的真源；`yolo` → 自动批准，`ask` → 询问 |

### 3. 纯逻辑与 Swing 弹层

- `PiStatusSnapshot.kt`：`PiRunState`、`PiApprovalStatus`、`PiModelStatus`、`PiWebStatusSnapshot`、`PiStatusSnapshot`、白名单 codec、resolver、store、popup view presenter。
- `PiStatusPopup.kt`：plain Swing `PiStatusPopupPanel`（`JBLabel` / `JPanel` / `IconLabelButton` / `JButton`），只读行 + 右上角齿轮 + 底部「打开 Pi Agent」；不出现主题、语言或开关控件。
- `PiPopupPlacement`：纯函数计算弹层位置与尺寸，取 IDE 窗口与屏幕边界的交集，优先在 anchor 上方右对齐，必要时放到下方或夹紧；弹层宽度/高度不超过可用区域。
- `PiStatusWidget`：保留 `TextPresentation` 文本与 tooltip；点击通过 `PopupState<JBPopup>` 打开/切换弹层；配置 `cancelOnClickOutside`、`cancelKeyEnabled`、`cancelOnOtherWindowOpen`、`focusable`、`requestFocus`、`locateWithinScreenBounds`；`beforeShown` 应用 placement；监听进程状态、实例集合、web 快照、磁盘版本与 Content 选择，统一调用 `updateWidget`。
- `PiStatusActions`：纯目标常量 `PiAgentSettingsConfigurable::class.java` 与 `"Pi Agent"`；`PiStatusActionController` 注入回调以便单测；生产路径分别调用 `ShowSettingsUtil.showSettingsDialog(project, PiAgentSettingsConfigurable::class.java)` 与 `ToolWindowManager.getToolWindow("Pi Agent")?.activate(null)`。

### 4. 实时刷新链路

`PiProcessManager` 新增项目级状态监听与实例集合监听；`BridgeService` 在 `wirePiEvents` 的状态监听中同步清理 `PiStatusSync` 瞬态；`PiStatusWidget` 汇总监听后刷新状态栏与已打开弹层。web 侧在 `piStatus`、`model`、`autoCompaction`、`autoRetry`、`approvalMode` 或 `ready` 变化时发布新快照。

### 5. 兼容与安全

- 仅使用 2023.3.1 存在的公开 API；不引入 Compose/Jewel。
- 不在日志中打印 `status.publish` 参数；`PiStatusSnapshotCodec` 丢弃未知字段。
- 不改 `OptionsPopover` 的主题/语言逻辑，不触碰 #37/#40。

## 测试策略

1. **先红**：
   - Kotlin：`PiStatusSnapshotTest`、`PiStatusSnapshotStoreTest`、`PiPopupPlacementTest`、`PiStatusActionsTest`。
   - Web：`statusSnapshot.test.ts`、`statusPublish.test.ts`（`store.test.ts` 已有大量精确调用序列断言，单独拆出发布契约用例避免污染）。
2. **后绿**：实现上述逻辑并运行针对性 Kotlin 测试、web vitest/typecheck。
3. **构建**：`./gradlew.bat build`（含 web build、Kotlin 测试与 node extension tests）。
4. **真机待验**：按 `tasks.md` 的真机清单在 disposable 项目 `C:/Users/Administrator/IdeaProjects/untitled` 上验收 Swing 弹层与 JCEF 联动；未执行前不宣称真机通过。

## 风险与规避

- `JBPopup` 的尺寸/位置在 `beforeShown` 中设置：按 MCP widget 的既有模式实现，并用纯 placement 函数覆盖边界；真机确认不同 DPI/窄窗口。
- 多实例选择：同时监听 `ContentManagerListener` 与 `lastSelectedPiInstanceId`，避免浏览器标签导致回退到实例 1。
- 非 Running 时旧模型残留：resolver 与 store 双层清空瞬态字段，避免展示上一连接的状态。
- Web 页面关闭或尚未加载：审批模式与自动重试仍有 Kotlin 侧回退；模型/自动压缩如实显示未知。
