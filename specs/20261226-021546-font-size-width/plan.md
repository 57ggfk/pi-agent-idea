# Implementation Plan: 字体大小与聊天区宽度偏好

**Feature**: [`spec.md`](./spec.md) · **Tasks**: [`tasks.md`](./tasks.md)

## 架构与契约

### Kotlin → web 字号契约

- `BridgeService.envInfo()` 新增 `editorFontSize` / `uiFontSize`（Double，逻辑字号）；
  `editorFontFamily` 保持原样不动。
- `BridgeService.wireFontEvents()` 仿照 `wireThemeEvents()` 订阅：
  - `EditorColorsManager.TOPIC` → `EditorColorsListener.globalSchemeChange`
  - `UISettingsListener.TOPIC` → `uiSettingsChanged`
  推送 `t="event", name="font", data={ editorFontSize, uiFontSize }`。
- 2023.3 基线兼容：`editorFontSize2D` / `fontSize2D` 通过反射或 `runCatching` 读取，
  回退到 `editorFontSize` / `fontSize`；必要时用 `verifyPlugin` 验证 233/241/当前基线。
- 偏好持久化：`PiUserPrefs` 新增 `fontSizePreference`（`small|medium|large|ide`，默认 `medium`）
  与 `chatWidthPreference`（`medium|narrow|wide`，默认 `medium`），经 `config.getPrefs` / `setPrefs` 读写。

### web 侧变量方案

```
:root {
  --fs-ui: 13px;      /* JS 写入，跟随 IDE 时为 ideUiFontSize */
  --fs-editor: 13px;  /* JS 写入，跟随 IDE 时为 ideEditorFontSize */
  --fs-xs: calc(var(--fs-ui) * 0.846);
  --fs-sm: calc(var(--fs-ui) * 0.923);
  --fs-base: var(--fs-ui);
  --fs-md: calc(var(--fs-ui) * 1.077);
  --fs-lg: calc(var(--fs-ui) * 1.231);
  --content-max: 900px;
}
```

- 把 `styles.css` 中散落的硬编码 `font-size: 10/10.5/11/11.5/12/12.5/13/14/15px` 收口到
  `--fs-xs` / `--fs-sm` / `--fs-base` / `--fs-md` / `--fs-lg`；装饰性大号（空态 π 44px、图标 20px）保留。
- 聊天正文 `.item-body`、`.composer-input`、`.composer-input-wrap` 改读 `--fs-editor`；
  `.markdown pre`、`.markdown code` 与 `.item-body code:not(pre code)` 按
  `calc(var(--fs-editor) * 0.92)`；`.markdown h1..h3` 由 `--fs-md` 派生。
- 宽度偏好只写 `--content-max`：适中 `900px`、窄 `720px`、宽 `none`；
  所有共享列（`.message-col` / `.composer-inner` / `.queue-col` / `.approval-card` / `.sessions-list`）
  已引用该变量，无需改列结构。

### 字号夹取与默认值

- `clampFontSize(value)`：仅接受有限数值，夹取到 `[9, 24]`；缺失/非法回退 13。
- 固定档位 `small / medium / large` 的 editor/ui 字号均为 11.5 / 13 / 15；
  `ide` 档在 `env` / `font` 事件到达前显示 13px，到达后按双字号更新。
- 偏好枚举非法时回退 `medium`。

## 测试策略

- 先红：`web/src/lib/fontSizeWidth.test.ts`（档位、夹取、变量映射、持久化回退）、
  `web/e2e/font-size-width.spec.ts`（计算后字号/宽度、字体族不变、持久化、360/430/760/1280 无溢出与几何对齐）。
- 后绿：实现 store / CSS / OptionsPopover / Kotlin / mock / i18n / JCEF 规则 / changelog。
- 验证命令：`npm test`、`npm run typecheck`、针对性 Playwright、相关 Gradle 测试与 `./gradlew build`、
  可行时 `./gradlew verifyPlugin`。
