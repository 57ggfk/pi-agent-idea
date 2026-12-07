# 任务清单：write/edit 工具卡与 bash 卡片等高紧凑

> 分支：`release/0.5.12` · 目录 `20261208-072200-tool-card-height-align`
> 规则：先量像素再改样式，断言先红后绿。

- [x] **T1** 实测 bash 与 write/edit 卡片几何（头部高、整卡高、meta/按钮高、路径是否换行、计数宽）——定位到「对比」按钮 28px 与空壳 border-top 1px 两处来源
- [x] **T2** `styles.css`：新增 `.tool-card-head .tool-diff-btn`（height 20px / padding 0 6px / font-size var(--fs-xs) / line-height 1）与 `.tool-diff:empty { border-top: 0 }`
- [x] **T3** `web/e2e/tool-card-head-order.spec.ts`：新增用例锁头部等高、整卡等高、计数贴右、点计数不折叠
- [x] **T4** `web/e2e/features.spec.ts`：折叠态 `.tool-diff` 断言由「可见」改为「wrapper 在」
- [x] **T5** `web/src/lib/toolCardLayout.test.ts`：补 height:20px 与 `.tool-diff:empty` 两条单测
- [x] **T6** 门禁：typecheck 通过、vitest 886/886、playwright 相关 19/19 通过
- [x] **T7** 真机：PyCharm 2026.3 装新插件，空项目 untitled，同框截图对比 bash / write 卡头部高度
- [x] **T8** 用户验收：2026-12-08 用户目测确认「高度是一样的，通过了」
- [x] **T9** `changelog.d/20261208-072200-tool-card-height-align.fixed.md`：正好两行，中文在前英文在后
- [x] **T10** 提交到 `release/0.5.12` 并推送（不建 PR / 不合 main / 不发布）

## 需真机确认（已完成）

- [x] JCEF / PyCharm 里 bash 卡与 write 卡同框，头部第一条线等高（实测均 30px）
- [x] ±计数仍贴右（实测右边界 583 = 头部内容右边界），点计数不折叠
