# 技术方案：提示词模板管理面板

> 立项时间：2026-12-04 · 目录：`20261204-013800-prompt-templates`

## 1. 调研结论（本机取证）

### 1.1 pi 侧事实

- 模板 = Markdown 文件。用户级 `~/.pi/agent/prompts/`（或 `PI_CODING_AGENT_DIR`），
  项目级 `<项目>/.pi/prompts/`（trust 后加载）；**只收直接子文件**的 .md
  （docs/prompt-templates.md「Conventional prompt directories load direct `.md` children only」）。
- 文件名即命令名；front-matter `description` 进补全，缺省取正文首行；
  `argument-hint` 可选。
- 加载后经 RPC `get_commands` 返回（source="prompt"），插件斜杠菜单
  已经在展示（web/src/store/store.ts:3161）。
- 改动后要 reload 才生效（docs/prompt-templates.md:23）。
- pi core 无 todo/模板管理工具——这是插件侧的缺口，不是 pi 的 API。

### 1.2 插件侧复用点

| 复用 | 位置 |
|---|---|
| 面板注册 / tab 枚举 | `web/src/components/ManageView.tsx:16-26`（加一项） |
| API 模式 | `web/src/manage.ts:401` `manageApi` + `call<T>` |
| 桥接方法联合 | `web/src/bridge/types.ts:84+`（加 4 个） |
| 后端分发 | `src/main/kotlin/.../bridge/BridgeService.kt:217+` |
| 读写文件模式 | `PiManage.settingsRead/settingsWrite`（PiManage.kt:578-611）：备份 `.bak` → 写 → 失败原样呈现 |
| 名字校验 | `PiManage.skillCreate`（PiManage.kt:363）：`[a-z0-9](-?[a-z0-9])*` ≤64 |
| reload 提示条 | `SkillsPanel.tsx:227-230`（outcome-banner + restartPiProcess） |
| 三态 / 空态 | SkillsPanel 的 loading/error/empty 模式 |
| bridge mock | `web/src/bridge/mock.ts`（manage.* 已有大段 mock） |
| i18n | `web/src/i18n/locales/{zh,en}.ts` |

### 1.3 决策

- **D1 做模板面板，不做扩展命令编辑器**（用户已拍板：自定义命令没必要）。
- **D2 新增 4 个桥接方法**（宪法 I：双端契约同一次改动同步）：
  - `manage.promptsList` → `{ ok, userDir, projectDir?, homeDir, templates: [{name, scope, path, displayPath, description, argumentHint?}] }`
  - `manage.promptRead` `{name, scope}` → `{ ok, path, text }`
  - `manage.promptSave` `{name, scope, text}` → `{ ok, path, backedUp? }`
  - `manage.promptDelete` `{name, scope}` → `{ ok, path }`
- **D3 写纪律**：目标文件存在先拷 `.bak`（同目录，`<name>.md.bak`）；
  正文若以 `---` 开头则必须有闭合 `---` 行，否则拒绝（FR-4，防半截
  front-matter 让 pi 解析出怪命令名）；失败原样返回 error。
- **D4 双端校验**：名字 `^[a-z0-9](-?[a-z0-9]){0,63}$ 且拒绝 `/`、`\\`、
  `..`；后端用 canonical path 校验解析结果必须仍在 prompts 目录内
  （路径穿越的权威防线）。
- **D5 scope**：`user` → `agentDir/prompts`；`project` → `<project>/.pi/prompts`，
  项目写入沿用 trust 门（与 skillSetEnabled 同：untrusted 拒绝，FR-6/FR-8）。
- **D6 UI**：单文件新组件 `web/src/components/manage/PromptsPanel.tsx`，
  模仿 SkillsPanel：列表 + 新建表单 + 行内展开编辑（textarea）+ 删除确认 +
  reload 提示条。不做多栏布局。
- **D7 mock**：`bridge/mock.ts` 加内存版 prompts 存储（CRUD 可走通），
  e2e 与组件测试都吃它。

## 2. 文件清单

| 文件 | 改动 |
|---|---|
| `web/src/bridge/types.ts` | BridgeMethod +4 |
| `web/src/bridge/mock.ts` | 4 个方法的内存实现 |
| `web/src/manage.ts` | manageApi +4、结果类型 |
| `web/src/components/manage/PromptsPanel.tsx` | 新建 |
| `web/src/components/ManageView.tsx` | tab 注册 |
| `web/src/i18n/locales/{zh,en}.ts` | 文案 |
| `src/main/kotlin/.../manage/PiManage.kt` | promptsList/Read/Save/Delete |
| `src/main/kotlin/.../bridge/BridgeService.kt` | 分发 +4 |
| Kotlin 测试 | 名字/穿越/备份/front-matter |
| `web/src/**` 测试 | lib 纯函数 + 面板 + mock |
| `changelog.d/20261204-013800-prompt-templates.added.md` | 两行碎片 |

## 3. 测试策略（先红后绿）

1. Kotlin：`PiManagePromptsTest`（名字非法/穿越/备份/闭合/读写 roundtrip）。
2. web 纯逻辑：若校验逻辑放 `lib/prompts.ts`（前端预检），vitest 覆盖
   同一套规则。
3. 组件：PromptsPanel 的三态、CRUD 交互（mock bridge）。
4. mock 桥接：4 方法行为单测。
5. 门禁：`npm run typecheck` + `npm test`；`gradlew test`（Kotlin）。
