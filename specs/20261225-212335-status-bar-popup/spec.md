# Feature Specification: IDE 原生状态栏 Pi 图标改为 MCP 风格状态弹层

**Feature Branch**: `57ggfk/feat-status-bar-popup`
**Created**: 2026-12-25
**Status**: In Progress
**GitHub Issue**: `#36`（上游 `57ggfk/pi-agent-idea`）

**Input**: Issue #36 —— 保持 IDE 原生底部状态栏 Pi widget，把点击行为从「直接打开工具窗」改为 MCP 风格的只读状态弹层。

## User Scenarios & Testing

### User Story 1 - 在状态栏查看当前 Pi 状态 (Priority: P1)

用户在 IDE 底部状态栏看到原生 Pi widget（文本、图标与现有形态不变）。点击后打开只读状态弹层，能看到当前运行状态、版本与实例、当前模型以及自动压缩、自动重试、工具批准模式。

**Why this priority**: 状态栏是用户无需打开工具窗就能确认 Pi 是否在运行、当前连接了什么模型、关键开关处于什么状态的最短路径。

**Independent Test**: 打开弹层即可读出状态；切换实例、启动/退出 Pi、切换模型或选项后，状态栏文本与弹层内容随之刷新。

**Acceptance Scenarios**:
1. Given Pi 处于 Running，When 点击状态栏 widget，Then 弹层显示 Running、版本、`当前实例 / 实例总数`、当前模型与三项关键选项。
2. Given Pi 处于 Starting / Exited / NotStarted，When 打开弹层，Then 状态分别映射为 Starting / Exited / NotStarted；不可得的模型和自动压缩显示未知占位，不沿用旧连接的值。
3. Given 有多个 Pi 实例，When 切换工具窗标签，Then 状态栏与弹层跟随当前选中实例，实例总数反映实际实例数。
4. Given 弹层已打开，When 状态或选项变化，Then 弹层内容与状态栏文本实时刷新。

### User Story 2 - 弹层关闭与边界行为符合 IDE 原生弹层 (Priority: P1)

弹层是轻量只读浮层：按 ESC、点击外部或打开其他窗口时关闭；在窄 IDE 窗口、屏幕边缘或底部状态栏附近打开时不溢出 IDE 窗口与屏幕边界。

**Why this priority**: 弹层若无法关闭或越出 IDE，会遮挡编辑区甚至不可操作。

**Independent Test**: 在宽/窄窗口、右下角、顶部边缘分别打开弹层，检查关闭方式与四边边界。

**Acceptance Scenarios**:
1. Given 弹层打开，When 按 ESC 或点击弹层外部，Then 弹层关闭且不触发其他动作。
2. Given IDE 窗口较窄或状态栏 widget 靠近屏幕右下角，When 打开弹层，Then 弹层被夹在 IDE 窗口与屏幕的可见区域内，优先出现在 widget 上方。
3. Given 弹层因外部点击刚关闭，When 立刻再次点击 widget，Then 不会因同一次点击事件被立即重新打开。

### User Story 3 - 从弹层直达设置与工具窗 (Priority: P2)

弹层右上角齿轮打开 IDE 的 `Settings → Tools → Pi Agent`（不是插件管理页的 Settings tab）；底部「打开 Pi Agent」按钮激活 Pi Agent 工具窗。

**Why this priority**: 状态弹层是只读检查入口，需要把用户带到真正可修改配置的位置。

**Independent Test**: 点击齿轮后 IDE 设置打开到 Pi Agent 配置页；点击「打开 Pi Agent」后工具窗被激活。

**Acceptance Scenarios**:
1. Given 弹层打开，When 点击右上角齿轮，Then 弹层关闭并打开 `PiAgentSettingsConfigurable`，parent 为 `tools`。
2. Given 弹层打开，When 点击「打开 Pi Agent」，Then 弹层关闭并激活 id 为 `Pi Agent` 的工具窗。
3. Then 弹层内不存在任何可切换自动压缩/自动重试/工具批准模式的控件；这些值只读展示。

### Edge Cases

- 工具窗尚未创建或没有任何 Pi 实例：实例显示 `1 / 1`，状态为 NotStarted。
- 当前选中内容不是 Pi 实例（例如同一工具窗里的浏览器标签）：回退到最近一次选中的 Pi 实例。
- Web 页面尚未发布快照、页面已关闭或快照缺字段：模型/自动压缩显示未知占位；自动重试可回退到 `PiUserPrefs`，审批模式回退到 bundled extension 的 policy 文件。
- Web 快照带未知字段或类似凭据的字段：Kotlin 只接受白名单字段，丢弃其余内容，不记录、不缓存、不打印凭据。
- IDE 窗口窄于弹层首选宽度或高度：弹层按可用边界收缩，四边均保持在 IDE 与屏幕可见范围内。
- 弹层打开期间切换实例或状态变化：更新现有弹层内容，不新开第二个弹层。

## Requirements

### Functional Requirements

- **FR-001**: 保留现有 `StatusBarWidget.TextPresentation` 形态、文本、tooltip 与 `PiAgentStatusBarWidget` 工厂注册。
- **FR-002**: 点击 widget 打开/切换只读状态弹层，不再直接激活工具窗。
- **FR-003**: 弹层展示运行状态，四态严格映射为 Running / Starting / Exited / NotStarted。
- **FR-004**: 弹层展示版本与实例，实例格式为「当前实例 / 实例总数」。
- **FR-005**: 弹层展示当前模型；仅当前连接为 Running 且模型可得时展示，否则显示未知占位。
- **FR-006**: 弹层只读展示自动压缩、自动重试、工具批准模式（自动批准 / 询问）；未知值显示未知占位，不默认当作开启。
- **FR-007**: 弹层不展示主题、语言，不提供任何直接修改开关的控件。
- **FR-008**: 弹层右上角齿轮必须打开 `Settings → Tools → Pi Agent`（`PiAgentSettingsConfigurable`），不得打开插件管理页。
- **FR-009**: 弹层「打开 Pi Agent」必须激活 `Pi Agent` 工具窗。
- **FR-010**: 弹层支持 ESC、外部点击、其他窗口打开时关闭，且不溢出 IDE 窗口与屏幕边界。
- **FR-011**: 状态栏文本、tooltip 与弹层随实例状态、实例集合、选中实例和 web 快照变化实时刷新。
- **FR-012**: Kotlin ↔ web 必须通过白名单快照契约同步当前连接的模型与选项状态；不得只依赖 `PiUserPrefs`。
- **FR-013**: 凭据零托管：快照只允许模型 `id` / `name` / `provider` 与布尔/枚举选项，不接受、不缓存、不打印任何凭据字段。
- **FR-014**: 编译/运行基线兼容 IntelliJ Platform 2023.3（233），只使用该基线已有的公开 API。

### Key Design Decisions

- **双源合成**：运行状态、版本、实例来自 `PiProcessManager` 与工具窗 Content；模型、自动压缩、自动重试、审批模式来自 web 发布的 `status.publish` 白名单快照，Kotlin 侧只做类型校验、按实例保存与展示。
- **回退不掩盖未知**：自动重试在 web 快照缺失时回退 `PiUserPrefs.autoRetry()`；审批模式回退 bundled extension policy（`PiApprovalSupport.policy()`）。自动压缩没有本地持久真源，因此缺失时保持未知，不假设默认开启。
- **非 Running 清空瞬态**：连接离开 Running 时，Kotlin 快照仓库清空模型与自动压缩，保留自动重试与审批模式；解析器也只允许 Running 暴露模型与自动压缩。
- **纯函数可测**：状态映射、白名单解析、展示数据、边界定位与动作目标均拆成不依赖 Swing/Project 的纯逻辑，Swing 面板只负责渲染和回调。
- **2023.3 公开 API**：使用 `JBPopupFactory` / `ComponentPopupBuilder` / `PopupState` / `ShowSettingsUtil` / `AllIcons.General.Gear` 等 233 已存在 API，不引入 Jewel/Compose。

### Key Entities

- **PiStatusSnapshot**：弹层最终展示数据（运行状态、版本、实例、模型、三项选项）。
- **PiWebStatusSnapshot**：web 发布的、按实例保存的白名单状态快照。
- **PiStatusPopupView**：可直接渲染的只读行数据，不含主题/语言/开关控件。
- **PiStatusSync**：项目级服务，按实例保存 web 快照并通知状态栏刷新。

## Scope / Out of Scope

- **In Scope**: 原生状态栏 widget 点击弹层、只读状态展示、实时刷新、边界定位、设置跳转、工具窗激活、Kotlin↔web 快照契约、自动化测试与 changelog。
- **Out of Scope**: 状态栏首版不放主题/语言；弹层内不修改任何开关；不实现 #37 的字号/宽度偏好；不改 #40 的上下文采集；不 push、不开 PR、不合并 main。
- **Compatibility**: IntelliJ Platform 2023.3–2026.3（233–263.*），以 2023.3.1 作为最低兼容检查。

## Acceptance Criteria

- [x] 状态栏 widget 保留原生形态并实时刷新。
- [x] 点击打开只读弹层；四态、版本/实例、模型与三项选项按契约展示。
- [x] ESC/外部点击/其他窗口打开关闭；窄窗口与屏幕边缘不溢出（自动化定位与配置断言已覆盖，真机待验）。
- [x] 齿轮目标为 `PiAgentSettingsConfigurable`；「打开 Pi Agent」目标为 `Pi Agent` 工具窗。
- [x] Kotlin ↔ web 白名单快照契约有自动化断言，凭据字段被丢弃。
- [ ] 真机 IDEA 验收：Swing 弹层外观、ESC/外部点击、窄窗口边界、设置跳转、工具窗激活。
