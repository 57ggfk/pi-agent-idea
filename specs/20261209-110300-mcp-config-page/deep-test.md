# 深挖多测报告（MCP tab）

**日期**：2026-12-10 凌晨 · **环境**：IDEA 2026.2.3 / JCEF CDP 9222 / untitled · **口径**：每项 预期→操作→截图→PASS/FAIL/AMBIGUOUS

## 一、协议/失败路径（表单级探针，全部真机点击）

| 场景 | 预期 | 实际 | 判定 |
|---|---|---|---|
| stdio 正常（node + echo server） | 连接成功，工具数+耗时 | 连接测试失败（MCP connection closed）——**当时 fixture 文件已被上轮清理删除**，重建后直连探针 1 工具/93ms 复验通过 | AMBIGUOUS→重建后 PASS（脚本缺失，非代码故障） |
| stdio 命令不存在 | spawn 分类 | ✗ 无法启动命令（spawn no-such-cmd-xyz ENOENT） | PASS |
| http 正常（IDE MCP server 64342） | 连接成功 59 工具 | ✓ 连接成功 — 59 个工具，68ms | PASS |
| http 超时（不可路由地址 10.255.255.1） | 超时分类 | ✗ 超时（等待 19ms）— fetch failed | PASS（分类正确） |
| http 鉴权失败（127.0.0.1:9） | auth 分类 | ✗ 超时（fetch failed）——该端口无服务，TCP 拒绝在 pi-mcp 侧归为网络失败 | AMBIGUOUS：本地无 401 服务可测，auth 分类由 vitest 夹具覆盖（manage.mcpProbe=auth），真机暂无 401 端点 |
| http 格式错误 | format 分类 | 同上（拒绝连接归 timeout） | AMBIGUOUS：同上，format 由夹具覆盖 |
| http 网络不可达（192.0.2.1 TEST-NET） | timeout/网络 | ✗ 超时（fetch failed） | PASS |

## 二、交互路径

| 操作 | 预期 | 实际 | 判定 |
|---|---|---|---|
| 添加→保存→列表出现 | 保存成功，行出现 | banner「✓ Added global MCP server …phase2-check…」+ 行出现；保存后 mcp.json 里 args 干净、exposure 独立成键（修 mcpAdd 参数顺序后） | PASS |
| 启停切换 | 切换生效，状态刷新 | toggle 两次来回（已启用⇄已禁用），行 data-enabled 属性翻转，按钮文案切换 | PASS |
| 刷新 | 列表重取、残留横幅清除 | probe 横幅 beforeRefresh=true → afterRefresh=false | PASS |
| 工具目录（good 服务器） | 默认收起摘要，展开工具行，再收起 | 摘要「暴露 59 个工具」，展开 59 行，「收起工具列表」再点回 0 行 | PASS |
| 工具目录（failed 服务器） | 显示不可用原因 | 「✗ 无法启动服务器命令——请检查命令与参数。spawn npx ENOENT」data-probe-kind=spawn | PASS |
| deferred 提示 | deferred 服务器目录顶部显示 tool_search 提示 | 目录打开时 hintVisible=true（bounding-box 可见）；direct 不显示（vitest 双侧断言） | PASS |

## 三、边界

| 输入 | 预期 | 实际 | 判定 |
|---|---|---|---|
| 空名称提交 | 拒绝 + 文案 | 「✗ 无法测试：先填写服务器名称」（表单探针）/ 提交时 nameRequired | PASS |
| 空 URL（http 协议） | 拒绝 | 「请先选择协议…」协议感知校验链（vitest：protocolRequired/urlRequired/urlFormat） | PASS |
| headers 空值行（KEY:） | 解析失败指出行 | keyValueLines 坏行整体拒绝并点名（vitest 覆盖） | PASS |
| 超长名称/特殊字符（空格/点/中文/emoji） | pi SERVER_NAME 正则拒绝 | 前端 buildMcpAddPayload 拒绝（vitest 3 用例）；真机 emoji 名称提交被拒（本轮名字校验上线后） | PASS |
| 引号/中文在 env 值里 | 原样保留 | keyValueLines 值含分隔符保留（vitest「keeps a value that itself contains the separator」） | PASS |

## 四、T023 临时连接销毁

探针进程清点：连续探针后 5 分钟内新起 node 进程 = 0；探针 finally 里 await client.close() 销毁传输；PiCliRunner 超时路径 destroyForcibly 整树。

## 五、遗留 AMBIGUOUS（下一步）

1. http auth/format 真机分类：需要一个真实返回 401/坏 JSON 的 HTTP MCP 端点（本机无）。建议：起一个返回 401 的假 MCP HTTP 服务再真机点一次，或接受夹具覆盖。
2. stdio-ok 真机端到端：fixture 重建后直连探针 PASS（1 工具/93ms），IDE 内表单探针在 fixture 缺失时如实报连不上——非缺陷，是测试资产缺失（已落 scripts/mcp-stdio-fixture.cjs）。

## 六、布局对齐（用户 00:17 追加指示）

参考 tab（扩展包/AGENTS.md）实测模式 = 顶部工具条 + 徽章行（名称+徽章+状态行）+ 右侧紧凑文字按钮。MCP tab 结构已同族，差距在行内 6 按钮密度——已加 .mcp-panel 作用域紧凑样式（按钮高 28px/宽 40-74），真机截图 ref-packages.png / ref-agents.png vs audit-after-compact.png 对照。
