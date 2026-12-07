# 任务清单：聊天区留白收窄（chat-area-width）

> 分支：`feat/chat-area-narrower` · 目录 `20261207-124340-chat-area-width`
> 规则：先补断言再改实现（断言红 → 实现绿）；每个任务标注覆盖的验收项。

## T1 立项三件套

- [x] **T1** 建 `specs/20261207-124340-chat-area-width/{spec,plan,tasks}.md`（本目录）。

## T2 断言先行（红）

- [ ] **T2** 新增 `web/e2e/chat-area-width.spec.ts`：
  - **US1** 1280px，真实 `fill` + `send-btn.click()` → 等 assistant 正文 →
    断言 `.message-col` 宽 > 780、`.composer-inner` 与消息列等宽（±1）、assistant
    `.item-body` 实渲染宽 > 780。（覆盖 US1 场景 1）
  - **US1** 1100/1280/1440 三档：`.message-col` 宽 > 780 且随视口单调不减。（场景 2）
  - **US2** 360/420/520/640/720/900：文档横向溢出 ≤ 0，发消息后复测 ≤ 0。（US2）
  - **US2** 360/680/900/1280：消息列与输入框左边界/宽度一致。（场景 3、同轴）
  - 先跑一次，确认 US1 断言在 780px 现状下**失败（红）**并记录输出。

## T3 实现（绿）

- [ ] **T3** `web/src/styles.css` `:root` 把 `--content-max: 780px` → `1040px`，
  加注释说明来由（仅此一处值 + 注释，不动任何选择器）。
- [ ] **T3b** 重跑 `web/e2e/chat-area-width.spec.ts`，US1 转绿；US2 用例仍绿。

## T4 全量回归

- [ ] **T4a** `cd web && npm run typecheck`（全量）
- [ ] **T4b** `cd web && npm test`（vitest 全量）
- [ ] **T4c** 相关 e2e：`chat-area-width.spec.ts` + `layout.spec.ts` + `layout-regressions.spec.ts`
  （只跑相关文件，不全量，避免并行任务互相拖成 flaky）。

## T5 交付

- [ ] **T5** `changelog.d/20261207-124340-chat-area-width.changed.md`（正好两行：中文在前、英文在后）。
- [ ] **T5b** 提交（conventional commits，无 AI/工具标识，作者 `57ggfk <57ggfk@users.noreply.github.com>`）。
- [ ] **T5c** 回传：改动/文件清单、spec 路径、实跑输出、取舍、需真机确认项。
