# Feature Specification: 提示词模板管理面板

**Feature Branch**: `[20261204-013800-prompt-templates]`

**Created**: 2026-12-04

**Status**: Draft（立项）

**GitHub Issue**: [#18](https://github.com/57ggfk/pi-agent-idea/issues/18)

**Input**: User description: "编辑设置页是不是可以增加一些比如说提示词模板这样的东西？自定义命令有必要吗"

## 1. 问题

pi 的提示词模板（prompt template）把 Markdown 文件变成 `/命令`：
`~/.pi/agent/prompts/review.md` → `/review`（pi 官方文档 docs/prompt-templates.md）。
目前在本插件里管理它只有两条路：手改文件，或开 IDE 找文件——两条都要求用户
先知道「模板是文件、文件在哪」。管理页已有 MCP / Packages / Skills / Agents /
Auth / Settings / Diagnostics 七个面板，唯独没有模板的位置。

斜杠菜单与「+」菜单已经在消费这些命令（`get_commands` 返回 source="prompt"
的条目），即**消费端就绪、管理端缺失**。

自定义命令（`pi.registerCommand` 扩展命令）刻意不做编辑器：它需要可执行
逻辑，表单生成不了；模板覆盖「复用一段提示词」的绝大多数需求。

## 2. 用户故事与验收行为

### US1 一眼看到所有模板（Priority: P1）

用户打开 管理 → 提示词 面板，看到用户级（`~/.pi/agent/prompts/`）与项目级
（`<项目>/.pi/prompts/`）两组模板，每条显示命令名（`/name`）、描述
（front-matter `description`，缺省取正文首行）与归属目录。

**验收场景**：

1. **Given** prompts 目录里有 3 个 .md 文件，**When** 打开面板，**Then** 列出
   3 条，命令名与文件名一致，各带描述与真实路径。
2. **Given** 两个目录都不存在，**When** 打开面板，**Then** 显示空态提示
   （不是错误横幅），给出「新建」入口。
3. **Given** 列表加载失败（桥接错误），**Then** 错误可见且可重试。

### US2 新建 / 编辑 / 删除模板（Priority: P1）

用户不离开面板即可完成模板 CRUD。保存后文件真实落盘，路径与内容可被
文件系统验证。

**验收场景**：

1. **Given** 面板打开，**When** 新建 `review`（选择用户级）并保存正文，
   **Then** `~/.pi/agent/prompts/review.md` 被创建且内容一致。
2. **Given** 一个已有模板，**When** 修改正文并保存，**Then** 文件更新，
   且旧内容被备份为 `.bak`（`~/.pi/agent/` 写入纪律）。
3. **Given** 输入含路径穿越的名字（如 `../evil`），**When** 保存，
   **Then** 前端拒绝、后端也拒绝（双端校验），不落盘。
4. **Given** 一个已有模板，**When** 删除并确认，**Then** 文件被移除，
   列表刷新。
5. **Given** 保存成功，**Then** 出现「需要 reload 才生效」提示条与
   reload 按钮（复用 skills 面板模式）。

### US3 保存的东西 pi 真的能用（Priority: P1）

面板保存的模板符合 pi 的加载规则：文件名即命令名、front-matter 可解析、
改完 reload 后出现在斜杠菜单。

**验收场景**：

1. **Given** 保存了一个 front-matter 不闭合的正文，**When** 保存，
   **Then** 拒绝保存并给出具体错误（不写半截文件）。
2. **Given** 保存成功并点了 reload，**When** 打开斜杠菜单，
   **Then** `/name` 出现在命令列表（`get_commands` source="prompt"）。

## 3. 功能需求

- **FR-1** 管理页新增「提示词」tab，位于 Skills 之后。
- **FR-2** 列表：用户级 + 项目级两个分组，每条含命令名、描述、路径；
  空态 / 加载中 / 失败三态可区分。
- **FR-3** 新建：输入命令名（`[a-z0-9](-?[a-z0-9])*`，≤64 字符，与
  skillCreate 同规则）、选择 scope（user/project）、编辑正文。
- **FR-4** 编辑：按名读取正文 → textarea 编辑 → 保存；保存前备份
  `.bak`；front-matter 若出现必须闭合，否则拒绝。
- **FR-5** 删除：确认后删除文件，列表刷新。
- **FR-6** 双端校验：名字规则与路径穿越在前端与 Kotlin 后端各拦一次
  （后端为权威）。
- **FR-7** 保存/删除成功后显示 reload 提示条，按钮复用
  `restartPiProcess`。
- **FR-8** 所有错误原样呈现（不吞错、不静默降级）。
- **FR-9** i18n：中英文案齐全，走既有 i18n 词典。

## 4. 非目标

- 不做扩展命令（`registerCommand`）的编辑器（plan 已拍板：需要逻辑，
  表单做不了）。
- 不做模板的在线预览渲染 / 参数占位高亮（纯 textarea）。
- 不做模板的启停开关（pi 没有此概念；不用即不放文件/不引用）。
- 不动 pi 侧任何代码。

## 5. 验收与边界

- vitest：前端纯逻辑（名字校验、front-matter 闭合判定、列表分组）+
  面板组件行为 + bridge mock；Kotlin 单测：名字/路径校验、备份、读写。
- typecheck 干净；既有测试不破。
- e2e：管理页新 tab 可见、CRUD 走 mock 全流程（若既有 e2e 有 manage 覆盖
  则跟从其模式）。
- 真机验收（IDE 里 reload 后斜杠菜单出现模板）记入 run-report，不阻塞
  合并前自动化部分，但按 AGENTS.md 不可连续跳过两版。
