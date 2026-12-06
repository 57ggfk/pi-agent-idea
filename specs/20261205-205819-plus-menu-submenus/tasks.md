# 任务清单：Composer「+」加号菜单优化——子菜单 + 搜索 + 悬浮信息卡

> 分支建议：`feat/plus-menu-submenus` · 目录 `20261205-205819-plus-menu-submenus`
> 规则：先补断言再改实现（断言红 → 实现绿）；每个任务标注覆盖的 FR。

## T1 纯逻辑层（先断言，红→绿）

- [x] **T1** `web/src/lib/plusMenu.ts` + `plusMenu.test.ts`：
  - `splitSearchKeywords`：多空格/首尾空格/空串/单关键字（FR-3）
  - `matchesSearchKeywords`：双关键字 AND、单关键字不命中全空、清空恢复全显、`_src` 命中项目相对路径、大小写不敏感、**描述里的词不命中**（FR-2/FR-4）
  - `skillPathDisplay`：project → 项目相对；user → `~` 短路径；其余 → 全路径；displayPath 缺失回退重算（FR-5）
  - `skillHoverInfo` / `commandHoverInfo`：技能四要素、命令三要素无路径行（FR-7）
  - `buildTopLevelEntries`：恰好四项（attach/file-ref/skill-submenu/command-submenu）；技能条目 `searchPath` 已预算；命令过滤 `source === "skill"`、内置 7 条（FR-1/FR-13）

## T2 hover 卡片组件

- [x] **T2** `web/src/components/HoverInfoCard.tsx`（新）：多行渲染（标题/路径/meta）、定位复用 `placeTooltip` 实测—钳制（卡片真实尺寸）、350ms 延迟、pointerout/Esc/滚动关闭（FR-6/FR-9）

## T3 子菜单组件

- [x] **T3** `web/src/components/PlusSubmenu.tsx`（新）：kind 参数化；搜索框（autofocus、placeholder 本地化）+ 列表 + 三态（loading 底部 / failed 重试 / empty 与 no-match 双文案）；几何实测 `.app` 钳制（FR-2/FR-3/FR-12）

## T4 Composer 接线

- [x] **T4** `Composer.tsx`：`activeMenu` 扩 `plus-skill` / `plus-command`（FR-10）；子菜单打开焦点进搜索框；键盘分支（↑/↓ 子菜单内导航、Enter、Esc 分层关）；顶层五项渲染改四项；`onSelect` 执行复用既有 handlers（FR-1/FR-8）

## T5 i18n

- [x] **T5** 键落 `zh.ts` + `en.ts`（清单见 plan §2.4，7 键）；编译期同步检查绿（FR-11）

## T6 e2e 更新与新增

- [x] **T6** `web/e2e/plus-menu.spec.ts`：更新结构断言（顶层恰好 4 项）；新增——子菜单开关与互斥、Esc 分层、点外部全关、搜索过滤/空态/清空恢复、键盘导航与插入、悬浮卡出现/消失/键盘切换/内容、320px 几何（FR-2…FR-9 验收）

## T7 交付物

- [x] **T7** `changelog.d/` 碎片一条（两行：zh/en）；`MANUAL_TEST.md` 真机条目（JCEF 子菜单/卡片、三形态路径取证）（用户偏好：坑沉淀进提示词/记忆另行处理）

## T8 门禁

- [x] **T8** `cd web && npm run typecheck && npm test` 全绿；`npx playwright test` 全绿（含 load 已有 flaky 排查记录）；不涉及 Kotlin，无需 gradle 门禁