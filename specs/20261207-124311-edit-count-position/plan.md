# 技术方案：edit/write 头部去掉时间、±计数移到最右

> 立项时间：2026-12-07 · 目录：`20261207-124311-edit-count-position`
> 范围：纯前端展示层（React + CSS 注释），零 Kotlin、零 i18n、零契约改动；样式改动收敛，不动公共容器。

## 1. 现状取证（2026-12-07 本机读码）

| 件 | 位置 | 结论 |
|---|---|---|
| 头部组件 | `web/src/components/ToolCard.tsx` | 唯一渲染 write/edit 头部处；子元素顺序 icon → name → **diff-stat** → args(flex:1) → **meta(margin-left:auto)** |
| ±计数 | `ToolCard.tsx:177` | `<span className="tool-diff-stat">+5 -3`，紧贴工具名 |
| 时长 | `ToolCard.tsx:224` | `tool-duration` 在 `tool-meta` 内、最右；write/edit 显示 `0.0s` |
| 头部 CSS | `web/src/styles.css` | `.tool-card-head`(:2748) flex/gap:8/padding:7px 10px；`.tool-args`(:2774) flex:1；`.tool-card-head .tool-meta`(:744) margin-left:auto；`.tool-diff-stat`(:720) flex:0 0 auto；`.tool-meta`(:2795) inline-flex gap:4 |
| 折叠排除 | `ToolCard.tsx:157` | onClick 排除 `button, a, .tool-meta, .tool-diff, .tool-output` |
| 是否他处复用 | 全仓 grep `tool-card-head` | 仅 `ToolCard.tsx` → FR-7 只改一处 |
| diff 真源 | `web/src/lib/toolDiff.ts` | `toolDiffFor` 只认 edit/write，返回 {lines,added,removed}——不动 |
| e2e 夹具 | `web/src/bridge/mock.ts` | 默认 edit 卡 durationMs=8（0.0s）+ diff；bash 卡 durationMs=15 → 断言素材现成 |

## 2. 方案

### 2.1 去时间（FR-1/FR-2）

`const isWriteOrEdit = ["write","edit"].includes(block.toolName.toLowerCase())`；
时长渲染改 `{duration != null && !isWriteOrEdit ? <span className="tool-duration">…</span> : null}`。
其它工具零变化；`tool-duration` CSS 规则保留（bash 等仍在用），仅补注释。

### 2.2 ±计数移到最右（FR-3/FR-4/FR-5）

把 `<span className="tool-diff-stat">` 整块从 name 之后**移进 `tool-meta` 内、放在最后**（时长占位之后）：

- meta 有 `margin-left:auto` → meta 整体贴右；计数是 meta 最后一个子元素 → **就是最右端**，右边界 = meta 右边界 = 头部内容区右边界（padding 10px 提供）→ 与原时长**同一锚点、同一间距**（FR-4，零新增 margin）。
- 计数 `flex:0 0 auto` 不伸缩（既有规则不变）；meta 内 gap:4px 只作用于「对比」与计数之间。
- **路径省略与「空洞」的真相（实测修正）**：`tool-args` 是 `flex: 0 1 auto`（shrink-to-fit，折叠态实测 77px），中间 545px 空白是**头部折叠开关区**（点它折叠，既有设计，`margin-left:auto` 负责把 meta 吸到贴右）——移除时长只收窄 meta，不会拉散其它内容。去掉时长后路径可用宽度**增加**约一个时长宽 → 长路径省略**更晚**触发（显示更多字符）；`meta` 的 `flex-shrink:0` 保证计数绝不被挤走（FR-5，e2e 用 `?longPath=1` 夹具锁）。
- **不新增 class、不动公共容器**：只需改两处过时注释（`.tool-diff-stat`「紧贴工具名」、`.tool-meta` 「对比 / 时长」），属于本功能自身规则（FR-7）。

### 2.3 点击语义（FR-6，零逻辑改动）

计数移进 `tool-meta` → 命中既有 `closest(".tool-meta")` 折叠排除名单 → **点计数不折叠、不开文件**，与原时长同语义；点工具名/空白照旧折叠。onClick 排除名单一行不改。

## 3. 测试策略（先红后绿）

- **新 e2e** `web/e2e/tool-card-head-order.spec.ts`：FR-1（edit 时长 0 / bash 时长 1）、FR-3/4/5（几何：计数最右且 ≤2px、无元素更靠右、路径→meta 间距 ≤10.5px）、FR-6 真点击（点计数不折叠不开文件、点工具名展开、展开态点计数仍展开）。先跑确认红。
- **改既有** `features.spec.ts`：原「点 `.tool-duration` 不折叠」→ 改点 `.tool-diff-stat`（时长已移除，计数接管最右位置，语义同为「点非空白不折叠」）。
- 门禁：`npm run typecheck`、`npm test`（vitest 全量）、`npx playwright test e2e/tool-card-head-order.spec.ts e2e/features.spec.ts`（只跑相关；全量留合并阶段）。playwright 用独立 `PI_E2E_PORT` 避开同批并发的 5173（reuseExistingServer 会串台）。
