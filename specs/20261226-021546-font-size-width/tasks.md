# Tasks: 字体大小与聊天区宽度偏好

**Feature**: [`spec.md`](./spec.md) · **Plan**: [`plan.md`](./plan.md)

## T1 — JCEF 规范先行 + 红断言

- [x] `docs/JCEF_UI_SPEC.md` 追加 R21（字号变量与宽度档位规则、反例、验证方法）。
- [x] `web/src/lib/fontSizeWidth.test.ts`：档位表、clamp、非法输入、CSS 变量映射与持久化读写。
- [x] `web/e2e/font-size-width.spec.ts`：Options 顺序、计算字号/最大宽度、字体族不变、IDE 双字号、
      font 事件即时生效、持久化、360/430/760/1280 无溢出与同轴几何。
- **验证**：红（实现未改时失败）。

## T2 — 双端契约与持久化

- [x] `web/src/bridge/types.ts`：`BridgeEventName` 加 `font`，`EnvInfo` / `ThemeEventData` 旁新增 `FontEventData`。
- [x] `web/src/store/types.ts`：`FontSizePreference` / `ChatWidthPreference` 与 store 接口。
- [x] `PiUserPrefs.kt` + `BridgeService.kt`：偏好字段、`envInfo` 字号、`wireFontEvents()` 与 233 兼容回退。
- [x] `web/src/bridge/mock.ts`：偏好与 `env` / `font` 事件镜像，支持 e2e 注入字号。

## T3 — CSS 变量与 UI

- [x] `web/src/styles.css`：`--fs-ui` / `--fs-editor` 派生变量，硬编码字号收口，聊天正文/输入框/代码块切 `--fs-editor`。
- [x] `web/src/store/store.ts`：字号/宽度状态、`applyDocumentFont()` / `applyDocumentChatWidth()`、
      `font` 事件与 `env` / `config.getPrefs` 初始化、持久化。
- [x] `OptionsPopover.tsx` + i18n：字体大小（跟随 IDE/小/中/大）与聊天区宽度（适中/窄/宽）两行。

## T4 — 绿断言、记账与交付

- [x] `npm test`、`npm run typecheck`、针对性 Playwright、完整相关回归套件全绿。
- [x] Gradle 相关测试、`./gradlew build`、`./gradlew verifyPlugin`（可行时）。
- [x] 两条 `changelog.d/*-font-size.added.md` 与 `*-chat-width.added.md`，各两行中文在上英文在下。
- [x] 本地 conventional commit（作者/提交者 `57ggfk <57ggfk@users.noreply.github.com>`），不 push、不开 PR。
- [x] 汇总命令、结果、截图/量测证据、真机 DPI 校准建议与未验证项。
