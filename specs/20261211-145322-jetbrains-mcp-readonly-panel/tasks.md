# Tasks: 管理页只读展示本 IDE 的会话级 JetBrains MCP

**Spec**: spec.md · **Plan**: plan.md · **Branch**: feat/mcp-config-page

## Phase 1: 后端合并会话条目（P1）
- [x] T001 Kotlin：PiManage.mcpList() 合并会话级条目（读 PiAgentSettings + marker + sessionConfigFile，构造 scope=session/readonly=true 的 McpServerInfo，append 到 raw.servers）
- [x] T002 Kotlin 单测：启用追加 / 未启用不追加 / marker 失败标注 / 无 marker 为 pending

## Phase 2: 直连只读操作（P1）
- [x] T003 Kotlin：PiMcpProbe.mcpTools() 增加 url/exposure 直连分支（不读 mcp.json）
- [x] T004 Kotlin：probe() 已有直连通道，复用不改（FR-022）

## Phase 3: 前端只读行（P1）
- [x] T005 Web：manage.ts 的 McpServerInfo 增加 readonly/url/exposure；mcpTools 参数扩展
- [x] T006 Web：mcpPanelStates 增加 isSessionServer/scopeTag/rowActions 纯函数
- [x] T007 Web：McpPanel 只读行分支（保留测试连接/查看工具，去 toggle/login/logout/remove；scope 标签用本 IDE 会话；探测传 url/exposure）
- [x] T008 Web：本地化文案 en/zh（scopeSession/scopeSessionTitle/sessionActive/sessionPending/sessionFailed/sessionReadonly）
- [x] T009 Web 单测：mcpPanelStates 只读行动作断言
- [x] T010 Web mock 桥：补会话级条目与直连参数（mock mcpProbe/mcpTools）

## Phase 4: 验证与收尾（P1）
- [x] T011 changelog 碎片（两行）
- [x] T012 Kotlin 全量单测 64 套 629 项 0 失败；web typecheck 0 错；vitest 73 套 991 项全绿；playwright manage.spec.ts 54 项全绿
- [x] T013 顺带修好 4b93773 遗留失效的 6 个 MCP E2E 用例（默认标签改为 packages 后未切标签）
- [x] T014 真机 IDEA 2026.2.3：管理页出现 jetbrains-mcp-iu「本 IDE 会话」只读行（无删除/停用/登录/登出按钮）；测试连接返回 59 个工具（79ms）；工具目录展开 59 个工具名
- [x] T015 提交到 feat/mcp-config-page 并 push；issue #31 补评论

## 已知既有问题（非本次改动引入，已用 git stash 基线复跑确认）
- approval.spec.ts 3 项失败（mock pi 未启动导致 approval-card 不出现）：基线同样失败。
- 全量 playwright 套件在本机 300s 内跑不完，需要按 spec 分批跑。
