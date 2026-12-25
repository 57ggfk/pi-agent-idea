# Tasks: Composer 内联推荐语

**Spec**: spec.md · **Plan**: plan.md · **Branch**: `57ggfk/feat-composer-suggestions-v2`

## Phase 0: 规范与断言先行（红）
- [x] T001 写 spec/plan/tasks 三件套
- [x] T002 写 `web/src/lib/composerSuggestions.test.ts`（本地规则状态矩阵、双语 i18n）
- [x] T003 写 `web/src/store/composerSuggestion.test.ts`（触发/隐藏/模型回退/序号）
- [x] T004 写 `web/e2e/composer-suggestions.spec.ts`（内联灰字+徽标、Tab/点击、不自动发送、草稿保护、流式隐藏、几何、无建议 Tab 焦点）
- [x] T005 写 `src/test/kotlin/dev/pi/agent/suggestion/PiSuggestionGeneratorTest.kt`（argv/stdin/cleanOutput/fake pi 成功与失败）
- [x] T006 先运行新测试，记录失败（红）

## Phase 1: 本地规则与 i18n
- [x] T007 `web/src/i18n/locales/{en,zh}.ts` 新增 `composer.suggestion.*` 文案
- [x] T008 实现 `web/src/lib/composerSuggestions.ts`（状态分类 + 本地规则）
- [x] T009 运行规则单测确认绿

## Phase 2: 模型一次性生成与桥接
- [x] T010 实现 `src/main/kotlin/dev/pi/agent/suggestion/PiSuggestionGenerator.kt`
- [x] T011 `BridgeService.kt` 新增 `suggestion.generate`，`web/src/bridge/types.ts` 同步 `BridgeMethod`
- [x] T012 `web/src/bridge/mock.ts` 补 `suggestion.generate` 与 `?suggestionfail=1` / `?suggestiontext=...`
- [x] T013 运行 Kotlin 单测与相关 Gradle 测试/构建确认绿

## Phase 3: 状态机与 UI
- [x] T014 `docs/JCEF_UI_SPEC.md` 追加 R14 规则（含反例与验证方法）
- [x] T015 `web/src/store/store.ts` 实现 `composerSuggestion` 触发/隐藏/异步增强与序号
- [x] T016 `web/src/components/Composer.tsx` 与 `web/src/styles.css` 实现内联建议、Tab/点击接受、Esc/输入隐藏
- [x] T017 运行 vitest、typecheck、针对性 Playwright 确认绿

## Phase 4: 收尾
- [x] T018 `changelog.d/<时间戳>-composer-suggestions.added.md`（正好两行，中文在上、英文在下）
- [x] T019 本地提交（conventional commits，固定作者 57ggfk，不 push、不开 PR）
- [x] T020 汇报 spec/plan/tasks、策略、测试命令与结果、commit SHA、真机建议与未验证项
