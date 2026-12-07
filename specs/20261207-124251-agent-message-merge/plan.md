# plan：agent 消息多轮次合并展示

## 技术方案

### 1. 数据模型现状

`ChatItem`（web/src/store/types.ts）只有 `id/role/blocks/done/isError/usage/ephemeral/steer/steerState`——**没有轮次标识字段**（无 requestId / turnId / roundId）。

### 2. 判定规则（关键风险的核心）

采用**渲染层纯派生**，不改数据模型、不解析 wire 事件、不新增 store 状态：

```
合并组 = 连续的 assistant 消息；断开条件：
1. 出现 user 消息（新一轮次开始）
2. system 消息不打断轮次（与现有 roundEnd 语义一致——retry banner / compaction 提示不应让合并断开）
```

在 `MessageList` 内一次遍历计算 `assistantStart[i]`（布尔数组，`i` 是 item 下标）：
- `assistantStart[0] = true`（若首条是 assistant）
- `assistantStart[i] = items[i].role !== "assistant"` 时重置；`assistantStart[i] = true` 当且仅当 `items[i].role === "assistant"` 且前一条不是 assistant。

等价表述：**连续 assistant 段的首条**。user/system 都算边界（system 不合并进组、也不延续组，即 system 出现后下一条 assistant 重新显示主体——与「system 不结束一轮」的 fork 语义一致，因为合并只看相邻 assistant 连续性）。

### 3. 渲染改动（收敛，独立 class）

`ItemViewImpl` 里把 `item-header`（π + Pi）的渲染改为：

```tsx
{item.role === "assistant" && assistantStart ? <div className="item-header">…</div> : null}
```

- **只影响 assistant**；user 的 header 已经 CSS `display:none`（保留 CSS 不动），system 无 header。
- 样式改动**不加**——现有 `.item-header` 直接复用，不加新 class、不动 `.item`/`.message-col` 等公共容器。
- 单条消息的 DOM 结构（`.item`、`data-item-id`、`.item-body`、toolbar）**完全不变**，只是 header 子节点按需出现。→ 复制（MessageActions）、折叠（BlockView 内部 state）、工具调用块展开收起（ToolCard）、滚动定位（scrollToItem 用 `[data-item-id]`）全部不受影响。

### 4. 传入方式

`assistantStart` 在 `MessageList` 顶层（`items.map` 前）一次计算，作为 prop 传给 `ItemView`。`ItemView` 是 `memo`（022 D5），prop 新增会参与比较——但 `assistantStart` 是布尔，item 引用不变时也不变，比较代价可忽略。为保持 memo 语义清晰，把 `assistantStart` 并入现有比较函数（与 activeHitBlockIndex 同级）。

## 为什么不动数据模型 / store

- `applyEvent`（types.ts）按事件流增量折叠，`message_start/message_update/message_end/turn_start/turn_end/agent_end` 语义复杂；给 `ChatItem` 加轮次字段要改 wire 事件处理、replay（`itemsFromMessages`）、clone/fork/export 多处，风险远大于收益。
- 需求「同一轮次循环的消息合并」本质是**渲染呈现**问题；运行时按「相邻 assistant 连续性」判定完全满足「只合并同一次用户请求引发的连续 agent 消息；出现用户消息断开」的口径。
- 若未来 pi 提供显式 requestId/turnId，再降级迁移即可，本方案不堵路。

## 关键风险与对策

| 风险 | 对策 |
|---|---|
| 合并破坏复制 | 复制逻辑在 MessageActions / itemToMarkdownSource，按 item 粒度，DOM 不变 ⇒ 不受影响 |
| 折叠行为改变 | BlockView 是组件内部 state，按 block 粒度，header 不参与 ⇒ 不受影响 |
| 工具调用块展开收起 | ToolCard 独立，header 不在其子树 ⇒ 不受影响 |
| 滚动定位锚点错位 | scrollToItem 按 `[data-item-id]` 查 DOM，item 节点保留 ⇒ 不受影响；header 消失只减高度，无内容重排 |
| 新样式污染公共容器 | 不加新 class、不动 `.item`/`.message-col`；仅条件渲染既有 header |

## 测试策略

1. **单元（先红后绿）**：为派生函数写纯函数测试（红：当前实现无此函数 → 编译失败/断言失败；绿：加函数后通过）。派生函数放独立文件 `web/src/lib/messageMerge.ts`（纯、可单测），导出 `assistantGroupStarts(items)`。
2. **e2e（真点击）**：mock 默认流程一次 prompt 产生 **2 个 assistant items**（tool-call 回复 + summary，中间 `turn_end`/`agent_end`，无 user 消息）→ 断言同一轮只显示 **1** 个 `.item-header`（当前是 2，会红）；再补第二轮（发送第二条 prompt）→ 新轮次重新显示 header → 总数变 2（跨轮次不合并）。
3. **回归**：`item-assistant` 计数、`data-item-id` 存在、复制/折叠由既有 e2e（message-actions.spec、tool-card-fold.spec）覆盖；滚动由 scroll.spec 覆盖。
4. **vitest 全量**、**typecheck 全量**、**相关 playwright**（新 spec + chat + message-actions + tool-card-fold + scroll）。

## 交付物

- `web/src/lib/messageMerge.ts`（新增，纯派生）
- `web/src/lib/messageMerge.test.ts`（新增，先红后绿）
- `web/src/components/MessageList.tsx`（修改：header 条件渲染）
- `web/e2e/message-merge.spec.ts`（新增，真点击）
- `changelog.d/20261207-124251-agent-message-merge.changed.md`（两行）
