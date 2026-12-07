# Feature Specification: 加号菜单子菜单——右箭头展开提示 + 键盘导航进入/退出

**Feature Branch**: `feat/plus-menu-submenu-ux`

**Created**: 2026-12-07

**Status**: Draft（立项）

**Input**: User description: "加号菜单里的子菜单触发项右边加一个简易右箭头样式，让用户看得出这一项可以展开子菜单；子菜单的键盘操作：上级菜单焦点停在带子菜单的项上按回车或右方向键展开子菜单并把焦点移进子菜单的第一项；子菜单打开后按左方向键或 Esc 关闭子菜单、焦点回到上级菜单原来那一项。Esc 的现有行为已如此，先验证并写测试锁住，再补齐缺失部分。"

## 1. 问题

现状（spec `20261205-205819-plus-menu-submenus`，已上线）：

- 顶层「引用 Skill」「执行命令」两项是子菜单触发项，行内只有图标 + 名称 + 说明，**没有任何视觉线索表明这两项可以展开**（spec 2026-12-05 定案两路键盘导航时未补箭头）。
- 键盘链路部分达成：打开子菜单后焦点进搜索框（PlusSubmenu.tsx:69-71）、Esc 关闭子菜单并把焦点还给 textarea（Composer.tsx:1242-1250、PlusSubmenu.tsx:145-149）——**但没有任何测试锁住**；
- 缺失部分：
  1. 上级菜单停在子菜单触发项上时按 Enter，**不会展开子菜单**——`runPlusItem` 不认 `skill-submenu` / `command-submenu` 两种 kind（Composer.tsx:1198-1230），三处分支全不命中后静默落空；
  2. 按 ArrowRight 也不展开（无此分支）；
  3. 子菜单打开后按 ArrowLeft 也不关闭（无此分支）。

两个具体痛点：

1. **发现性差**：纯键盘用户（以及看箭头找入口的鼠标用户）看不出「Skill」「Command」两项可展开。
2. **键盘往返断裂**：进入子菜单后无法用左方向键退回上级菜单原项；Enter 展开这一半完全缺失。

## 2. 用户故事与验收行为

### US1 右箭头展开提示（P1）

顶层菜单里，**只有**带子菜单的项（skill-submenu / command-submenu）行尾显示一个简易右箭头；没有子菜单的项（attach / file-ref）不显示。

**独立可测**：顶层菜单打开后，断言 skill/command 两项的箭头元素存在且可见（有非空包围盒）；attach / file-ref 项无箭头元素。

**验收场景**：

1. **Given** 顶层 + 菜单打开，**When** 查看任意一项，**Then** 「引用 Skill」「执行命令」行尾有右箭头，「添加文件/图片」「引用项目文件」没有。
2. **Given** 顶层菜单打开，**When** 箭头随主题色渲染（--text-tertiary 同级低饱和），行高与菜单不变，**Then** 箭头不喧宾夺主。

### US2 键盘进入子菜单（P1）

上级菜单高亮停在带子菜单的项上时，按 Enter 或 ArrowRight 展开子菜单，焦点进入子菜单的可键盘操作第一项（搜索框），且子菜单列表首项被高亮。

**独立可测**：高亮在 skill 项上按 Enter → 子菜单出现、`document.activeElement` 是 `plus-submenu-search`、首项 `data-highlighted="true"`；ArrowRight 同断言。

**验收场景**：

1. **Given** 顶层菜单打开且高亮在「引用 Skill」，**When** 按 Enter，**Then** 技能子菜单打开、焦点在搜索框、首项高亮。
2. **Given** 同上状态，**When** 按 ArrowRight，**Then** 同上结果（不重复展开）。
3. **Given** 高亮在 attach / file-ref 项上，**When** 按 ArrowRight，**Then** 无子菜单出现、不误开任何菜单（普通项忽略右方向键）。

### US3 键盘退出子菜单（P1）

子菜单打开后按 ArrowLeft 或 Esc：关闭子菜单、焦点回到上级菜单且高亮回到原来那一项，加号菜单整体不关闭。

**独立可测**：展开技能子菜单后按 ArrowLeft（或 Esc）→ 子菜单消失、`document.activeElement` 是 `composer-input`、上级原项 `data-highlighted="true"`、顶层菜单仍可见；按 Esc 一次后顶层仍开，再按一次 Esc 才关顶层。

**验收场景**：

1. **Given** 技能子菜单打开（高亮曾在 skill 项上），**When** 按 ArrowLeft，**Then** 子菜单关闭、上级菜单仍在、原项高亮、textarea 拿到焦点。
2. **Given** 技能子菜单打开，**When** 按 Esc，**Then** 同上结果（此行为现状已有，测试锁住后不得回退）。
3. **Given** 子菜单关闭回到上级，**When** 再按 Esc，**Then** 整个 + 菜单关闭（Esc 由内到外分层）。
4. **Given** 子菜单打开，**When** 搜索框里有文字，**Then** ArrowLeft/Esc 关闭时搜索文字清空（`closePlusSubmenu` 既有语义）。

### US4 与既有键盘行为不打架（P1）

上下键移动高亮、Esc 关顶层、顶层 Enter 执行普通项、子菜单内上下键导航、Enter 执行子菜单项——全部保持。

**独立可测**：既有 e2e「the keyboard moves the highlight, Enter runs the entry, Escape closes」「Enter with the menu open runs the entry…」等用例全绿；新增用例不与它们冲突。

**验收场景**：

1. **Given** 顶层菜单打开，**When** 按 Enter（高亮在 attach 项上），**Then** 该动作执行（文件选择器/引用 @ 菜单），与现状一致。
2. **Given** 子菜单打开，**When** 按 Enter，**Then** 子菜单首项执行（插入技能文本），与现状一致。
3. **Given** 子菜单打开，**When** 按 ArrowDown，**Then** 高亮在子菜单条目间下移（现状不变）。

## 3. 功能需求

**FR-1** 箭头标记：`hasPlusSubmenu(item)` 纯函数判定 `skill-submenu | command-submenu`；PlusMenu.tsx 顶层行尾渲染 `chev-right` 图标（`data-testid="plus-menu-item-arrow"`、`aria-hidden`），仅该类项渲染；CSS 网格第三列 auto，行尾对齐，低饱和次级色。

**FR-2** 进入子菜单：Composer 键盘分支 `activeMenu === "plus"` 时 `Enter | ArrowRight` 且当前项 `hasPlusSubmenu` → `openPlusSubmenu(kind)`（展开后焦点进搜索框、focusIndex 0，即 Autofocus 占位 69-71 既有链路）；普通项 Enter 行为不变。

**FR-3** 退出子菜单：`activeMenu === "plus-skill" | plus-command"` 时 `ArrowLeft | Escape` → `closePlusSubmenu()`（关子菜单、焦点同步回 textarea、高亮不变）；Esc 最终关顶层由既有分支承接。

**FR-4** 分层不回归：Esc 由内到外（submenu → top level）；ArrowLeft 在顶层菜单时不做任何事（不是「关掉整个菜单」，与 Esc 语义分野）。

**FR-5** 键盘语义回归既有约定：子菜单打开时 textarea 不抢焦点（FR-8），箭头导航在 Composer 统一分发。

## 4. 非目标

- Kotlin/桥/任何后端改动（零）。
- 子菜单项之间 Tab 循环（既不新增也不回退既有 Tab 行为——Enter 执行、ArrowLeft/↑↓ 导航已覆盖往返）。
- 鼠标 hover 展开子菜单（点击与键盘展开路径已覆盖，hover 触发不做，防止误触发）。
- 移动端虚拟键盘。

## 5. 影响面

- `web/src/components/PlusMenu.tsx`（行尾箭头）
- `web/src/components/Composer.tsx`（Enter/ArrowRight 展开、ArrowLeft 退出两处分支）
- `web/src/lib/plusMenu.ts`（`hasPlusSubmenu` 纯函数）
- `web/src/lib/plusMenu.test.ts`（新断言：右箭头标记判定）
- `web/e2e/plus-menu.spec.ts`（键盘往返用例：进入/退出/Enter 展开/ArrowRight 展开/ArrowLeft 退出/Esc 分层）
- `web/src/styles.css`（箭头列样式）
- `changelog.d/`（两条碎片：changed UI、fixed keyboard）
