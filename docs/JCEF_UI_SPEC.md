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

- **问题**：取回排队消息后，store 先删除 transcript 副本，再通过普通 effect 把恢复文本送进 Composer。若用户在 effect 生效前开始替换草稿，延后的恢复更新会把旧文本拼到新输入前（例如 `edit meedited version`），发送出错误内容。
- **规则**：由 store 事件注入 Composer 的恢复 / 替换草稿，必须在提交后、用户可继续输入前完成应用；不得让延后的文本更新覆盖或追加到用户随后开始的编辑。
- **验证**：`web/e2e/issue8-steer-consistency.spec.ts` 在取回后不等待恢复文本、立即替换输入，断言输入框精确等于新文且发送后 transcript 不含旧文；以 `--repeat-each=20` 重复该用例并运行完整 Playwright 套件。

### R11 — SVG 图形复制操作使用图形块包装器（2026-12-22，P1）

- **问题**：裸 SVG 也需要「复制为图片」操作条；把 SVG 放进行内公式包装器会丢失图形块的操作条槽位，导致按钮不可见或无法按图形块交互。
- **规则**：SVG 图形必须使用 `copyable-frame` 图形块包装器；只有 KaTeX 行内公式使用保持行内流式的包装器。
- **验证**：`web/e2e/markdown-copy-image.spec.ts` 断言裸 SVG 恰有图形块包装器和复制按钮，且不在行内公式包装器中；检查按钮可点击并把 PNG 交给 bridge。

### R13 — 聊天与会话留白统一为管理页口径（2026-12-23，P1）

- **问题**：聊天列与会话列表此前各自一套留白（聊天列 gutter 16px、会话列表硬编码 20px），与管理页 `.manage-content` 的 10px 不一致；且聊天列封顶 1040px 在常见工具窗下内容几乎贴满、观感偏「满」。
- **规则**：①聊天列 `.message-list` 与会话列表 `.sessions-list`、会话工具栏 `.sessions-toolbar` 的留白统一为 **10px**（与管理页 `.manage-content` 一致），不再用 `--col-gutter`（16px）或硬编码 20px；②内容列封顶 `--content-max` 从 1040px 降到 **900px**，宽面板下列宽不超过 900px、左右由 `margin: 0 auto` 均分，窄面板下列宽≈满宽、留白≈10px；③移除窄窗（≤480px）对会话/聊天列的 gutter 切换，统一 10px。
- **验证**：`web/e2e/chat-area-width.spec.ts` 断言 1100/1280/1440px下列宽 ≤900 且左右对称；480px 下聊天列与输入框留白 ≈10px；1280px 下会话列表容器与聊天列容器左/右边缘一致（≤1px）；`layout.spec.ts` / `layout-regressions.spec.ts` 全档无横向溢出。

### R14 — Composer 内 Ctrl+Z 必须撤销最近一次编辑（2026-12-26，P0）

- **问题**：JCEF / Chromium 的 textarea 原生 undo 只覆盖浏览器自己写入的输入；Composer 的折叠粘贴、IME 组合提交、IDE 注入草稿走 React `setText` 直接改受控值，会清空或跳过原生 undo 栈，于是焦点在输入框时按 `Ctrl+Z` 偶尔「无反应」或退到 IDE 全局 Undo。另有 JCEF/IDE 快捷键链路中部分按键可能先到 IDE action 层，因此修复必须只在 Composer 输入框获得焦点时生效，不能做全局键位劫持或改绑其他键。
- **规则**：① `Ctrl+Z` / `Cmd+Z` 只在 Composer 的 textarea 自身处理（不挂 document/window 全局捕获、不改 `plugin.xml` 键位），焦点在别处时完全放行 IDE 全局 Undo；②普通键入与普通粘贴继续交给浏览器原生 undo，不拦截；③对绕过原生栈的受控写入（折叠粘贴、IME 提交、注入草稿）记录写入前快照，在 textarea 的 `onKeyDown` 里恢复文本、选区与粘贴 chip 映射，并同步清理失效的原生栈引用；④IME 组合中本级不抢键，组合结束后的短窗口由 Composer 栈接管，避免 Chromium 挂起组合 undo 条目造成「无反应」。
- **反例**：在 `window` 上 `preventDefault` 所有 `Ctrl+Z`；把 `Ctrl+Z` 重映射为 `Ctrl+Y` 或别的键；用 `execCommand("undo")` 替代受控状态恢复（会与 React 状态脱节）；发送/重置草稿后仍保留旧撤销历史。
- **验证**：`web/e2e/composer-undo.spec.ts` 在真实浏览器中断言键入、粘贴、折叠粘贴各撤销一步，IME 提交撤销回提交前文本，焦点离开 Composer 时事件不被 `preventDefault`；`web/src/lib/composerUndo.test.ts` 覆盖快捷键判定与快照栈；真机 JCEF CDP 探针验证折叠粘贴 / IME 路径的 `Ctrl+Z` 行为。

## 6. 验证清单（交付前逐条过）

- [ ] `npm test`（vitest）与 `npm run typecheck` 通过；
- [ ] `npx playwright test`（含 geometry 断言）通过；
- [ ] 真实渲染截图（360 / 430px）与量化数据留档在 `docs/ui-audit/`；
- [ ] 每处改动都有本文件的规则条目；
- [ ] 用户可见变化在 `changelog.d/` 留碎片。
