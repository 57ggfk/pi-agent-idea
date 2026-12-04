# 任务清单：提示词模板管理面板

> 分支建议：`feat/prompt-templates` · 目录 `20261204-013800-prompt-templates`
> 规则：先补断言再改实现（断言红 → 实现绿）；每个任务标注覆盖的 FR。

## T1 契约（双端同步，一次改动）

- [x] **T1** `web/src/bridge/types.ts` BridgeMethod +4（`manage.promptsList` /
  `manage.promptRead` / `manage.promptSave` / `manage.promptDelete`）；
  `web/src/manage.ts` manageApi +4 与结果类型（FR-2、FR-3、FR-4、FR-5）

## T2 前端纯逻辑（先断言，红→绿）

- [x] **T2** 新建 `web/src/lib/prompts.ts` + `prompts.test.ts`：
  `validatePromptName()`（名字规则 + 拒绝 `/` `\\` `..`）、
  `frontmatterBalanced()`（以 `---` 开头必须有闭合行）、
  `describeTemplate()`（front-matter description / argument-hint 抽取，
  缺省取正文首行）（FR-3、FR-4、FR-6）

## T3 bridge mock（先断言，红→绿）

- [x] **T3** `web/src/bridge/mock.ts` 内存版 prompts 存储 + 4 方法实现
  （含非法名拒绝、读写 roundtrip、删除），`mock.test.ts` 断言
  （FR-2、FR-3、FR-5、FR-6）

## T4 PromptsPanel 组件（先断言，红→绿）

- [x] **T4** 新建 `web/src/components/manage/PromptsPanel.tsx`：
  user/project 分组列表、三态（loading/error/empty）、新建表单、
  行内编辑（读取→textarea→保存）、删除确认、reload 提示条
  （复用 `restartPiProcess`）、OutcomeBanner 错误呈现
  （FR-1、FR-2、FR-4、FR-5、FR-7、FR-8）；`PromptsPanel.test.tsx`

## T5 tab 注册 + i18n

- [x] **T5** `ManageView.tsx` 加「提示词」tab（Skills 之后）；
  `i18n/locales/{zh,en}.ts` 全部新文案（FR-1、FR-9）

## T6 Kotlin 后端（先断言，红→绿）

- [x] **T6** `PiManage.kt`：`promptsList`（两目录、只收直接子 .md、
  解析 front-matter）、`promptRead`、`promptSave`（备份 .bak →
  front-matter 闭合校验 → canonical path 防穿越 → 写）、
  `promptDelete`；`BridgeService.kt` 分发 +4；项目 scope 走 trust 门
  （FR-2、FR-4、FR-6、FR-8）；`PiManagePromptsTest` 全覆盖

## T7 changelog 碎片

- [x] **T7** `changelog.d/20261204-013800-prompt-templates.added.md`：
  正好两行（中文在前、英文在后）（FR-9 之外的贡献纪律）

## T8 门禁与收尾

- [x] **T8** `cd web && npm run typecheck && npm test`；
  `gradlew test`（或至少 :test 跑 Kotlin 新测试）；相关 e2e；
  全绿后提交（conventional commits，引用 issue `(#N)`）
