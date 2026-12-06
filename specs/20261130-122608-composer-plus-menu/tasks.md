# 任务清单：Composer 「+」加号菜单（第一版）

> 分支建议：`feat/composer-plus-menu` · 目录 `20261130-122608-composer-plus-menu`
> 规则：先补断言再改实现（断言红 → 实现绿）；每个任务标注覆盖的 FR。

## T1 纯逻辑层（先断言，红→绿）

- [x] **T1** `web/src/lib/plusMenu.ts` + `plusMenu.test.ts`：`PlusMenuItem` / `PlusMenuSection` 类型、
  `buildPlusMenuSections()` 装配四类条目与 section 分组、skill 过滤（大小写不敏感、
  排除 `enabled=false` 与 `duplicate=true`）、文件类型判定函数、描述预算截断
  （FR-2、FR-3、FR-6、FR-11、FR-13）
  —— 单测覆盖：空 skill 不渲染 section、内置 7 条命令全在、pi 命令不受 8 条截断
  （造 12 条断言 12 条）、**命令 section 过滤 `source === "skill"`**（去重）、
  **条目不裁剪**（全部保留、靠滚动到达）、`.txt`/`.pdf`/`.png`/MIME 空但扩展名 `.jpg` 的判定

## T1b 共享三态组件

- [x] **T1b** 把 `Composer.tsx:123` 的 `MenuNotice` 导出或抽到共享文件，
  并把它的硬编码二元分支（`Composer.tsx:139` 的 `label === "files" ? ... : "composer.menu.commands"`）
  扩展到支持「技能」/「命令」；重试按钮沿用 `onMouseDown` + `preventDefault()`
  （`Composer.tsx:162-165`）。**「技能」与「命令」两个 section 都依赖它**
  （FR-13a、FR-13b）

## T1c 补既有契约漏洞（零 Kotlin 改动）

- [x] **T1c** 把 `files.relpath` 补进 `web/src/bridge/types.ts` 的 `BridgeMethod` 联合
  —— 现状 `web/src/store/store.ts:1941` 是**裸字符串调用**，而联合里没有这个方法名
  （grep 命中 0），违反宪法 I。本期不引入新桥接方法，但顺手补这个既有缺口
  （一行 TS、零 Kotlin）

## T2 store：skill 列表

- [x] **T2** store 新增 `skills` / `skillsStatus` / `loadSkills()`，复用 `web/src/manage.ts:237`
  的 `SkillInfo` 类型与 `:467` 的 `manageApi.skillsList()`（**不改 Kotlin 桥接**）（FR-3、FR-6）
  —— 断言：菜单打开时触发加载、失败走既有三态、空列表不渲染 section

## T3 弹层组件

- [x] **T3** 新建 `web/src/components/PlusMenu.tsx`：加号按钮（`Icon name="plus"`，
  `Icon.tsx:162-167` 已有）+ 弹层 + section 渲染 + 复用 `OptionsPopover.tsx:86-127` 的
  实测—钳制定位与 `:69-77` 的关闭模式；**锚 `.composer-inner` 顶边**
  （`OptionsPopover.tsx:111-114` 的真实做法），**不锚触发按钮也不锚左下角**；
  窄窗口宽度降级用 `Math.min(300, bounds.width - 2*margin)`（FR-1、FR-9、FR-11、FR-14）
  —— 定位断言：菜单 rect 四边界落在 `.app` 内；不遮挡输入框；`.app` 宽 200px 时不溢出

## T4 弹层层级状态机与键盘

- [x] **T4** Composer 内新增 `activeMenu: "none" | "plus" | "at" | "slash"` 单一真源
  （`@`/`/` 的文本推导只作候选）；键盘 ↑/↓/Enter/Esc **只放在 textarea 的 `onKeyDown`**
  最前面，**不另起 document 级键盘监听**（现状会导致 Enter 双发：既执行菜单项又发送消息）；
  焦点保持靠「+」按钮 `onMouseDown` + `preventDefault()`；高亮用 `aria-activedescendant`
  （FR-8、FR-10）
  —— 断言：任一时刻最多一个菜单可见；Esc 顺序 `plus` → `at` → `slash`；
  `"/@foo"` 只显一个菜单（修既有缺陷）；菜单开着按 Enter **不发送消息**

## T5 各项接入既有通道

- [x] **T5** 接入四类动作：插入图片（触发同一 hidden input）、
  引用项目文件（插入 `@ ` → 既有 @ 补全接管；**必须带尾随空格**否则 `AT_QUERY_RE` 匹配不上）、
  引用 Skill（插入 `/skill:<name> `，**一个**尾随空格）、执行命令（内置走 `runBuiltinCommand`，
  pi 命令走文本插入且**解除 8 条截断**、**过滤 `source === "skill"`**）（FR-3、FR-5、FR-6、FR-7）
  —— 断言：菜单路径与打字路径产出的文本/transcript 逐字一致

## T5a 统一 token 尾随（既有不一致的修复）

- [x] **T5a** 修正 `insertFile`（`Composer.tsx:1025`）的尾随：现状产出 `@path `（**一个**空格），
  而 `insertRefTokens`（`:1088`）产出 `@path  `（**两个**空格）——两条路径今天就不一致。
  统一到 spec 045 的规则（单行 → **两个**空格），并加 e2e 断言两条路径产出**逐字相同**
  （FR-5a）—— 这是对既有路径的行为变更，需 changelog 碎片

## T6 错误可见性（**已翻案**：非图片 → 文件引用）

- [x] **T6**（原方案）改造 `addFiles`：非图片文件不再静默 `continue`，改为展示本地化提示。
  **→ 已翻案**：FR-4/FR-15 的语义反转（非图片变成 `@path` 引用），
  原方案由 **T18** 取代，本条保留作历史记录。

## T18 合并入口「添加文件/图片」（FR-2/FR-3/FR-4/FR-15 翻案）

- [x] **T18a Kotlin** `IdeFilePicker.kt`：EDT 上跑 `FileChooser.chooseFiles`
  （`chooseFilesAsFiles=false`、`chooseMultiple=true`、只选文件），
  每个文件回传 `path/name/mimeType/size/image/data`；
  图片判定 = `Files.probeContentType` + 扩展名兜底（Windows 认不出 heic）；
  8MB 内联上限；纯函数 `describe` / `mimeTypeOf` / `isImageMime` 可单测
  （FR-3、FR-4）
- [x] **T18b Kotlin** `IdeClipboard.kt`：读系统剪贴板的 `javaFileListFlavor`，
  按文件名**唯一匹配**（同名多个不配——指错文件比不指更糟）（FR-15）
- [x] **T18c 双端契约** `BridgeMethod` 联合补 `ide.pickFiles` / `files.takeClipboard`；
  `store/types.ts` 加 `PickedFile` + `ClipboardMatch` 与它们的解析器
  （畸形应答必须整条丢掉，不能半截保留）（宪法 I）
- [x] **T18d store** `pickFiles()` / `takeClipboardFiles(names)`（FR-3、FR-15）
- [x] **T18e Composer** 菜单条目 `image` → `attach`（合并成一条）；
  移除网页的 hidden file input（它拿不到绝对路径）；
  `attachImages` 只收图片；`attachFromIde`（图片进附件、其余进 `@path` 引用）；
  `referenceByClipboard`（粘贴的非图片按剪贴板找路径）（FR-2、FR-4、FR-15）
- [x] **T18f 文案** `plus.item.attach.*`（替换 `plus.item.image.*`）、
  `plus.error.unsupportedType` 改写、`plus.error.imageTooLarge` 新增，zh/en 同步（FR-12）
- [x] **T18g 测试** Kotlin `IdeFilePickerTest` / `IdeClipboardTest`（14 条）；
  `web/src/store/pickedFiles.test.ts`（解析器）；
  e2e `e2e/helpers/attach.ts` + 13 处 `setInputFiles` 迁移；
  `plus-menu.spec.ts` 三条用例按新语义重写
  —— 断言：选择器选 .txt → 输入框出现 `@路径`（**无**提示条）；
  粘贴 .txt → 同样 `@路径`；剪贴板配不上 → 提示条里是**文件名**不是 MIME

## T7 文案与样式

- [x] **T7** i18n 按 plan.md §5 的**键清单**新增 `plus.*` 键 zh/en 同步落键
  （`en.ts` 为基准字典，`satisfies` 强制同步）；`styles.css` 新增 `.plus-menu` 系列样式
  （section 标题、两行条目、图标、高亮态）（FR-12、FR-14）

## T8 自动化测试

- [x] **T8** e2e `web/e2e/plus-menu.spec.ts`：加号渲染、菜单条目、键盘、点击外部关闭、
  四类接入的等价性、**Enter 不双发**、非图片**变成 `@path` 引用**（选择器 + 粘贴两条路径，
  见 T18g）、命令不受 8 条截断、**几何断言**（四边界在 `.app` 内、不遮挡输入框、
  `.app` 宽 320px 与 200px 两种）、**六弹层互斥**（含 OptionsPopover / ModelPicker /
  ThinkingPicker）、`"/@foo"` 只显一个菜单（FR-2、FR-4、FR-7、FR-8、FR-9、FR-10、FR-15）

## T9 回归与发布

- [x] **T9** 既有 e2e 全量回归（chat / composer-refs / slash-builtin / model-picker /
  image-preview / queue / ui-polish 等，本次动了 `Composer.tsx` 的 addFiles 与控制行）；
  `npm run typecheck` 通过；`./gradlew build` 通过

## T10 真机验收

- [x] **T10** 真机验收（**IntelliJ IDEA**，按仓库约定「真机 IDEA」）：JCEF 下菜单定位不越界；
  真实 IDE 里 `manage.skillsList` 在非 manage tab 能取到 skill；浅/深色主题下图标与说明可读。
  在 `MANUAL_TEST.md` 的 Chat 节新增对应条目；
  确认 `docs/UI_ISSUES.md` 里「菜单被画到工具窗口外」那条历史问题**被真正关闭**
  —— 真机记录（IDEA 2024.3.1 IC / JCEF，工具窗 455px 宽）：菜单四边 25–325px 都在工具窗内，
  菜单底 747px 不压输入框（输入框顶 760px），非 manage 页签取到 15 个真实技能；
  探针 `scripts/probe-plus-menu-real.mjs`，截图在 `out/plus-menu-real/`（不入库）

## T11 发布文案

- [x] **T11** changelog 碎片（按 AGENTS.md「一个用户可见变化一条」，
  预计**三条**：①加号菜单新功能 ②静默丢弃修复 ③`insertFile` 尾随统一的行为变更）：
  - `changelog.d/20261130-122608-composer-plus-menu.added.md`
  - `changelog.d/20261130-122608-composer-plus-menu.fixed.md`
  - `changelog.d/20261130-122608-composer-plus-menu.changed.md`
  （每条正好两行：中文在前、英文在后）。GitHub issue 已开：#17
  （https://github.com/57ggfk/pi-agent-idea/issues/17），号已回填 `spec.md` 头部
- [x] **T18h** changelog 碎片（FR-4 翻案带来的**行为变更**，另立一条）：
  - `changelog.d/20261130-122608-composer-plus-menu.attach-files.md`
  （`.fixed.md` 的文案同步改成「非图片变成引用」——那条描述的是**已翻案**的旧行为；
  两条讲的是同一个变化的两个面：`attach-files` 说新入口，`fixed` 说旧的不再拒人门外。）

---

## FR ↔ 任务对应表（逐条核对，不写「全覆盖」这种空话）

| FR | 覆盖任务 | 可验收的断言在哪 |
|---|---|---|
| FR-1 加号按钮 | T3 | e2e：加号图标渲染 + `aria-expanded` |
| FR-2 统一菜单四类 | T1、T3、T8、T18e | 单测：条目产出；e2e：菜单 ≥4 条 |
| FR-3 桥接方法（**已翻案**） | T18a、T18b、T18c、T18d | Kotlin 单测（图片判定/上限/同名不配）+ vitest（两个解析器的畸形应答）；双端字段名一致 |
| FR-4 非图片 → **引用**（**已翻案**） | T18e、T18g | e2e：选择器选 .txt → 输入框出现 `@路径`，**无**提示条 |
| FR-5 引用项目文件 | T5 | e2e：插入 `@`（分隔空格加在 `@` 之前，末尾不留空格）后 @ 菜单打开、选中产出 token；草稿里已有 @ 查询时保留原查询 |
| FR-5a token 尾随统一 | T5a | e2e：两条路径产出**逐字相同** |
| FR-6 引用 Skill（去重 + 格式） | T1、T2、T5 | 单测：命令 section 过滤 `source==="skill"`；e2e：输入框文本 === `/skill:<name> ` |
| FR-7 执行命令（不截断） | T1、T5 | 单测 + e2e：12 条命令全在 |
| FR-8 键盘 | T4、T8 | e2e：Enter 不双发、焦点保持、aria-activedescendant |
| FR-9 几何 | T3、T8 | e2e：四边界在 `.app` 内、不遮挡输入框；320px 与 150px 两种宽度（150px 在 176px 的下限之下，能压住「宽度下限导致溢出」那类回归） |
| FR-10 弹层互斥 | T4、T8 | e2e：六弹层互斥、`"/@foo"` 只显一个 |
| FR-11 section 标题 | T1、T3、T7 | 单测：空 skill 不渲染 section；e2e：标题可见 |
| FR-12 i18n | T7 | 编译期强制同步（既有 `i18n.test.ts`） |
| FR-13 描述预算 / 不裁剪 | T1 | 单测：截断到预算长度；条目全部保留 |
| FR-13a skill 三态 | T1b、T2 | 实现：`plusNotices` 的 loading / failed+重试 / 空三态 + 共享 `MenuNotice`（**无专项 e2e**：真机与终审运行时核对过三态渲染） |
| FR-13b 命令三态 | T1b | 实现：命令区复用同一个 `MenuNotice`；`plus.state.noCommands` 的空态分支已就位，但命令区永远有 7 条内置命令，**第一版不可达**，故无 e2e |
| FR-14 可访问名 | T3、T7、T8 | e2e：每个可交互元素有 aria-label + data-testid |
| FR-15 粘贴路径 → **引用**（**已翻案**） | T18b、T18e、T18g | e2e：粘贴 .txt → 剪贴板能配上 → `@路径` 引用；配不上 → 提示条里是**文件名**不是 MIME |

**未覆盖声明**：**IDEA 原生文件选择器本身**（模态对话框）无法在 e2e 里自动化——
e2e 用 mock 的 `ide.pickFiles` 替身；真机由 **T10** 的 MANUAL_TEST 条目核验。
Kotlin 侧的图片判定、内联上限与剪贴板配对规则**有**常规单测（`IdeFilePickerTest` /
`IdeClipboardTest`）。

---

## 后续迭代（未立项，不在本分支）

- [ ] **T12（P1，未立项）** `+` 菜单内加**搜索框**（skill / 命令 / 文件统一搜索），
  并解决搜索框输入与 `@`/`/` 触发的冲突（见 plan.md §2.4 注）；
  加了搜索框之后，菜单的**条目裁剪**策略才成立（FR-13 的「不裁剪」是针对无搜索的第一版）
- [x] **T13**（**已在本期实现**）`ide.pickFiles` 的 chooser **支持多选**
  （`chooseMultiple = true`），选中的文件按「图片进附件、其余进引用」分流。
  Cursor 式的 slot 字典模型仍未立项。
- [ ] **T14（P2，未立项）** 菜单内**过滤页签**（对齐 Codex 的 `SearchMode`：全结果 / 仅文件系统 / 仅工具类）
- [ ] **T15（P2，未立项）** IDE 内部上下文类别：终端输出 / 项目结构 / IDE 诊断 / 未提交改动
  （对齐 JetBrains 的 @problems / @localChanges / @projectStructure）—— 需新增 Kotlin 桥接方法
- [ ] **T16（P2，未立项）** 附件**内容态**（已裁剪 / 超限未读）——
  对齐 JetBrains 的 trimming threshold 与 Claude Code 的 unread 状态机
- [ ] **T17（P3，未立项）** 非图片**附件**（直送模型）—— **需 pi 上游先支持**
  （见 plan.md §1.4 的协议约束）。本期用**引用**代替：agent 自己去读那个文件。
