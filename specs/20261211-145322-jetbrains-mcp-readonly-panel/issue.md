# Issue（落盘草稿，未发 GitHub）: 管理页只读展示本 IDE 的会话级 JetBrains MCP

**关联**: #31（JetBrains MCP 对接） · **Spec**: specs/20261211-145322-jetbrains-mcp-readonly-panel/
**Branch**: feat/mcp-config-page（不合 release/0.5.12、不合 main）

## Problem
用户启用本 IDE 的会话级 JetBrains MCP 后，插件「管理 → MCP 服务器」页看不到它——因为它走 pi extension 运行时注册，不写 mcp.json，pi mcp list 列不出来。用户无法确认启用是否生效。

## User request
「启用之后希望能在插件管理页 MCP 服务器能看到，只读展示，可以只读操作，不能删除、不能禁用不能操作授权。」

## Solution
- 后端 PiManage.mcpList() 在 pi 结果上合并一条会话级条目（scope=session、readonly=true）：来自 PiAgentSettings + marker + sessionConfigFile，不写 mcp.json。
- 前端只读行：保留测试连接/查看工具（走直连 url/exposure），去掉删除/禁用/登录/登出。
- 未启用不显示；注册失败标注失败态；两个 IDE 互不串台。

## Acceptance Criteria
- [ ] 启用后管理页显示 jetbrains-mcp-<ideCode>（本 IDE 会话）
- [ ] 无删除/禁用/登录/登出按钮
- [ ] 测试连接/查看工具可用且走直连，不改 mcp.json
- [ ] 未启用不显示；失败标注失败态
- [ ] Kotlin + Web 单测全绿、真机验证通过

## 待用户拍板
- 是否单独发 GitHub issue（还是在 #31 补评论）
- 是否 push 到 origin/feat/mcp-config-page
