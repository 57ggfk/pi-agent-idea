# JCEF UI 规范（工具窗 webview）

> 状态：本文件为本仓库 UI 规范的**唯一聚合入口**，2026-12-12 立项。
> 来源：`docs/UI_ISSUES.md`（8 条历史修复 + 验证口径）、`docs/PRODUCT_DESIGN.md` §4（布局与技术呈现原则）、`.specify/memory/constitution.md` 原则 II/III（几何断言、不依赖环境假设）。
> 适用范围：**插件侧 JCEF UI（`web/src` 工具窗界面）**。JetBrains 设置区（Swing，`PiAgentSettings*.kt`）不在本规范范围内。
> 维护方式：每修一处 UI 问题，必须在本文件追加一条规则（含反例与验证方法），再改实现——规范与实现一起演进。

## 1. 量数据再判断（评价界面前的固定动作）

任何“不好用 / 布局不合理 / 难看”的判断，先量以下数据再下结论：

- 面板高 / 视口高、宽占比；
- 内部滚动条：`scrollHeight` vs `clientHeight`；
- 主要按钮是否首屏可达（`rect.bottom <= viewport.height`）；
- 四边留白是否一致、内容是否越出容器边界。

然后：①先用大白话写第一印象；②逐项列 尺寸失调 / 内容过载 / 操作不可达 / 留白异常 / 层级混乱 / 反馈缺失 / 语义不符 / 重复啰嗦；③命中即标问题，按“是否阻碍完成任务”定严重度（P0 阻断 / P1 明显 / P2 精致 / P3 偏好）。

## 2. 几何与断言

- 对齐、弹层、滚动容器改动，验收必须断言 rect 在 `.app` 内、同轴组件 left/width/中心点相等（<0.5px）、页面 `scrollWidth === clientWidth`。见 constitution 原则 II。
- 不靠 `toBeVisible()` 证明“用户看得见”：它只证明有非空包围盒，历史上“画到窗口外”的问题全绿通过。
- 不使用 `overflow: hidden` 掩盖溢出当修复。

## 3. 布局不依赖运行时环境假设

- 横向内缩写显式值，不用“滚动条刚好 N px / scrollbar-gutter 支持度”推算对齐。
- 居中链路所有祖先补 `min-width: 0` / `max-width: 100%`，防宽子元素撑开包含块。
- 需要按可用空间定位的弹层，打开时实测容器 rect 再决定位置。见 constitution 原则 III。

## 4. 通用视觉与交互基线（来自历史修复）

- 输入提示：`/` 与 `@` 菜单必须可见可达（`.composer-inner` 为包含块）；Options 菜单按实测定位、不被裁；窄窗下分段控件不溢出。
- Sessions 卡片：`grid-template-columns: minmax(0,1fr)`，右侧操作按钮与时间在任意宽度可见；filter 输入框用专用类，不复用容器类。
- 空态：图标与 `.composer-inner` 同轴；`.app` 只有一个实例；不要给 `html/body` 加 `overflow-x: hidden` 掩盖溢出。
- 危险操作：AI streaming 中 `New session` 必须确认。
- 弹层：加号菜单四边在 `.app` 内、不压输入框、窄窗不溢出；分组标题吸顶。
- 状态反馈：每个动作有可见结果（成功/失败/加载），空态是“邀请行动”而非沉默；错误说明原因与修复方向。
- 文案：从用户视角命名控件，按钮说清点击会发生什么（如 “Test connection” 而非 “Probe”）；同一个动作全程用同一个词。

## 5. 逐处纠正沉淀（每修一处追加一条）

### R1 — MCP 服务器行：按钮溢出卡片、名字竖排（2026-12-12，P0）

- **问题**：MCP 面板 430px 视口下，服务器行把 6 个按钮放在同一条不换行的 `flex` 行；`Remove` 右边界到 436px，卡片右边界 420px，按钮溢出 16px；360px 下溢出 86px。服务器名 `jetbrains-mcp-iu` 被挤成 5 行（title 高 92px），只读提示右边界 561px，溢出卡片 141px，被裁成半句。
- **规则**：含 3 个以上操作的列表行必须允许换行（`flex-wrap: wrap` + 主区 `min-width`），名称列保持可读宽度，操作区整体可 wrap；只读说明独占一行。规则只作用于该面板，不污染其他 manage 面板。
- **验证**：360 / 430px 下，逐个断言按钮与提示的 `right <= 卡片 right + 1`，标题高度 < 40px；见 `web/e2e/mcp-layout.spec.ts`。截图：`docs/ui-audit/screenshots/before-mcp-*.png` → `after-mcp-*.png`。

### R2 — MCP 新增表单：协议下拉出现字面 `$`（2026-12-12，P1）

- **问题**：protocol 下拉的三个 `<option>` 写成 `${t(...)}` 字面量，渲染出 `$Protocol (stdio / Streamable HTTP)`、`$stdio — a local command`、`$Streamable HTTP — a URL`（见 before-mcp-add-form.png）。
- **规则**：JSX 子节点中的 i18n 文本一律用 `{t("key")}`；`${...}` 只用于 JS 字符串内部，不得写在 JSX 标签之间。模板里出现字面 `$` 是渲染错误，不是样式问题。
- **验证**：断言 option 文本不以 `$` 开头（见 `web/e2e/mcp-layout.spec.ts`）。

### R3 — MCP 工具目录：默认收起为摘要行（既有规则，复核）

- **规则**：工具目录默认收起，只列工具名；展开才显示每个工具的描述与参数表；deferred 提示置顶。目录打开后面板高度不得超过视口的合理比例（历史体检：展开曾达到视口 1113%）。
- **验证**：`?mcptools=rich` 下打开目录，断言 `panel.scrollHeight` 与视口的比例、工具名在一屏内可见（见 before/after-mcp-tool-catalog.png）。2026-12-12 实测（430×760）：收起态 scrollHeight 706 / 视口 760 = 0.93，工具名首屏可见；展开态 836 / 760 = 1.10，历史 1113% 的失控已消除。

### R4 — 管理页 tab 顺序与默认选中（既有规则，复核）

- **规则**：tab 顺序为 packages | skills | mcp | prompts | agents | auth | settings | diagnostics，默认选中 packages；窄窗下 tab 条横向滚动、标签不换行不竖排。
- **验证**：360px 下 `.manage-tabs` 可横向滚动（`scrollWidth 569 > clientWidth 360`），8 个标签高度均为 32px、无竖排；默认落地页为 Packages、主 tab 为 Chat（2026-12-12 实测）。

### R5 — 工具栏里的说明文字被按钮挤成竖排（2026-12-12，P1）

- **问题**：`.panel-toolbar` 是 `display: flex` 且不换行，把一句说明 `<span class="panel-row-sub">` 与 3 个按钮放在同一行。Auth 面板 360px 视口下说明文字被压到 26px 宽、折成 14 行竖排（"Ch… / run / 'pi / auth / che… / --no- / refr… / per / pro…"），整句不可读，同时把工具栏撑成约 150px 高，首屏空间被白白吃掉。
- **规则**：工具栏里的说明文字不得与按钮同行竞争宽度。说明要么独占一行（`flex: 1 1 100%` + 允许换行），要么不放在工具栏里；**禁止**让一句说明被压到小于一句话可读的宽度（实测下限：说明文字容器宽度 < 120px 即判为挤压）。
- **验证**：360 / 430 / 760px 下断言工具栏内 `.panel-row-sub` 的高度 < 40px 且宽度 ≥ 120px；按钮右边界不超出内容区。见 `web/e2e/manage-panels-layout.spec.ts`。截图：`before-auth-360.png` → `after-auth-360.png`。

### R6 — Auth 提供商行：按钮溢出卡片 + 两个同名 Delete（2026-12-12，P0）

- **问题**：360px 视口下提供商行的操作区不换行，`auth-check-mock-provider` 右边界超出内容区 **56px**，被裁掉；同时自定义提供商行出现**两个都叫 "Delete" 的按钮**（删除 models.json 定义 vs 移除已存凭据），语义不可区分，用户无法判断点哪个删什么。
- **规则**：① 操作区必须允许换行（与 R1 同一原则，扩展到所有含 3 个以上操作的行）；② **同一行内不得出现两个同名按钮**——两个动作语义不同时必须用不同文案（动词 + 对象），如「删除定义」/「移除凭据」，不能用同一个 `common.delete`。
- **验证**：360 / 430px 下断言行内所有按钮右边界 ≤ 卡片右边界 + 1；断言同一行内按钮文案无重复。见 `web/e2e/manage-panels-layout.spec.ts`。

### R7 — 短标签徽标不得竖排；窄窗量测下限 260px（2026-12-12，P0）

- **问题**：扩展包（Packages）面板在真机 252px 视口下，`.panel-row` 是 `flex-wrap: nowrap` 且操作区 `flex-shrink: 0`，把主区压到 **22px 宽**：包名 `npm:pi-web-access@0.48.0` 被迫折成 3 行（标题高 50px），「全局」徽标（`.pkg-scope`，宽 40px）被压成 22px 后竖排成「全 / 局」（高 32px），行高膨胀到 123px，一屏只能放下 3 行包。260px 下按钮右边界溢出卡片 21px。
- **规则**：①短标签徽标（作用域、版本、状态等 2–4 字标签）必须 `white-space: nowrap` + `flex-shrink: 0`，任何宽度下都不许竖排——徽标可读性优先于名称列的宽度；②列表行的主区必须有最小可读宽度（≥ 120px），窄到放不下时让操作区整体换到下一行，而不是把主区压成竖条；③**量测与断言档位必须包含 260px**——工具窗真机可拖到 250px 上下，只测 360px 会漏掉这一类塌陷（2026-12-12 教训）。
- **验证**：260 / 290 / 360 / 430 / 760px 五档，断言 `.pkg-scope` 高度 ≤ 20px（单行）、标题高度 < 40px、按钮上下左右都在卡片内、主区宽度 ≥ 120px；见 `web/e2e/manage-panels-layout.spec.ts`。截图：`before-packages-{260,290}.png` → `after-packages-{260,290}.png`。

### R8 — 编辑表单必须预填并保住表单之外的字段（2026-12-12，P0）

- **问题**：MCP 服务器行原本只有「移除」，改参数只能先删后加。pi 1.7.0 没有 `mcp update`，`pi mcp add` 是整条替换（`addMcpServerConfig` 直接 `target[name]=config`），走它会把 `enabled: false`、`timeout`、`toolExposure`、`oauth` 一起丢掉；OAuth 凭据按「名称 + URL」存在 `mcp-auth.json`，改名等于换一台服务器、要重新登录。
- **规则**：①编辑是**就地重写**表单拥有的字段（command/args/env/cwd/url/headers/exposure/description/type），其余键原样保留，条目在文件中的位置不变；②编辑表单只展示并回写表单拥有的字段，`oauth` / `toolExposure` / `timeout` **不过桥**（凭据零托管）；③名称只读展示、不可改；④任何校验失败或写入失败都必须在第一次写之前返回，原文件逐字节不变，表单保留已输入内容供修正；⑤JetBrains 会话级条目保持只读，不给编辑入口。
- **验证**：260 / 290 / 360px 三档断言编辑入口与展开的表单都在内容区内、行主区 ≥ 120px、标题 < 40px、作用域徽标 ≤ 20px；预填 / 保存后列表反映新值 / 失败不破坏原配置 / 只读行无入口各有断言，见 `web/e2e/mcp-edit.spec.ts`；后端写入与保留见 `PiMcpConfigUpdateTest`。

### R9 — 自动接入状态必须显眼且可读（2026-12-14，P1）

- **问题**：JetBrains MCP 改为自动注册后，用户没有勾选过任何东西，面板却多出一行会话级服务器；仅靠该行的「已注册到本 IDE 的 pi 会话」副标题，用户看不出「这是自动接的」和「怎么关掉」。端口未就绪时若只有 `pending` 字样，等于静默失败。
- **规则**：①凡「未经用户操作即生效」的状态，面板必须有一条独立状态条说明「已自动接入 + 手动关闭入口在哪」；②状态条在 360 / 430px 下必须换行、不溢出面板、不得竖排（高度上限 140px）；③「端口还没拿到 / IDE MCP 没开」两种原因必须分别给出文案，且明确「条件满足后自动恢复」；④后端下发的设置键（如 `settings.jetbrainsMcp.*`）不得原样渲染到屏幕。
- **验证**：`web/e2e/mcp-auto-register.spec.ts` 断言状态条 `data-state`、rect 在 `.app` 内、`scrollWidth <= clientWidth`、提示文案不含后端键；截图 `web/test-results/mcp-auto-*.png`（360 / 430px 实测）。

### R10 — 恢复草稿须先于下一次键入生效（2026-12-22，P1）

- **问题**：取回排队消息后，store 先删除 transcript 副本，再通过普通 effect 把恢复文本送进 Composer。若用户在 effect 生效前开始替换草稿，延后的恢复更新会把旧文本拼到新输入前（例如 `edit meedited version`），发送出错误内容。该竞态有两条延迟路径，都会产生同一个用户可见结果：①恢复文本本身的注入被延后；②文本已同步落位、但注入收尾时「光标移到末尾」的那一次 `requestAnimationFrame` 晚于用户到达，把用户刚建立的全选改回插入点，于是下一次输入仍然**追加**在旧草稿后面。
- **规则**：①由 store 事件注入 Composer 的恢复 / 替换草稿，必须在提交后、用户可继续输入前完成应用（点击处理器内同步冲刷），不得让延后的文本更新覆盖或追加到用户随后开始的编辑；②注入收尾时的 `focus` / 光标落位属于延后帧，**只在输入框仍未被用户接手时**执行——存在选区、或当前值已不是本次注入提交的内容时，只把焦点放回输入框，绝不移动光标；③任何抢在用户之前移动光标的逻辑都必须先证明用户的编辑（含全选、光标位置）优先。
- **验证**：`web/e2e/issue8-steer-consistency.spec.ts` 在取回后不等待恢复文本、立即替换输入，断言输入框精确等于新文且发送后 transcript 不含旧文；同文件另有一例在同一帧内「取回 + 全选」，让延后光标落位必然晚于用户，断言输入框仍精确等于新文。两者以 `--repeat-each=20` 重复（完整文件 160 次全绿）并运行完整 Playwright 套件；`web/e2e/composer-inject-autosize.spec.ts` / `injection-trailing.spec.ts` 守住「注入后光标仍在末尾」的反向要求。

### R11 — SVG 图形复制操作使用图形块包装器（2026-12-22，P1）

- **问题**：裸 SVG 也需要「复制为图片」操作条；把 SVG 放进行内公式包装器会丢失图形块的操作条槽位，导致按钮不可见或无法按图形块交互。
- **规则**：SVG 图形必须使用 `copyable-frame` 图形块包装器；只有 KaTeX 行内公式使用保持行内流式的包装器。
- **验证**：`web/e2e/markdown-copy-image.spec.ts` 断言裸 SVG 恰有图形块包装器和复制按钮，且不在行内公式包装器中；检查按钮可点击并把 PNG 交给 bridge。

### R13 — 聊天与会话留白统一为管理页口径（2026-12-23，P1）

- **问题**：聊天列与会话列表此前各自一套留白（聊天列 gutter 16px、会话列表硬编码 20px），与管理页 `.manage-content` 的 10px 不一致；且聊天列封顶 1040px 在常见工具窗下内容几乎贴满、观感偏「满」。
- **规则**：①聊天列 `.message-list` 与会话列表 `.sessions-list`、会话工具栏 `.sessions-toolbar` 的留白统一为 **10px**（与管理页 `.manage-content` 一致），不再用 `--col-gutter`（16px）或硬编码 20px；②内容列封顶 `--content-max` 从 1040px 降到 **900px**，宽面板下列宽不超过 900px、左右由 `margin: 0 auto` 均分，窄面板下列宽≈满宽、留白≈10px；③移除窄窗（≤480px）对会话/聊天列的 gutter 切换，统一 10px。
- **验证**：`web/e2e/chat-area-width.spec.ts` 断言 1100/1280/1440px下列宽 ≤900 且左右对称；480px 下聊天列与输入框留白 ≈10px；1280px 下会话列表容器与聊天列容器左/右边缘一致（≤1px）；`layout.spec.ts` / `layout-regressions.spec.ts` 全档无横向溢出。

### R14 — 渲染内容放大查看必须可读、可选、可控（2026-12-25，P1）

- **问题/反例**：把普通代码块源码模式也挂上放大入口；用 `pointerdown` 拖拽平移代替文本选择，导致用户拖选文字变成平移；放大后只显示截图或 `user-select: none` 文本，无法选中复制；全屏层不拦截滚轮导致背后 transcript 滚动；360px 工具窗下工具栏按钮溢出遮罩。
- **规则**：①可渲染块在渲染态显示放大入口；普通代码块与可渲染块的源码模式不得显示放大入口；②全屏遮罩层沿用图片预览的放大/缩小/重置/ESC/遮罩关闭模型；③文本内容不做拖拽平移，使用原生滚动条访问放大区域，放大后必须保留原生文本选择与复制；④查看层与操作按钮四边必须在视口/`.app` 内，页面不得出现横向溢出。
- **验证**：`web/e2e/reading-experience.spec.ts` 在 360px / 430px 下断言 `reading-preview-dialog` 与工具栏按钮 rect 在视口内；点击放大后内容 rect 宽度增加；在放大层内拖选文本并点击选区工具条复制，剪贴板精确等于选区；切换源码模式后 `.block-zoom-btn` 消失；ESC/遮罩关闭且内容点击不关闭。

### R15 — 选区工具条只服务选区，不抢原生交互（2026-12-25，P1）

- **问题/反例**：在按钮、输入框、操作栏上弹出选区工具条；工具条出现后 `preventDefault` 全局 pointerdown/scroll，导致无法拖选、滚轮失效或代码块按钮点不动；点击引用覆盖 Composer 草稿或自动发送；工具条跑出窄窗口。
- **规则**：①工具条只在用户/Agent 消息正文（及放大查看内容）的非空文本选区出现，且只有「复制」「引用」两个动作；②复制内容精确等于选区；引用以引用格式追加到 Composer，保留已有草稿且不自动发送；③选区收起、点击外部、滚动、窗口 resize 时关闭；工具条按钮自身 `mousedown` 只保选区，不阻断其它 pointer/scroll；④工具条按 `.app` 实测 rect 夹取，四边不得越界，不覆盖 Composer。
- **验证**：`web/e2e/reading-experience.spec.ts` 断言工具条按钮数恰为 2、rect 在 `.app` 内；在用户与 Agent 消息中分别选择文本并断言剪贴板精确值；已有草稿时引用后值为 `草稿\n\n> 选区` 且消息数不变；点击外部/收起选区/滚动后工具条消失；选区存在时代码块 Copy Markdown 仍可点击、消息列表仍可滚动。

### R16 — 块级复制 Markdown 必须保留原始写法并区别于复制源码（2026-12-25，P1）

- **问题/反例**：从渲染 DOM 的 `textContent` 反推 Markdown，丢失代码语言围栏、GFM 表格管道、Mermaid/SVG 围栏、LaTeX `$$` 定界符；把「复制源码」改名为「复制 Markdown」导致内容体与完整块语义混淆；无源块仍渲染一个点了没反应的复制按钮。
- **规则**：①消息悬浮工具条现有 copy 入口明确命名为「复制 Markdown」，用户与 Agent 消息都覆盖，不新增重复消息级复制按钮；②块级 `.block-actions` 的「复制 Markdown」必须从原始 Markdown 顶层 token 的 `raw` 取源，保留完整围栏/表格/定界符；③「复制源码」继续只复制图形/公式内容体，与「复制 Markdown」并存且可区分；④没有 Markdown 源的块不渲染复制按钮；⑤用户消息与 Agent 消息内的块行为一致。
- **验证**：`web/src/lib/markdownBlocks.test.ts` 断言代码围栏/表格/Mermaid/SVG/LaTeX/`$$`/脚注源与无源；`web/src/components/Markdown.reading.test.tsx` 断言点击按钮写入精确 Markdown、无源无按钮；`web/e2e/reading-experience.spec.ts` 在用户和 Agent 消息中分别断言剪贴板完整值与「复制源码」不同，消息级 `act-copy` 的 `aria-label`/`title` 为「复制 Markdown」且只出现一次。

### R17 — 块级操作栏不得侵入正文文本流与点击热区（2026-12-25，P1）

- **问题/反例**：给顶层 Markdown token 包 `.md-block` 后，把悬浮操作条放在块内右上角，带来多处回归：① 用户气泡里 `.item-body p` 的 `margin-bottom: 10px` 不再与容器边距折叠，单行「好的」气泡从 30.8px 涨到 40.8px；② 按钮文字进入 `.item-body.textContent`，破坏「气泡文本精确等于发送内容」的断言；③ 操作条覆盖行内文件链接的点击中心，`.file-link` 被 `Zoom` 按钮拦截；④ 在代码行上拖选时，选区工具条把鼠标拖动的后续事件误判为外部点击，测试卡到超时；⑤ 把块级操作条统一放到块上方外侧后，短用户气泡首个块的按钮又盖住消息级 `act-copy` / `act-quote` / `act-zoom` 的点击中心。
- **规则**：①块级操作条默认绝对定位在块**上方外侧**（`bottom: 100%`），不得占用正文行盒、不得遮住正文与链接；只在 `wireBlockActions` 判定该块被持续悬停并加上 `is-actions-visible` 后才给 `pointer-events: auto`，避免 hover 瞬间抢走正文链接/消息工具栏的点击；②注入的按钮文案不得成为消息正文 `textContent` 的一部分（用 `aria-label` / `title` + `data-label` + CSS `::before { content: attr(data-label) }` 呈现可见文字与 ✓/✗ 反馈）；③`.md-block` 包装不能改变原 `.item-body > :last-child` 的边距归零语义，需按 `.item-body .markdown > .md-block:last-child` 精确补偿；④选区工具条对正在进行的指针拖拽（`pointerdown` 到 `pointerup` 之间）不判外部点击，也不 `preventDefault` 影响原生拖选。
- **验证**：`web/e2e/ui-polish.spec.ts` 单行气泡 ≤32px 且文本精确；`web/e2e/link-context-menu.spec.ts` pi-path 链接左键可达；`web/e2e/code-block-header.spec.ts` 代码拖选不串行号；`web/e2e/message-actions.spec.ts` 与 `skill-reference.spec.ts` 消息级复制/引用/编辑可点；`web/e2e/reading-experience.spec.ts` 块级操作栏可见可点且选区工具条正常。
### R18 — 横向滚轮方向与横向 Tab 条滚轮接管（2026-12-25，P1）

- **问题**：Windows JCEF 中真实 `WM_MOUSEHWHEEL` 与 `Shift+滚轮` 到达页面时 `deltaX` 与操作系统方向相反；`web/src/lib/wheel.ts` 在 `|deltaX| >= |deltaY|` 时直接返回，把反向结果交给浏览器。管理页 `.manage-tabs` 只有 `overflow-x: auto` 且隐藏滚动条，普通纵向滚轮不会横向滚动（360px 视口实测 `scrollWidth 569 / clientWidth 360`，滚轮后 `scrollLeft` 不变）。真机探针（`web/probe-wheel-horizontal.mjs`，旧构建）实测 JCEF 144：`HWHEEL +120` → `deltaX=-100, shiftKey=true, wheelDeltaX=+100`、`scrollLeft 100→0`；`HWHEEL -120` → `deltaX=+100`、`100→200`；`Shift+WHEEL +120`（滚轮向上，应向左）→ `deltaX=+100`、`100→200`；普通 `WHEEL` 只给 `deltaY`、`manage-tabs` 的 `scrollLeft` 不动。同一台机器、同一输入助手的普通 Windows Chromium 156 对照：`HWHEEL +120` → `deltaX=+100, shiftKey=false, wheelDeltaX=-120`、`scrollLeft 100→200`（方向本来就正确）；`Shift+WHEEL +120` → `deltaY=-100, shiftKey=true`（方向也正确）。**不能对所有 Windows 浏览器统一取反**，否则浏览器直连会被反向。
- **规则**：① 文档级滚轮层必须识别横向意图：水平倾斜/触控板横向 `deltaX`、以及 `Shift+纵向滚轮` 都走横向目标，不能落回纵向滚轮路径；② 只修正实测的 JCEF 形态：Windows 平台 + 横向通道（`deltaX != 0`）+ `shiftKey=true`（JCEF 的 AWT 横向滚轮桥接在纯横向倾斜上也置位）；普通 Windows Chromium 纯倾斜 `shiftKey=false`，保留其原生方向；非 Windows 一律不取反；`Shift+滚轮` 仍以 `deltaY` 到达（`horizontalChannel=false`）时只映射方向、不取反；③ 只横向溢出的条带（如 `.manage-tabs`）用显式 `data-wheel-axis="x"` opt-in，让普通纵向滚轮映射为横向滚动；不得按 `overflow-x: auto` 全局猜测，否则代码块/表格会抢走纵向滚轮；④ 边界处保留 scroll chaining：非 Windows/非 JCEF 形态在边界不 `preventDefault`，交给浏览器；JCEF 由接管层按修正方向寻找下一个可滚动祖先，若没有可滚动祖先则阻止反向回弹；纵向仍沿用「滚不动就放行给浏览器」；模态框打开时整层不接管。
- **反例**：在 `|deltaX| >= |deltaY|` 时直接返回；对 Windows 上所有横向 `deltaX` 无条件取反（会破坏普通 Chromium 直连）；给所有 `overflow-x: auto` 容器无条件接管纵向滚轮；用 `overflow: hidden` 隐藏溢出；把 `Shift+滚轮` 当纵向滚轮先消费。
- **验证**：Playwright 在 360px 下断言 manage tabs 的普通滚轮/横向滚轮/`Shift+滚轮` 方向与滚动量；用 `navigator.platform = Win32` 与实测事件形状（JCEF：`deltaX=-100, shiftKey=true`；普通 Chromium：`deltaX=+100, shiftKey=false`）分别验证「JCEF 取反 / Windows 普通浏览器不取反 / 非 Windows 不取反」；用 `?md=longline` 与 `?md=csv-wide` 断言代码块/宽表自身横向滚动且纵向滚轮仍滚动 transcript；现有 `wheel-gain.spec.ts` 守住纵向增益、模态隔离与 chaining。Playwright/CDP 注入不会复现 Windows JCEF 的原生 `deltaX` 反号与 `shiftKey` 置位，需以 `web/probe-wheel-horizontal.mjs`（真实 `WM_MOUSEHWHEEL` / `WM_MOUSEWHEEL`）在 Windows JCEF 上复核。**限制**：探针需要真实 IDE 窗口与 `-Dide.browser.jcef.debug.port=9222`，且页面服务的是已安装插件的构建产物；修复后的真机复核必须重装/重启 IDE 后重跑，不能拿旧构建的探针结果冒充修复后验证。另：普通 Windows Chromium 上真实 `Shift+横向倾斜` 也会带 `shiftKey=true`，会被当作 JCEF 形态取反（纯倾斜、普通 `Shift+纵向滚轮` 与 JCEF 主路径不受影响）。

### R19 — 输入框行首/空白后键入 `+` 打开加号菜单（2026-12-25，P2）

- **问题**：加号菜单此前只能点击左下角 `+` 按钮打开；`/` 与 `@` 都能在输入框内键入触发，用户自然预期行首或空白后的 `+` 也能打开同一菜单，且触发字符不应留在草稿里。
- **规则**：① 仅在 textarea 的 `keydown` 收到 `+` 时判断：非 IME composition、无 `ctrl/meta/alt`、非按键重复、且加号菜单尚未打开；真实 IME（中文/日文/韩文）在 Shift+= 直出 `+` 时，`keydown.key` 可能是 `"="` 而非 `"+"`，因此 `key === "+"` 或（`key === "="` 且 `shiftKey`）都视为触发键；② 触发边界是选区起点为 0 或前一个字符为空白（空格 / Tab / 换行）；普通文本中间与标点后的 `+`（如 `a+b`、`foo(+`）必须按普通字符插入；③ 触发时 `preventDefault` 吞掉该字符；若存在选区则删除选区并把 caret 放回触发边界，不得把 `+` 留在输入框；④ 弹出的是现有加号菜单，不新增桥接；`activeMenu` 仍以加号菜单为最高层，打开时关闭 Options / 模型 / 思考等级等底部弹层；Esc 先关加号菜单，若草稿仍匹配 `@` 或 `/` 则露出下层菜单，再按一次才关下层；⑤ 加号菜单已打开时键入 `+` 不重复触发，沿用「任意键入关闭加号菜单并落入输入框」的既有行为。
- **反例**：在 `input`/`keyup`/粘贴里按 `text.endsWith("+")` 任意扫描并触发；把 `+` 留在输入框再打开菜单；把 `a+b`、`foo(+` 或 IME 组合中的 `+` 当触发键；依赖键盘布局恒报 `key === "+"`（无 Shift+= 兼容）；触发后让 Options / 模型选择器留在加号菜单背后；Esc 一次性把所有层全关掉。
- **验证**：`web/src/lib/composerPlusTrigger.test.ts` 覆盖行首、空白/换行、标点、选区、IME/修饰键/重复/非 `+` 键与已打开状态；`web/e2e/plus-trigger.spec.ts` 断言真实键入后的菜单可见性、草稿内容、caret 位置、普通文本保留 `+`、IME 与粘贴不触发、Shift+=（IME 直出 `+`）在边界触发而在普通文本中保留、Options / 模型 / 思考选择器互斥，以及 Esc 与 `@` / `/` 的分层关闭；现有 `plus-menu.spec.ts` 守住点击打开、键盘导航与菜单几何。粘贴不是 `keydown`，只按普通文本进入草稿，不触发菜单。


### R20 — Composer 内 Ctrl+Z 必须撤销最近一次编辑（2026-12-26，P0）

- **问题**：JCEF / Chromium 的 textarea 原生 undo 只覆盖浏览器自己写入的输入；Composer 的折叠粘贴、IME 组合提交、IDE 注入草稿走 React `setText` 直接改受控值，会清空或跳过原生 undo 栈，于是焦点在输入框时按 `Ctrl+Z` 偶尔「无反应」或退到 IDE 全局 Undo。另有 JCEF/IDE 快捷键链路中部分按键可能先到 IDE action 层，因此修复必须只在 Composer 输入框获得焦点时生效，不能做全局键位劫持或改绑其他键。
- **规则**：① `Ctrl+Z` / `Cmd+Z` 只在 Composer 的 textarea 自身处理（不挂 document/window 全局捕获、不改 `plugin.xml` 键位），焦点在别处时完全放行 IDE 全局 Undo；②普通键入与普通粘贴继续交给浏览器原生 undo，不拦截；③对绕过原生栈的受控写入（折叠粘贴、IME 提交、注入草稿）记录写入前快照，在 textarea 的 `onKeyDown` 里恢复文本、选区与粘贴 chip 映射，并同步清理失效的原生栈引用；④IME 组合中本级不抢键，组合结束后的短窗口由 Composer 栈接管，避免 Chromium 挂起组合 undo 条目造成「无反应」。
- **反例**：在 `window` 上 `preventDefault` 所有 `Ctrl+Z`；把 `Ctrl+Z` 重映射为 `Ctrl+Y` 或别的键；用 `execCommand("undo")` 替代受控状态恢复（会与 React 状态脱节）；发送/重置草稿后仍保留旧撤销历史。
- **验证**：`web/e2e/composer-undo.spec.ts` 在真实浏览器中断言键入、粘贴、折叠粘贴各撤销一步，IME 提交撤销回提交前文本，焦点离开 Composer 时事件不被 `preventDefault`；`web/src/lib/composerUndo.test.ts` 覆盖快捷键判定与快照栈；真机 JCEF CDP 探针验证折叠粘贴 / IME 路径的 `Ctrl+Z` 行为。

### R21 — Composer 上下文块条必须换行且不进入消息正文（2026-12-26，P1）

- **问题/反例**：把采集到的终端 / Problems 上下文渲染成 Composer 上方的 chip 条时，常见回归有三处：① chip 条 `flex-wrap` 缺失，长来源名或长截断说明在 360px 工具窗里横向溢出；② 把 `note` 直接拼进 chip 的可见文本，用户消息气泡 `textContent` 断言被截断说明污染；③ 直接把上下文内容写进 Composer 输入框（覆盖草稿）或发送时把它当成独立消息（自动发送）。
- **规则**：①上下文条 `.context-blocks-bar` 用 `display: flex; flex-wrap: wrap; gap`，每个 chip `max-width: 100%`，来源 `.context-block-source` 用 `text-overflow: ellipsis` + 固定 `max-width`，截断说明用独立 span 且 `color: var(--text-tertiary)`；②上下文块只存在于 store 的 `contextBlocks`，绝不写 `pendingPrompt`、绝不改 Composer textarea 值；③发送时由 `formatContextBlocks()` 把每块格式化为 `### kind — source` + 围栏文本附在消息正文末尾，移除某块后发送内容不再包含它；④发送成功 / 切会话 / 新建分支清空上下文块；⑤chip 的移除按钮带 `aria-label` 与 `data-testid="context-block-remove"`。
- **反例**：把上下文拼进草稿文本；用 `overflow: hidden` 掩盖 chip 溢出；发送时把上下文块当独立消息发出去；移除一块后仍把它留在发送正文里。
- **验证**：`web/src/store/contextBlocks.test.ts` 断言契约解析、上限、格式化与追加/移除；`web/e2e/context-collection.spec.ts` 断言 chip 渲染、截断提示、已有草稿逐字符不变、不自动发送、发送内容含格式化上下文且发一次、发送后清空；真机 360px 下确认 chip 条换行不溢出。


### R22 — 输入框内联推荐语：绝不参与输入测量或抢占菜单（2026-12-26，P1）

- **问题**：Issue #42 的灰色内联建议与 `Tab` 徽标若直接塞进 textarea 同行文本或镜像层，会改变 `.composer-mirror` 的换行决定、撑高输入框、甚至被误当成草稿内容发送；若 `Tab` 处理早于 `@` / `/` / `+` 菜单，会抢走补全键；若徽标被压窄，中文「接受建议」会像 R7 的「全局」徽标一样竖排。 - **规则**：①内联建议只在草稿为空（含无附件）且无菜单打开时渲染，作为 `.composer-input-wrap` 内独立绝对定位层，文本 `pointer-events: none`、仅 `Tab` 徽标可点，不参与 textarea 与镜像测量；②`Tab` 优先级严格低于所有菜单分支，无建议时不 `preventDefault`，保持浏览器默认焦点切换；③徽标 `white-space: nowrap; flex-shrink: 0`，文本单行省略不溢出 `.composer-box`；④接受建议只调用 `applyText` 填入输入框，绝不调用发送路径；输入、`Esc`、发送、新运行开始时立即隐藏。 - **反例**：把建议当作 `placeholder` 动态切换（无法点击徽标、无法局部灰色）；把建议文本拼进 textarea（发送时会被当作草稿）；在 `activeMenu === "at"` 时先处理建议的 `Tab`（文件补全失效）。 - **验证**：`web/e2e/composer-suggestions.spec.ts` 断言建议灰字颜色与输入框文本色不同、徽标 `data-tip` 为「接受建议」/「Accept suggestion」、徽标高度 ≤22px 且不竖排、建议 rect 完全落在 `.composer-box` 与 `.app` 内、`scrollWidth === clientWidth`；断言 Tab / 点击后输入框等于建议文本且 transcript 未新增消息；断言草稿不覆盖、输入/Esc/发送隐藏、无建议时 Tab 切走焦点。 

- **规则**：①内联建议只在草稿为空（含无附件）且无菜单打开时渲染，作为 `.composer-input-wrap` 内独立绝对定位层，文本 `pointer-events: none`、仅 `Tab` 徽标可点，不参与 textarea 与镜像测量；②`Tab` 优先级严格低于所有菜单分支，无建议时不 `preventDefault`，保持浏览器默认焦点切换；③徽标 `white-space: nowrap; flex-shrink: 0`，文本单行省略不溢出 `.composer-box`；④接受建议只调用 `applyText` 填入输入框，绝不调用发送路径；输入、`Esc`、发送、新运行开始时立即隐藏。
- **反例**：把建议当作 `placeholder` 动态切换（无法点击徽标、无法局部灰色）；把建议文本拼进 textarea（发送时会被当作草稿）；在 `activeMenu === "at"` 时先处理建议的 `Tab`（文件补全失效）；建议可见时仍保留原生 placeholder（两行提示叠在一起，真机可见为一行乱码）。
- **验证**：`web/e2e/composer-suggestions.spec.ts` 断言建议灰字颜色与输入框文本色不同、徽标 `data-tip` 为「接受建议」/「Accept suggestion」、徽标高度 ≤22px 且不竖排、建议 rect 完全落在 `.composer-box` 与 `.app` 内、`scrollWidth === clientWidth`；断言 Tab / 点击后输入框等于建议文本且 transcript 未新增消息；断言草稿不覆盖、输入/Esc/发送隐藏、无建议时 Tab 切走焦点；同文件另断言建议可见时输入框的 `placeholder` 为空、无建议时恢复默认提示文案。

### R23 — 字号与聊天区宽度走统一变量轴，不动字体族与工具窗宽度（2026-12-26，P1）

- **问题/反例**：`styles.css` 散落上百处硬编码 px `font-size`，字号偏好无法统一调节；把「跟随 IDE」做成切换字体族（消费误命名的 `editorFontFamily`）会改变 `--font-ui` / `--font-mono`，超出 Issue #37 范围；把聊天区宽度实现成 `width` 或改工具窗宽度会打破 R13 的 10px gutter 与消息列/输入框/队列/审批卡同轴；宽档用 `width: 100%` 且不带 `min-width: 0` 会撑破包含块；用 `overflow: hidden` 掩盖溢出；字号无夹取时 IDE 的异常/超大值会把弹层与表单顶出 `.app`。
- **规则**：① 所有字体字号由 JS 写入 `--fs-ui`（插件 UI）与 `--fs-editor`（聊天正文、输入框、代码块），`--fs-xs/sm/base/md/lg` 从 `--fs-ui` 派生，聊天正文/输入框/代码块按 `--fs-editor` 及其比例派生，**字体栈 `--font-ui` / `--font-mono` 逐字不变**；② 跟随 IDE 时聊天正文/输入框/代码块取 IDE 编辑器字号，其余 UI 取 IDE UI 字号；固定档小/中/大同时给出一对逻辑字号；③ 字号只接受有限数值并夹取到 `[9, 24]`，缺失/非法回退默认中档，事件到达即时更新；④ 聊天区宽度只改共享 `--content-max`：适中 900px、窄 720px、宽 `none`（撑满可用宽度但保留 10px gutter 与 `margin: 0 auto` 居中），工具窗自身宽度不变，四列同轴、左右对称；⑤ 选项顺序遵循需求：字体大小「跟随 IDE/小/中/大」（自动项在最左，与 Theme/Language 行一致）、聊天区宽度「适中/窄/宽」，偏好持久化到 `PiUserPrefs` 并留 `localStorage` 兜底。
- **验证**：`web/src/lib/fontSizeWidth.test.ts` 覆盖档位/夹取/非法输入/变量映射；`web/e2e/font-size-width.spec.ts` 在 360 / 430 / 760 / 1280px 下断言计算后的 `font-size` 与 `--content-max`、切换前后 `font-family` 完全相等、`font` 事件即时生效、刷新后偏好保持、页面 `scrollWidth <= clientWidth`、Options 弹层四边在 `.app` 内、消息列/输入框/队列/审批卡左右边缘一致（≤1px）且左右留白对称；`web/e2e/chat-area-width.spec.ts` 与 `layout-regressions.spec.ts` 守住 R13 契约。真机 100% / 125% / 150% DPI 下用 `web/probe-wheel-scale.mjs` 读 `devicePixelRatio` 并校准 1:1 逻辑字号。

### R24 — write / edit 工具卡默认折叠，点标题或卡片空白展开（2026-12-27，P1）

- **问题**：一次 `write` 会铺出整段新文件 diff，把会话撑得很长；用户反馈“write 怎么还是默认展开，我明明已经优化了”——优化（`beff9df`，2026-12-25）曾落在 Orca 检查点但没有合并回 `main`，真机仍按旧行为显示。`defaultDiffFolded` 必须让 write 与 edit 一致默认折叠。
- **规则**：① `defaultDiffFolded("write") === true` 与 `defaultDiffFolded("edit") === true`；② 默认折叠时 `.tool-card-head` 的 `aria-expanded="false"`，且不渲染 `.tool-diff-lines`；③ 点 `.tool-name` 或卡片空白展开；④ 点 `.tool-diff-stat`（±计数）不折叠、不打开文件；⑤ 失败输出、会话搜索命中（`forceOpen`）仍按既有规则放行。
- **反例**：只折叠 `edit` 不折叠 `write`（用户 12-27 反馈）；把 `write` 的折叠做成永久不可展开；用 `overflow: hidden` 掩盖 diff。
- **验证**：`web/e2e/features.spec.ts`（write 卡默认折叠 → 点标题展开出 diff 行）、`web/e2e/tool-card-head-order.spec.ts`（write/edit 折叠态与 bash 卡等高、±计数不折叠）、`web/src/lib/toolDiff.test.ts`（`defaultDiffFolded` 对 write/edit 为 true）。

### R25 — 空会话不生成内联建议；占位文字说明全部入口（2026-12-27，P1）

- **问题**：用户反馈新会话仍显示“Retry the run after checking logs for the abort cause.”——一个全新、无任何消息的会话没有可“继续”的内容，建议是噪音；同时输入框占位文字只写了 `/ 命令` 与 `@ 文件`，用户不知道 `+` 也能唤出菜单。
- **规则**：① `canSuggest` 要求 `items.length > 0`（至少有一条消息），空会话/新建会话不生成建议，也不调用 `suggestion.generate`；② 占位文字同时列出 `/ 命令`、`@ 文件`、`+ 菜单`（中文 `给 pi 发消息…（/ 命令，@ 文件，+ 菜单）`、英文 `Message pi… (/ for commands, @ for files, + for menu)`）；③ 建议可见时 `placeholder=""`（R22），建议隐藏后占位恢复，且占位必须含 `+ 菜单` 描述。
- **反例**：空会话仍显示建议；建议可见时占位仍显示；占位漏掉 `+` 入口。
- **验证**：`web/src/store/composerSuggestion.test.ts`（空会话 settle 后 `composerSuggestion === null` 且不调用 model bridge）、`web/e2e/composer-suggestions.spec.ts`（建议可见时 placeholder 为空）、`web/e2e/i18n.spec.ts`（中文占位等于完整文案、新会话无建议）。

### R26 — `+` 触发：字符层抗重复输入，`+` 保留至执行菜单项才消费（2026-12-27，P0）

- **问题**：真机按 `Shift+=` 偶发只插入字面 `+`、不弹加号菜单；原因是 `onKeyDown` 虽已 `preventDefault()` 并打开菜单，JCEF/Chromium 仍可能把同一按键的 `beforeinput`/`input("+")` 补发出来，`onChange` 随即 `setPlusOpen(false)` 关掉菜单。同时 `openPlusMenu` 没有清掉内联建议，建议可见时 `placeholder=""`，菜单关闭后建议可能重新露出来，看起来像「占位文字没消除」。用户进一步明确：`+` 触发菜单后应先留在输入框，Esc / 点外面关闭菜单仍能看到 `+`，只有执行菜单项或子菜单项时才把 `+` 消费掉（替换为空或替换为该指令）。
- **规则**：① 监控对象是**输入字符**而非按键：`resolvePlusTrigger` 命中时（非菜单已打开、非 IME 组合态）把 `+` 写入触发位置并在字符层登记一次性槽位 `{ caret, expectedText }`，只吞掉紧随其后、同一光标位置、`inputType === "insertText"` 且 `data === "+"` 的 JCEF 重复 `beforeinput`（以及 `value === expectedText` 的 `onChange`）；任何其它输入或下一次 `onKeyDown` 立即清槽；② `plusTriggerPosRef` 记住该 `+` 的位置，Esc / 点外面 / 其它菜单接管时 `+` 原样保留；`runPlusItem` / `runPlusSubmenuItem` 执行时先 `withoutPlusTrigger()` 去掉该 `+`，再以去掉后的草稿写入指令（`/cmd `、`/skill:name `、`@` 查询或空串）；③ 菜单已打开时再按 `+` 按字面追加并关闭菜单；④ `openPlusMenu()` 调用 `hideSuggestion()`，让 `+` 菜单与内联建议互斥，占位恢复 `+ 菜单` 文案；⑤ 普通文本中的 `+`、粘贴、IME 组合输入仍按字面处理。
- **反例**：只依赖 `e.preventDefault()` 拦截 JCEF 的 `beforeinput`；用全局 `beforeinput` 拦截吞掉所有 `+`；触发时立即删掉 `+` 导致 Esc 后无迹可寻；执行菜单项时把 `+` 留在 `/cmd` 前面；打开 `+` 菜单时保留内联建议使 `placeholder` 保持空。
- **验证**：`web/e2e/plus-trigger-jcef.spec.ts`（keydown 已 consume 后补发 `beforeinput`/`input("+")` 仍保持菜单打开且只留一个 `+`）、`web/e2e/plus-trigger-lifecycle.spec.ts`（Esc / 点外面保留 `+`，子菜单执行后替换为 `/fix-tests `）、`web/e2e/plus-trigger.spec.ts`（11 项含 IME、菜单已开、粘贴、选区）、`web/e2e/plus-menu.spec.ts`、`web/e2e/composer-suggestions.spec.ts`（有建议时按 `+` 隐藏建议并恢复占位）。

### R29 — 触发 `+` 必须由所有加号菜单项统一消费（2026-12-27，P0）

- **问题/反例**：R26 只覆盖了「选择 skill / 命令会替换加号」，`runPlusItem` 虽算了 `base = withoutPlusTrigger()`，但 `attach` 分支直接调 `attachFromIde()`（异步文件选择器，不使用 `base`），`insertRefTokens` 又在光标处（即 `+` 之后）插入 `@path  `，于是用户键 `+` →「添加文件/图片」后草稿变成 `+@demo.ts  `，前面残留触发 `+`；图片附件同样残留 `+` 与图片 chip 并存。R26 的文字只提「替换成指令」，让人误以为只需在写文本分支处理。
- **规则**：① 触发 `+` 的消费点在 `runPlusItem` / `runPlusSubmenuItem` 入口统一完成（先 `withoutPlusTrigger()`，有变化立即 `applyText(base)` 并清 `plusCharGuardRef`），所有后续分支（attach 文件选择器、file-ref `@` 查询、skill、builtin 命令、slash 命令）都只面对已无 `+` 的草稿；② 各分支不得再传旧 `base` 覆盖草稿或拼接旧 `base`，统一读当前 `text` / `textRef.current`；③ 取消（Esc / 点外面）仍保留 `+`，仅执行菜单项或子菜单项时消费；④ 异步结果（文件选择器返回的图片 chip / `@path  ` 引用）只能插入到已消费 `+` 的草稿中。
- **反例**：只在 `insertSkill` 或 `applyText(base + ...)` 分支删 `+`；`attachFromIde` 不计入 `+` 的生命周期；把 `base` 作为可选默认参数传给下游并在异步回调里再次写回旧文本。
- **验证**：`web/e2e/plus-trigger-lifecycle.spec.ts` 断言键 `+` →「添加文件/图片」选普通文件后草稿精确为 `@demo.ts  `（无前导 `+`）、选图片后草稿为 `""` 且出现一张图片 chip；同文件保留 skill / 命令子菜单、Esc / 点外面的旧断言；`web/e2e/plus-menu.spec.ts` 与 `web/e2e/plus-trigger.spec.ts` 守住点击打开、键盘导航与菜单几何。

### R27 — 所有 `data-label` 块操作按钮必须显示可见文字（2026-12-27，P1）

- **问题/反例**：放大按钮通过 `btn.dataset.label = i18n.t("markdown.zoom")` 提供文案，但 CSS 的 `::before { content: attr(data-label) }` 只覆盖 `.md-block-actions` 与 `.block-header`。当用户按反馈把放大入口收拢到内联/围栏渲染块原有的操作条（`.copyable-frame > .block-actions`、`.inline-math-wrap > .inline-math-actions`）后，旁边「复制源码 / 复制为图片」有 `textContent`，放大按钮却只剩一个没有文字的空 pill（真机截图可见）。
- **规则**：① 所有 `.block-action-btn[data-label]` 一律用 `::before { content: attr(data-label); font-size: var(--fs-xs) }` 渲染文案，不依赖按钮所在操作条的容器类名；② 有 `textContent` 的按钮不得同时设置 `data-label`，避免重复文字；③ 可见文字不得写进消息正文 `textContent`（沿用 R17），窄屏下按钮条允许换行或按既有 `data-lane/data-align` 调整，不得用 `overflow: hidden` 掩盖溢出。
- **反例**：只给 `.md-block-actions` / `.block-header` 补 `::before` 规则；给放大按钮直接写 `textContent` 破坏消息正文精确断言；把空按钮留在操作条里只靠 `title` 提示。
- **验证**：`web/e2e/reading-experience.spec.ts` 对 `.copyable-frame .block-zoom-btn` 和 `.inline-math-wrap .block-zoom-btn` 断言 `getComputedStyle(btn, "::before").content` 含 `"Zoom"`、按钮宽度明显大于空 pill（`> 24px`），并在 360 / 430px 断言页面无横向溢出；`web/src/components/Markdown.reading.test.tsx` 断言放大按钮带 `data-label` 且无 `textContent`。

### R28 — 渲染块放大默认铺满并居中，适应窗口撑满预览框（2026-12-27，P1）

- **问题/反例**：放大预览的 `.reading-preview-content` 固定 `width: min(760px, calc(100vw - 72px))`；对「渲染块」预览（如一张 350px 的 SVG 图）来说，760px 的内容列把图钉在左缘，虽然 canvas 在视口里 `margin:auto`，肉眼仍是上下居中、左右偏左。同时「适应窗口」按钮用 `Math.min(vw / baseWidth, vh / baseHeight, 1)` 且测的是 760px 内容列，导致对小块算出 100%（与「重置缩放」完全一样），既没有居中也没有撑满。
- **规则**：① 块级预览的内容列按内容收缩，使 canvas 宽度等于实际渲染内容宽度，由 `.reading-preview-canvas { margin: auto }` 完成水平与垂直居中；② 适应窗口按钮按**实际渲染内容**的边界计算缩放，目标是把内容放大到撑满预览视口（受 `ZOOM_MAX` 夹取）；③ 块级预览在打开后布局完成时**默认执行一次适应窗口**；「重置缩放」回到 100%，「适应窗口」按钮保留用于缩放后重新铺满；④ 缩放与居中保留原生文本选中和滚动行为，内容大于视口时四边仍可滚动到达。
- **反例**：把小图塞进 760px 宽列再 `justify-content:center`；适应窗口只缩小不放大或与重置缩放等价；块级预览打开后仍停在 100% 要求用户再点一次；测量 canvas 尺寸（含缩放后的宽度）而非未缩放内容尺寸导致反复点击比例漂移。
- **验证**：`web/e2e/reading-experience.spec.ts` 对渲染块预览断言打开即铺满（缩放 >100%、内容宽或高贴近视口 ≥85%）、左右到视口边缘距离差 ≤2px、上下差 ≤3px；点 `reading-reset` 回到 100%；点击 `reading-fit` 后缩放与初始值一致且重复点击不漂移；360 / 430px 下预览 Dialog 与工具栏仍在视口内且页面无横向溢出。


### R30 — `jetbrains` 会话卡片可手动启停，但 IDE MCP Server 关闭时禁止手动启用（2026-12-28，P1，Issue #49）

- **问题/反例**：`jetbrains` 会话行早期被做成完全只读（开关隐藏，底部写「只读——由本 IDE 提供」），且总闸关闭时整行不渲染——用户一旦在 Settings 关掉总闸，MCP 面板里就再也找不到这个条目去打开；反之若做成可在卡片随意启用，又不区分 WebStorm 自身的 MCP Server（Settings | Tools | MCP Server）是否开启，会出现「IDE 服务都没开、却点开关去启用」的矛盾状态。自动接入提示文案也不得再写「要停用只能去 Settings」。
- **规则**：① `jetbrains` 会话卡片显示启用/禁用开关（`role="switch"`），与 Settings 的总闸读写同一个持久化键（`PiAgentSettings.jetbrainsMcpEnabled`），两边状态一致；② 总闸关闭时卡片仍保留渲染（`enabled=false`、状态文案明确为已关闭），不得整行隐藏；③ 当 IDE 自身 MCP Server 关闭（行数据 `ideAvailable === false`，以 `mcpServer.xml` 的 `enableMcpServer == true` 为唯一判据——`enableMcpServer` 省略即默认关闭，XML 里残留的 `mcpServerPort` 与 discovery 里残留的 `mcpServerUrl` 都不算开启）时，卡片开关与「测试连接」直接禁用（`disabled`）并展示 `sessionHint.ideOff` 原因，Settings 设置页的总闸开关同样 `enabled=false` 置灰并在页内持续提示 `ideServerOff`；后端 `scope="session"` 的 `mcpSetEnabled` 拒绝写入并返回原因；④ 该卡片仍不显示 Remove / Edit / 登录登出等写配置文件的动作（`probe` 与 `tools` 保留）；⑤ 卡片内提示不溢出、不撑破按钮栏（遵循 R1/R7）。
- **反例**：总闸关闭后 MCP 面板一行 `jetbrains` 都没有；开关只在卡片本地 state 翻转、不调 bridge；IDE MCP Server 已关但 `disabled=false` 允许点开启；用 `overflow: hidden` 裁掉开关。
- **验证**：`web/src/lib/mcpPanelStates.test.ts`（`rowActions({readonly:true}).toggle === true`、`sessionCanTurnOn` 在 `ideAvailable=false` 且未启用时为 false）、`web/src/components/manage/McpPanel.scope.test.tsx`（卡片开关点击发送 `manage.mcpSetEnabled` 且 `scope="session"`；`ideAvailable=false` 时开启按钮 disabled；总闸关闭行仍渲染），Kotlin 侧 `JetBrainsMcpSessionToggleTest` 覆盖后端拒绝在 IDE MCP 关闭时启用。

### R31 — MCP 面板按钮不得叠加触发慢子进程导致工具窗卡死（2026-12-28，P0，真机卡死反馈）

- **问题/反例**：会话卡片每次启停都 `await refresh()` → 后端执行 `pi mcp list --json`（真实连接所有启用服务器，超时 120 秒）；`工具`（`loadTools`）不设 `busy`，与开关、测试连接交错点击时互斥失效，只靠异步 React state 判断 `disabled` 拦不住同帧连点；一旦堆起几十个阻塞在 `proc.waitFor` 的子进程占满 `Dispatchers.IO` 线程（64 上限），聊天 RPC 与 bridge 协程全部饥饿，表现为工具窗整体卡死。另外对 `url` 为空或 IDE MCP 已关的会话行点「测试连接」，会退化为按 `scope="session"` 查 `mcp.json`（文件里根本没有该条目）。
- **规则**：① 前端 `McpPanel` 所有重操作入口（`refresh` / `act` / `toggle` / `testRow` / `testForm` / `loadTools` / `submit`）必须先过 `useRef` 同步锁（进函数第一行检查并置位，`finally` 释放），不得只靠 `busy` state；② 卡片开关、测试连接、工具目录、编辑、删除、登录登出统一受 `anyBusy` 禁用（纯折叠工具目录除外）；③ 会话行开关只调 `manage.mcpSetEnabled` 并本地更新 `result` 中的该行状态，**绝不触发 `mcpList`**；④ 会话行 `ideAvailable === false` 或 `url` 为空时，「测试连接」和「工具」按钮 `disabled` 并 `title` 说明原因，后端 `PiMcpProbe` 对 `scope="session"` 无 `url` 的请求也直接返回错误；⑤ 后端必须有非阻塞背压：`mcpList` 用 `tryLock()` 单飞（并发请求直接返回缓存，不排队），`PiMcpProbe` 用 `Semaphore` 限制并发（当前 2），超额立即返回 `errorKind="busy"` 并由前端 `describeProbeResult` 映射为 `manage.mcp.probe.busy` 文案，绝不无限排队占满 `Dispatchers.IO`。
- **反例**：toggle 完 `await refresh()`；只用 `useState` 的 `busy` 不加 ref 锁；测试连接按钮 `disabled` 不看 `toolBusy`；后端用阻塞 `Semaphore.acquire()` 排队（把堆积从 IO 线程挪到许可队列，任务照样全跑）。
- **验证**：`web/src/components/manage/McpPanel.sessionToggle.test.tsx`（连点开关多次只发一次 `manage.mcpSetEnabled` 且不发额外 `manage.mcpList`；IDE MCP 关闭时测试连接 disabled）；`web/src/lib/mcpPanelStates.test.ts`（`sessionProbeDisabled` 各分支）；Kotlin 侧 `PiMcpBackpressureTest`（并发 `mcpList` 单飞返回缓存、并发 probe 超额立即返回 `errorKind="busy"` 且许可不泄漏）。

### R32 — IDE MCP 开关状态实时读内存 + 2s 轻量轮询，不靠磁盘 XML 与慢 mcpList（2026-12-28，P1，真机「太延迟」反馈）

- **问题/反例**：用户通过 IDE 右下角浮窗（「启用 MCP 服务器」）关闭 MCP Server 后点我们 MCP 页的「刷新」，卡片仍显示 `已注册 / 已启用`。原因：① 浮窗开关立即改的是内存 `McpServerSettings` 的 `enableMcpServer`，`mcpServer.xml` 要等 IDE 异步 autosave 才落盘，只读磁盘 XML 必然滞后；② 卡片无轮询，且「刷新」把 session 状态更新绑在 `pi mcp list`（秒级到几十秒）后面。
- **规则**：① `currentIdeEndpoint` 在默认配置目录下优先通过插件 ClassLoader 反射读取 `McpServerSettings.getInstance().getState().getEnableMcpServer()` 与 `getMcpServerPort()`（纯内存实时值），读不到再回退磁盘 XML；② 提供不跑 `pi mcp list` 的轻量接口 `manage.mcpSessionState`（毫秒级返回 session 行 JSON）；③ `McpPanel` 每 2 秒静默调用一次并用 `mergeSessionRow` 只替换/插入/移除 session 行（不动文件行、不置 `busy`/`loading`、不清 probe banner），点「刷新」也立即先拉一次 session 状态再跑全量 `refresh()`；④ 总闸勾选值（`jetbrainsMcpEnabled`）始终保持用户勾选意愿，IDE 开关只改变卡片注入开关与测试按钮的 `disabled` 与可用状态。
- **反例**：只读 `mcpServer.xml` 判断内存开关；轮询时调 `manage.mcpList`；轮询时把 `loading` 设为 true 导致列表每 2 秒闪 loading 骨架；IDE 关一下就把 `jetbrainsMcpEnabled` 持久化改成 false。
- **验证**：`web/src/lib/mcpPanelStates.test.ts`（`mergeSessionRow` 替换/插入/移除/undefined 保留）；Kotlin `JetBrainsMcpPortFallbackTest`（`liveEnabled=false` 覆盖 XML=true 与残留 discovery URL，`liveEnabled=true` 覆盖 XML 省略 enableMcpServer 且默认端口不在 XML 中）；E2E `mcp-auto-register.spec.ts` 几何与锁定断言。

### R33 — 用户与 Agent 消息的悬浮工具条无放大按钮（2026-12-28，P2）

- **反例**：在 `.msg-actions` 中给用户或 Agent 的整条消息显示放大按钮，把渲染块的预览入口混入消息操作。
- **规则**：用户和 Agent 消息的操作矩阵移除整条消息的放大操作。渲染块的放大入口沿用 R14 和 R28 的块级规则。
- **验证**：`web/src/store/types.test.ts` 断言两种角色的操作列表；`web/e2e/reading-experience.spec.ts` 悬浮两种消息后断言无 `act-zoom`，核对复制 Markdown、引用和适用的编辑入口，并点击两种消息内的渲染块放大按钮验证预览。

### R34 — 发送模式下拉始终可以设置（2026-12-28，P2）

- **反例**：空闲时禁用发送模式下拉，或让下拉跟随主发送按钮一起因草稿为空而禁用。
- **规则**：发送模式下拉随 Composer 一起可用，空闲和运行时都能预设或更改模式。选择立即保存为偏好，只有用户主动发送消息时才执行发送。空闲时直接发送，运行时应用所选模式。
- **验证**：`web/e2e/streaming-send-mode.spec.ts` 在空闲和运行中的空草稿状态断言主发送按钮禁用、下拉可打开，核对 360px 下菜单四边在视口内，验证空闲时的选择在运行中生效且刷新后保留。

### R35 — 管理页子 Tab 响应小幅滚轮并显示原生横向滚动条（2026-12-28，P1）

- **问题/反例**：Windows IDEA 2024.3.1 的 JCEF 将普通滚轮每格送成 `deltaY=±25`。先套用纵向滚动的 40px 门槛，会让已经声明 `data-wheel-axis="x"` 的子 Tab 完全不动。用 `scrollbar-width: none` 或 `::-webkit-scrollbar { display: none }` 隐藏滚动条，也会让窄窗中的 Tab 无法用滚动条访问。
- **规则**：横向溢出的显式条带先尝试按普通滚轮的原方向横移，包括小幅输入。条带抵达边界时交还纵向滚动路径。管理页子 Tab 使用随溢出出现的原生滚动条。左右滚轮与 Shift+滚轮按 R18 处理。
- **验证**：`web/e2e/wheel-horizontal.spec.ts` 在 360px 下断言普通滚轮 ±25px 的方向和位移，并用真实鼠标拖动横向滚动条，确认末尾 Tab 可达。用 Windows JCEF 原生滚轮探针复核普通滚轮、左右滚轮与 Shift+滚轮的方向。

### R36 — Composer 撤销只触发一次，且只作用于草稿（2026-12-28，P0）

- **反例**：IDE 仍有可撤销的文件操作时，输入框中的 Ctrl+Z 打开了 IDE 的撤销确认框。仅通过 CDP 向网页发按键会漏掉宿主抢先处理快捷键的情况。
- **规则**：仅在当前 Pi 面板的 JCEF 组件及其 Composer 输入框同时获得焦点时，由该组件优先处理 Ctrl+Z（macOS 为 Cmd+Z）。离屏渲染将原始按键交给浏览器一次，窗口渲染拦住浏览器退回 IDE 的撤销。空草稿同样保护 IDE 历史。文本撤销仍按 R20 处理。
- **验证**：在测试项目中产生一项 IDE 可撤销操作，再用系统原生按键撤销普通输入、折叠粘贴及空草稿，检查每次输入框收到的按键数、草稿内容和 IDE 操作状态。切回 IDE 验证原操作仍可撤销，切换面板及退出输入框时检查焦点释放。

### R37 — 状态栏小部件只允许在 EDT 上碰工具窗内容（2026-12-30，P0）

- **反例**：`PiStatusWidget` 的构造函数里直接调 `toolWindow()?.contentManager`，在 2026.2 上 `IdeStatusBarImpl.init` 会从后台调度器（`DefaultDispatcher-worker`）创建状态栏小部件，触发 `RuntimeExceptionWithAttachments: Access is allowed from Event Dispatch Thread (EDT) only`，插件加载即崩。
- **规则**：状态栏小部件（`StatusBarWidgetFactory.createWidget`）不能假定自己在 EDT 上被创建或读取。凡是会触碰工具窗 `contentManager`（`getContentManager()` 内部会 `createContentIfNeeded`）的操作，先判 `SwingUtilities.isEventDispatchThread()`：在 EDT 就同步做，不在就 `ApplicationManager.getApplication().invokeLater { … }` 推迟到 EDT。`getText()` / `getTooltipText()` 这类可能从后台线程被调用的读取路径，改为使用由 EDT 上的内容监听与刷新流程维护的缓存，绝不在后台线程直读内容列表。
- **验证**：在 2026.2 冷启动打开带 Pi 插件的项目，检查日志无 `RuntimeExceptionWithAttachments` / `ThreadingAssertions` 堆栈；状态栏文字能随工具窗实例增删与选中变化刷新（`Pi X / N` 与选中实例一致），关闭工具窗再开、重启 IDE 后仍正常。

### R38 — 加号菜单在首次选中任意项时移除触发字符（2026-12-30，P0）

- **反例**：方向键或 Enter 提前清掉触发位置，选文件后出现 `+@.gitignore`。点击命令或技能入口绕过选中逻辑，打开子菜单后仍留下 `+`。
- **规则**：鼠标与键盘共用选中入口，在分派动作前只移除本次打开菜单的 `+`，进入子菜单也算选中。直接按 Esc、点外部或收起菜单保留 `+`。从按钮重新打开时，已有的 `+` 都是正文。
- **验证**：`web/e2e/plus-trigger-lifecycle.spec.ts` 核对进入子菜单后立即移除、返回后不恢复、键盘选文件和鼠标点击的草稿值，以及关闭后用按钮重开仍保留原文。

### R39 — 历史会话按列表可用宽度自动排列（2026-12-30，P1）

- **反例**：用整个工具窗的宽度切换 330px / 300px 的最小列宽，适中档的 900px 内容区和部分宽档窗口都只能排两列。缩小卡片时强行把标题、时间和五个按钮挤在一行会遮住标题或重命名框。
- **规则**：会话列表与筛选栏跟随聊天区宽度偏好并居中，按列表实际可用宽度自动增减列数，卡片按原顺序逐行排列。窄卡片允许操作区换行，标题、时间和重命名框都要给按钮留出空间。
- **验证**：`web/e2e/layout-regressions.spec.ts` 通过分叉生成多条会话，在三档偏好和 260–1920px 窗口下核对列数、卡片坐标、顺序、按钮与时间边界，并在紧凑卡片内打开重命名框。

### R40 — 发送模式下拉区分已选、悬停与键盘焦点（2026-12-30，P1）

- **反例**：复用斜杠菜单样式后，按钮的 `background: none` 覆盖了选中与悬停底色，三个选项外观相同。只校验 `slash-active` 类名会漏掉此问题。
- **规则**：发送模式菜单用单选语义，当前偏好始终有勾和选中底色。深浅主题下，悬停改变行底色，键盘焦点有独立轮廓。打开时聚焦当前项，方向键及 Home / End 只移动焦点，点击、Enter 或空格确认。确认或 Esc 后焦点回到下拉按钮，Tab 或点外部允许焦点离开。窄窗提示换行，菜单四边留在工具窗内。发送时机沿用 R34。
- **验证**：`web/e2e/streaming-send-mode.spec.ts` 比较深浅主题悬停前后与选中行的实际背景色，核对勾选、焦点、快捷键、取消、外部关闭和窄窗边界，确认菜单操作保留草稿并且只在主动发送时产生消息。

### R41 — 输入框与引用、折叠粘贴标签按同一字号折行（2026-12-30，P1）

- **反例**：跟随 IDE 时，输入框取编辑器字号，镜像层取 UI 字号，长 `@路径` 的末尾和下沿露出原文。增大标签内边距还会盖住相邻正文与光标。
- **规则**：输入框与镜像层共用编辑器字号、行高、内边距和折行规则。出现滚动条时按输入框的实际可用宽度排版，切换字号时同步重排。
- **验证**：`web/e2e/font-size-width.spec.ts` 在编辑器与 UI 字号不同、动态变更字号及窄窗折行时，按输入框的文本度量逐行比对文件引用与折叠粘贴标签的位置和尺寸，核对相邻正文可编辑。

## 6. 验证清单（交付前逐条过）

- [ ] `npm test`（vitest）与 `npm run typecheck` 通过；
- [ ] `npx playwright test`（含 geometry 断言）通过；
- [ ] 真实渲染截图（360 / 430px）与量化数据留档在 `docs/ui-audit/`；
- [ ] 每处改动都有本文件的规则条目；
- [ ] 用户可见变化在 `changelog.d/` 留碎片。
