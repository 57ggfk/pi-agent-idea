# 技术方案：加号菜单子菜单——右箭头展开提示 + 键盘导航进入/退出

> 立项时间：2026-12-07 · 目录：`20261207-122624-plus-menu-submenu-ux` · 分支 `feat/plus-menu-submenu-ux`（ worktree `.worktrees/plus-menu-submenu-ux`，基于 origin/main ef5197d）
> 范围拍板（用户两问）：顶层子菜单项加右箭头（仅子菜单项）· Enter/ArrowRight 展开、ArrowLeft/Esc 退出并归还焦点 · Esc 现状先验证再补测试 · **零 Kotlin 改动** · 先断言红→实现绿

## 1. 现状取证（2026-12-07 本机读码，origin/main ef5197d）

| 件 | 位置 | 结论 |
|---|---|---|
| 顶层渲染 | `web/src/components/PlusMenu.tsx:153-184` | 行 = 图标+label+desc，无箭头；`data-submenu={item.kind}`（仅子菜单项有） |
| 焦点进入 | `web/src/components/PlusSubmenu.tsx:63-71` | 子菜单挂载即 `searchRef.focus()`——「焦点进入子菜单第一项」已实现 |
| Esc 退出 | `Composer.tsx:1242-1250` + `PlusSubmenu.tsx:145-149` | 关子菜单 + `taRef.focus()` 焦点回 textarea——**已实现但无测试锁住** |
| Enter（上级） | `Composer.tsx:2042-2047` | Enter → `runPlusItem(item)`，而 `runPlusItem` 对 `skill-submenu`/`command-submenu` **三处 if 全不命中、静默落空**（Composer.tsx:1198-1230）→ 既有快照因 focusIndex=0 恰好避开 |
| ArrowRight/ArrowLeft | Composer.tsx:2029-2057 | `activeMenu === "plus"` 分支只处理 ↑/↓/Tab/Enter/Esc——左右键未处理（且它们会冒泡在 textarea 里移动光标） |
| 图标 | `Icon.tsx` | 已有 `chev-right`（`m9 18 6-6-6-6`） |
| CSS | `styles.css:6381-6423` | `.plus-menu-item` 网格两列（icon 1fr / label）→ 加第三列 `auto` 即可 |
| 纯函数测试 | `web/src/lib/plusMenu.test.ts` | 纯函数断言模式（vitest）已就绪 |
| e2e | `web/e2e/plus-menu-spec… plus-menu.spec.ts` | 键盘用例已有一条（highlight/Enter/Esc）——**不更新〔句柄〕**，新增用例补往返 |

## 2. 口径判断（实现取舍）

| 决策 | 定案 | 依据 |
|---|---|---|
| 箭头用哪个图标 | 复用 `chev-right` | Icon.tsx 已有，行内 svg `aria-hidden`，零新 sprite |
| Esc 现状 | 保持（已符合用户预期），补测试锁住 | 用户原话「Esc 行为已经是这样了，可以顺便验证一下」 |
| 「第一项」的落点 | 搜索框（既是可操作项又自动获焦；`openPlusSubmenu` 置 focusIndex 0 列表首项高亮） | 既有焦点链路 PlusSubmenu.tsx:69-71；第一条列表项非聚焦元素，聚焦搜索框即「可键盘操作第一项」 |
| ArrowLeft 在顶层 | 忽略（不展开/不关） | FR-4；与 Esc 的「由内到外」语义分野，避免回退风险 |
| ArrowRight 在普通项 | 忽略 | FR-2 验收场景 3（防回退） |
| ArrowLeft/Esc 等价性 | 都走 `closePlusSubmenu()` | 同一出口，一个测试参数化两键 |

## 3. 实现（先红后绿）

### 3.1 纯函数（web/src/lib/plusMenu.ts）

```ts
/** 只有带子菜单的项显示右箭头。 */
export function hasPlusSubmenu(kind: PlusMenuKind): boolean {
  return kind === "skill-submenu" || kind === "command-submenu";
}
```

### 3.2 PlusMenu.tsx（箭头）

`item` 行内：

```tsx
{hasPlusSubmenu(item) ? (
  <Icon name="chev-right" className="plus-menu-item-arrow"
        data-testid="plus-menu-item-arrow" aria-hidden="true" />
) : null}
```

`data-submenu` 保留（e2e 既有选择器兼容）。CSS 网格加 `arrow auto` 第三列（grid-template-areas `\"icon label arrow\" / \"icon desc arrow\"\`），颜色 `--text-tertiary`。

### 3.3 Composer.tsx（键盘）

`activeMenu === "plus"` 分支，Enter 分支拆岔：

```ts
if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
  e.preventDefault();
  const item = items[Math.min(plusHighlight, items.length - 1)];
  if (!item) return;
  if (hasPlusSubmenu(item.kind)) { openPlusSubmenu(item.kind === "skill-submenu" ? "skill" : "command"); return; }
  runPlusItem(item);
  return;
}
if (e.key === "ArrowRight") {
  const item = items[Math.min(plusHighlight, items.length - 1)];
  if (item && hasPlusSubmenu(item.kind)) {
    e.preventDefault();
    openPlusSubmenu(item.kind === "skill-submenu" ? "skill" : "command");
  }
  return;
}
```

`activeMenu === "plus-skill" | plus-command` 分支，Esc 分支后追加：

```ts
if (e.key === "ArrowLeft") {
  e.preventDefault();
  closePlusSubmenu();
  return;
}
```

（ArrowLeft 实测修正：React 合成事件不会从搜索框冒泡到 textarea——两者是兄弟不是祖先，Composer 里那段对搜索框按键是死代码；ArrowLeft 落在 PlusSubmenu 搜索框自己的 handler，Esc 分支同处。onClose → closePlusSubmenu：关子菜单 + 焦点回 textarea + 高亮不变——US3 全中。）

### 3.4 测试

- `plusMenu.test.ts`：`hasPlusSubmenu` 对四种 kind 断言（含 false 分支）→ 纯函数红。
- `e2e/plus-menu.spec.ts` 新增（真键盘 `input.press`，焦点用 `page.evaluate(document.activeElement)` 断言、顶层仍开、subitem 高亮）：
  - ArrowRight / Enter 两种进入（各一条，括起来参数或两条用例）；
  - ArrowLeft 退出子菜单（键盘往返）；
  - Esc 退出子菜单 + 二次 Esc 关顶层分层（**锁住现状**）；
  - 顶层 ArrowRight 在 attach 项上无反应（防回退）。

### 3.5 交付物

`changelog.d/20261207-122624-plus-menu-submenu-ux.changed.md`（箭头 UI）+ `.fixed.md`（键盘往返），各两行（zh 在前 en 在后）。

## 4. 风险与验证

| 风险 | 处置 |
|---|---|
| ArrowRight/ArrowLeft 在 textarea 里被默认光标移动吞掉 | Composer 分支 `e.preventDefault()`（该分支在 activeMenu=plus 内先命中） |
| 既有 Enter 用例（高亮 attach）被 Enter 拆岔误伤 | 拆岔只在 `hasPlusSubmenu(item)` 时改道，普通项原路径 |
| worktree e2e 端口 | 主线程可能占 5173 → `PI_E2E_PORT` 环境变量（pw 配置已支持） |
| JCEF 键盘差异（真机） | 归 MANUAL_TEST（app 内 Esc/Arr 键与桌面一致，问题清单） |
