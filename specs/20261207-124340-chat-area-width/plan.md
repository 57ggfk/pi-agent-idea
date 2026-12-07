# 技术方案：聊天区留白收窄（chat-area-width）

> 立项时间：2026-12-07 · 目录：`20261207-124340-chat-area-width` · 分支：`feat/chat-area-narrower`

## 1. 留白来自哪一层（读码结论）

聊天区有一条**共享内容轴**，宽度由 `web/src/styles.css` `:root` 的
`--content-max`（当前 `780px`）决定，四列都用它做 `max-width` 并 `margin: 0 auto` 居中：

| 选择器 | 位置 | 用法 |
|---|---|---|
| `.message-col` | `styles.css:2452` | `max-width: var(--content-max); margin: 0 auto` |
| `.composer-inner` | `styles.css:2844` | `max-width: var(--content-max); margin: 0 auto` |
| `.approval-card` | `styles.css:3901` | `width: calc(100% - …); max-width: var(--content-max); margin:0 auto 8px` |
| `.queue-col` | `styles.css:4739` | `max-width: var(--content-max); margin: 0 auto` |

横向内边距来自 `--col-gutter: 16px`（窄面板换 `--col-gutter-narrow: 8px`），右侧滚动条
预留 `--sb-size: 10px`（`scrollbar-gutter: stable`，见 `styles.css:2428-2436` 注释）。

**结论**：两侧「留白」= 面板宽超出 `--content-max` 的部分被 `margin:0 auto` 均分到左右。
收窄留白 = **提高 `--content-max` 的值**。这是唯一不需改任何选择器结构、又能让四列
同步变宽且保持同轴的落点——符合「用既有变量表达、不动公共容器」。

## 2. 新值的表达（不是魔法像素）

`--content-max` 是「共享内容列的宽度上限」，本来就是仓库的既有布局约定。问题只是它被
定在 780px，在宽工具窗里太早封顶。改为：

```css
/* 聊天区内容列上限。原 780px 在宽工具窗（常见 1100–1400px）里两侧各留 160–310px 空白；
   提到 1040px 后，正文列在宽窗里用满更多横向空间，窄窗仍按 100% 收缩（max-width 只在
   可用宽更大时生效），不影响任何窄面板溢出行为。四列仍共用这一个变量保持同轴。 */
--content-max: 1040px;
```

**为什么是 1040px**：

- 本机 IDE 工具区常见宽度区间约 900–1400px（`layout.spec.ts` 覆盖到 1440）。
  - 在 1280px 视口：可用内容宽 ≈ 1280 − 2×(16+10) = 1228px；1040 < 1228 → 正文列显式按
    1040 渲染，两侧各留 ≈ 94px（现状 780 时各留 ≈ 224px）——留白明显收窄，正文明显更宽。
  - 在 1100px 视口：可用内容宽 ≈ 1048px；1040 刚好略小于它 → 正文接近撑满且不溢出。
  - 在 ≥ 1440px：1040 让正文保持一条舒适阅读宽（不会一路拉到 1400+ 导致长行难读），
    同时仍比 780 宽 260px。
- 选 1040 而不是「100%」或更大值：`100%` 会让正文在超宽屏一路拉到面板边缘，长段落行宽
  过长反而难读；1040px 是「更充分利用横向空间」与「保持可读行宽」之间的折中，且经上面
  三档算出「窄窗不溢出、宽窗明显变宽」。这是**有依据的取值**，落在既有变量上、带注释，
  不是散落在各列的硬编码。

**替代方案（记录不采用）**：

- A：把 `--content-max` 改成 `min(1040px, 100%)`——本质等价于 `max-width` 已隐含的
  `100%`（max-width 天然不会超过可用宽），写 `min(`, 100%)` 冗余，不加价值。
- B：改成百分比 `--content-max: 88%`——会让超宽屏行宽失控、且与「上限」语义不符，弃用。
- C：给某一列单独加宽——破坏四列同轴，正是仓库历史故障的成因，弃用。

## 3. 断言先行（红 → 绿）

新增专门 e2e `web/e2e/chat-area-width.spec.ts`（不改既有 spec 文件，降低与并行任务的
冲突面）：

1. **US1 真实点击用例**：1280px 视口 → 真实 `fill` + `send-btn.click()` 发一条消息 →
   等 assistant 正文渲染 → 断言 `.message-col` 宽度 **> 780**，且 `.message-col` 与
   `.composer-inner` 等宽（±1px），并断言 assistant 正文 `.item-body` 实际渲染宽 > 780。
   这是「真点击 + 几何测量」，不是 toBeVisible。
2. **US1 三档宽视口增长**：1100 / 1280 / 1440 下，`.message-col` 宽度都 > 780 且随视口
   单调不减（1440 ≥ 1280 ≥ 1100），证明「不再被过早上限卡住」。
3. **US2 窄窗不溢出**：360 / 420 / 520 / 640 / 720 / 900 下，文档 `scrollWidth - clientWidth ≤ 0`，
   发一条消息后再测一次仍 ≤ 0。
4. **US2 同轴**：360 / 680 / 900 / 1280 下消息列与输入框左边界/宽度一致（复用既有对齐契约）。

**红→绿证据**：先在 `--content-max: 780px` 现状下跑 US1 → 断言失败（红）；改为 1040px
后重跑 → 通过（绿）。用例 3/4 在改动前后都应通过（防回归）。

## 4. 变更面（最小、收敛）

- `web/src/styles.css`：**仅** `:root` 里 `--content-max` 一行值 + 注释（新增几行注释、
  改一个数字），不改任何选择器。
- 新增 `web/e2e/chat-area-width.spec.ts`。
- `changelog.d/20261207-124340-chat-area-width.changed.md`。
- spec 三件套本目录。

不触碰会话列表 / 管理页 / 设置面板 / 任何 Kotlin。

## 5. 与并行任务的冲突点（如需要，交回 Bunny 判断）

本改动只改 `:root` 的 `--content-max` 一行。若同批其他任务也在改 `styles.css` 的
`:root` 变量区或聊天区公共容器 `max-width`，可能在同一 hunk 上冲突。我的改动集中在
`:root` 一处 + 独立 e2e 文件，冲突面已尽量压到最小；若合并时撞车，冲突点就是这一行
变量值，解决方式是「取两者中更大的、仍满足窄窗不溢出的值」——具体由 Bunyy 复核决定。

## 6. 需真机确认（本批不启 IDE）

- JCEF 内实际渲染：宽工具窗下正文列变宽后的观感、换行、滚动条位置。
- 与原生滚动条的交互：`scrollbar-gutter: stable` 在 JCEF 里是否仍稳定预留 10px。
- 超宽屏（> 1440）与高 DPI 下的可读行宽。
