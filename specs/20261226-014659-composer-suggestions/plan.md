# Implementation Plan: Composer 内联推荐语

**Spec**: spec.md · **Branch**: `57ggfk/feat-composer-suggestions-v2` · **Created**: 2026-12-26

## 现状（已核对）

- `web/src/components/Composer.tsx`：`.composer-input-wrap` 内有 `.composer-mirror` 覆盖层与 `.composer-input` textarea；`onKeyDown` 已按 `activeMenu` 分层处理 `Tab`（plus / at / slash），最后才是 Enter 与 editing Esc。
- `web/src/store/store.ts`：`handlePiEvent` 在 `agent_start` / `agent_settled` / `extension_ui_request` / 通用事件更新状态，`applyQueueState` 更新 `queue.paused` / `pauseReason`；`isStreaming`、`aborted`、`approvals`、`retryInfo`、`piStatus`、`items` 均已在 store 中。
- `src/main/kotlin/dev/pi/agent/title/TitleGenerator.kt`：已解决 Windows `cmd /c` 的 argv 换行/引号/`%` 陷阱、GUI 启动 IDE 无 TTY 的 stdin EOF、输出管道孤儿进程、Node PATH 合并三类真机问题；`suggestion` 复用同一套 `OsProcess.decodeOutput` + `PiLocator.spawnCommand` + 临时文件策略。
- `BridgeService.dispatch` 与 `web/src/bridge/types.ts` 的 `BridgeMethod` 是双端契约真源；`web/src/bridge/mock.ts` 提供 e2e 替身。

## 技术方案

### D1 本地规则（`web/src/lib/composerSuggestions.ts`）

纯函数 `localSuggestion(context: SuggestionContext, locale: string): string | null`，全部文案经 `en` / `zh` 词条（i18n key 前缀 `composer.suggestion.`）。上下文形状：

```ts
interface SuggestionContext {
  piStatus: "notStarted" | "starting" | "running" | "exited";
  isStreaming: boolean;
  aborted: boolean;
  paused: boolean;
  pauseReason: string | null;
  approvalCount: number;
  retryInfo: { errorMessage: string } | null;
  lastErrorText: string;
  lastAssistantText: string;
  locale: string;
}
```

优先级：等待用户回答/授权 → 队列暂停/中断 → 重试/网络或超时/限流/鉴权/模型不可用/通用错误 → 中止收尾 → 任务完成/等待下一步。错误分类用小写关键词匹配（例如 `timeout|etimedout|econnreset|network|fetch failed` → network；`429|rate limit|quota` → rateLimit；`401|403|unauthorized|api key|auth` → auth；`model not found|unknown model|provider_not_found|no model` → model）。无明确信号时返回通用「继续/补充」建议，不返回 null（除非不在可触发状态）。

### D2 模型一次性生成（Kotlin `PiSuggestionGenerator.kt` + 桥 `suggestion.generate`）

- `buildCommand(piPath, provider, modelId)` 返回 `PiLocator.spawnCommand(piPath, listOf("--no-session", "--no-tools", "--no-extensions", "--no-mcp", "-p", "--system-prompt", SYSTEM_PROMPT) + provider/model)`；`SYSTEM_PROMPT` 单行、无 `"` 与 `%`，要求「只输出一条不超过 20 词的下一步建议，与用户同语言，禁止解释、引号、代码块」。
- `prompt(context)` 把截取后的最近用户/助手文本与状态线索拼成 stdin 负载（各段按 code point 裁剪：user 600、assistant 400），绝不进 argv。
- `cleanOutput(raw)` 取首个非空行、去包裹引号、压平空白、截断至 120 字符；空 / 含换行残留 / 答案与 system prompt 元话语冲突时返回 null。
- `generate(...)` 复用 `TitleGenerator.run` 的临时文件 + `waitFor(15s)` + `descendants().destroyForcibly()` + `OsProcess.decodeOutput` + `OsProcess.augmentPathEnv` 策略；返回 `{suggestion: …}` 或 `{error: …}`，永不抛异常。
- `BridgeService` 新增 `"suggestion.generate" -> suggestionGenerate(params, instanceId)`，与 `titleGenerate` 同样从 `PiProcessManager.stateOf(instanceId)` 取 pi 路径；`web/src/bridge/types.ts` 同步加入 `BridgeMethod`。
- `mock.ts` 实现 `suggestion.generate`：支持 `?suggestionfail=1` / `?suggestiontext=...` 便于 e2e 验证回退与模型增强。

### D3 触发与请求序号（store）

新增 `composerSuggestion: { text: string; source: "local" | "model"; seq: number } | null` 与内部 `suggestionSeq`。`shouldSuggest(state)` 条件：
- `piStatus === "running"`，且（`!isStreaming` 或 `approvals.length > 0`），且 `pendingSwitch == null`，且 `editing == null`；
- 触发点：`agent_settled`、`extension_ui_request`（dialog）、`message_update` 的 `assistantMessageEvent.type === "error"`、`message_end` 带 `errorMessage`、以及 `queue` 事件（暂停/中断）。
- 每次触发递增 `suggestionSeq`：先同步算 `localSuggestion` 并写入 store；若 `piStatus === "running"`，随后 fire-and-forget 调 `suggestion.generate`（45s web deadline，Kotlin 15s 进程超时），成功且 `seq` 未过期、状态仍可触发、草稿仍为空时替换为模型建议；任何异常静默忽略。
- `hideSuggestion()` 在 `agent_start`、`send`、`abort`、会话切换、新建、`composerResetSeq`、草稿非空时把 `composerSuggestion` 置空并使 `suggestionSeq` 失效。
- 语言切换（`language` 变化）时若当前建议来自 local，则按新语言重算。

### D4 交互与几何（Composer + CSS + JCEF_UI_SPEC）

- 只在 `text === "" && images.length === 0 && composerSuggestion && !activeMenu` 时渲染 `.composer-suggestion` 于 `.composer-input-wrap` 内（`.composer-input` 之上、`.composer-mirror` 之下或同层）。
- 灰字 `color: var(--text-tertiary)`，`white-space: nowrap; overflow: hidden; text-overflow: ellipsis` 限宽，右侧 `Tab` 徽标 `white-space: nowrap; flex-shrink: 0` 不竖排（遵守 R7）；`pointer-events: none` 于文本，徽标 `pointer-events: auto`。
- 徽标用 `tip(t("composer.suggestion.accept"))` 提供「接受建议」/「Accept suggestion」悬停提示，`onMouseDown={(e) => e.preventDefault()}` 保住焦点，`onClick` 调 `acceptSuggestion()`。
- `onKeyDown`：在菜单分支之后、Enter 之前，若 `e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && suggestionVisible`，则 `e.preventDefault(); acceptSuggestion(); return;`；若 `Esc` 且建议可见，则 `e.preventDefault(); hideSuggestion(); return;`。`acceptSuggestion()` 调用 `applyText(suggestion.text)` 与 `hideSuggestion()`，不调用 `doSend()`。
- `onChange` 里若 `e.target.value !== ""` 调 `hideSuggestion()`；`doSend()` 开头调 `hideSuggestion()`。

### D5 测试先行

1. 先写 `web/src/lib/composerSuggestions.test.ts`（规则状态矩阵、双语、错误分类）、`web/src/store/composerSuggestion.test.ts`（触发/隐藏/回退）、`web/e2e/composer-suggestions.spec.ts`（Tab / 点击 / 不自动发送 / 草稿 / 流式 / 几何 / 无建议 Tab 焦点）与 `src/test/kotlin/dev/pi/agent/suggestion/PiSuggestionGeneratorTest.kt`（argv/stdin/cleanOutput/fake pi 成功与失败）；运行确认红。
2. 再实现 D1–D4，直至全绿。

## 风险与规避
- Windows `cmd /c` 的参数截断：与 `TitleGenerator` 同样，prompt 和上下文全部走 stdin 文件，argv 只含单行无引号无 `%` 的常量与 provider/model。
- 模型建议到达与用户开始输入竞态：接受时读 `usePiStore.getState().composerSuggestion` 与 `textRef.current`，草稿非空即放弃；异步回填前再次校验 `seq` 与草稿。
- 模型调用开销：一次触发最多一次 one-shot 调用，超时 15s，且仅在空闲/等待/错误态触发；流式期间不调用。
- 建议遮挡输入：仅在空草稿时显示且 pointer-events 只给徽标，文本不参与 textarea 测量；E2E 断言建议 rect 在 `.composer-box` 内、宽度不溢出、徽标不竖排、输入仍可聚焦。
