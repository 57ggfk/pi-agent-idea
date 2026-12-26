# Feature Specification: 字体大小与聊天区宽度偏好（小/中/大/跟随 IDE、适中/窄/宽）

**Feature Branch**: `57ggfk/feat-font-size-width`
**Created**: 2026-12-26
**Status**: 已实现

**GitHub Issue**: [#37](https://github.com/57ggfk/pi-agent-idea/issues/37)

**Input**: Issue #37 ——「字体大小与聊天区宽度偏好：小/中/大/跟随 IDE、适中/窄/宽」。

## 背景与问题

工具窗 webview 的字体大小与聊天区宽度目前都写死：

- `web/src/styles.css` 有上百处硬编码 px `font-size`，用户无法按视力或 IDE 字号调节；
- 内容列上限 `--content-max` 固定 900px（R13），宽面板与窄面板下都无法再选更宽或更窄；
- `BridgeService.envInfo()` 下发的 `editorFontFamily` 取自 `UIUtil.getLabelFont().family`（IDE UI 标签字体），
  且 web 未消费，属误命名死字段。

本版只做**字号**和**聊天区最大宽度**，**不切换字体族**：`--font-ui` / `--font-mono` 字体栈保持不变。

## 关键设计取舍

1. **字号与字体族严格分离**：跟随 IDE 跟随的是字号数值，不改 `--font-ui` / `--font-mono`；
   `editorFontFamily` 字段保持原样不处理，避免越界改动字体族。
2. **跟随 IDE 的双字号来源**：聊天正文、输入框、代码块跟随 IDE **编辑器字号**（`--fs-editor`）；
   其余插件 UI（Tab、按钮、菜单、状态栏、弹层、卡片标题等）跟随 IDE **UI 字号**（`--fs-ui`）。
   IDE  fontSize / editorFontSize 已是逻辑 pt/px，JCEF CSS px 同为逻辑 px，先按 1:1 落地，真机再做 DPI 校准。
3. **固定档位与跟随共用同一变量轴**：小/中/大同时给出 `(editorFontSize, uiFontSize)` 一对逻辑值；
   所有 `--fs-*` 从 `--fs-ui` 派生，聊天正文/输入框/代码块改读 `--fs-editor`（代码块与行内代码按
   `--fs-editor` 的 0.92 倍缩放，保留代码比正文略小的既有观感）。
4. **宽度作用于共享内容列而非工具窗**：宽度偏好只改 `--content-max`，与 R13 的 10px gutter、
   `margin: 0 auto` 居中、消息列/输入框/队列/审批卡同轴契约保持一致。宽=撑满可用宽度并保留 10px 留白
   （`--content-max: none`），工具窗拉宽后仍可切换适中/窄/宽。
5. **双端契约与持久化**：偏好值经 `PiUserPrefs`（`config.getPrefs` / `config.setPrefs`）持久化，
   web 侧 `localStorage` 兜底（与主题/语言同一套两层方案）；IDE 字号经 `env` 与 `font` 事件下发。
   缺失/非法输入一律回退默认，下发字号夹取到安全区间防布局崩。
6. **即时生效**：字号变化由 `font` 事件推动 `document.documentElement.style` 变量实时更新，无需重启。

## 用户场景与验收

### US1 — 字体大小选项（Priority: P1）

1. **Given** 打开 Composer 的 Options 弹层，**When** 查看「字体大小」行，**Then** 顺序为
   **跟随 IDE / 小 / 中 / 大**（自动项在最左，与 Theme/Language 行一致），默认「中」（与当前 13px 基准一致）；
2. **Given** 选择小/中/大，**When** 量测计算后样式，**Then** `--fs-ui` 分别为 11.5 / 13 / 15px，
   `--fs-editor` 分别为 11.5 / 13 / 15px，`--fs-xs/sm/base/md/lg` 随 `--fs-ui` 派生，
   字体族 `font-family` 与变更前逐字一致；
3. **Given** 选择「跟随 IDE」，**When** IDE 下发 `{ editorFontSize: 16, uiFontSize: 13 }`，
   **Then** `.item-body`、`.composer-input`、`.markdown pre` 的计算字号等于 16px（代码块按 0.92 倍），
   而 `.options-menu`、`.btn-lbl`、`.status-bar` 等 UI 元素按 13px 档计算；
4. **Given** IDE 修改编辑器字号或 UI 字号，**When** 收到 `font` 事件，**Then** 对应变量即时更新，无需刷新页面；
5. **Given** `env` / `font` 事件缺失或含非法（NaN、负数、超大）数值，**When** 应用，**Then**
   保持默认档位或夹取到 `[9, 24]` 区间，页面不崩、不横向溢出。

### US2 — 聊天区宽度选项（Priority: P1）

1. **Given** 打开 Options 弹层，**When** 查看「聊天区宽度」行，**Then** 顺序为 **适中 / 窄 / 宽**，默认「适中」；
2. **Given** 选择适中/窄/宽，**When** 在 1280px 视口量测，**Then** `--content-max` 为 900px / 720px / none，
   消息列宽度分别为 900 / 720 / 撑满可用宽度（左右各保留 10px gutter）；
3. **Given** 工具窗拉宽或拉窄，**When** 切换三档，**Then** 消息列、输入框、队列列、审批卡仍同轴同宽，
   左右留白对称，10px gutter 不被破坏（不引入 `overflow: hidden` 掩盖溢出）；
4. **Given** 360 / 430 / 760 / 1280px 任一视口与任一字号/宽度组合，**When** 量测，
   **Then** 页面 `scrollWidth <= clientWidth`，弹层四边在 `.app` 内。

### US3 — 持久化与双端契约（Priority: P1）

1. **Given** 用户选了「大」与「宽」，**When** 刷新页面 / 重开工具窗 / 重启 IDE，**Then** 两项选择保持；
2. `web/src/bridge/types.ts`、`web/src/store/store.ts`、`PiUserPrefs.kt`、`BridgeService.kt` 与
   `web/src/bridge/mock.ts` 的偏好键、枚举、默认值一致；`env` 与 `font` 事件同时携带
   `editorFontSize` 与 `uiFontSize`。

## 范围外

- 不切换字体族（`--font-ui` / `--font-mono` 不变，不消费 `editorFontFamily`）；
- 不修改 IDE 工具窗宽度，仅改内容列最大宽度；
- 不改 Settings 区 Swing 界面，不改 #36 / #38 / #40 功能；
- DPI 100%/125%/150% 真机校准列为验收建议，本版按 1:1 逻辑字号落地。
