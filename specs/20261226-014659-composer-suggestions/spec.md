# Feature Specification: Composer 内联推荐语（按 Tab 或点击徽标接受建议）

**Feature Branch**: `57ggfk/feat-composer-suggestions-v2`  
**Created**: 2026-12-26  
**Status**: Draft → Implemented  
**GitHub Issue**: #42

**Input**: Issue #42「Composer 内联推荐语：按 Tab 或点击徽标接受建议」——当 pi 完成一轮、等待下一步或报错时，在输入框内以灰色内联文本给出一条可一键接受的后续建议；采用本地规则 + 当前模型额外生成的混合方案。

## User Scenarios & Testing (mandatory)

### User Story 1 - 空闲时得到一条可一键填入的后续建议 (Priority: P1)

用户发送任务、pi 完成并空闲后，输入框内出现一条灰色内联建议与 `Tab` 徽标；按 `Tab` 或点击徽标后，建议文字填入输入框（不自动发送），用户可继续编辑或自行发送。若已有草稿、正在流式执行且未等待用户、或当前没有建议，则不影响输入与焦点切换。

**Why this priority**: 一轮对话结束后，用户常常不知道下一步该问什么；把「继续排查 / 补测试 / 解释改动」这类后续动作放在输入位置，比外挂按钮更贴合输入流，且不打断正常输入。

**Independent Test**: `?pistate=1` 打开面板 → 发送一条消息 → 等待 pi 结束 → 输入框出现灰色建议与 `Tab` 徽标 → 按 `Tab` → 输入框变为建议文本且 transcript 未新增消息。

**Acceptance Scenarios**:
1. Given pi 空闲且输入框为空，When 结束一轮对话，Then 输入框显示灰色内联建议与 `Tab` 徽标，悬停徽标提示「接受建议」/「Accept suggestion」。
2. Given 建议可见，When 按 `Tab` 或点击徽标，Then 建议文本填入输入框、建议隐藏、不自动发送。
3. Given 输入框已有草稿，When pi 完成一轮，Then 不显示建议、不覆盖草稿。
4. Given 没有建议，When 在输入框按 `Tab`，Then 保持浏览器默认焦点切换行为（不 preventDefault）。
5. Given 建议可见，When 用户键入、按 `Esc` 或发送消息，Then 建议立即隐藏。

### User Story 2 - 本地规则离线、快速、双语可读 (Priority: P1)

没有模型输出或模型调用失败时，本地规则根据最近一轮对话状态给出中文或英文建议，覆盖任务完成 / 等待下一步、队列暂停 / 中断、网络 / 超时、API 错误 / 限流 / 鉴权、模型不可用、等待用户回答 / 授权、错误 / 中止收尾等状态。规则必须 i18n，中文与英文文案都符合对应语言习惯。

**Why this priority**: 本地规则是零成本、零延迟的兜底，也是无凭据 / 离线 / 模型超时场景的唯一建议来源；文案质量直接决定功能有没有用。

**Independent Test**: 对每类状态输入构造规则上下文，断言中英文各自产出对应文案；无匹配时不强行展示无意义的建议。

**Acceptance Scenarios**:
1. Given 一轮正常回复完成，When 生成建议，Then 给出「继续推进 / 补充说明」类建议（中文/英文各一套）。
2. Given 队列暂停或运行中断，When 生成建议，Then 给出恢复 / 重排队列相关建议。
3. Given 网络或超时错误、API 错误 / 限流 / 鉴权、模型不可用，When 生成建议，Then 给出与错误类型对应的修复 / 重试建议，不把错误当成功。
4. Given 存在待回答的问题或授权请求，When 生成建议，Then 给出回应 / 授权相关建议。
5. Given `?locale=zh` 与 `?locale=en`，When 同一状态触发规则，Then 文案分别来自 `zh` / `en` 词条，不含另一语言或 `⟦...⟧` 缺失标记。

### User Story 3 - 当前模型可选增强，失败静默回退 (Priority: P2)

本地规则之外，插件可异步调用当前 provider/model 的一次性 `pi -p` 生成一条更贴合上下文的建议；该调用必须 ephemeral（`--no-session --no-tools --no-extensions --no-mcp`）、stdin 传截取上下文、有超时、清理输出与临时文件，不污染 transcript 或会话列表；失败、超时、无凭据时静默回退本地规则，不向用户报错。

**Why this priority**: 模型生成能让建议更贴近真实上下文，但不能以延迟、token 浪费或会话污染为代价；本地规则必须始终可用。

**Independent Test**: 调用 `suggestion.generate` 的 argv 断言含四项 ephemeral 开关和当前 provider/model、无换行/引号/%；fake pi 成功返回清洗后的建议；非零退出 / 超时 / 无凭据返回 error 且前端仍显示本地规则。

**Acceptance Scenarios**:
1. Given 当前会话已选中 provider 与 model，When 请求模型建议，Then 一次性进程使用相同 provider/model，且会话列表与 transcript 不变。
2. Given 一次性进程输出带引号、解释或多余行，When 清洗输出，Then 只保留单行、合理长度的建议文本。
3. Given 进程失败、超时、无凭据或未知桥方法，When 前端收到错误，Then 静默保留本地规则建议，不显示错误提示。

### User Story 4 - 触发时机克制，流式执行中不打扰 (Priority: P1)

只在 Agent 空闲、等待用户回答 / 授权、错误或中止后生成建议；流式执行中且未等待用户时不生成，避免每收到一个 token 就抖动建议。

**Why this priority**: 建议是「下一步」提示，不是流式状态栏；执行中弹出会遮挡输入、破坏专注，还会浪费一次模型调用。

**Independent Test**: 发送后 streaming 期间不存在建议；`agent_settled` / 错误 / 授权挂起后出现建议；`agent_start` 后建议立即消失。

**Acceptance Scenarios**:
1. Given `isStreaming === true` 且没有等待用户的授权 / 问题，When 处理事件，Then 不生成建议且隐藏已有建议。
2. Given `agent_start` 到来，When 建议正在显示，Then 建议隐藏。
3. Given `agent_settled`、错误消息或待处理授权，When 状态稳定，Then 触发建议生成。

## Edge Cases
- 无草稿但已有图片附件：不视为空输入，不显示建议（避免附件旁出现无关文字）。
- 会话切换 / 新建会话 / 重置草稿：请求序号失效，旧异步结果不得回填到新会话。
- 语言切换：本地规则建议立即按新语言重算，或在下一次触发时采用新语言；不显示旧语言的残留。
- 输出含换行、代码块、引号、`%`、超长文本：一次性进程输出清洗为单行短句；不符合安全约束则丢弃。
- pi 未启动 / 正在启动 / 已退出：不触发模型调用；本地规则仍可在空闲态给出建议（若状态可判定）。
- 菜单（`@` / `/` / `+`）打开时：Tab 先归菜单所有，建议不抢占。

## Requirements (mandatory)

### Functional Requirements
- FR-001: 系统 MUST 采用「本地规则 + 当前模型额外生成」混合方案；本地规则立即可用，模型生成仅作增强且失败静默回退。
- FR-002: 本地规则 MUST 离线、无 token、完整 i18n（`zh` / `en`），覆盖任务完成 / 等待下一步、队列暂停 / 中断、网络 / 超时、API 错误 / 限流 / 鉴权、模型不可用、等待用户回答 / 授权、错误 / 中止收尾。
- FR-003: 模型生成 MUST 参考 `TitleGenerator.kt` 的 one-shot `pi -p` 思路：`--no-session --no-tools --no-extensions --no-mcp`、当前 provider/model、stdin 传截取上下文、超时终止进程树、清洗输出、删除临时文件，不污染 transcript / 会话列表。
- FR-004: 触发时机 MUST 为 Agent 空闲、等待用户回答 / 授权、错误或中止后；流式执行中且未等待用户时 MUST NOT 生成。
- FR-005: 建议 UI MUST 为灰色内联文本 + `Tab` 徽标；按 `Tab` 或点击徽标接受并填入输入框，MUST NOT 自动发送；徽标悬停提示「接受建议」/「Accept suggestion」。
- FR-006: 已有草稿时 MUST NOT 显示或覆盖草稿；输入 / `Esc` / 发送后 MUST 隐藏；无建议时 `Tab` MUST 保持正常焦点切换。
- FR-007: 双端契约（桥方法名、参数、返回字段）MUST 在 `BridgeService.kt` 与 `web/src/bridge/types.ts` 同一次改动同步。
- FR-008: 每个用户可见变化 MUST 在 `changelog.d/` 写一条正好两行（中文在上、英文在下）的碎片。
- FR-009: UI 改动 MUST 先在 `docs/JCEF_UI_SPEC.md` 追加规则（含反例与验证方法），再改实现。

## Key Design Decisions
- **混合与时序**：本地规则同步产出，立即可见；模型建议异步到达，仅当本地规则已显示、草稿仍为空、触发序号未变且不在流式执行时替换该条建议。这样既保证零延迟，又不会因为模型超时让用户等不到任何东西。
- **状态输入**：规则不猜测 pi 内部错误码，而是从前端已持有的证据推导——`queue.paused` / `pauseReason`、`approvals.length`、`retryInfo`、`aborted`、最近一条 `isError` 系统/助手消息文本、以及 `piStatus`。错误子类按关键词分类（网络/超时、限流、鉴权、模型不可用），未命中归为通用错误。
- **交互层**：建议行作为 `.composer-input-wrap` 内、覆盖在 textarea 之后的独立层（`position: absolute`），只在空草稿时渲染，指针事件仅落在徽标上；内联文本用 `var(--text-tertiary)`，不参与 textarea 的镜像测量，因此不会改变输入框高度或 `@path` 药丸的换行。
- **触发收口**：store 负责状态机与请求序号，Composer 负责渲染与 `Tab`/点击接受；这样 store 单测可覆盖触发与回退，Playwright 可覆盖真实交互与几何。

## Scope / Out of Scope
- In Scope: 本地规则、模型一次性生成桥接、store 触发/隐藏状态机、Composer 内联建议 UI、i18n、单测/E2E、changelog、spec 三件套。
- Out of Scope: 多条建议轮播、快捷键自定义、持久化建议历史、对 `~/.pi/agent/` 的任何写入、改动 pi 会话/transcript 格式。

## Acceptance Criteria
- [x] 本地规则双语、离线覆盖全部列出的状态
- [x] 一次性 `pi -p` 模型建议与静默回退
- [x] 空闲 / 等待 / 错误 / 中止触发，流式不触发
- [x] 内联灰字 + `Tab` 徽标，按 Tab 或点击填入且不自动发送
- [x] 草稿不覆盖、输入/Esc/发送隐藏、无建议 Tab 保持焦点切换
- [x] `npm test`、`npm run typecheck`、针对性 Playwright、相关 Gradle 测试/构建记录实际结果
