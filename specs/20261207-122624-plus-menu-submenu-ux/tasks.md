# 任务清单：加号菜单子菜单——右箭头展开提示 + 键盘导航进入/退出

> 分支：`feat/plus-menu-submenu-ux` · 目录 `20261207-122624-plus-menu-submenu-ux` · worktree `.worktrees/plus-menu-submenu-ux`
> 规则：先补断言再改实现（断言红 → 实现绿）；每任务标注覆盖 FR。

## T1 纯函数（先断言，红→绿）

- [x] **T1** `web/src/lib/plusMenu.ts` 导出 `hasPlusSubmenu(kind)`；`plusMenu.test.ts` 补断言：`skill-submenu`/`command-submenu` 为 true，`attach`/`file-ref`/`skill`/`command` 为 false（FR-1）

## T2 e2e 红（交互行为先锁）

- [x] **T2** `web/e2e/plus-menu.spec.ts` 新增用例（真键盘 press）：
  - 顶层 ArrowRight（skill 项）展开子菜单、activeElement = plus-submenu-search、首项 data-highlighted（FR-2）
  - 顶层 Enter（skill 项）同断言（FR-2）
  - 子菜单 ArrowLeft 关闭、activeElement = composer-input、上级原项高亮、顶层仍可见（FR-3）
  - 子菜单 Esc 关闭同断言（FR-3，**锁住现状**）+ 再按 Esc 关顶层分层（FR-4）
  - 顶层 ArrowRight（attach 项）无子菜单出现（FR-2 防回退）

## T3 PlusMenu 箭头（实现绿）

- [x] **T3** `PlusMenu.tsx`：`hasPlusSubmenu` 行尾渲染 `chev-right`（`data-testid="plus-menu-item-arrow" aria-hidden`），仅子菜单项（FR-1）
- [x] **T3b** `styles.css`：网格第三列 auto（`icon label arrow` / `icon desc arrow`），箭头 `--text-tertiary`、行高不变

## T4 Composer 键盘（实现绿）

- [x] **T4** `Composer.tsx` Enter 拆岔（子菜单项走 `openPlusSubmenu`，普通项不变）+ ArrowRight 展开（activeMenu=plus）+ ArrowLeft 退出（combined menu 分支）（FR-2/FR-3/FR-4）

## T5 交付物

- [x] **T5** `changelog.d/20261207-122624-plus-menu-submenu-ux.changed.md` + `.fixed.md`（各两行 zh 在前 en 在后）（R9）

## T6 门禁

- [x] **T6** `cd web && npm run typecheck` 绿；`npm test`（vitest 全量）绿；`PI_E2E_PORT=5199 npx playwright test`（或 5173 空闲时直跑）绿；提交（docs 与 code 分开，conventional commits，作者 57ggfk）
