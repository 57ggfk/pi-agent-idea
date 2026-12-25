# Tasks: 发送模式仅用于流式

**Feature**: [`spec.md`](./spec.md) · **Plan**: [`plan.md`](./plan.md)

## T1 — 先补自动化断言（红）

- [ ] `web/src/store/store.sendMode.test.ts`：覆盖 US1–US4 全部状态机断言（空闲、默认 steer、
      记忆与旧 auto 迁移、immediate 顺序、失败、快速连点、会话切换、队列保留）。
- [ ] `web/e2e/streaming-send-mode.spec.ts`：三选项、默认 steer、immediate 打断、记忆与队列保留。
- [ ] 更新 `web/e2e/chat.spec.ts` 的旧 `send-mode-auto` 断言为新契约。
- **验证**：`cd web && npm test` 与针对性 Playwright 应因实现未改而失败（红）。

## T2 — 双端契约与偏好持久化

- [ ] `web/src/store/store.ts`：`SendMode` 改为 `"immediate" | "steer" | "followUp"`，
      新增 `DEFAULT_SEND_MODE` / `isSendMode` / `sendMode` / `setSendMode` / `sessionEpoch`，
      `init()` 读取 `config.getPrefs().sendMode`。
- [ ] `src/main/kotlin/dev/pi/agent/process/PiUserPrefs.kt` 与 `BridgeService.kt`：
      `sendMode` 偏好读写，旧 `auto` 迁移为默认 `steer`。
- [ ] `web/src/bridge/mock.ts`：`config.getPrefs` / `setPrefs` 镜像 `sendMode`，
      `abort` 与 `prompt` 支持 immediate 场景（失败/超时/顺序探针）。
- **验证**：TypeScript 类型检查、Kotlin 编译/测试。

## T3 — 发送状态机与 UI

- [ ] `store.sendImages`：空闲固定直接发送；流式 `immediate` 走 abort→idle→prompt，
      失败/超时/会话切换/快速连点处理；队列保持 `pauseReason = "aborted"`。
- [ ] `Composer.tsx` 从 store 读 `sendMode`，删除本地 `"auto"` 状态；
      `SendButton.tsx` 三选项、删除 auto→steer 副作用、active 标签与禁用态同步。
- [ ] `web/src/i18n/locales/{zh,en}.ts` 同步文案与错误提示。
- **验证**：`npm test`、`npm run typecheck`、针对性 Playwright（绿）。

## T4 — 记账与交付

- [ ] `changelog.d/<timestamp>-streaming-send-mode.changed.md`（正好两行，中文在上、英文在下）。
- [ ] 本地 conventional commit（作者/提交者 `57ggfk <57ggfk@users.noreply.github.com>`，不带 AI/工具标识）。
- [ ] 汇总测试命令、实际结果、未验证项与真机验收建议；不 push、不开 PR。
