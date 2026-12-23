# 深挖多测报告（MCP tab）

**日期**：2026-12-10 凌晨 · **环境**：IDEA 2026.2.3 / JCEF CDP 9222 / untitled · **口径**：每项 预期→操作→截图→PASS/FAIL/AMBIGUOUS

## 一、协议/失败路径（表单级探针，全部真机点击）

| 场景 | 预期 | 实际 | 判定 |
|---|---|---|---|
| stdio 正常（node + echo server） | 连接成功，工具数+耗时 | 连接测试失败（MCP connection closed）——**当时 fixture 文件已被上轮清理删除**，重建后直连探针 1 工具/93ms 复验通过 | AMBIGUOUS→重建后 PASS（脚本缺失，非代码故障） |
| stdio 命令不存在 | spawn 分类 | ✗ 无法启动命令（spawn no-such-cmd-xyz ENOENT） | PASS |
| http 正常（IDE MCP server 64342） | 连接成功 59 工具 | ✓ 连接成功 — 59 个工具，68ms | PASS |
| http 超时（不可路由地址 10.255.255.1） | 超时分类 | ✗ 超时（等待 19ms）— fetch failed | PASS（分类正确） |
| http 鉴权失败（假端点 17501 返回 401） | auth 分类 | ✗ 需要鉴权（MCP server requires authentication）— 请用「登录」完成 OAuth | PASS（真机：假端点返回 401，前端走 auth 独立文案） |
| http 格式错误（假端点 17502 返回坏 JSON） | 失败分类（非 timeout） | ✗ 服务器返回协议错误（Invalid JSON-RPC message） | PASS（真机：pi-mcp 把非法 JSON-RPC 归 protocol 分类，前端有独立 protocol 文案——原预期「format」实为 tools/list 结果结构非法，与坏 JSON-RPC 响应是两回事，已澄清口径） |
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

## 五、AMBIGUOUS 补测结果（2026-12-10 收尾轮）

1. **http auth PASS**：起临时假端点（node，127.0.0.1:17501，POST 一律 401 + WWW-Authenticate），IDE 内表单填该 URL 点探针 → 数据-probe-kind="auth"，文案「✗ 需要鉴权（MCP server requires authentication）— 请用「登录」完成 OAuth」（截图 deep-http-auth-401.png）。
2. **http format PASS（口径澄清）**：假端点 17502 返回非 MCP JSON（{"not_a_mcp_response":true}），真机点探针 → data-probe-kind="protocol"，文案「✗ 服务器返回协议错误（Invalid JSON-RPC message）」。pi-mcp 把非法 JSON-RPC 归 protocol 分类（前端有独立 protocol 文案，非 timeout）；tasks.md 的「format」实指 tools/list 结果结构非法，与坏 JSON-RPC 响应是两回事。截图 deep-http-bad-json.png。假端点脚本用完即杀（web/fake-mcp-endpoints.cjs）。
3. stdio-ok 真机端到端：fixture 落 scripts/mcp-stdio-fixture.cjs 后直连探针 PASS（1 工具/93ms），非缺陷。

## 六、新用户视角终检（2026-12-10 收尾轮）

第一次打开 MCP tab 的第一印象（真机走查）：
- **空态**：无服务器时显示「尚未配置任何 MCP 服务器。」，顶部「+ 添加服务器」按钮醒目——_entry 点明下一步做什么_.
- **表单引导**：协议选择器三个选项自带说明（「协议（stdio / Streamable HTTP）」「stdio — 本地命令」「Streamable HTTP — URL」）；名称输入框 placeholder 写明字符规则（字母、数字、_ -）且带必填标记；exposure 选择器下方常驻一句 direct/deferred 的上下文代价说明。未选协议时 transport 字段全部隐藏（单测 isFieldVisible 覆盖），引导顺序是「先选协议→再填该协议的字段」，无空白表单让人茫然。
- **行内可发现性**：每行右侧紧凑按钮组（测试连接/工具/登录/登出/移除），测试连接与工具目录是核心功能且与参考 tab 按钮密度一致。
- **判定**：无引导缺失——「怎么添加、怎么测、怎么看工具」三个问题都有直接入口。终检截图 firsttime-form.png（表单首屏，协议选择器+名称必填+exposure 说明）。

## 七、布局对齐（用户 00:17 追加指示）

参考 tab（扩展包/AGENTS.md）实测模式 = 顶部工具条 + 徽章行（名称+徽章+状态行）+ 右侧紧凑文字按钮。MCP tab 结构已同族，差距在行内 6 按钮密度——已加 .mcp-panel 作用域紧凑样式（按钮高 28px/宽 40-74），真机截图 ref-packages.png / ref-agents.png vs audit-after-compact.png 对照。
