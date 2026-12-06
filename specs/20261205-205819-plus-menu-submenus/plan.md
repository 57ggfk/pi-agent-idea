# 技术方案：Composer「+」加号菜单优化——技能/命令子菜单 + 关键字搜索 + 悬浮信息卡

> 立项时间：2026-12-05 · 目录：`20261205-205819-plus-menu-submenus`
> 范围拍板（用户四问）：两层弹层（顶层 4 项 + 两子菜单）· 搜索空格 AND 只匹配名称与路径 · 多行 hover 卡片 · 命令卡片以来源代替路径 · **零 Kotlin 改动**

## 1. 现状取证（2026-12-05 本机读码）

| 件 | 位置 | 结论 |
|---|---|---|
| 装配纯逻辑 | `web/src/lib/plusMenu.ts` | sections 三区平铺；`matchesPlusMenuQuery`（:373-382）是单关键字子串匹配，**不满足空格 AND**；`PlusMenuItem` 无路径字段 |
| 弹层组件 | `web/src/components/PlusMenu.tsx` | 一个弹层渲染全部 section；几何实测 `.app` rect（:109-172）；`data-tip` tooltip 用法 |
| 接线 | `web/src/components/Composer.tsx` | `activeMenu: "none" | "plus" | "at" | "slash"`（:51）单一 truthy 源；键盘在 textarea `onKeyDown`（FR-8 上一版）；选中执行 `onSelect` |
| 数据源 | store：`skills`（`manage.skillsList`）/ `commands`（`get_commands`） | 双端契约不变，本期不动 |
| 路径真源 | `src/main/kotlin/dev/pi/agent/manage/PiSkills.kt:308-330` `displayPathOf` | 项目相对 / `~` 缩短 / 兜底全路径——**与用户拍板一致**；scope 六来源全落 user|project（:82-97）→ 前端直接复用 displayPath，缺失回退重算 |
| tooltip | `web/src/components/Tooltip.tsx` | 单行 `textContent`、data-tip 委托、350ms 延迟——**不改**，卡片另起组件 |

## 2. 架构

### 2.1 纯逻辑层（先断言，红→绿）

`web/src/lib/plusMenu.ts` 扩展（全部无 React/i18n/store 依赖，沿用既有风格）：

- `PlusMenuItem` 增 `searchPath?: string`（FR-4 参与匹配的路径形态，按 FR-5 预算好）。
- `splitSearchKeywords(query: string): string[]`：trim → `split(/\s+/)` → 过滤空 → 小写。空查询返回空数组（匹配一切）。
- `matchesSearchKeywords(item, keywords): boolean`：AND——每个关键字都要命中 `label` 或 `searchPath`（大小写不敏感子串）。**不看 description**。
- `skillPathDisplay(skill, projectBasePath?): string`：FR-5 三分支——project → 剥 projectBasePath 前缀；user → `skill.displayPath ?? path`（displayPathOf 已做 ~ 缩短）；其余/缺失 → 全 `path`。projectBasePath 剥前缀时统一 `/` 分隔、处理大小写与尾分隔符。
- `skillHoverInfo(skill)` / `commandHoverInfo(cmd)`：FR-7 装配，返回 { title, path?, meta[] }——meta 元素为「来源: xxx」「层级: project」这类已本地化前的结构化行，渲染层拼文案。
- 顶层装配 `buildTopLevelEntries(text)`：attach / file-ref / skill-submenu / command-submenu 四项（kind 扩 `"skill-submenu" | "command-submenu"`）；技能/命令条目装配进 `buildSkillItems` / `buildCommandItems`（过滤与预算不变，条目增 `searchPath`）。

### 2.2 组件层

- **PlusMenu.tsx 改造**：顶层弹层只渲染四项；kind 为 `skill-submenu` / `command-submenu` 的项点击 → Composer 打开子菜单（`onOpenSubmenu` 回调），顶层保持打开（FR-2）。
- **PlusSubmenu.tsx（新）**：参数化 kind=skill|command；结构 = 搜索框（autofocus）+ 列表（复用既有 item 行渲染）+ 三态（loading 底部提示 / failed 重试 / empty 与 no-match 分开文案）。定位实测 `.app` rect（与 PlusMenu 同款 useLayoutEffect，钳制参数按子菜单自身 rect）。
- **HoverInfoCard.tsx（新）**：多行卡（标题 / 路径 / meta 行）；定位复用 `lib/tooltip` 的 `placeTooltip` 实测—钳制签名（尺寸传卡片 rect，量完再摆）；350ms 延迟；关闭：pointerout / Esc / 滚动；键盘高亮同步由 Composer 在 `onHighlightChange` 里驱动（卡片内容 = 当前高亮项的 hoverInfo）。
- Composer `onMouseEnter` → `onHighlightChange` 既有链路直接复用，不新增监听。

### 2.3 Composer 接线

- `activeMenu` 扩两值（FR-10）；子菜单打开时焦点进搜索框（textarea 内容不动，FR-8 语义在子菜单层改为「搜索框可打字」）。
- 键盘分支（textarea `onKeyDown` 前置段）：`plus-skill` / `plus-command` 时 ↑/↓ 在子菜单条目间移动、Enter 执行、Esc 先关子菜单；搜索框打字不触发 @/`/` 菜单（FR-8）。
- 选中执行完全复用既有 handlers（技能 → `/skill:<name> `，命令 → 既有语义，内置 → `runBuiltinCommand`）——零行为变更。

### 2.4 i18n 键清单（zh/en 同步，en.ts 基准）

| 键 | zh | en |
|---|---|---|
| `plus.search.placeholder` | 输入关键字，空格分隔 | Type keywords, separated by spaces |
| `plus.search.noMatch` | 没有匹配的条目 | No matching entries |
| `plusHover.path` | 路径 | Path |
| `plusHover.source` | 来源 | Source |
| `plusHover.scope` | 层级 | Scope |
| `plusHover.skill` | 技能 | Skill |
| `plusHover.command` | 命令 | Command |

顶层子菜单入口的标签/说明沿用既有 `plus.section.skill` / `plus.section.command` 键（文案不变，不新增）。来源展示文案（user-pi / project-agents…）沿用 manage 面板既有展示，不新造词。

### 2.5 不做的事

同 spec §5；特别地：**不动** `web/src/bridge/types.ts`、不动 Kotlin、`matchesPlusMenuQuery` 旧单关键字函数可保留或删除（tasks 里定，倾向删除避免双真源）。

## 3. 风险与缓解

| 风险 | 缓解 |
|---|---|
| e2e 现有断言建立在三区平铺（「≥4 条全部项」） | 结构变更是预期内的：更新旧断言 + 新增子菜单断言，任务单列（不是回归红） |
| 嵌套弹层几何：子菜单若按「相对 + 菜单」定位会双重溢出 | 子菜单锚点实测 `.app` rect 独立钳制，不做相对父层的复合计算 |
| 搜索框聚焦后 ↑/↓ 不动（割裂感） | Composer 键盘分支按 `activeMenu` 统一裁决，搜索框只接管文字输入 |
| 卡片浮层盖住 textarea | 卡片允许覆盖菜单自身（不违反互斥——它不是菜单）；仅约束不越 `.app`；Esc/滚动即收 |
| JCEF pointerover 可靠性 | 沿用上版 tooltip 真机已验证的事件路径；卡片监听同款委托 |
| displayPath 与前端回退规则漂移 | 纯函数单测覆盖三分支；displayPath 缺失回退仅在服务端未返回时发生（探针验证） |

## 4. 验收路径

vitest（plusMenu.test.ts 全绿，含空格 AND 与路径三分支）→ typecheck → playwright（更新 + 新增断言）→ 真机三形态路径取证。