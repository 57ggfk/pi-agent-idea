# 技术方案：write/edit 工具卡与 bash 卡片等高紧凑

> 立项时间：2026-12-08 · 目录：`20261208-072200-tool-card-height-align`
> 范围：纯前端样式层（CSS），零组件逻辑改动、零 Kotlin、零 i18n、零契约改动。

## 1. 现状取证（本机实测）

| 件 | 位置 | 结论 |
|---|---|---|
| 生效几何 | `web/src/styles.css` 「Tool card - prototype style」节（约 2742 行起） | `.tool-card` margin 6px 0；`.tool-card-head`；`.tool-icon` 20×20；`.tool-meta`；`.tool-duration`；`.tool-output` padding 7px 12px |
| 失效旧规则 | 同文件 713–760 行同名规则 | 不参与生效，改这里不生效 |
| 通用按钮 | `styles.css:3233` `.btn` | `height:28px` —— 被 `.tool-diff-btn` 继承，是头部撑高 8px 的真因 |
| 头部组件 | `web/src/components/ToolCard.tsx` | icon → name → (file-link \| args) → meta；write/edit 由 `isWriteOrEdit` 判定 |
| 计数位置 | `ToolCard.tsx` `.tool-diff-stat` | 位于 `.tool-meta` 末位，是头部最右可见元素 |
| diff 折叠 | `ToolCard.tsx` `DiffLines` | 折叠时返回 null → `.tool-diff` 空壳，只剩 border-top 1px |
| e2e 夹具 | `web/src/bridge/mock.ts` | 默认一次 run 产出 bash 卡（call_mock_1）与 edit 卡（call_mock_2），可直接对照 |

## 2. 方案

### 2.1 「对比」按钮收到图标同高（US1）

在生效的 prototype 节新增 `.tool-card-head .tool-diff-btn { height:20px; padding:0 6px; font-size:var(--fs-xs); line-height:1 }`：

- 20px = 图标高，头部内容高度重新由两种卡共有的图标决定 → bash / edit / write 头高均 30px。
- 字号与行高对齐 `.tool-meta`，±计数与按钮基线一致。
- 不改通用 `.btn`（其它按钮不受影响），不改组件逻辑。

### 2.2 折叠态空壳不再画线（US2）

新增 `.tool-diff:empty { border-top: 0 }`：折叠时 `.tool-diff` 无子节点，分隔线不画；展开时照旧。

### 2.3 零逻辑改动（US3）

`ToolCard.tsx` 不动：耗时仍只对 write/edit 屏蔽、±计数仍在 meta 末位、点计数仍命中既有 `closest(".tool-meta")` 折叠排除、diff 默认展开口径（`defaultDiffFolded` 只折叠 edit）保持不变。

## 3. 测试策略

- **新 e2e**（`web/e2e/tool-card-head-order.spec.ts`）：固定 `?panel=1` 让 bash/write/edit 同框，断言三者头部等高、edit 整卡与 bash 等高、计数仍贴右、点计数不折叠。
- **改既有**（`web/e2e/features.spec.ts`）：折叠态 `.tool-diff` 的断言由「可见」改为「wrapper 在」——那 1px 分隔线已去掉，`toBeVisible` 会误红。
- **单测**（`web/src/lib/toolCardLayout.test.ts`）：补 `height:20px` 与 `.tool-diff:empty` 两条。
- 门禁：typecheck、vitest 全量、playwright 相关三条全绿。
- 真机：PyCharm 2026.3（build 263）装新插件，空项目 untitled，新会话同框造出 bash 卡与 write 卡截图比对；用户 2026-12-08 确认高度一致、通过。
