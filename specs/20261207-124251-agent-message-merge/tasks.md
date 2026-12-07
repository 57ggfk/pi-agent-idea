# tasks：agent 消息多轮次合并展示

## 1. 派生函数（先红）

- [x] 新建 `web/src/lib/messageMerge.ts`：`assistantGroupStarts(items)`，连续 assistant 段首条为 true；user/system 均为边界。
- [x] 新建 `web/src/lib/messageMerge.test.ts`（6 用例，全绿）：空数组 / [a,a,a] / [a,u,a,a] / [u,a,a,a] / [a,s,a] / [a,a,u,a]。

## 2. 实现（后绿）

- [x] `MessageList.tsx`：引入 `assistantGroupStarts`，items.map 前算一次 starts。
- [x] `ItemViewImpl` 仅当 `assistant && assistantStart` 渲染 item-header（加 data-testid="item-header-assistant" 供 e2e 稳定定位，无新 class、不动公共容器）。
- [x] memo 比较函数加 `a.assistantStart === b.assistantStart`。

## 3. e2e（真点击 + 渲染层注入）

- [x] 同轮合并（真实 UI）：一轮 2 assistant → 1 个 header；消息锚点 [data-item-id] 保留 = 2。
- [x] 跨轮次断开（store 注入 u,a,a,u,a）：3 assistant → 2 个 header（每轮各一），锚点 = 3。

## 4. 验证

- [x] `npm run typecheck` 全量通过（exit 0）
- [x] `npm test` 全量 64 文件 / 876 用例通过
- [x] playwright message-merge + message-actions + tool-card-fold 17 passed

## 5. changelog 碎片

- [x] `changelog.d/20261207-124251-agent-message-merge.changed.md`（中文在前、英文在后，两行）。

## 6. 收尾

- [x] 未 push、未建 PR、未合 main、未发布。
- 注：e2e 第二条用 store 注入测跨轮次，因 mock 第二轮会把 assistant 原地替换到前一个 user 之前（mock 既有乐观更新怪癖，与本次功能无关）；同轮合并走真实 UI 点击。
