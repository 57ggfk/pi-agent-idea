# 任务清单：edit/write 头部去掉时间、±计数移最右

> 分支：`feat/edit-diff-count-position` · 目录 `20261207-124311-edit-count-position`
> 规则：先补断言再改实现（断言红 → 实现绿）。

- [ ] **T1** 新建 `web/e2e/tool-card-head-order.spec.ts`：时长移除+不外溢（FR-1/2）、计数最右几何（FR-3/4）、长路径 ellipsis 不挤走计数（FR-5，`?longPath=1` 夹具）、真点击（FR-6）——先跑**红**
- [ ] **T1b** 紧凑化整体成立：e2e 注入「工具调用框紧凑化」收窄值（head 5px 10px / gap 6px / icon 20×20）复验计数右对齐、右侧 10px 视觉间距、长路径省略
- [ ] **T2** `features.spec.ts`：把「点 `.tool-duration` 不折叠」适配为「点 `.tool-diff-stat` 不折叠」
- [ ] **T3** `ToolCard.tsx`：`isWriteOrEdit` 守卫时长；`tool-diff-stat` 移进 `tool-meta` 末尾（FR-1/3）
- [ ] **T4** `styles.css`：仅更新 `.tool-diff-stat` 与 `.tool-meta` 两处过时注释（最右锚点语义）；不新增 class、不动公共容器（FR-4/5/7）
- [ ] **T5** `changelog.d/20261207-124311-edit-count-position.changed.md`：正好两行，中文在前英文在后
- [ ] **T6** 门禁：typecheck 全量、vitest 全量、playwright 只跑 tool-card-head-order + features 全绿
- [ ] **T7** 提交（conventional，作者 57ggfk）；**不 push / 不建 PR / 不合 main / 不发布**

## 需真机确认（本任务不启动 IDE）

- [ ] JCEF 里 write/edit 头部：`0.0s` 消失、计数贴右、右侧间距与原时长一致、长路径省略号预算变宽
- [ ] 与原生滚动/悬浮交互无回归（点计数不折叠在 JCEF 里手感一致）
