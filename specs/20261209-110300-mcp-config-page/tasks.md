# 任务清单：MCP 配置页（MCP 配置区块 + IDE 固定板块）

> 分支：`feat/mcp-config-page` · 目录 `20261209-110300-mcp-config-page`
> 规则（AGENTS.md 所有者路径）：先补自动化断言再改实现；每个 task 自带「怎么验」；没有断言覆盖的改动不得标记完成。
> 规则（宪法 I）：跨 Kotlin ↔ web 的字段名 / 默认值 / 枚举**同一次改动**里一起改。
> 本清单只做文档与规格；实现按 Phase 逐条推进，每条独立可验收。

---

## Phase 0：口径收敛（阻塞其余全部）

**目的**：把「工具数量从哪来」「状态名叫什么」「exposure 有哪些」三个双端口径先钉死，避免后面各写各的。

- [ ] **T001** 修 D1：后端 `PiManage.mcpList`（`src/main/kotlin/dev/pi/agent/manage/PiManage.kt:35-53`）把 pi 每个 server 的 `tools` 数组（字符串数组）转成显式 `toolCount: tools.length`；缺 `tools` 键（停用 / 未连接）时**不输出该键**（不是 0）。
  - 验证：`PiManageTest` 新增用例——喂一段含 `tools:["a","b"]` 的假 pi JSON，断言响应里 `raw.servers[0].toolCount == 2`；喂一个无 `tools` 的条目，断言响应里**没有** `toolCount` 键（用 `assertFalse(json.containsKey("toolCount"))`，不是断言等于 0）。
- [ ] **T002** 修 D1 的前端侧：`web/src/components/manage/McpPanel.tsx:235` 改读 `typeof s.toolCount === "number"`，缺键时不渲染工具数。
  - 验证：`web/e2e/manage.spec.ts` 增一条——mock 返回一个无 `toolCount` 的服务器，断言该行不含「个工具」文本；再断言带 `toolCount: 11` 的行含「11 个工具」。
- [ ] **T003** 修 D2：`web/src/bridge/mock.ts:497` 的 `state: "needs-login"` 改成 pi 真实的 `"needs-auth"`（证据：`dist/extensions/mcp/runtime.js:248` `this.state = "needs-auth"`）。
  - 验证：`web/e2e/manage.spec.ts` 断言 `docs` 行的状态文本含 `needs-auth`；`npm run typecheck` 通过。
- [ ] **T004** 修 D6（exposure 枚举双端对齐）：web `web/src/lib/mcpAddForm.ts:53` 的 `EXPOSURES` 去掉 `codemode`（或保留但两侧一致）——**先拍板**（见 spec Q 清单的 D6 行）：Kotlin 设置页下拉是 `deferred/direct/hidden`（`PiAgentSettingsMcpSection.kt:253`），web 是 `codemode/deferred/direct/hidden`。
  - 验证：`web/src/lib/mcpAddForm.test.ts` 断言非法 exposure 被拒；Kotlin `PiAgentSettingsMcpSectionTest` 断言同一组枚举（两侧枚举值集合相等，用同一份字面量列表）。
- [ ] **T005** 修 D7：`PiAgentBundle.properties:78` 与 `PiAgentBundle_zh_CN.properties` 的 `settings.mcp.added` 文案去掉「new servers are exposed as direct」（默认已是 deferred，见 `PiMcpConfig.kt:406`）。
  - 验证：`PiAgentBundleTest` 断言该 key 存在且不含 `direct`。

---

## Phase 1：IDE 固定板块 + 区块收口（US1）

**目的**：MCP 相关内容收敛成一个区块，IDE 自带的 MCP server 成为区块内的固定板块。

- [ ] **T006** 断言先行：新增 `src/test/kotlin/dev/pi/agent/settings/PiAgentSettingsMcpBlockTest.kt`，断言设置页装配后的组件树里：
  - 只有一个标题为「MCP servers」（`settings.mcp` / `settings.mcpTitle`）的折叠区块；
  - IDE 板块（`settings.jetbrainsMcp`）**在这个区块内部**，不是它的兄弟节点；
  - IDE 板块**不可折叠**（不是 `MutableCollapsiblePanel`）。
  - 验证：`./gradlew test --tests "*PiAgentSettingsMcpBlockTest*"` 先红。
- [ ] **T007** 改造 `PiAgentSettingsConfigurable.kt:80-95`：删掉现在的两个独立 `MutableCollapsiblePanel`（`settings.jetbrainsMcp` 与 `settings.mcp`），改成一个「MCP」折叠区块，内部依次放「已配置服务器」区与「JetBrains IDE MCP server」固定板块。
  - 依赖：T006
  - 验证：T006 转绿。
- [ ] **T008** 把 `PiAgentSettingsJetBrainsMcp.build(agentDir)` 的返回从「独立面板内容」改成「固定子板块」：用 `JPanel` + 标题 `JLabel`（不用 `MutableCollapsiblePanel`），位置在已配置服务器区之后。
  - 验证：T006 的「不可折叠」断言转绿；`./gradlew test` 全绿。
- [ ] **T009** 端口探测失败的两种文案分流（承接 `de33463`）：「IDE 没开 MCP server」与「开了但端口未落盘」在固定板块里分别给出不同的引导文案。
  - 验证：`JetBrainsMcpServerTest` 新增两条用例（mcpServer.xml 缺失 / 存在但无端口属性），断言两种文案不同。

---

## Phase 2：动态表单（US2）

**目的**：先选协议，表单按协议只显示该协议字段，必填项标出。

- [ ] **T010** 纯逻辑先行：新增 `src/test/kotlin/dev/pi/agent/settings/PiAgentSettingsMcpFormTest.kt`，覆盖：
  - 协议 stdio → 可见字段含 command/args/env/cwd，不含 url/headers；
  - 协议 http → 可见字段含 url/headers，不含 command/args/env/cwd；
  - 协议未选 → 校验失败，错误文案指明先选协议；
  - stdio 且 command 空 → 失败并指出 command；
  - http 且 url 非 http(s) → 失败并指出 URL 格式。
  - 验证：`./gradlew test --tests "*PiAgentSettingsMcpFormTest*"` 先红。
- [ ] **T011** 新增 `src/main/kotlin/dev/pi/agent/settings/PiAgentSettingsMcpForm.kt`：协议下拉（stdio / Streamable HTTP）+ 按协议切换的字段面板 + `toAddParams(protocol, ...)`。字段可见性规则与必填判定抽成**纯函数**（不碰 Swing），供单测直接调。
  - 依赖：T010
  - 验证：T010 转绿。
- [ ] **T012** 协议选择写入 mcp.json 的字段约定：stdio 条目写 `command`（+`args`/`env`/`cwd`），http 条目写 `url`（+`headers`），**不写 `type`**（pi 靠有无 command/url 判定传输，见 `pi-mcp dist/config.js` `validateMcpServerConfig`）。
  - 验证：`PiMcpConfigAddRemoveTest` 断言 stdio 条目无 `url` 键、http 条目无 `command` 键。
- [ ] **T013** 参数名与 pi 校验器对齐：`PiMcpConfig.addServer` 的名字校验改为 `^[A-Za-z0-9_-]+$`（pi 的 `SERVER_NAME` 正则），并拒绝 `type:"sse"`（pi 明确不支持）。
  - 验证：`PiMcpConfigTest` 新增用例：名字含 `.` 或空格被拒；写 `type:"sse"` 被拒且文件未被改动。
- [ ] **T014** 前端动态表单：新增 `web/src/components/manage/McpServerForm.tsx`，协议切换只渲染对应字段；必填项加标记（`data-required="true"`）；提交前调 `buildMcpAddPayload`。
  - 依赖：T011、T004
  - 验证：`web/src/lib/mcpAddForm.test.ts` 新增用例（协议→可见字段集合、必填判定、payload 里不出现另一协议的字段）；`npm test` 通过。
- [ ] **T015** 设置页接入新表单：`PiAgentSettingsMcpSection` 的 `content()` 用新表单替换现在平铺的八个字段（`PiAgentSettingsMcpSection.kt:243-254`）。
  - 依赖：T011
  - 验证：`PiAgentSettingsMcpSectionTest` 断言「协议为 http 时 command 字段组件不在树里」（用组件计数，不是可见性）。

---

## Phase 3：连接测试后端（US4 后端）

**目的**：对任意配置（含未保存的表单值）做一次真实连接测试，返回工具数、耗时与错误分类。

- [ ] **T016** 探针脚本 `src/main/resources/pi-mcp-probe/pi-mcp-probe.mjs`（照 `pi-login.mjs` 的结构：stderr 重定向、JSON-lines 协议、一行输入一行输出）：
  - 输入：`{"command":...,"args":[...],"env":{...},"cwd":...,"url":...,"headers":{...},"timeoutMs":15000}`；
  - 行为：建传输 → `connect`（initialize 握手）→ `request("tools/list")` → 输出 `{ok,state,toolCount,durationMs,tools,errorKind,error}`；
  - **finally 里 `await client.close()`**；
  - **错误分类**：401/`McpAuthRequiredError`→`auth`；`McpTimeoutError`→`timeout`；ENOENT/子进程启动失败→`spawn`；`tools/list` 结构非法→`format`；`McpError`→`protocol`；其它→`unknown`；
  - **不回显 env / headers 的值**（宪法 VI）：错误信息里出现 header 值必须脱敏。
  - 验证：把脚本放到 pi 包目录内手工跑一次（`node <piRoot>/tmp-probe.mjs`），喂一个不存在的命令，断言输出 `errorKind=="spawn"` 且进程已退出。
- [ ] **T017** 脚本的 pi-mcp 解析路径：`import '@earendil-works/pi-mcp'` 只在 pi 包目录内可解析（实测：放在 pi 包根的临时脚本可解析；放在仓库 scripts/ 下报 `ERR_MODULE_NOT_FOUND`）。落盘位置由插件算出（pi 包根下的临时子目录），并保留 `createRequire` 指向 pi 的 `dist/index.js` 作为备选。
  - 验证：T016 的手工跑通。
- [ ] **T018** 新增 `src/main/kotlin/dev/pi/agent/manage/PiMcpProbe.kt`：
  - 解析 node 解释器（`PiLocator.nodeInterpreterFor`）；无 node → 返回 `errorKind="unknown"` + 文案「未找到 Node，无法运行连接测试」；
  - 解包探针脚本到 pi 包根的临时子目录（复用 `PiLoginSupport` 的资源解包思路）；
  - 起进程、stdin 传一行 JSON、读一行 stdout；
  - 超时（默认 15s）→ 走 `PiCliRunner.runProcess` 的强杀路径兜底（连同子进程树）；
  - 解析结果为 `McpProbeResult(ok, state, toolCount, durationMs, errorKind?, error?, tools?)`。
  - 验证：新增 `PiMcpProbeTest`——用假 node 脚本喂各种输出，断言错误分类与超时行为；断言探针进程在超时后被销毁。
- [ ] **T019** 桥接：`manage.mcpProbe` 落到 `BridgeService.kt:192-197` 附近 → `PiManage.mcpProbe(params)`；`web/src/bridge/types.ts:64-69` 加方法名；`web/src/manage.ts` 加 `mcpProbe(p)` + `McpProbeResult` 类型。
  - 验证：`BridgeTransportTest` 或既有桥接测试新增一条断言该方法可达；`npm run typecheck` 通过。

---

## Phase 4：连接测试前端（US4 前端）

- [ ] **T020** `web/src/bridge/mock.ts` 新增 `manage.mcpProbe` 夹具：默认成功（`toolCount: 11`、`durationMs: 42`）；用查询参数 `?mcpprobe=timeout|auth|spawn|format|protocol|unknown` 制造六种失败态。
  - 验证：`web/e2e/manage.spec.ts` 新增用例逐个断言六种文案。
- [ ] **T021** `McpPanel` 每行加「测试连接」按钮：点击 → 调 `mcpProbe` → 显示结果横幅（成功：工具数 + 耗时毫秒；失败：按 `errorKind` 选文案）。
  - 验证：e2e 断言成功态含「11」与「ms」；失败态含对应文案关键词。
- [ ] **T022** 设置页表单里的「测试连接」按钮：测**当前未保存的表单值**（参数直接来自表单，不落盘）。
  - 验证：e2e 或 Kotlin 侧断言（表单值 → `mcpProbe` 参数里带 command/url），断言测试**不写** mcp.json（比对文件 mtime / 内容）。
- [ ] **T023** 临时连接销毁的可观察证据：探针进程在测试后不存在；stdio 服务器子进程被回收。
  - 验证：T018 的测试里断言进程树为空；真机上用 `tasklist` / `ps` 核对无残留。

---

## Phase 5：工具目录（US5）

- [ ] **T024** `manage.mcpTools`（已保存条目 → 工具数组 + Schema）：复用 Phase 3 的探针通道，只是不传配置而传 name+scope（后端从 mcp.json 读出配置再探）。响应带 `exposure` 供前端判提示。
  - 验证：`PiMcpProbeTest` 断言 tools 响应含 exposure 与每个工具的 name/description/inputSchema。
- [ ] **T025** web 纯函数 `web/src/lib/mcpTools.ts`：`schemaToParams(inputSchema)` → `[{name, type, required, children?}]`（类型折叠 anyOf/oneOf；嵌套对象给 children 计数）。
  - 验证：新增 `web/src/lib/mcpTools.test.ts`：空 schema → 空数组；`required:["a"]` → a 是必填；`anyOf:[{type:"string"},{type:"number"}]` → 类型显示为「string | number」；嵌套对象 → children 长度正确。
- [ ] **T026** `web/src/components/manage/McpToolCatalog.tsx`：工具名 + 描述（截断）+ 展开按钮；展开渲染 `McpSchemaView` 的参数表（名称 / 类型 / 必填）。
  - 依赖：T025
  - 验证：e2e 断言工具条目数与 mock 夹具一致；点「展开」后断言参数行数 = 夹具里的参数数。
- [ ] **T027** `web/src/components/manage/McpSchemaView.tsx`：参数表 + 单工具 Schema 过大时截断（>4 KB 显示「已截断」）。
  - 验证：`mcpTools.test.ts` 加一条超大 schema → 截断标记为 true。
- [ ] **T028** 未连接时的目录：不显示空列表，显示原因（停用 / 连接失败 / 尚未连接），由 `errorKind` 决定文案。
  - 验证：e2e 用 `?mcptools=disabled` 断言出现「已停用」而非空列表。

---

## Phase 6：deferred 提示与 exposure 说明（US7）

- [ ] **T029** 工具目录顶部提示条：`exposure ∈ {deferred, codemode}` 时显示「部分工具在会话中可能需要通过 tool_search 加载」；`direct` 不显示。
  - 验证：e2e 断言 deferred 服务器有提示条、direct 服务器没有。
- [ ] **T030** 暴露方式选择器旁的常驻说明：direct 与 deferred 的上下文代价各一句（Kotlin 侧 `settings.mcp.exposureHint` 已有，改写文案；web 侧加同口径一条）。
  - 验证：`PiAgentBundleTest` 断言文案含 `tool_search` 字样；e2e 断言选择器旁可见。

---

## Phase 7：收尾与验收

- [ ] **T031** 全量门禁：`npm run typecheck` 零错误、`npm test`（vitest）全绿、`npx playwright test` 全绿、`./gradlew test` 全绿、`./gradlew build` 通过。
  - 验证：逐条跑，记录条数（基线：vitest 886/886 量级、playwright 全量）。
- [ ] **T032** 真机验收（AGENTS.md 所有者路径第 4 条，不可连续跳过两版）：
  - 在 PyCharm 2026.3 装新插件，开 `untitled` 空项目；
  - 设置页确认只有一个 MCP 区块、IDE 板块在其内且不可折叠；
  - 对真实 IDE MCP server（59 个工具）点「测试连接」，确认显示 59 与耗时；
  - 打开工具目录，确认 deferred 提示条出现、展开某个工具能看到参数表（名称/类型/必填）；
  - 截图与日志留痕。
- [ ] **T033** changelog 碎片：每个用户可见变化一条 `changelog.d/<时间戳>-mcp-config-page.<type>.md`，**正好两行**（第 1 行中文、第 2 行英文不得含中文），文件名符合 CI 正则 `^[a-z0-9][a-z0-9-]*\.(added|changed|fixed)\.md$`（见 `.github/workflows/build.yml:98-119`）。
  - 验证：`./gradlew collectChangelog -PdryRun=true` 或本地跑一遍 CI 的校验脚本。
- [ ] **T034** 更新 `docs/PRODUCT_DESIGN.md` 的 P2-2 行（现在写的是「pi mcp list --json、pi mcp add/remove/login/logout」），补上本 spec 的连接测试与工具目录能力。
- [ ] **T035** 提交到 `feat/mcp-config-page`（**不合 release/0.5.12、不合 main、不 push**；push 由主对话统一确认后处理）。

---

## 依赖与顺序

~~~text
Phase 0 口径收敛（T001-T005）
   └── Phase 1 IDE 固定板块（T006-T009）
          └── Phase 2 动态表单（T010-T015）
                 └── Phase 3 连接测试后端（T016-T019）
                        ├── Phase 4 连接测试前端（T020-T023）
                        └── Phase 5 工具目录（T024-T028）
                               └── Phase 6 deferred 提示（T029-T030）
                                      └── Phase 7 收尾（T031-T035）
~~~

- Phase 0 与 Phase 1 可并行（不同文件）；Phase 3 之后 Phase 4 与 Phase 5 可并行（都只依赖探针通道）。
- 全部改动落在 `feat/mcp-config-page`，不合 `release/0.5.12`、不合 `main`、不 push。

## 与参考提示词的差异（实现时不要按提示词写）

1. **没有 session/new 传 mcpServers 这条路**——配置落 `mcp.json`（唯一真源）。
2. **registerMcpServer 不是配置真源**——它是扩展 API、会话级、不落盘；只作为「配置形状要兼容 pi 校验器」的约束。
3. **本项目没有 ACP 层**——pi 交互是 `pi --mode rpc` 的 JSONL RPC。
4. **exposure 有四种**（codemode / deferred / direct / hidden），deferred 依赖 `tool_search`，codemode 依赖 codemode 脚本——提示文案要分清。
5. **工具 Schema 只能从真实连接拿**——`pi mcp list --json` 不给 Schema，所以工具目录必须自己握手。