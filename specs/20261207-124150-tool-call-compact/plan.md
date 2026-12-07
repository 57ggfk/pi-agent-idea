# Plan：工具调用框紧凑化（技术方案）

## 间距定义在哪几处（先读懂再改）

组件 ToolCard.tsx 无内联 style、无 style 对象，几何全部在 web/src/styles.css。

| 位置 | 选择器 | 状态 |
|---|---|---|
| styles.css:713 起 | .tool-diff / .tool-diff-stat / .diff-line / .diff-show-all | 生效，diff 内容区专用，无同名冲突 |
| styles.css:2733 起「Tool card - prototype style」 | .tool-card / .tool-card-head / .tool-icon / .tool-args / .tool-meta / .tool-output | 生效，且是这些选择器唯一的几何定义 |

注释 styles.css:711-712 写明：此前还有一套同名规则已删除，重新出现会互相覆盖。核对确认 .tool-card / .tool-card-head / .tool-icon / .tool-output 在文件里各只有一处几何定义，唯一真源就是 2733 起这一节，无需迁移合并。

## 具体改动（统一到 prototype 一节）

| 选择器 | 属性 | 现值 | 新值 |
|---|---|---|---|
| .tool-card | margin | 10px 0 | 6px 0 |
| .tool-card-head | padding | 7px 10px | 5px 10px |
| .tool-card-head | gap | 8px | 6px |
| .tool-icon | width / height | 22px | 20px |
| .tool-output | padding | 9px 12px | 7px 12px |
| .tool-output | max-height | 260px | 200px |

在改动处加注释标明 20261207-124150 工具卡紧凑化，避免与同批其它任务改到同一段公共 CSS 时难以拆分。

## 不动的部分

.tool-diff（border-top + 等宽字体）、.diff-line、.diff-show-all、ToolCard.tsx 折叠逻辑、toolDiff.ts 折叠算法。

## 为什么收窄外框不破坏 diff fold

diff 展开/收起由 ToolCard 的 expanded 状态驱动（DiffLines 在 !expanded 时返回 null），与卡片外边距、标题行 padding 无关。输出区 max-height 只影响展开后可视高度，滚动仍由 overflow: auto 承担。因此折叠状态机与内容可读性均不变。

## 断言策略（先红后绿）

1. vitest CSS 契约断言：新建 web/src/lib/toolCardLayout.test.ts，读取 styles.css 文本，锚定 prototype 一节的选择器块断言新值；理由同 linkStyles.test.ts —— 仓库无 DOM 测试环境，几何值落在 CSS 文本里。
2. e2e 真点击几何断言：扩充 web/e2e/tool-card-fold.spec.ts，真实点击发送一轮工具调用，读 getBoundingClientRect / getComputedStyle 断言折叠态高度、head padding/gap、图标尺寸、卡片 margin、输出区 padding 与 max-height；保留既有三条折叠行为断言。
3. 跑 typecheck / npm test / npx playwright test e2e/tool-card-fold.spec.ts。

## 风险与边界

- 同批任务可能也改 styles.css；本次只改 prototype 一节 4 个 tool-card 选择器并加功能注释。
- e2e 高度断言用上限 34px 而非精确像素，避免字体/DPR 抖动；margin/padding 用计算样式精确值。
- JCEF 字体度量与浏览器可能有 ±1px 差异，真机项单列回传。