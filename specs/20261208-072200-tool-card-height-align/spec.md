# Feature Specification: write/edit 工具卡与 bash 卡片等高紧凑

**Feature Branch**: `[20261208-072200-tool-card-height-align]`

**Created**: 2026-12-08

**Status**: Done（已实施、真机确认、用户验收通过）

**Input**: User description: "edit write条要和bash一样紧凑。"

## 1. 问题

write / edit 的工具卡头部比 bash 卡高 8px（头部 38px vs 30px），整卡高 41px vs 32px，用户观感上「write/edit 条比 bash 松垮」。

实测排除后，差异只有两处来源：

1. 头部里 write/edit 独有的「对比」按钮吃的是通用 `.btn` 的 `height:28px`（styles.css:3233），28px > 图标 20px → 头部内容被撑到 28px，头高 38px。bash 卡头部最高元素是图标 20px，头高 30px。
2. 折叠态的 `.tool-diff` 是空壳（`DiffLines` 折叠时返回 null），只剩 `border-top:1px`，卡底还画出一条下面没有内容的分隔线。

排除项（实测，非来源）：文件路径单行 17.59px 不换行、±计数 16px、`.tool-meta` 内容更宽（只影响宽度不影响高度）。

## 2. 用户故事与验收行为

### US1 头部等高（P1）

write / edit 卡头部高度 = bash 卡头部高度。

**验收场景**：

1. **Given** 同屏的 bash 卡与 write 卡，**When** 实测头部高，**Then** 两者相等（真机实测均 30px）。
2. **Given** edit 卡，**When** 实测整卡高，**Then** 与 bash 卡相等（实测均 32px）。

### US2 折叠态不留空分隔线（P1）

edit 卡折叠时不再在卡底画一条下面没有内容的分隔线；展开（有 diff 正文）时分隔线照旧。

### US3 既有约定不回归（P1）

- write / edit 不显示耗时；bash 等仍显示。
- ±计数固定在头部最右（右边界 = 头部内容区右边界）。
- 点 ±计数不折叠、不打开文件。
- 长路径照旧省略（相关用例固定在 760px 窄视口）。
- diff 折叠行为不变；write 的 diff 正文默认展开（既有设计：新文件内容就是要看的）。

## 3. 实测数据

| 项 | bash | edit | write |
|---|---|---|---|
| 头部高（改前） | 30px | 38px | 38px |
| 整卡高（改前，折叠态） | 32px | 41px | — |
| 头部高（改后） | 30px | 30px | 30px |
| 整卡高（改后） | 32px | 32px | 50.59px（多出的 18.59px 全部来自默认展开的 diff 正文） |
