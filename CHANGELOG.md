# Changelog

## 0.5.12 — 2026-12-20

**新增**
- 新增 MCP 服务器管理页：可添加、启停、编辑、移除 pi 的 MCP 服务器，按协议切换字段、一键做真实连接测试（显示工具数与耗时，失败区分六类原因）、展开查看工具目录与参数 Schema；新服务器默认 deferred 暴露，编辑走就地重写，保留 OAuth 凭据、启用状态等表单之外的设置，同名添加会被拒绝并引导改用编辑。
- 新增 JetBrains IDE 自带 MCP 服务器对接，改为**自动注册**：IDE 的 MCP 服务器可用且端口拿到后，本 IDE 的 pi 会话自动接入，不需要手动勾选；设置页开关改为总闸，**默认开启**，关掉即停止注册并注销会话里已经注册的条目。注册为会话级（不写全局 mcp.json），端口自动检测当前 IDE 自己的、默认服务名 `jetbrains`，启用后的服务器在管理页只读展示，可测试连接与查看工具。关掉 IDE 的 MCP 后该会话注册只标记为不可用、不注销，重新开启即自动恢复，无需再次注册。
- 差异编辑器右键菜单新增「添加到 Pi Agent 上下文」：把光标所在的变更块连同文件路径送进 pi 的输入框。
- 聊天面板支持 `latex` / `math` 围栏公式块（KaTeX 排版），SVG / Mermaid / LaTeX 渲染块新增「复制源码」，行内公式也补齐「复制源码」与「复制为图片」两个按钮，公式导出的图片不再截断底部；pi 建会话时，系统提示词里会带上面板的渲染能力说明——SVG 与公式可内联或围栏、Mermaid 与 CSV/TSV 表格仅围栏，并各自注明适用场景，由模型自行选择输出方式。
- 管理页在极窄工具窗下可用：MCP、Auth、扩展包面板的行不再溢出卡片，标签不竖排；打开插件实例即显示界面，不再等 pi 冷启动。

**变更**
- 在上一版基础上继续调整工具卡：头部去掉耗时、± 改动行数移到最右，卡片高度与 bash 卡对齐，折叠态不再留多余分隔线。
- 在上一版基础上继续收紧聊天区：工具调用框整体收窄、间距更紧凑，正文列上限提到 1040px，宽面板下正文更充分利用横向空间，窄面板仍不溢出。
- 在上一版基础上继续优化加号菜单：「引用 Skill / 执行命令」两项新增右箭头提示可展开子菜单，子菜单支持键盘往返（回车/右方向键进入，左方向键/Esc 退回）。
- 同一轮 agent 循环消息现在合并展示，PI 主体只在开头显示一次。

**修复**
- 会话标题对无法识别的首条消息给出简短名字，不再生成「输入不清晰」的长标题。
- MCP 服务器行的「移除」与「测试连接」按该行所在的文件执行：项目级服务器不会再误删或误测同名的用户级服务器。
- 磁盘上的 pi 比运行中的旧时，版本提示改为说明「重启 pi 会降级」；重启 pi 后运行中版本会重新探测并刷新，提示随之消失，不再需要反复重启。
- 管理页 MCP tab 的工具目录默认收起为摘要行，刷新清掉残留的探针横幅，失败的服务器显示不可用原因。
- JetBrains MCP 对接：开启 IDE 的 MCP 后设置页会重新检测端口，不再停留在初次检测的结果；关掉 MCP 后的状态、pi 重启后的残留状态按真实可用性显示，不再误报已连接；2025.2 之前的旧 IDE 不再显示用不到的 MCP 板块。
- MCP「测试连接」与「加载工具列表」不再依赖 pi 的安装目录或包根：探针改用内置 MCP 客户端直连，pi 由官方安装器装在 `~/.pi/agent/bin` 等非 npm 标准目录时也能测连接与加载工具；探针与工具列表的失败提示统一为正常中文，不再漏出未翻译的文案键。
- JetBrains MCP 注册扩展装不上时，设置页不再一直停在「加载中」，而是明确报出扩展没能安装，并提示去看 idea.log——坏掉的东西要看得出来，而不是永远像在加载。
- JetBrains MCP 的端口变了时，设置页会明确提示「端口已变，重启 pi 后生效」；不重启就继续用旧端口这一现状保持不变。
- IDE 异常退出或插件被禁用再启用后，遗留的旧进程临时文件（按 pid 命名的会话文件与 discovery 记录）会自动清理；只会删确认已经不在运行的进程的文件，当前进程自己的文件永不误删。
- 手填的服务名按手填保留：旧默认值 `jetbrains-mcp` 与 `jetbrains-mcp-<产品码>` 不再被自动改写成 `jetbrains`，其余手填名照旧原样保留。
- 渲染能力说明改为建会话时注入一次，不再每条消息都重复注入约 700 字符；说明内容不变，仍写明 SVG 与公式可内联或围栏、Mermaid 与 CSV/TSV 表格仅围栏，以及各自适用的场景。

**Added**
- The Manage page gains MCP server management: add, enable/disable, edit and remove servers, switch fields by transport, run a one-click connection test (tool count and duration, with six failure classes), and browse each server's tool catalog and parameter schema. New servers default to deferred exposure; editing rewrites in place and keeps OAuth credentials, the enabled state and other fields outside the form, while adding a duplicate name is refused and points you to Edit.
- The JetBrains IDE's own MCP server is now registered **automatically**: once the IDE's MCP server is available and its port is known, this IDE's pi sessions carry it with nothing to tick. The Settings switch is now a master switch, **on by default**, and turning it off stops registering and unregisters what a running session already carries. Registration is session-scoped (never written to global mcp.json), the port is detected automatically for the current IDE, the default server name is `jetbrains`, and an enabled server shows up read-only in the Manage page with connection testing and tool browsing. Turning the IDE's MCP server off now marks the session registration unavailable instead of removing it, and turning it back on restores it automatically with no need to register again.
- The diff editor's context menu gains "Add to Pi Agent Context": the change block under the caret, together with its file path, is handed to pi's composer.
- The chat panel renders `latex` / `math` fenced blocks with KaTeX; SVG, Mermaid and LaTeX blocks gain a Copy source action, inline formulas gain both Copy source and Copy as image, and copy-as-image no longer clips the bottom of a formula. When pi creates a session, the panel's rendering capabilities are added to its system prompt — SVG and formulas inline or fenced, Mermaid and CSV/TSV tables fenced only, each with its scenario — so the model picks the output form itself.
- The Manage page now works in very narrow tool windows: rows in the MCP, Auth and Packages panels no longer overflow their cards and labels no longer stack vertically; plugin instances open instantly instead of waiting for pi's cold start.

**Changed**
- Tool cards are further refined on top of the previous release: the duration is gone, ± added/removed counts move to the far right, header height matches bash cards and collapsed diffs no longer leave a stray divider.
- The chat column is tightened further on top of the previous release: tool call cards are more compact with tighter spacing, the shared content-column ceiling rises to 1040px so wide panels give the prose more width while narrow panels still fit.
- The plus menu is refined further on top of the previous release: Skill and Command entries now show a right chevron, and submenus are keyboard-reachable (Enter or ArrowRight to enter, ArrowLeft or Escape to return).
- Same-round agent messages now merge, showing the PI header only once at the top.

**Fixed**
- Garbled first messages now get a short, recognisable session title instead of "your input seems unclear".
- A server row's Remove and Test connection now act on that row's own file, so a project-level server no longer removes or tests a same-named user-level server.
- When the pi on disk is older than the running one, the hint now says restarting will downgrade; after a restart the running version is probed again and the hint clears, with no need to restart repeatedly.
- The MCP tab's tool catalog now starts collapsed as a summary line, refresh clears stale probe banners, and a failed server says why its catalog is unavailable.
- The JetBrains MCP integration now re-detects the port after you turn the IDE's MCP server on, instead of sticking to the first result; states after turning MCP off or restarting pi reflect real availability instead of falsely reporting connected; IDEs older than 2025.2 no longer show a section they cannot use.
- MCP Test connection and Load tool list no longer depend on pi's install directory or package root at all: the probe now uses a built-in MCP client, so connections and tool listings work even when pi is installed by its own installer into a non-npm layout such as `~/.pi/agent/bin`. Probe and tool-list failures are now fully translated with no raw message keys leaking through.
- When the JetBrains MCP registration extension cannot be installed, the Settings page no longer sits at "loading" forever: it now reports the failed installation and points at idea.log, so a broken thing looks broken instead of looking like it is still loading.
- When the JetBrains MCP port changes, the Settings page now says so and asks for a pi restart to pick it up; the existing behaviour of keeping the old port until then is unchanged.
- Temporary files left behind by an IDE that exited abnormally, or by the plugin being disabled and re-enabled (the pid-named session files and discovery records), are now swept automatically. Only files whose pid is confirmed gone are deleted — the running process's own files are never touched.
- A server name the user typed is now kept as typed: the old defaults `jetbrains-mcp` and `jetbrains-mcp-<product code>` are no longer silently rewritten to `jetbrains`. Every other typed name is kept as before.
- The render-capability declaration is now injected once when the session is created instead of on every message, which no longer re-sends about 700 characters per message. Its wording is unchanged: SVG and formulas inline or fenced, Mermaid and CSV/TSV tables fenced only, each with its scenario.

## 0.5.11 — 2026-12-06

**新增**
- 插话消息会标出「排队中」还是「已生效」，一眼看出它有没有被 agent 收下
- 聊天页新增「状态」弹层，一眼看清运行状态、后台任务、处理清单、待处理与产出
- 斜杠菜单新增 7 条内置命令（`/model` `/thinking` `/new` `/compact` `/clone` `/resume` `/settings`），选中即在本插件内执行，不再当作文本发给模型
- 加号菜单里的「添加文件/图片」用 IDE 原生选择器，可以选任意文件：图片作为附件，其它文件作为路径引用交给 agent
- 输入框左下角的回形针换成加号：一个菜单里列出能加进这条消息的所有内容——添加文件/图片、引用项目文件、引用 Skill、执行命令
- 状态面板新增「技能」与「MCP」两个分区，列出本会话用过的技能与调用过的 MCP 服务器
- 管理页在「技能」之后新增「提示词」tab，可新建/编辑/删除 pi 的提示词模板（user: ~/.pi/agent/prompts，project: <project>/.pi/prompts），覆盖写入前自动备份 .md.bak，保存或删除后提示重载生效。
- 文件 / 目录链接支持右键菜单：可在系统文件管理器中定位文件、打开目录、在 IDE 中打开或复制路径，目录路径也会被识别成链接
- 加号菜单改为两层：技能与命令各成子菜单（带搜索框，空格拆分关键字、AND 匹配名称与路径），悬浮条目显示全名称、路径（项目级相对路径 / 用户级 ~ 短路径 / 否则全路径）与来源信息

**变更**
- 状态栏会同时显示正在运行的 pi 版本和磁盘上已安装的版本，外部更新后提示需重启才生效
- 诊断页的环境识别区改为每项一行，长路径不再被拦腰截断
- 关闭 Pi 实例前一律先弹确认框，空闲实例不再被静默关掉
- 从 @ 补全里选中的文件引用统一带两个尾随空格，与拖拽、粘贴产生的引用 token 逐字相同
- 状态面板的各分区改为可折叠的手风琴，点标题展开或收起
- 「状态」按钮从聊天页顶部移到「大纲」旁边，两个查看类按钮排在一起
- 状态面板「产出」只显示文件名，悬浮显示完整路径（工作空间内为相对路径，项目外为绝对路径）
- 工具卡的折叠收进整张卡片：点卡片任意空白处即可展开/收起，±增删行数挪到工具名旁，右侧那个没有文字的折叠按钮去掉；只有点文件路径文字才打开文件，点「对比」才打开 IDE 对比。write/edit 成功时那句成功文案不再渲染，失败时的错误原因照旧保留。
- 工具卡的三个细节修好：展开时下面的内容往下挤、卡片不再自己往上跳（列表不再跳到底）；点输出框（含文字下面的空白）不再折叠卡片；路径右侧的空白不再等于「打开文件」——只有路径文字才打开文件。
- 文件/目录链接的右键菜单改用 IDE 原生菜单（与浏览器链接同一套外观，复制路径走 IDE 剪贴板）

**修复**
- 「更新 pi」按钮在 npm 全局安装下不再失败，改为把 pi 更新到它实际所在的目录
- IDE 右键菜单的动作现在会送到当前正在查看的 Pi 实例，不再一律进入第一个实例
- 从队列取回一条插话时，会话里那条插话会一并撤回，不再出现重复的两条
- agent 改完文件后编辑器不再闪一下、抢走正在输入的消息
- 诊断页读取 pi 版本不再启动子进程，打开面板立刻就能看到版本
- 保存自定义 provider 后思考选项立刻可用，不必重开管理面板
- 折叠成占位文字的大段粘贴现在跟随界面语言显示
- 外接技能源写进 pi 配置时用 ~/ 短路径，不再把用户主目录写死在配置里
- `/clone` 现在复制整个会话（此前会丢掉最后一条问题之后的内容），空会话时会直接提示「先发一条消息」
- 挑选或粘贴了非图片文件时不再被拒之门外——它会变成一个指向磁盘原文件的引用，agent 既能读也能改
- 关闭 Pi 标签先弹确认，点「否」不再空白闪烁；拖动标签不再误弹关闭确认
- 状态面板产出行的悬浮路径提示现在能正常显示
- 状态面板产出行的悬浮路径提示不再被面板遮挡
- 技能面板写清 pi 真正的技能目录：用户级分组显示真实的 ~/.pi/agent/skills，并说明 pi 只从 4 处读技能
- 技能面板不再列出 pi 永远不会加载的嵌套技能——技能目录里的子目录不再被当成技能
- write / edit 工具卡的 diff 预览可以折叠了：edit 默认折叠、write 默认展开，折叠条上直接给出增删行数；顺带修好真机 edit 根本不显示 diff（pi 的 `edits` 形状没被认出来）和卡片里再套一层滚动这两个毛病。
- 文件链接与目录链接的右键菜单在项目根下的单个文件名（如 `hello.py`）上也能正常弹出
- 文件/目录链接换成原生菜单后，中键点击不再把内部路径交给系统浏览器，路径按钮与 @路径 标签的样式保持不变
- 复制出的路径不再混用正斜杠与反斜杠（项目根为正斜杠时曾拼出 `C:/proj\a.txt`）
- 链接右键菜单：点完菜单项（含复制路径）菜单立即关闭，失败才留着显示原因；页面左键仅在 IDE 能打开时才触发
- 新建会话等确认弹窗不再撑满整个工具窗，改为居中且有最大宽度
- 提示词面板现在会说明命令名为什么被拒（不能用大写/空格、过长、没起名），不再只把「创建」按钮变灰

**Added**
- Steer messages are now tagged as queued or injected, so you can tell at a glance whether the agent has taken them
- The chat page gains a Status panel showing run state, background jobs, a task checklist, pending requests and produced files
- The slash menu now lists 7 built-in commands (`/model` `/thinking` `/new` `/compact` `/clone` `/resume` `/settings`) that run right in the plugin instead of being sent to the model as text
- The "+" menu's "Add file or image" opens the IDE's own file chooser and takes any file — images are attached, anything else is handed to the agent as a path reference
- The paperclip button is now a plus button: one menu lists everything you can add to a message — a file or image, a project file, a skill, or a command
- Status panel gains Skills and MCP sections listing the skills this session used and the MCP servers it called
- The Manage page gains a Prompts tab after Skills for creating/editing/deleting pi prompt templates (user: ~/.pi/agent/prompts, project: <project>/.pi/prompts), backs up .md.bak before overwrites, and hints a reload after save/delete.
- File and directory links now have a context menu: show a file in the system file manager, open a directory, open in the IDE or copy the path, and directory paths are recognized as links too
- The plus menu becomes two-layer: skills and commands each get their own submenu with a search field (space-separated AND keywords over name and path), and hovering an entry shows its full name, path (project-relative / user-shortened / full) and source

**Changed**
- The status bar now shows both the running pi version and the one installed on disk, flagging that a restart is needed after an external update
- The diagnostics environment card is now one item per line, and long paths are no longer broken mid-string
- Closing a Pi instance now always asks for confirmation, so an idle instance is no longer closed silently
- A file reference chosen from the @ completion now carries the same two-space trailing as the ones a drag or a paste creates
- The Status panel sections are now collapsible — click a heading to expand or collapse it
- The Status button moved next to Outline in the chat header, grouping the two view buttons together
- The status panel output list shows only the file name, with the full path on hover (relative inside the workspace, absolute outside)
- Tool card folding now lives on the whole card: clicking any blank area toggles it, the ±added/removed counts sit next to the tool name, and the icon-only fold button on the right is gone; only the file path opens the file and only "Diff" opens the IDE diff. The success line is no longer rendered for write/edit, while error output stays.
- Three tool-card details fixed: expanding pushes the content below down instead of jumping to the bottom, clicking inside the output box (including the blank under the text) no longer folds the card, and the blank next to the file path no longer opens the file — only the path text does.
- The context menu on file/directory links is now the IDE's native menu (same look as browser links; Copy path uses the IDE clipboard)

**Fixed**
- The "Update pi" button no longer fails on npm global installs — it now updates pi in the directory where it actually lives
- IDE context-menu actions now go to the Pi instance you are looking at instead of always landing in the first one
- Taking a steer back from the queue now withdraws its transcript entry too, so the message no longer shows up twice
- After the agent edits files the editor no longer flashes and steals focus from what you are typing
- Reading the pi version in the diagnostics page no longer spawns a subprocess — the version shows up right away
- After saving a custom provider the thinking options are available right away, with no need to reopen the manage panel
- Large pastes folded into a placeholder now follow the interface language
- External skill sources are now written to pi's config in the ~/ short form instead of spelling out the home directory
- `/clone` now copies the whole session (it used to drop everything after the last question), and an empty session gets a clear notice instead of an error
- Picking or pasting a file that is not an image is no longer refused — it becomes a reference to the file on disk, which the agent can read and edit
- Closing a Pi tab asks first and no longer flashes blank on “No”; dragging a tab no longer triggers the close prompt
- Hovering a status panel output row now actually shows the path tooltip
- Status panel output path tooltips are no longer hidden behind the panel
- The skills panel now names pi's real skill directories: the user-level group shows ~/.pi/agent/skills, and the panel explains the 4 places pi loads skills from
- The skills panel no longer lists nested skills that pi never loads — subdirectories inside a skill directory are not treated as skills
- The write / edit tool card diff is foldable now: edit starts folded, write starts unfolded, and the bar states the added / removed line counts; it also fixes real edit calls showing no diff at all (pi's `edits` shape went unrecognized) and the second scroll layer inside the card.
- The context menu for file and directory links now also opens on a bare file name in the project root, such as `hello.py`
- After the switch to the native menu, a middle click no longer hands the internal path to the system browser, and the path button and @path chip keep their styling
- Copied paths no longer mix forward and back slashes (a forward-slash project root used to yield `C:/proj\a.txt`)
- Link context menu: the menu closes as soon as an item runs (copy path included) and only stays open on failure; a left click triggers only when the IDE can open the path
- Confirmation dialogs such as New Session no longer stretch across the whole tool window; they are centered with a maximum width
- The prompts panel now explains why a command name was refused (uppercase or spaces, too long, no name) instead of only greying out the Create button

## 0.5.10 — 2026-11-25

**新增**
- 诊断页新增 node / npm 版本与路径、插件版本和构建信息（构建时间与提交号），缺失项明确显示"未找到/未知"而不是留白
- 支持渲染 Markdown 脚注：引用处显示上标编号，文末汇总脚注列表，点击可跳转
- 消息中的内联 SVG 图形现在直接渲染显示，脚本与外部引用等危险内容一律净化拦截
- 支持渲染 LaTeX 数学公式：行内 $…$ 与块级 $$…$$ 显示为 KaTeX 排版，公式里的危险内容照常净化
- 支持渲染 Mermaid 图表：`mermaid` 代码块直接画成流程图等图形，语法错误时保留源码显示，图表随窗口自适应缩放
- 代码块右上角新增"在 IDE 打开"按钮：内容在 IDE 以只读内存文件打开并按语言语法高亮，不落盘、关闭即弃
- 超过 2000 行的大段粘贴现在自动转存为临时文件引用，不再只弹提示；转存失败保留折叠块并给出可关闭的提示
- 粘贴大段文字时输入框折叠为占位标签，可点击展开编辑、悬停预览、按住 Shift 粘贴跳过折叠，发送内容始终完整
- 超大粘贴内容可一键存为临时文件并插入 @ 引用，pi 发送时自动读取文件全文
- 所有注入到输入框的内容统一收尾：多行内容后自动换行、单行内容后加两个空格，光标落在收尾之后可直接输入
- 关闭最后一个 Pi 会话标签页时立即自动新建一个干净的新会话，不再留下空白工具窗，也避免残留状态导致重开后一直加载
- SVG 图形、Mermaid 图表与 KaTeX 公式块新增「复制为图片」：一键把渲染成品以 PNG 写入系统剪贴板，可直接粘贴到文档或聊天
- 代码块顶部多了一条标题栏，左边写着语言类型，右边是复制、在 IDE 打开、复制为图片等按钮，不用鼠标悬浮也能点到
- 代码块的标题栏里多了一个「换行」开关，默认不换行（保持横向滚动），需要时点一下就能让长行折行显示
- 代码块左侧加上了行号，框选代码时只会选中代码本身，行号不会被带进剪贴板
- 用 svg 围栏写的代码块现在会直接渲染成图形，不再是一堆源码标签，源码仍然可以复制、也可以在 IDE 里打开
- SVG 和 Mermaid 代码块的标题栏里多了一个「源码」开关，点一下就在「渲染成图」和「看源码」之间来回切
- CSV 和 TSV 代码块现在直接渲染成表格：表头置顶，单元格内容与原文一致，宽表可以横向滚动

**变更**
- 会话内容与输入区之间加了呼吸留白（底部 16→24px），输入框不再顶着分割线——顶部内边距 0→12px 与底部对称
- 输入区改为浮框式：去掉分割线与条带底色，消息区与输入框之间只留呼吸空白；图片缩略卡移入输入框边框内部随框长高，并以约两行封顶内部滚动
- 会话末尾留白进一步收敛到 12–24px——上一轮的收尾元素整段移除，代码块结尾 24px、纯文本结尾 12px（此前的减半只算了其中一段）
- 会话末尾的留白从 36px 减到 18px——上一轮调出来的空白太高，去掉一半刚刚好
- 输入框里的图片缩略卡从 64px 缩到 48px——窄面板上更轻巧，点击看大图的能力不变
- 消息里的表格表头现在有一层浅灰底，明暗两种主题下都能一眼看出表头
- 输入框上方不再留白——呼吸空白全部挪到会话内容末尾（36px，随内容滚动），读历史时内容直接贴到输入框上沿
- 工具窗的「新建 Pi 实例」标题动作配上加号图标——再开一个 Pi 标签页的入口一眼可见，不再是无图标的裸动作
- 中文界面不再中英夹杂——provider 一词统一译作「提供商」（31 处，模型选择器里既有的「供应商」也一并对齐），英文文案不动
- 设置页与诊断页中用户主目录下的路径按窗口宽度显示为 ~/ 缩写或完整路径
- 消息里的 `diff` 代码块按新增绿、删除红高亮显示
- 深色主题下的 Mermaid 流程图不再是一堆白底方块，改成跟随面板配色，和 IDE 自带的图预览风格一致
- 内容块上的操作按钮（复制、在 IDE 中打开、复制为图片）统一成了一套外观，三种按钮不再各长各的
- 代码块标题栏里的「复制为图片」按钮挪到了最左边，紧挨在「复制」按钮前面
- 代码块的行号不再紧贴左边框，往代码那边挪了一点，和它的代码行更像一对
- 「换行」开关只在看到源码时才有意义——图已经渲染出来时它是灰的、点不动，切到源码就能折行显示了

**修复**
- 管理面板里的 MCP 服务器、诊断信息和设置提示不再整片显示英文
- 消息区里的工具卡片、正文和代码块现在结束于同一条右边线，不再一块顶到头、一块缩在里面
- IDE 启动后立刻打开工具窗，不再显示模拟的 pi 与假路径
- 诊断页显示的构建提交号与构建时间会随新构建更新
- 消息区出现滚动条时，输入框不再比上面的内容向右偏半格——输入框、消息内容和队列始终在同一条中线上
- 会话末尾的留白滚动到底现在真的可见了——此前留白写在滚动容器上被 Chromium 吞掉（36px 只剩 12.5px），改为消息列内部的收尾元素
- 退出提示不再被状态栏裁掉，退出原因完整显示
- pi 退出提示不再直接铺出原始错误输出，改为可展开的详情
- pi 退出原因里的退出码不再重复出现两次
- IDE 打不开某个文件时，文件链接会提示失败而不是毫无反应
- 消息里的超宽图片不再超出内容栏并被整块裁掉
- 队列模式菜单、工具卡文件路径与消息区都能用键盘操作
- 代码块的语言不被 IDE 识别时，「在 IDE 打开」也会以纯文本打开
- 队列条目、审批问句与工具卡片现在与输入框、消息列同宽，不再铺满整个面板
- 修复切进富内容会话后不自动滚到底、跳底按钮不出现的问题——消息列改为真实长高（不再被压扁在最小高度地板上、内容溢出盒子之外），并用 ResizeObserver 跟随内容生长
- 设置开关失败时会说明失败原因，不再悄悄弹回
- 状态栏、思考块、插话标记等界面文案随界面语言切换显示
- 扩展包市场的 npm / 仓库链接改为在系统默认浏览器打开，不再弹出空白窗口
- 扩展包面板加载期间显示加载状态，不再闪现"未安装任何扩展包"假空态，加载失败时显示错误原因
- Markdown 里的内联 SVG 不再保留指向远程地址的链接，渲染前会把 http/https 引用剥掉
- 消息里 SVG 内嵌的样式表不再被执行，含外链地址的样式也不会再被加载
- 中文句子里的公式现在能正常渲染——公式紧跟在冒号、括号等标点后面时，不再原样显示成 $…$
- 行内公式后面紧跟逗号、句号、括号等标点时也能正常渲染
- 一句话里出现两个 $ 时（比如金额区间），整句不再被当成公式标成红字
- 修复 Mermaid 图表语法错误时消息下方累积多余 "Syntax error" 空白区域的问题，多次重渲染不再叠加
- 消息里 diff 块头部显示的文件路径现在可以点击，直接在 IDE 中打开对应文件，不再是纯文本
- 「在 IDE 打开」识别更多语言并按文件扩展名判断类型，更多语言能正确语法高亮而不是被当作纯文本
- 粘贴大段文字折叠成占位后立刻继续输入，光标不会被抢走，文字不会再落进占位里
- 修复粘贴预览浮层缝隙即消失、按钮点不到、偶发关不掉的问题：悬停浮层保持显示，可用 Esc、滚动或展开明确关闭
- 展开粘贴内容编辑后仍可折回：折回按编辑后的内容存回，编辑后变短的内容自动退化为普通文本
- 引用的临时文件被清理后发送会被明确提示并拦截，不再静默提交失效引用
- 超大粘贴自动转存后的文件引用不再是一整条系统临时目录路径，缩短后一行放得下，悬停可看完整路径
- 窄面板里长行的代码块不再把行号挤到代码上方单独一行——行号始终和代码并排，长行横向滚动
- 退出提示直接显示 pi 自己的报错，不再只有一句「进程已退出」
- 上次使用的 provider 被删除后不再导致 pi 起不来：面板会改用默认模型启动，并说明是哪个 provider 没了

**Added**
- The diagnostics card now shows node / npm versions and paths, the plugin version and its build info (timestamp + commit); missing entries say so explicitly instead of staying blank
- Markdown footnotes are now rendered: inline refs become superscript links, definitions collect into a footnotes section, and clicking jumps between them
- Inline SVG in messages now renders directly, with scripts and external references always stripped by the sanitizer
- LaTeX math now renders inline ($…$) and as display blocks ($$…$$) in KaTeX style, with dangerous content inside formulas still sanitized
- Mermaid diagrams now render directly from `mermaid` blocks; invalid syntax keeps the source visible and diagrams scale with the panel
- Code blocks get an "Open in IDE" button: the snippet opens in the IDE as a read-only in-memory file with the matching syntax highlighting — no disk file, discard on close
- Very large pastes (over 2000 lines) now save to a temp file reference automatically instead of only suggesting it; a failed save keeps the folded chip with a dismissible notice
- Large text pastes fold into a compact placeholder chip in the composer — click to expand and edit, hover to preview, Shift+paste to skip folding; the full content is always sent
- Very large pastes can be saved to a temp file and inserted as an @ reference; pi reads the full file content when the message is sent
- Everything injected into the composer now ends with a unified trailing: a newline after multi-line content, two spaces after single-line, with the caret placed right after it
- Closing the last Pi session tab now instantly rebuilds a clean one instead of leaving the tool window blank, which also prevents stale leftovers from causing endless loading after a restart
- SVG shapes, Mermaid diagrams and KaTeX display blocks gain "Copy as image": one click puts the rendered result on the system clipboard as a PNG, ready to paste
- Code blocks now carry a header bar with the language on the left and the actions (copy, open in IDE, copy as image) on the right — they are always visible, no hovering needed
- The code block header gained a wrap toggle — off by default (lines keep scrolling sideways), one click and long lines wrap
- Code blocks now show line numbers on the left — selecting the code picks up the code only, the line numbers stay out of the clipboard
- Code blocks written in an svg fence now render as graphics instead of raw markup — the source is still copyable and still opens in the IDE
- The header of SVG and Mermaid code blocks gained a “Source” switch — one click flips between the rendered graphic and the raw source
- CSV and TSV code blocks now render as tables: the header sits on top, the cells keep the original text, and a wide table scrolls sideways

**Changed**
- More breathing room between the conversation and the composer (bottom padding 16→24px), and the input box no longer touches the divider — top padding 0→12px, symmetric with the bottom
- The composer now floats: the divider line and strip band are gone — separation is whitespace plus the input box's own border; image thumbnails moved inside the box border (growing with content) and the chip row caps at ~two rows with internal scroll
- The end-of-conversation whitespace settles at 12–24px — the previous spacer is removed entirely (code-block endings land at 24px, plain text at 12px; the earlier halving only counted one segment of the stack)
- The end-of-conversation whitespace drops from 36px to 18px — the previous round's gap came out too tall, halving it feels right
- Composer image thumbnails shrink from 64px to 48px — lighter on narrow panels, click-to-preview unchanged
- The table header in messages now has a light grey background, so the header row reads at a glance in both the light and the dark theme
- No more gap above the input box — all breathing room moved to the end of the conversation (36px, scrolls with content), so history scrolls right up against the composer
- The "New Pi Instance" toolwindow header action now shows a plus icon — the add-a-tab affordance is visible at a glance instead of a bare iconless action
- The Chinese UI no longer mixes scripts: the provider term is now translated consistently across 31 strings (the model picker's existing wording is aligned too); the English copy is untouched
- Paths under the user's home directory in the settings and diagnostics panels now display as ~/… short form or full path depending on panel width
- `diff` code blocks in replies now highlight added lines green and removed lines red
- Mermaid diagrams now follow the panel theme — in the dark IDE they are drawn in the panel's own colors instead of light boxes
- The block action buttons (copy, open in IDE, copy as image) now share one consistent look instead of each having its own
- The “Copy as image” button now sits at the far left of the code block header, right before the Copy button
- Line numbers now sit with a little breathing room from the block edge, closer to the code they belong to
- The wrap toggle now only applies where it makes sense — it is greyed out while a diagram is shown and comes back to life in source mode

**Fixed**
- MCP servers, diagnostics and setting hints in the management panel are no longer left as fully English blocks
- Tool cards, prose and code blocks in the transcript now end on the same right edge instead of one running to the limit while another stays inset
- Opening the tool window right after the IDE starts no longer shows a mock pi and fake paths
- The commit id and build time on the diagnostics page now follow the new build
- When the transcript scrolls, the input box no longer sits half a scrollbar to the right of the content above it — the input box, the transcript and the queue stay on one centre line
- The end-of-conversation whitespace is now actually visible when you scroll to the bottom — it used to be written on the scroll container where Chromium drops bottom padding (36px shrank to 12.5px); it now lives as an element inside the scrolled content
- The exit notice is no longer clipped by the status bar and the reason shows in full
- The pi exit notice no longer spills raw error output; it is now behind an expandable detail
- The exit code in the pi exit reason is no longer repeated twice
- When the IDE cannot open a file, the file link says so instead of doing nothing
- An oversized image in a message no longer overflows the content column and gets clipped away
- The queue-mode menu, tool card file paths and the transcript are now keyboard operable
- A code block whose language the IDE does not know still opens in the IDE, as plain text
- Queue rows, the approval prompt and tool cards now share the width of the input box instead of spanning the whole panel
- Fixed switching into content-rich sessions not auto-scrolling to the bottom with no jump button — the message column now grows with its real content (no longer squashed at the min-height floor with children overflowing its box) and a ResizeObserver follows late growth
- A settings switch that fails now says why instead of silently snapping back
- Status bar, thinking block and steer badge text now follow the UI language
- Marketplace npm / repository links now open in the system browser instead of popping up an empty window
- The packages panel shows a loading state while the list loads instead of flashing the empty copy, and load failures surface their error
- Inline SVG in Markdown no longer keeps remote http/https references — they are stripped before rendering
- Styles embedded in SVG inside messages are no longer applied, and stylesheets pointing at external addresses are not loaded any more
- Formulas in Chinese sentences now render — a formula that follows a colon, a bracket or any other punctuation mark is no longer left as raw $…$ text
- Inline math now renders when it is immediately followed by punctuation such as a comma, a period or a bracket
- A sentence that carries two $ signs — an amount range, say — is no longer swallowed as one formula and painted red
- Fixed stray "Syntax error" areas piling up below messages when a Mermaid diagram has invalid syntax; re-renders no longer accumulate them
- File paths shown in diff block headers inside messages are now clickable and open the file in the IDE, instead of being plain text
- "Open in IDE" recognizes more languages and resolves file type by extension, so more snippets open with proper syntax highlighting instead of plain text
- Typing right after a large paste folds into a placeholder no longer loses the caret — your text no longer lands inside the placeholder
- Fixed the paste preview overlay vanishing in the gap before its button could be clicked: it now stays while hovered and closes clearly via Esc, scrolling or expanding
- Expanded pastes stay foldable after editing: refolding stores the edited content, and content shortened below the threshold degrades to plain text
- Sending is now blocked with an explicit notice when a referenced temp file has been cleaned up, instead of silently submitting a stale reference
- The file reference for an auto-saved large paste is no longer a full system temp path — it now fits on one line, and hovering shows the full path
- A long code line on a narrow panel no longer pushes the line numbers onto their own row above the code — they stay beside it while the line scrolls horizontally
- The exit notice now headlines pi's own error instead of a bare "process exited" message
- The panel no longer fails to start when the remembered provider was deleted: it starts with the default model and says which provider is gone

## 0.5.9 — 2026-11-16

**新增**
- Pi Agent 工具窗现在可以同时打开最多 4 个独立标签页，每个标签页有各自的会话；关闭正在回复的标签页时会先弹出确认
- 上下文将满自动压缩时，消息流会显示压缩开始与完成提示（原先完全静默）
- pi 现在知道 IDE 的构建环境：项目 SDK、语言级别与构建相关变量会进入系统提示词，且随 IDE 改动即时生效，无需重启
- 包管理重做：已安装清单变为可操作表格，可看逐包版本、状态（未安装 / 文件缺失）与作用域，支持一键版本检查和单包升级；新增 pi.dev 官方市场页签，可搜索浏览 pi.dev/packages 库，带分页、下载量与一键安装（已安装的会标注）；npm registry 可选跟随 npm 配置、官方源、国内镜像或自定义私有源，安装与版本检查都遵循该设置，不改 .npmrc（033）。
- Skills 面板按来源分组（用户 .pi、~/.agents、项目 .pi/.agents 含祖先、扩展包、外接），每个技能可一键启用/禁用并显示全局/项目、仅手动调用、重名等状态；可把 ~/.claude/skills、~/.codex/skills 或任意自定义目录接入并带独立来源标记；「仅手动调用」可在面板直接切换并一键重载 pi，不再需要手改 SKILL.md（034）。

**修复**
- 中文界面下压缩上下文的开始、完成与失败提示改为中文，失败原因保留原文
- 修复单包「更新」在 pi 1.5.0 上必然失败的问题：先查最新版再按固定版本重装，升级未生效时给出提示；预检 registry 让安装、升级和逛市场在离线时数秒内友好失败，不再卡在 npm 重试阶梯，清单与卸载可完全离线；市场卡片的「仓库」链接归一化为可打开的 https，无法归一化时隐藏而不是给死链（033）。
- 消息里的引用块改为左侧竖线，不再有多余的左缩进
- 滚轮滚一格立即生效，不再排队等动画

**Added**
- The Pi Agent tool window can now hold up to 4 independent tabs, each with its own session; closing a tab that is still replying asks for confirmation
- Automatic compaction now shows start and done notices in the transcript instead of staying silent
- pi now knows the IDE's build context: project SDK, language level and build variables are injected into the system prompt, refreshing live without a restart
- Package management reworked: the installed list is now an operable table with per-package versions, status (not installed / files missing) and scope, one-click version checks and single-package upgrades; a new pi.dev marketplace tab browses the pi.dev/packages gallery with search, pagination, download counts and one-click install (installed packages are marked); npm registries can follow npm config, the official source, a China mirror or a custom private source, and installs and version checks honor the choice without touching .npmrc (033).
- The Skills panel groups skills by source (user .pi and ~/.agents, project .pi/.agents including ancestors, packages, external), lets each skill be enabled/disabled in one click with global/project, manual-only and duplicate-name status; ~/.claude/skills, ~/.codex/skills or any custom directory can be wired in with a distinct source marker; manual-only invocation can be toggled in place with a one-click pi reload instead of editing SKILL.md (034).

**Fixed**
- Compaction start, done and failed notices now follow the UI language; failure reasons stay verbatim
- The per-package Update button no longer always fails on pi 1.5.0: it checks the latest version and reinstalls pinned, warning when the upgrade does not take effect; registry preflight makes installs, upgrades and market browsing fail fast with a friendly message offline instead of hanging in npm's retry ladder, while listing and uninstalling work fully offline; marketplace repository links are normalized to openable https, or hidden when normalization fails instead of becoming dead links (033).
- Quoted text in messages now shows a left bar instead of extra left indentation
- A wheel notch now scrolls immediately instead of queuing behind an animation

## 0.5.8 — 2026-11-12

**新增**
- 自定义 Provider（027）：Auth 面板可直接新建、编辑、删除自定义 Provider——API 格式、Base URL、模型清单以及是否支持思考 / 图片都可填；保存后模型选择器立刻能选到，不必重启 pi。
- 回到底部（029）：向上翻看历史时消息列表右下角浮出「回到底部」按钮，点击即跳到最新一条并恢复自动跟随，不必一路滚回去。

**修复**
- 会话切换既不卡死也不堆积（026 / 030）：pi 无响应时 8 秒内收敛成可重试的失败横条，卡住期间点「新建会话」也能立即接管；快速连点（含搜索结果跳转）不再每次点击都排一个请求，最后一个目标总能加载出来，不会再报「切换会话失败」。
- 会话列表的行内动作改对了（024）：复制按钮改为复制「标题 + 会话 ID」两行，不再克隆会话；Fork 复制的是你点的那一行，不再是当前打开的那条。
- 滚到列表末端后立刻反向滚动即可跟手（022）：此前要停一下才恢复，现在不再需要。
- 注入内容后输入框不再被裁（025）：右键动作、引用、拖拽、取回等注入之后，输入框总是长到正确高度并把内容末尾显示出来。
- 安装引导补上官方脚本与正确的 Node 门槛（028）：可一键跑官方安装脚本（连 Node 一起装），Node 版本要求修正为 22.19，设置里也能显式指定 Node 路径。

**Added**
- Custom providers (027): the Auth panel now creates, edits and deletes providers in place — API format, base URL, model list, thinking and image support — and the model picker offers them as soon as you save, with no pi restart.
- Scroll to bottom (029): a pill appears at the transcript's corner while you are scrolled up; one click jumps to the latest message and resumes following instead of a long scroll back.

**Fixed**
- Session switching neither hangs nor piles up (026 / 030): an unresponsive pi converges into a retryable failure bar within 8 seconds, New session takes over immediately while a switch is stuck, and rapid taps (including search hits) no longer queue one request each, so the last target always loads instead of failing.
- Session-list row actions now hit the right target (024): copy copies the title and session ID instead of cloning, and Fork duplicates the row you clicked rather than the session you have open.
- Scrolling back up right after hitting the bottom of a list follows your wheel immediately (022) instead of only after a pause.
- Injected content no longer leaves the composer clipped (025): after IDE actions, quotes, drops or restores it always sizes to the right height and reveals the tail.
- The setup guide ships the official install script and the correct Node floor (028): run the vendor script (it installs Node too), the Node requirement is corrected to 22.19, and a Node path can be set explicitly.

## 0.5.7 — 2026-11-11

**新增**
- 输入框引用内联化（018 US1）：引用不再单占一行，而是像 Cursor 的 @-mention 以胶囊嵌在文本里；补全、拖拽、右键注入、粘贴都落在光标处，引用即 `@相对路径` 文本，退格一次删整枚。
- 图片附件缩略图（018 US2）：输入框图片改为 64px 缩略图卡，点击复用消息区预览——缩放、左右切换、另存、复制都可用。
- 扩展包一键升级（018 US6）：包面板新增「全部升级」，一条命令升级所有扩展并原样回显逐包结果；移除扩展包前先确认。
- fork 出的会话带标题后缀（018 US7）：英文 `(fork)`、中文 `（分支）`，与父会话一眼可分；fork 的 fork 不叠加后缀。

**变更**
- 模型选择器（018 US5 / 020）：点供应商标题折叠/展开，状态重启后保持；超大目录不再全量渲染（最多 50 家，每家截断到 5–200 条），标题显示「已显示/总数」；键盘导航只走可见条目。

**修复**
- 粘贴多行 markdown 不再生成假引用，消息表格补上边框（018 US3 / US4）：纯文本仅当整段是无空白单行路径时才成为引用；表格单元格 1px 主题弱边框、表头分隔线加重一档。
- 消息区交互打磨（021 / 022）：切换或新建会话点击即清屏并显示「正在切换」，随后并行读取一次渲染；滚轮不再被模型下拉抢走，向上翻看不被抢回底部。
- Fork 只在本轮最后一条 pi 回复上出现（023），其余回复保留复制与引用；扩展提问的长选项不再叠字。

**Added**
- Inline reference chips in the composer (018 US1): references embed in the text flow like Cursor's @-mentions instead of taking their own row; `@` completion, drag & drop, right-click injection and pastes land at the caret, and one Backspace removes a whole chip.
- Composer image thumbnails (018 US2): pending images become 64px cards that open the shared preview on click — zoom, ←/→, save and copy all work.
- One-click "Update all" for packages (018 US6): the packages panel updates every extension in one go and relays pi's per-package output verbatim; removing a package asks first.
- Forked sessions get a title suffix (018 US7): `(fork)` in English, `（分支）` in Chinese, so a clone is easy to tell from its parent; forking a fork does not stack suffixes.

**Changed**
- Model picker (018 US5 / 020): provider headers fold on click and the collapsed set survives a restart. Huge catalogs render at most 50 providers, truncated to 5–200 entries each with a shown/total count; keyboard navigation only walks visible entries.

**Fixed**
- Multi-line markdown no longer becomes reference chips, and message tables have borders (018 US3 / US4): plain text is a reference only when the whole paste is one whitespace-free path; table cells get a 1px theme border and a heavier header divider.
- Message-area polish (021 / 022): switching or creating a session clears the view at once with a "switching" placeholder, then paints in one go; the wheel is no longer stolen by the model dropdown and reading up is no longer yanked back to the bottom.
- Fork appears only on the last pi reply of a round (023), the rest keep copy and quote; long options in extension questions no longer overflow their buttons.

## 0.5.6 — 2026-11-09

**新增**
- 账号登录接入真浏览器 OAuth（spec 014）：认证表单选 OAuth provider 后点「通过浏览器登录」即可在面板内完成授权——授权页自动在系统浏览器打开（链接与说明同步展示、可复制），设备码类流程展示验证码与验证地址；pi 的交互式 prompt（文本 / 密钥 / 选项 / 粘贴回调 URL）直接在表单内应答；凭证由 pi 按带锁协议写入 auth.json，行徽标即时更新。pi SDK 不打包，运行时从用户已装的 pi（≥1.4.0）导入，与终端 /login 共享同一凭证存储与设备 ID；pi 未装或过旧时自动降级回终端指引卡。同一时刻仅允许一个登录会话，可随时取消。
- 拖拽文件/目录到输入框（spec 016）：从 **IDEA 项目树**、编辑器标签或系统文件管理器把文件、目录拖进输入框，松手即变成可删的引用 chip（发送时只带 `@相对路径`）；拖动过程中输入框显示虚线高亮与「松开即把这个文件 / 目录加为引用」。路径取自 IDE 侧 CEF 真正看到的绝对路径（HTML5 drop 出于安全只给文件名）并换算成项目相对路径——项目树拖拽不再得到 `a.kt` 这种 pi 无法解析的引用；项目外路径保持绝对路径。

**变更**
- 顶栏图标按钮（目录 / 搜索 / 新建）悬停显示气泡提示，工具窗拉宽（≥560px）后展开为「图标+文字」（大纲 / 搜索 / 新建），窄面板保持纯图标；中英文案齐备。

**修复**
- 新增认证后聊天页的模型选择器仍是旧列表，必须重启 pi 或重开工具窗才能选到新模型（spec 017）：现在保存 API key、完成浏览器 OAuth、删除凭据都会立刻重读模型目录，选择器即时可见。pi 会自己重读 auth.json；models.json 里的自定义 provider 由随插件加载的扩展在进程内触发刷新——不重启进程、不打断当前会话。打开选择器时若数据超过 15 秒也会后台重读，覆盖在终端 `/login` 或手改 models.json 的情况；内部刷新命令不出现在斜杠补全里。
- Windows 上 pi 拿到的 PATH 可能只有启动它的那个 shell 的几条（实测 6 条，而这台机器完整 PATH 有 44 条），于是 `powershell`、`where`、甚至 Java / Maven / Go / WSL 在 agent 里全都"莫名找不到"。现在子进程的 PATH 直接按**终端里的那份**重建：以注册表 Machine + User PATH 为准（展开 `%VAR%`、大小写不敏感去重），只在最前面补上插件解析出的 node 目录；IDE 继承来、注册表里没有的条目（例如 Git Bash 的 `mingw64\bin`）补在最后。这样同一个命令在面板里和在终端里解析到的是同一个可执行文件。注册表读不到时退回"系统基础目录 + 继承 PATH"，保证 `system32`、`WindowsApps`（Store 版 `pwsh`、`winget` 的别名）仍然可用。
- 启动时若工具窗被自动恢复，`idea.log` 不再出现一条 `Plugin to blame: Pi Agent` 的 SEVERE：平台 `JBCefApp` 的静态初始化里会读代理设置，从类初始化中请求 `HttpConfigurable`/`ProxyMigrationService`，触发 IDEA 自己的“类初始化不得依赖服务”自查——而插件是启动阶段第一个使用 JCEF 的调用方，于是被记成责任方。现在创建浏览器前先把该服务初始化好，自查走不到那条慢路径；功能与之前完全一致，只是启动日志干净了。
- 工具窗挂着不动几个小时之后"卡住"（画面正常、点什么都没反应）不再需要重开 IDE：根因是内嵌浏览器的渲染进程已经退出/僵死，而 Swing 仍在重绘最后一帧，看起来完全正常。面板现在把前端的 20 秒长轮询当作存活信号——可见状态下静默超过 90 秒就自动重建浏览器（60 秒内最多 2 次，避免崩溃循环，超过则停在带原因的错误卡片）；前端长轮询补上了 35 秒请求超时与 90 秒看门狗，断链后会自己重连/重载，不再永久停在 await 上。另外补上了这条链路的诊断痕迹——页面被加载、前端看门狗决定重载、IDE 侧重建浏览器都会写进 `idea.log`（平台把 CEF 自身日志关了，此前崩溃在日志里连一行都没有）。
- 拖入一段文字（例如编辑器里选中的代码）不再被当成路径生成引用 chip：按浏览器默认插到光标处。此前它既没插入文本，还会生成以 `fun`、`main()` 之类为名的假引用。
- Windows 上"自动重命名会话标题"的模型精炼从未生效（macOS 正常），而表面上毫无提示：pi 在 Windows 是 `.cmd` 垫片，启动必须经 `cmd.exe /d /c`，而 cmd 是解析器——命令行遇到第一个换行就被截断。这里两段参数天然多行（`--system-prompt` 常量，以及固定的 `User:/Assistant:` 摘录），于是摘录整段丢失、pi 收到空提示后正常退出（exit 0）并输出空内容，前端按设计静默保留"首条消息截断"的标题；这条降级路径不打日志，`idea.log` 里查不到任何线索。现在动态内容不再进命令行：固定提示词压成单行且不含双引号与 `%`（避开 cmd 的引号重切分与环境变量展开），对话摘录改由 stdin 交给 `pi -p`；同时给这个一次性进程补上与主会话一致的 PATH 合并（`pi.cmd` 自己要找 `node`，GUI 拉起的 IDE 未必有）。Windows 侧新增一条走真实 `cmd /d /c` 链路的用例，此前所有端到端用例在该平台被跳过。
- 扩展提问时只会弹一张"允许 / 拒绝"的英文卡片：pi 的对话框有四种（`confirm` / `select` / `input` / `editor`），而卡片只实现了 confirm —— 选择题看不到选项、填空题没有输入框，点哪颗按钮都只是"取消"，扩展拿到 `undefined`；文案还全部硬编码英文（`Allow` / `Deny` / `+N queued`），中文 IDE 里也一样。现在四种对话框分别渲染（选项按钮 / 单行输入 / 多行编辑器 / 是否确认），回答按 pi 的协议回 `value` 或 `confirmed`，取消统一回 `cancelled`；卡片文案进入 i18n（中英齐备），输入为空时提交按钮禁用。审批标题也不再是英文：插件把 IDE 语言作为 `PI_APPROVE_LANG` 传给随包扩展，中文环境下显示"允许执行 bash？"。
- 多选问题在面板里只剩一个"手打编号"的输入框：pi 的 RPC 协议没有 multiSelect，需要多选的扩展（如 rpiv-ask-user-question）只能降级成 `ui.input`，把「1. 标签 — 说明」整段写进标题、让用户自己敲 `1,3`。现在这些编号行会被抽出来渲染成可点条目，点一下就把编号写进同一个输入框（随时可手改），提交仍按扩展期待的纯文本回传；只在"从 1 开始连续、至少两条"时才启用，认不出就退回原样——误判的代价只是多一排可忽略的条目，手打路径始终不受影响。输入框顺带补了自动聚焦，以及中文输入法保护（组词时的回车不再被当成提交）。

**Added**
- Real browser OAuth lands in the auth panel (spec 014): pick an OAuth-capable provider and press "Sign in via browser" — the authorization page opens in the system browser automatically (with the URL, instructions and copy fallback mirrored in the panel), device-code flows show the verification code and URI, and pi's interactive prompts (text / secret / select / paste-the-callback-URL) are answered right in the form; credentials are written by pi into auth.json under its own lock and row badges update immediately. The pi SDK is not bundled — it is imported at runtime from the user's installed pi (≥1.4.0), sharing the same credential store and device id as terminal `/login`; when pi is missing or too old the panel degrades to the existing terminal guide. One login at a time, cancellable at any point.
- Drag a file or folder into the composer (spec 016): drop it from the **IDEA Project View**, an editor tab or the system file manager and it becomes a removable reference chip (the message only carries `@relative/path`); the composer shows a dashed highlight with "Release to reference this file or folder" while dragging. Paths come from the IDE side — CEF is the only place a native drag exposes real absolute paths (the HTML5 drop event is limited to bare file names) — and are converted to project-relative ones, so a Project View drag no longer yields an `a.kt` reference pi cannot resolve; out-of-project paths stay absolute.

**Changed**
- Top-bar icon buttons (outline / search / new session) show hover tooltips and expand to icon+text once the tool window is wide enough (≥560px); narrow panels keep bare icons. Both languages covered.

**Fixed**
- The chat tab's model picker kept the startup list after a new credential, so the new models only appeared after restarting pi or reopening the tool window (spec 017). Saving an API key, completing browser OAuth, or deleting a credential now re-reads the catalog immediately and the picker reflects it. pi re-reads auth.json itself; a custom provider added through models.json is refreshed in-process by an extension shipped with the plugin — no restart, no interrupted session. Opening the picker also re-reads once the data is older than 15 seconds, covering a terminal `/login` or a hand-edited models.json; the internal refresh command stays out of slash completion.
- On Windows, pi could inherit only the handful of PATH entries belonging to whatever launched the IDE (six on a real machine, against 44 in the machine's own PATH), so `powershell`, `where` — and Java, Maven, Go, WSL — were all "not found" for the agent. Child PATH is now rebuilt to match **what a terminal sees**: the registry's machine + user values (`%VAR%` expanded, de-duplicated case-insensitively) with the plugin's resolved node directory prepended, and only the inherited entries the registry does not know about (a shell-specific `mingw64\bin`) appended at the end — so a command resolves to the same executable in the panel as in a terminal. When the registry cannot be read it falls back to the base system directories plus the inherited PATH, which still covers `system32` and `WindowsApps` (the aliases of the Store `pwsh`/`winget`).
- Restoring the tool window at startup no longer logs a `Plugin to blame: Pi Agent` SEVERE: the platform's `JBCefApp` static initializer reads proxy settings and requests `HttpConfigurable`/`ProxyMigrationService` from inside a class initializer, tripping IDEA's own "class initialization must not depend on services" check — and the plugin, being the first JCEF user during startup, gets recorded as the culprit. The service is now created before the browser, so the check never reaches its slow path; behaviour is unchanged, the startup log is just clean.
- The tool window freezing after hours of idling (picture intact, every click ignored) no longer needs an IDE restart: the embedded browser's renderer process had exited or wedged while Swing kept repainting its last frame, so the panel looked perfectly healthy. The panel now treats the frontend's 20s long-poll as a liveness signal — silence for 90s while the panel is on screen rebuilds the browser automatically (at most twice a minute, then it parks on an error card naming the reason); the long-poll itself gained a 35s request timeout and a 90s watchdog, so a broken link reconnects/reloads instead of parking on an await forever. The chain is now traceable in `idea.log` too: serving the page, the frontend watchdog deciding to reload, and the IDE-side rebuild each leave a line (the platform runs CEF with its own logging disabled, so before this a crash left no trace at all).
- Dropping plain text (e.g. code selected in an editor) no longer turns into reference chips: it is inserted at the caret like the browser default. Before, it neither inserted the text nor avoided bogus chips named `fun` or `main()`.
- On Windows, the model-refined session title never worked (macOS was fine) and said nothing about it: pi ships as a `.cmd` shim there, so every spawn goes through `cmd.exe /d /c`, and cmd is a parser — the command line ends at the first newline. Both payloads are multi-line by nature (the `--system-prompt` constant and the fixed `User:/Assistant:` excerpt), so the excerpt was dropped entirely and pi, left with no prompt, exited cleanly (exit 0) with empty output; the frontend then kept the "first message truncated" title exactly as designed, and that fallback path logs nothing, leaving `idea.log` without a single clue. Dynamic content no longer rides on the command line: the system prompt is one quote- and percent-free line (cmd would otherwise re-split arguments and expand `%NAME%`), and the excerpt is handed to `pi -p` on stdin; the one-shot also gets the same PATH merge as the live session (`pi.cmd` resolves `node` itself, and a GUI-launched IDE need not have it). A Windows-only test now exercises the real `cmd /d /c` path, where every end-to-end case used to be skipped.
- An extension asking a question only ever produced an English "Allow / Deny" card: pi has four dialog methods (`confirm` / `select` / `input` / `editor`) and the card implemented just one — a choice question showed no options, a free-form question had no field, and whichever button you pressed sent a cancellation, so the extension received `undefined`; all copy was hardcoded English (`Allow` / `Deny` / `+N queued`) even in a Chinese IDE. Each method now renders its own body (option buttons / single-line field / multiline editor / yes-no), answers go back as `value` or `confirmed` per pi's protocol with `cancelled` for dismissal, the copy is translated (both languages), and submit stays disabled while the field is empty. Approval titles are no longer English either: the plugin passes the IDE language as `PI_APPROVE_LANG` to its bundled extension, so a Chinese IDE asks "允许执行 bash？".
- A multi-select question left you with nothing but a "type the numbers" field: pi's RPC protocol has no multi-select, so extensions that need one (rpiv-ask-user-question and friends) degrade to `ui.input`, writing "1. label — description" lines into the title and asking for `1,3`. Those numbered lines are now lifted out as clickable entries that write their numbers into the same field (still freely editable), and the field text is what goes back to the extension; detection only kicks in for two or more options numbered consecutively from 1 and falls back to the plain field otherwise, so a mis-detected list costs nothing — typing always works. The field also gained autofocus and an IME guard (Enter no longer submits while a Chinese input method is composing).

## 0.5.5 — 2026-11-08

**新增**
- 认证表单对齐终端 `/login`：Provider 改为下拉选择（内置 pi 1.4.0 全部 42 个 provider，models.json 自定义与已存凭据动态并入，附「账号 / API key」状态徽标），认证方式分「账号登录（OAuth）」与「API key」两档——仅 OAuth provider 可选账号；本版选账号时展示终端 `/login <provider>` 指引卡（一键复制命令），浏览器 OAuth 授权将在下个版本接入；API key 写入路径不变。
- 真机验收缺陷批（spec 013）：Provider 下拉可搜索（空格=AND 关键词、键盘导航、自定义项钉底）；「账号登录」分段常驻「暂未接入」角标，指引卡新增「在 IDE 终端打开」——IDEA 终端自动输入并执行 pi（终端不可用时自动降级为激活终端+复制命令+气泡提示）；认证行展开三角换成旋转 chevron 图标；models.json 详情中数组改为格式化 JSON 块（限高滚动 + 自动换行切换），key 列不再被挤压；修复点「设置 key」无反应（编辑表单误嵌在详情展开块内，现直接渲染在行下）。

**变更**
- 「新建会话」按钮迁至顶栏放大镜右侧，底部工具栏同步移除——新会话入口固定在最高层级。

**修复**
- 中文界面下确认弹窗的取消按钮不再显示硬编码「Cancel」：翻译缺失时回退通用文案。
- 会话标题的 LLM 精炼在真机上从未生效：`pi -p` 在非 TTY stdin 下会等 stdin 关闭，而 GUI 拉起的 IDEA 没有 TTY，子进程继承了永不 EOF 的管道，读取永久阻塞直至超时——0.5.4 的每次精炼都以超时降级告终。现把一次性调用的 stdin 重定向到空临时文件（给 pi 它想要的 EOF），stdout 落盘、超时清理整棵进程树，真机上精炼正常返回。

**Added**
- The auth form mirrors the terminal `/login`: the provider is now a dropdown (all 42 pi 1.4.0 builtins, dynamically merged with models.json customs and stored credentials, each badged account/API key), and the method selector offers Account (OAuth) vs API key — the account route is enabled only for OAuth-capable providers and, in this iteration, shows a copyable terminal `/login <provider>` guide (real browser OAuth lands next version); the API-key write path is unchanged.
- Real-machine acceptance defect batch (spec 013): the provider dropdown is searchable (space=AND keywords, keyboard navigation, pinned custom entry); the Account segment carries a standing "not wired yet" badge and its guide card gains "Open IDE terminal" — the IDE terminal auto-types and runs pi (graceful fallback to activating the terminal with the command copied + a balloon); the expand triangle is now a rotating chevron icon; arrays in the models.json detail render as formatted JSON blocks (height-capped scroll + wrap toggle) instead of squeezing the key column; and "Set key" actually opens the edit form, which used to render inside the collapsed detail block.

**Changed**
- The New-session button moves to the top bar, right of the magnifier, and leaves the bottom toolbar — one entry pinned at the top level.

**Fixed**
- Confirm dialogs no longer show a hardcoded "Cancel" in the Chinese UI: a missing translation falls back to the common label.
- Stage-B LLM title refinement never worked on a real machine: `pi -p` with a non-TTY stdin waits for stdin to close, but a GUI-launched IDE has no TTY and its children inherit a pipe that never reaches EOF, so the read blocked until the timeout — every refinement in 0.5.4 ended in the fallback. One-shot calls now redirect stdin to an empty temp file (giving pi the EOF it wants), write stdout to a file and clean up the whole process tree on timeout; refinement now returns on a real machine.

## 0.5.4 — 2026-11-07

**新增**
- 模型选择器重构：按 provider 分组（当前组置顶）、打开时自动定位并高亮当前模型、点外部/Esc 关闭；列表保持 200 条上限。
- 会话标题自动接管：第一条消息自动生成标题（skill 引用折叠为 `/skill:名称` 标记 + 原问题），状态栏与 Sessions 行内均可点击改名，手动标题优先于后续自动命名。
- 会话标题 LLM 精炼（B 阶段）：首轮回答结束后异步调一次性 pi 进程（同当前 provider/model，`--no-session --no-tools`）生成更贴切的标题，成功则覆盖首条消息截断；失败、超时、被杀或期间手动改名都保留 A 阶段结果——每个新会话至多一次轻量调用，skill 展开消息先折叠出原问题再进摘录。
- 全应用统一悬浮提示：图标按钮、窄窗折叠后的模型/思考级别 chip 都有应用内浮层（hover/focus 触发、视口内翻转夹取、不吞点击）。
- Manage 新增 AGENTS.md 页签：按 pi 的实际加载顺序列出 全局 / 项目根 / 子目录 的上下文文件，可在 IDE 编辑器打开或一键创建模板。
- 首次安装全程独占引导：缺 pi 时工具窗只显示安装界面（无可跳过入口），安装成功后进入「配置 provider」步骤（可跳过且记忆跳过）；检测失败不锁界面，显示错误与重试。
- Auth 页签升级为 provider 管理：新增 / 设置 key / 删除（应用内确认框），凭据明文不过桥、不进日志；自定义 provider 直接写 models.json 的 apiKey，内置 provider 按 pi 的锁协议写 auth.json。
- 图片点击弹出预览模态框：`当前/总数` 切换、滚轮与按钮缩放（25%–600%）、拖拽平移、另存为（IDE 保存对话框）与复制到系统剪贴板——失败与取消都有可见提示，绝不假装成功。

**变更**
- 管理顶栏瘦身：pi 环境信息（版本、二进制路径、更新按钮）迁入「诊断」页签首卡片，窄工具窗下不再互相挤压；管理根页只留信任状态。

**修复**
- 引用 skill 时不再把 SKILL.md 全文打印进会话：气泡、复制、引用一律显示 `/skill:名称` 标记 + 原问题，pi 的原文仅保留在数据层（搜索与导出仍可找到全文）。
- Windows 上「更新 pi」与其它 CLI 结果的中文不再乱码：进程输出按字节读取、严格 UTF-8 失败回退本地代码页（与 0.5.2 修复的「检测 pi 找不到中文路径」同一根因的最后一块），并剥离 ANSI 转义与进度条残影、按字符安全截断。
- 中文 IDE 里右键菜单的「Pi Agent」子菜单把 `%action.addDirectory.text` 这样的 key 原样显示出来了。平台的 `<action text="%key">` 不会展开 `%`，菜单文案只有按 action id 命名（`action.PiAgent.AddDirectory.text`、`action.PiAgent.SendFile.text`……）才会从资源包解析。现已改为 id 约定，并加了一致性测试卡住「plugin.xml 的 id / group」与「资源包 key」的对应关系，改名漏改会直接测试失败。
- 状态栏的 pi 版本号不再被 `env: node: No such file or directory` 污染：GUI 拉起的 IDE 里子进程 PATH 缺 node，shebang 报错文本曾被当作版本号展示（纯显示层，0.5.3 起既有）；现改经 node 解释器解析并对结果做合理性校验。
- 切换管理页签后界面残留旧帧、上下两截：JCEF OSR 帧滞后（DOM 已切页、屏幕停在旧帧）——页签切换（含 Manage 子页签）后强制全量重绘；管理子页签同时持久化，重进管理不回默认页、也不重复环境检测。

**Added**
- The model picker groups by provider with the current group pinned, locates and highlights the current model on open, and closes on outside click / Esc; the 200-entry cap stays.
- Session titles are now owned by the plugin: the first message names the session (skill references fold to a `/skill:name` marker plus the question), the status bar and the Sessions row share one inline editor, and a hand-set title wins over later pi events.
- Stage-B title refinement: once the first assistant reply is in, a one-shot pi process (same provider/model, `--no-session --no-tools`) proposes a better title; it overwrites the first-message truncation only on success — failures, timeouts, kills and a hand rename in flight all keep the heuristic result (at most one lightweight model call per new session; skill-expanded messages fold to the question before the excerpt).
- One consistent tooltip layer for icon buttons and density-collapsed chips (hover/focus, viewport flipping, never swallowing clicks).
- Manage gains an AGENTS.md tab listing global/root/subdirectory context files in pi's real load order, with open-in-editor and template creation.
- First-run setup is exclusive while pi is missing (no tabs, no chat, no escape hatch), flows into a skippable provider-config step after install, and a failed detection never locks the UI.
- The Auth tab becomes provider management: add / set key / delete behind the in-app confirm dialog; credentials never cross the bridge as plaintext — built-in providers go to auth.json under pi's own lock protocol, custom providers write models.json directly.
- Clicking an image opens a preview modal with a counter, arrow navigation, wheel/button zoom (25%–600%), drag panning, save-as via the IDE dialog and copy to the system clipboard — failures and cancellations are always visible.

**Changed**
- The Manage header slims down: pi environment info (version, binary path, update button) moves into a first card in the Diagnostics tab, so narrow tool windows stop squeezing it; the Manage root keeps only the trust state.

**Fixed**
- Referencing a skill no longer dumps the whole SKILL.md into the transcript: bubbles, copy and quote all show the `/skill:name` marker plus the question; the raw text stays in the data layer for search and export.
- Chinese output from `pi update` and other CLI commands no longer turns into `????` on Windows: process output is decoded from bytes (strict UTF-8 with a native-code-page fallback — the last piece of the same root cause fixed for pi detection in 0.5.2), with ANSI escapes and progress frames stripped and code-point-safe truncation.
- The right-click "Pi Agent" submenu rendered raw `%action.addDirectory.text` keys in a Chinese IDE. The platform never expands `%` inside `<action text>`; menu labels only resolve when the keys are named after the action id (`action.PiAgent.AddDirectory.text`, `action.PiAgent.SendFile.text`, …). Switched to the id convention and added a consistency test pinning plugin.xml ids/groups to their bundle keys, so a rename that misses the bundle now fails the build.
- The status-bar pi version no longer shows `env: node: No such file or directory`: in a GUI-launched IDE the child PATH lacks node and the shebang error text was displayed as a version (display-only, existed since 0.5.3); detection now goes through the node interpreter and sanity-checks the result.
- Switching tabs could leave a stale frame on screen — a half-old/half-new image from JCEF OSR frame lag (the DOM had already switched, the screen had not). Tab switches (Manage sub-tabs included) now force a full repaint, and the last Manage sub-tab is remembered, so re-entering Manage neither resets the tab nor re-runs environment detection.

## 0.5.3 — 2026-11-06

**新增**
- 右键目录新增「添加目录到 Pi」：把目录的文件清单（自动跳过 build、node_modules、.git 等）填进输入框，一句话就能让 pi 通读整个模块，不用再逐个 `@` 文件。
- 会话支持「消息目录」与「会话内搜索」：点顶栏目录按钮列出自己问过的每一条、点击即跳转并短暂高亮；`Ctrl+F` 或放大镜按钮搜本会话正文（含命令输出），计数循环导航、命中高亮。
- Sessions 页的搜索框现在能搜全部历史会话的正文：命中会话排最前、显示片段和命中数，点片段直接切到那条消息。
- 界面支持中文：默认跟随 IDE 语言，也可在 Options 里固定中/英文；右键菜单、通知、设置页与状态栏提示同步本地化。

**变更**
- 项目树右键「Pi Agent」子菜单不再整片灰：目录右键有可用项，禁用的动作会写明原因（如「文件夹请用添加目录」「二进制文件请用解释」），「解释文件」对目录和二进制也可用。
- pi 写过的文件（含命令改动）约一秒内自动出现在项目树和编辑器里，不再需要手动 Reload from Disk；`@` 文件补全同步看到新文件。
- 右键「Pi Agent」分组有了 π 图标，与相邻系统分组观感一致。

**Added**
- Right-click a folder → "Add Directory to Pi": drops the folder's file listing (skipping build, node_modules, .git and friends) into the composer, so pi can read a whole module from one prompt instead of `@`-ing files one by one.
- Session outline and in-session search: the outline button lists every question you asked, one click jumps there with a brief highlight; `Ctrl+F` or the magnifier searches the session body (command output included) with a counter, looping navigation and highlights.
- The Sessions search box now scans the bodies of all past sessions: matches rank first with snippets and hit counts, and clicking one lands on that exact message.
- The UI speaks Chinese: it follows the IDE language by default, or pin 中文/English in Options; context menus, notifications, the settings page and the status bar follow along.

**Changed**
- The project-tree "Pi Agent" submenu is no longer all grey: folders always have an enabled action, and disabled ones explain why ("use Add Directory for folders", "binary files: use Explain"), while Explain File now also accepts folders and binaries.
- Files pi wrote (including via commands) appear in the project tree and editor within about a second — no more manual Reload from Disk — and `@` completion sees new files right away.
- The "Pi Agent" popup group now has its π icon, matching the neighbouring system groups.

## 0.5.2 — 2026-11-05

**新增**
- 每条 pi 回复的悬停条上新增 Fork：从那句回复岔开新会话，后面的内容不进新会话；对最后一条回复 Fork 等于整段复制。旧会话照旧留在 Sessions。
- New / Fork / 删除会话都先弹确认框，写清会发生什么、旧会话是否保留；Esc 取消，误触不再直接切走视图。

**变更**
- 用户消息气泡更紧凑：单行消息高度约少一半，行距和字号不变，同样长的对话一屏能多看几条。
- 底部控制栏的 Fork 按钮收起来了（能力保留，改一行可恢复），Fork 统一在消息悬停条上。

**修复**
- 在 2023.3–2024.2 的 IDE 上打开插件设置页会报 `NoSuchMethodError`（该问题由 0.5.1 引入），现在能正常打开。
- 新会话的 π 图标原来贴在顶部，图标、标题和模型名现在整块居中在对话区，拉伸工具窗也不跑偏。
- 把内容塞进输入框后输入框不跟着长高（右键「Explain with Pi」、引用长回复、`@` 文件都这样），只能看两三行；现在按内容长高，到上限后在框内滚动、消息区仍留够高度，发送后立刻回落到一行。

**Added**
- Fork on every pi reply: branch a new session right after that answer, leaving what came later behind; forking the last reply copies the whole conversation. The session you branched from stays in Sessions.
- New, Fork and Delete now ask first, in a dialog that says what will happen and whether the old session is kept; Esc cancels, so a mis-click no longer switches the view.

**Changed**
- User message bubbles are tighter: a single-line message is about half its previous height with the same font size and line spacing, so more of the conversation fits on one screen.
- The Fork button is gone from the bottom bar (the capability is kept, one line to restore); Fork lives on the message toolbar now.

**Fixed**
- Opening the plugin settings page on 2023.3–2024.2 IDEs threw a `NoSuchMethodError` (introduced in 0.5.1); it opens normally now.
- The empty-state π mark sat against the top of the pane; the icon, title and model line are now centered as one block, and stay centered while the tool window is resized.
- The composer ignored text pushed into it (Explain with Pi, quoting a long reply, `@` file completion) and showed only two or three lines. It now grows with its content, scrolls inside at the cap while the message area keeps its height, and collapses back to one line after sending.

## 0.5.1 — 2026-11-04

**新增**
- **首次使用引导**：打开工具窗先检测 Node.js、npm 与 pi，缺哪个说哪个；可一键安装 pi，装的时候默认沿用本机 npm 已配置的源（公司私服、代理都不用改），也可选官方 npm、国内镜像，或直接粘贴自己的源地址；安装不设时限、随时可停，装不上时还能指向已有的 pi。
- **MCP 服务器可临时停用**：在 Manage 面板一键关掉某个服务器再打开，命令、参数、环境变量全部原地保留，不必删了重填。
- **消息悬停操作条**：复制（Pi 回复为 Markdown 源码，自己的消息为原文）、引用到输入框、重新生成、编辑重发；后两者以该消息为界新开会话分支，旧会话可在 Sessions 里切回。
- **消息排队**：pi 工作时新消息进入输入框上方的队列条，可排序、取回编辑、插话、暂停；执行顺序由 pi 负责，暂停期间的消息不会自动补发。
- **Manage 面板新增 Diagnostics**：列出文件、命令、模型等数据源各自的状态与最近错误，可逐个重试。
- **扩展包与 pi 本体一键更新**：Packages 页签对已装扩展包点「更新」，环境区可更新 pi 本体；失败时显示原始错误输出与退出码。
- **自定义 Provider 配置可查看**：认证面板展开 provider 看 base URL、模型清单等配置，密钥只显示是否已配置，并可一键在编辑器打开 models.json。

**变更**
- MCP 列表现已标出每个服务器来自用户配置还是本项目；停用只影响新会话，当前会话保持已建立的连接。

**修复**
- 输入 `@` 或 `/` 时列表是空的，不再一律显示「没有匹配」：加载失败会写明原因并可原地重试，加载中也会单独提示。
- 文件列表改为 30 秒过期并在打开菜单时自动重读，菜单底部可手动刷新，新建或删除的文件不必重开工具窗即可看到。
- Fork 之后界面还停在旧消息上：pi 1.4.0 不再返回会话路径，消息列表与新分支不同步。
- 工具窗不再白屏：内嵌浏览器不可用、本地 UI 服务起不来、页面加载失败时，面板直接写明原因与地址，可重试或在系统浏览器打开。
- 前端起不来时页面自己报错：脚本没下载到或一执行就失败，会显示失败原因与资源地址，而不是一块白板。
- 修复中文路径下找不到 pi：Windows `where` 输出改按本地代码页解码，`D:\软件\…` 不再变成 `????` 导致「Cannot run program」。
- 修复 IPv6 优先的 JVM 上 UI 服务绑到 `[::1]`、页面却访问 `127.0.0.1` 导致连不上。
- 重新打开历史会话后，命令卡片展不开、看不到当时的执行结果：现在点开即有输出。
- 修复 Windows 上 pi 起不来、报 `CreateProcess error=193`：启动 pi 改用系统命令解释器的绝对路径，不再让 IDE 进程的 `PATH` 去猜 `cmd` 是哪个文件。

**Added**
- **First-run setup**: the tool window checks for Node.js, npm and pi before anything else and names what is missing. Installing pi uses whatever registry npm is already configured with — a company proxy or private mirror needs no changes — and can equally be pinned to the official registry, the China mirror, or a URL you paste in. The install has no time limit and can be stopped at any point; pointing at an existing binary is always an option too.
- **MCP servers can be switched off without deleting them**: turn one off in the Manage panel and back on later; command, args and env stay exactly where they were.
- **Hover actions on any message**: copy (Markdown source for Pi replies, verbatim text for your own), quote into the composer, regenerate, and edit-and-resend; the last two branch the conversation into a new session you can switch back to.
- **Message queue**: while pi is working, new messages line up in a bar above the composer — reorder, take back to edit, steer into the running turn, or pause. Pi owns the execution order; paused messages are never sent automatically.
- **Diagnostics tab in Manage**: every data source lists its own status and last error, with a per-source retry.
- **One-click updates for packages and pi itself**: update an installed extension from the Packages tab, or update pi from the Manage header; failures show the raw error output and exit code.
- **Custom provider configuration, visible at last**: expand a provider in the Auth tab to see its type, base URL and models; secrets show only whether they are configured, and models.json opens in the editor in one click.

**Changed**
- The MCP list now says whether a server comes from your own config or from this project, and a disabled server keeps the current session connected until the next one starts.

**Fixed**
- An empty `@` or `/` menu no longer always claims "no match": a failed load now says what went wrong and offers a retry, and a load in progress says so.
- The file list expires after 30 seconds and is re-read when the menu opens; a refresh button picks up files created or deleted without reopening the tool window.
- Fork left the UI on the old transcript: pi 1.4.0 no longer returns a session path, so the message list did not follow the new branch.
- The tool window no longer stays blank: when the embedded browser is unavailable, the local UI service fails to start, or the page fails to load, the panel names the reason and the address, with retry and open-in-browser actions.
- The web UI reports its own boot failure: a bundle that never arrives or throws on execution now shows the reason and the asset address instead of a white rectangle.
- pi is found again under Chinese install paths: `where` output on Windows is decoded with the local code page, so `D:\软件\…` no longer becomes `????` and fails with "Cannot run program".
- The UI server no longer binds `[::1]` while the page requests `127.0.0.1` on JVMs that prefer IPv6.
- Command cards in a reopened session could not be expanded, so the output was lost; they now open with what was captured at the time.
- pi no longer fails to start on Windows with `CreateProcess error=193`: the batch shim is launched through the system command interpreter by its absolute path, so the IDE's own `PATH` no longer decides which `cmd` gets used.

## 0.5.0 — 2026-11-03

**新增**
- **项目信任模型**：Manage 面板可查看 / 授予 / 撤销本项目的 pi 信任，未信任时列出会被忽略的项目级 skills、MCP 与设置。

**变更**
- **工具调用默认自动批准**，旧配置启动时自动迁移；需要人工把关时在 Options 里关掉即回到询问模式。
- **控制栏按实测宽度分级折叠**，360–900px 保持单行，长模型名与流式 Stop 按钮都算在内。

**修复**
- 多窗口下，项目级 skills 会列出别的项目的条目。
- `/` 与 `@` 菜单不显示、Options 菜单被裁、Sessions 卡片被切。
- 深色主题下工具窗口图标显示为白块；窄窗口出现横向滚动条。

**Added**
- **Project trust model**: view, grant or revoke trust for the current project in the Manage panel; untrusted projects list the project-level skills, MCP servers and settings that pi will ignore.

**Changed**
- **Tool calls are auto-approved by default** (existing configs migrate on startup); toggle it off in Options to go back to ask mode.
- **Composer toolbar collapses in measured tiers** — stays on one line from 360–900px, long model names and the streaming Stop button included.

**Fixed**
- Project-level skills listing entries from the wrong project in multi-window sessions.
- Missing `/` and `@` menus, a clipped Options menu, and cut-off Sessions cards.
- White tool-window icons on dark themes; horizontal scrollbars in narrow windows.

## 0.4.0 — 2026-11-02

**工具调用审批**（随插件内置 pi 扩展，经 extension_ui 通路在 IDE 内批准/拒绝）
与基础体验补全（自动压缩/自动重试开关、上下文用量进度条、CI 加厚）。

### 新增
- **布局重构：全窗体响应式自适应**——工具窗口拉大拉小布局跟随：
  窄窗（≤480px）工具栏按钮自动降级为纯图标、状态栏隐藏次要信息（成本/消息数）、
  选择器截断省略；宽窗（≥720px）聊天列居中限宽（860px 可读行宽）、
  会话列表变卡片网格、间距流式缩放（clamp()）；⚙ Options 弹层支持 Escape 关闭，
  开关控件重构为纯按钮（修复 label 包裹导致的点击吞没）
- **工具调用审批**：pi 本体无权限系统，插件现在内置 `pi-approve` 扩展
  （`pi --extension` 加载，不影响终端 pi）：read-only 工具（按工具自带
  `readOnlyHint`/`destructiveHint` annotations 判定）直接放行，改动/命令类
  工具在聊天流中弹出审批卡片（工具名 + 参数摘要），**Allow / Deny**；
  拒绝以错误结果返回给模型；5 分钟无响应自动拒绝；无 UI 场景 fail-closed。
  ⚙ Options 菜单一键切 **Ask / Yolo**（策略文件每次 tool_call 重读，无需
  重启 pi）
- **⚙ Options 弹层**（底部工具栏）：自动压缩（`set_auto_compaction`）、
  自动重试（`set_auto_retry`，跨重启持久化）、工具审批模式，三开关集中管理
- 状态栏 **ctx 进度条**（绿 → 70% 琥珀 → 90% 红），不再只有干巴巴的百分比
- CI：`verifyPlugin`（Marketplace 拒收标准检查）进 Linux 腿；新增 `web` job
  （Vitest + Playwright chromium）

### 修复
- **编辑器右键菜单自首个版本起从未注册（重大修复）**：`<group>`/`<action>` 声明
  一直写在 `<extensions>` 内——插件描述符解析器会静默忽略该非法位置的动作，
  必须放在顶层 `<actions>` 节。v0.1.0–v0.4.0 的 Explain/Fix/Send Selection、
  Send File、Generate Commit Message 在真机上均不可见（真机验收被跳过所以
  一直没暴露）；已用内置电脑操作在 WebStorm 2026.2 上自动验证注册成功
- **审批响应必须裸发（真机联调发现）**：`extension_ui_response` 是 extension
  UI 子协议的**通知**——pi 按记录内的 id 解析挂起的对话框且从不回包；经
  `rpc.request` 关联发送会被包一层请求 id，pi 无法解析导致对话框死等。
  现走 fire-and-forget 通路（对齐官方 rpc-extension-ui 示例客户端的裸写
  stdin 行为）；真机验证 Allow 执行写入并续轮、Deny 阻断并告知原因

### 实现
- `process/PiApprovalSupport`：扩展每次启动从插件资源解压到
  `<IDE config>/pi-agent/`（升级即生效），策略 JSON 读写
- 桥接新方法：`approval.getPolicy` / `approval.setPolicy`、
  `config.getPrefs` / `config.setPrefs`
- 前端：`extension_ui_request` 解析（`approvalFromEvent` 纯函数）→ 审批卡片
  → `extension_ui_response`；`agent_settled`/abort 清空过期卡片；
  fire-and-forget 方法（notify/setStatus/…）忽略
- Mock：mock-pi.mjs（`MOCK_PI_APPROVAL=1`）与 MockBridge（`?approval=1`）
  脚本化审批轮次，前端 e2e 全覆盖

### 测试
- Vitest 23（+4 审批解析）、Playwright 24（+3 审批 e2e：批准/拒绝/yolo）

## 0.3.1 — 2026-11-01

VCS 集成：用 Pi 生成 Commit Message（不进聊天会话），加验证收尾修复。
（0.3.0 未单独发布，其内容随本版本一同发出。）

### 新增
- **VCS 集成：用 Pi 生成 Commit Message**（提交工具窗 + 模态提交对话框）：
  提交面板「Generate Commit Message with Pi」（Alt+Shift+C）把**已勾选变更的
  unified diff**（`IdeaTextPatchBuilder` 构建、96KB 截断、二进制文件降级为注释行）
  交给一次性无头 pi（`pi --print --no-session --no-tools --no-mcp -ne -ns -np -nc`，
  prompt 经 stdin 管道传入，300s 超时），要求 Conventional Commits 格式，
  结果清洗代码围栏后写入提交信息框；不进聊天会话、不改 agent 上下文；
  失败（pi 缺失/超时/空输出）走「Pi Agent」通知
- PiCliRunner 支持 stdin 管道（写入线程 + 超时关闭，超时按进程树清理）

### 修复
- CLI 子进程超时清理整个进程树：shell 可能 fork（而非 exec）尾部命令，
  只强杀直接子进程会留下持有 stdout 管道的孤儿孙进程，排水线程在 Linux 上
  等不到 EOF；现在连同 `ProcessHandle.descendants()` 一起清理，管道闭合、
  读线程正常退出
- **思考等级选择器改为自定义弹层**：原生 select 弹层会被工具窗边缘裁剪，
  靠近窗口底部时改为向上弹开
- **verifyPlugin 真正跑起来且通过**：补 `pluginVerification.ides`（此前
  "No IDEs Found" 直接失败）；`PiAgentToolWindowFactory` 改为 Java 实现 ——
  Kotlin 实现带默认方法的 `ToolWindowFactory`（上游以 jvm-default=all 编译）
  会生成 getIcon/getAnchor/manage 转发器，被 verifier 计为 6 处 @Internal API
  用法（verifier 的 ignore 机制只覆盖 problem 不覆盖 usage，无法豁免）；
  转为 Java 后继承接口默认值，verifier 结果从 "6 internal API" 降到 0

### 测试
- Commit Message 生成 8 例单测：unified diff 拼装（修改/新增/删除/行数推导/
  截断/二进制）、prompt、回复清洗
- 测试执行器超时路径关闭进程流、静默进程用例在测试体内销毁进程，
  修掉 ThreadLeakTracker 顺序导致的线程泄漏误报

## 0.3.0 — 2026-11-01

跨平台：源码 / 构建 / 运行全面兼容 macOS、Windows 与 Linux（含 WSL 边界说明）；
环境约束对标 cc gui 重定；设置页与会话生命周期补全。

### 破坏性变更（环境约束）
- **支持区间改为 2023.3–2026.3**（`sinceBuild=233` / `untilBuild=263.*`，
  对标 cc gui），不再只支持 2026.2
- **编译目标固定为远程 IntelliJ IDEA Community 2024.3.1**（最低支持线）——
  每次构建都在最低线上验证全区间二进制兼容；`ideaPath` 属性仅用于把
  runIde/e2e 指向本地真实 IDE，构建不再依赖本地安装的 IDEA
- 工具链对齐：bytecode 17（原 21）、Gradle 8.14.4（原 9.8.2）、
  IPG 2.10.5（原 2.19.0）；接入 `pluginVerifier`（COMPATIBILITY_PROBLEMS +
  INTERNAL_API_USAGES，对齐 Marketplace 拒收标准）
- JCEF 依赖改为 optional depends（2026.2+ 走模块，2023.3–2026.1 走平台类路径），
  插件在无 JCEF 模块的旧版上也能加载

### 修复
- **Windows 上无法定位/启动 pi**：PiLocator 支持 `where pi` 与 Windows 候选路径
  （`%APPDATA%\npm\pi.cmd`、scoop、chocolatey）、`node.exe` 解析；`.cmd` shim
  经 `cmd /c` 启动；子进程 PATH 用平台分隔符拼接（原先固定 `:`，Windows 必坏）
- 构建脚本两处 macOS 专属问题：`ensureWebUiDeps` 的 inputs 相对路径解析到
  项目根目录（应为 `web/`）；npm 硬编码 `/bin/zsh -lic`（Linux 无 zsh 即挂）→
  按存在性挑 shell（`$SHELL` → zsh → bash → sh）
- 测试在 Windows 硬失败/整组跳过：PiCliRunnerTest 换用跨平台子进程命令，
  PiRpcClientTest 的 node 探测支持 Windows，kotlin test 显式钉 JUnit5 变体
  （Gradle 8.14 下默认解析到 JUnit4 会崩 worker）—— 全部用例在 Windows 真实执行
- Windows 下会话列表静默为空：cwd 匹配前做分隔符/大小写归一化
- Markdown 文件链接识别 Windows 路径（`C:\...`、`C:/...`、`~/...`），
  `~\` 开头路径在 IDE 侧正确展开

### 新增
- **设置页**（Settings → Tools → Pi Agent）：自定义 pi 路径（发现失败时的
  图形化逃生门，保存后自动重启运行中的 pi）+ 项目启动自动打开工具窗开关
- **会话生命周期补全**：会话列表显示消息数；行内操作 克隆 / 导出 HTML /
  删除（根目录校验防误删）；聊天工具栏 **Fork**（从最后一条 user 消息分叉）；
  会话导出为免脚本内联样式的独立 HTML 文件
- `Explain File with Pi` 动作接入右键菜单（已实现但从未注册）
- CI：GitHub Actions 三系统矩阵（ubuntu/windows/macos）跑 `build` + `test`
- Windows IDE-e2e 脚本 `scripts/e2e-ide.ps1`（mock / `-Real` 均可）；
  e2e-ide*.sh 的 JAVA_HOME 探测支持 Linux；node-env.sh 不再钉死 Node 版本
- mock（web MockBridge 与 test/mock-pi.mjs）补 `fork`/`clone`/
  `export_html`/`switch_session`，会话链路可被 e2e 全覆盖

## 0.2.1 — 2026-10-31

编辑器/文件整合深化：文件右键发送、原生 Diff 视图、路径点击回显。

### 新增
- **项目文件树 / 编辑器标签页右键 → Pi Agent → Send File to Pi Agent**：
  整个文件（带路径上下文）发送给 pi（二进制 / 超过 256KB 自动置灰）
- **pi 修改的文件 → 原生 JetBrains Diff 窗口**：pi 开始改文件时自动捕获
  "改前"基线，工具卡片的 **Diff** 按钮用平台 DiffManager 弹出 Before/After
  对比窗口；无基线时回退 git HEAD 版本，仍无则直接打开文件
  （新 bridge 方法 `ide.showFileDiff`）
- 工具卡片的**文件路径可点击**（edit/write/bash 等带 path 参数的工具），
  点击直接在编辑器打开

### 兼容性
- 全程只依赖 platform + JCEF 模块（无 IDEA 专属 API），编辑器动作、
  文件动作、Diff 窗口在全部 JetBrains IDE（WebStorm/PyCharm/GoLand/…，262.*）
  通用

### 测试
- Playwright e2e 19 例（新增 edit 卡片文件链接 + Diff 按钮用例）
- 全量：Kotlin 31、Vitest 19、Playwright 19 全绿

## 0.2.0 — 2026-10-31

IDE 深度集成与体验打磨：编辑器动作、通知、状态栏、多窗口隔离、渲染完整性。

### 新增
- **编辑器动作**：右键 **Pi Agent** 菜单（选中代码时可用）
  — *Explain with Pi* / *Fix with Pi* / *Send Selection to Pi*，自动携带
  `file:line` 与选区上下文注入输入框（可编辑后发送），并激活工具窗
- **后台完成通知**：任务结束时若工具窗不可见，弹气泡通知，点击直达工具窗
- **状态栏 widget**：π 徽标显示 pi 状态（运行中=版本、崩溃=⚠），点击打开工具窗
- **file:line 跳转**：消息里的 `path/file.ext:12` 引用可点击，直接打开编辑器对应行
- **diff 视图**：edit / write 工具调用显示红绿增删行（write 为全新增），
  超 500 行折叠
- **图片回显**：发送的图片在自己的消息气泡与会话回放中显示（缩略图）
- **@ 文件引用补全**：输入 `@` 弹出项目文件浮层（关键词过滤、↑↓/Enter 选择）
- **拖拽图片**：拖入图片文件与粘贴等效
- **代码块 Copy 按钮**：一键复制代码，✓ 反馈
- markdown 链接一律用**系统浏览器**打开（JCEF 拦截导航，不再劫持工具窗）
- React **ErrorBoundary**：前端渲染异常显示错误 + Reload，不再白屏
- **多窗口完全隔离**：每个项目窗口独立 token、独立事件流、独立 pi 进程，
  不再串话；新 bridge 方法 `files.list` / `ide.openFile`，新事件 `ide`

### 修复
- 断连期间长轮询缓冲溢出丢事件无感知：poll 响应带 `oldest` 序号，
  前端检测缺口立即补救（`isStreaming` 不再因此卡死）
- `ensureWired` 并发竞态可重复注册事件监听（加锁）
- 流式进行中切换会话先 abort 再切换
- 斜杠菜单打开时 Escape 只关菜单不清空已输入文本；图片读取失败不再产生
  unhandled rejection
- 管理命令尊重 pi 的 `PI_CODING_AGENT_DIR` 自定义安装目录（此前仅 sessions
  目录尊重环境变量）；登录 shell PATH 探测加 60s 缓存（每条管理命令不再
  重复 spawn 一次 zsh）
- 桥日志不再记录信封内容（可能含用户代码），只记长度

### 测试
- Kotlin 31 例（含 RPC 超时、CLI 大输出、桥鉴权等）
- Vitest 19 例（新增图片块双形状解析、乐观图片去重保留）
- Playwright e2e 18 例（新增 @ 补全、Copy、diff 视图、file:line 链接等 6 例）
- verifyPlugin 通过（含新增 notificationGroup / statusBarWidgetFactory /
  编辑器 action 注册）

## 0.1.2 — 2026-10-31

稳定性热修：资源泄漏、挂死、管道死锁与本地桥安全加固。

### 修复
- **JCEF browser 资源泄漏**：面板未挂入 Disposer 树导致 `dispose()` 永不执行，
  反复开关工具窗会累积 Chromium 实例（现随 content 释放）
- **RPC 请求无超时可能永久挂死**：`pi` 不回包时请求协程与前端双双挂住；
  现在默认 120s 超时（`rpc.request` 可用 `timeoutMs` 覆盖），超时后清理
  pending 表项，迟到响应不会完成已被放弃的请求
- **PiCliRunner 管道死锁**：原先先 `waitFor` 再读输出，子进程输出超过
  ~64KB 管道缓冲时永远无法退出 → 必然超时误报失败（`packageInstall`
  尤其容易触发）；现在并发排水 stdout/stderr，超时路径保留部分输出
- **管理命令不再占用 Default 协程池**：阻塞型 CLI 调用改走 `Dispatchers.IO`

### 安全
- **本地 HTTP 桥加鉴权**：`/bridge` 与 `/bridge/poll` 现在要求随机 token
  （启动时生成，经加载 URL 交给前端）+ 同源 Origin 校验（拦截网页对
  loopback 的 CSRF）；`/bridge/health` 保持开放（无副作用）
- POST /bridge 请求体上限 16MB（防异常请求打爆内存）
- 桥日志不再记录信封内容（可能含用户对话文本），只记长度

### 测试
- Kotlin 31 例（+14）：RPC 超时两条、CLI 大输出/超时/非零退出四条、
  桥鉴权五条、token 生成一条等
- Vitest 收集排除 Playwright spec（此前 `npm test` 误收 e2e 文件报红）
- 全量：Kotlin 31、Vitest 17、Playwright e2e 12 全绿

## 0.1.1 — 2026-10-31

真实 pi 可用性修复与交互打磨。

### 修复
- **GUI 启动的 IDE 中 pi 无法启动（核心修复）**：pi 是 node 脚本，IDE 子进程 PATH
  缺 node 导致 `env: node: No such file or directory` 秒退。现在自动从 pi 的
  安装布局解析 node 解释器并直接以 `[node, pi]` 启动，同时把 node 目录注入
  子进程 PATH（pi 的 MCP 服务器也需要）
- 模型选择器对带 `/` 的模型 ID（如 `openrouter/free`）解析错误
- 真实 pi 的用户消息重复渲染（`message_start` 空 content 去重）
- 上下文占用百分比显示浮点数
- 进程启动不再禁用扩展（`--no-extensions` 移除，MCP/扩展恢复可用）

### 新增
- 模型选择持久化：切换模型后下次启动自动恢复（`--provider/--model`）
- provider 错误可视化：401/404/5xx 直接显示为错误条目，不再静默卡住
- pi 进程崩溃横幅带 **↻ Restart** 一键重启
- **Send 分体按钮**：Steer / Follow-up 队列模式移到按钮下拉上，
  不可用时置灰而非隐藏；运行中 Enter 仍按所选模式排队
- 模型/思考等级选择移至底部工具栏；模型选择器带检索框（空格 = AND 多关键词）

### 测试
- 前端 e2e 12 例、Vitest 18 例、Kotlin 17 例全绿
- 新增真实 pi 全链路 e2e（openrouter/free，`scripts/e2e-ide-real.sh`）

## 0.1.0 — 2026-10-30

首个可用版本（M1–M3 里程碑 + 真机验证）。

### Chat
- `pi --mode rpc` 子进程会话（每项目一个，随项目关闭终止，崩溃展示 stderr 与恢复路径）
- 流式 markdown 回复（marked + DOMPurify + highlight.js，明暗主题跟随 IDE）
- thinking 折叠块、工具调用卡片（参数摘要/可展开输出/耗时/错误标记）
- 运行中 steer / follow-up 排队（含 queue_update 同步与排队提示）
- 自动重试倒计时、compaction 事件条目、手动 Compact
- 斜杠命令补全（扩展命令 / prompt 模板 / skills）
- 图片发送（粘贴或文件选择）
- 会话统计：上下文占用百分比、成本、消息数

### Sessions
- 按项目列出历史会话（解析 session header 的 cwd，兼容 pi 版本演进）
- 一键切换并回放完整历史；重命名当前会话；新建会话

### Manage
- MCP 服务器：列表、新增（stdio/HTTP）、删除、OAuth 登录/登出
- 扩展包：pi list / install / remove
- Skills：扫描三级目录、创建模板
- 认证：provider 汇总 + 逐个 `pi auth check`
- Settings：`~/.pi/agent/settings.json` 内嵌编辑（JSON 校验 + .bak 备份）
- 环境自检：pi 定位（登录 shell PATH）、版本显示、未安装引导

### 工程
- 三层自动化：Kotlin 单测/集成（14）、Vitest 归约器（10）、Playwright 前端 e2e（11）
- 真实 IDEA JCEF e2e：`scripts/e2e-ide.sh`（CDP :9222 + mock pi）
- `verifyPlugin` 通过；目标平台 IntelliJ IDEA 2026.2（262.*）