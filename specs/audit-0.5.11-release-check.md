# 0.5.11 发布前体检报告

- 体检日期：2026-12-06
- 体检对象：`release/0.5.11`（HEAD `f75b494`，与 `origin/release/0.5.11` 一致）
- 体检方式：在仓库内 worktree `D:\code\github\pi-agent-idea\.worktrees\audit-0.5.11`（分支 `fix/0.5.11-release-blockers`，基于 `f75b494`）跑项目自带的构建/测试脚本
- 结论：**体检通过 + 阻塞项已修 → 可发布**。体检发现的 1 个阻塞项（发版文案汇总失败）与 1 条体验问题（提示词校验零反馈）已在本分支修好并复跑门禁；MCP codemode 盲区按用户决定本版不处理。
- 本分支改动（**未提交、未推送、未合并**）：4 个碎片改名 + 提示词校验提示 + 文档留痕

---

## 0. 结论先行

| 项 | 结论 |
|---|---|
| 当前最新版本分支 | `release/0.5.11`（`f75b494`） |
| 构建 / 兼容性 / 自动化测试 | **全绿**（build SUCCESSFUL、verifyPlugin 5/5 Compatible、vitest 866→870 passed、playwright 579→580 passed、Kotlin 570 tests 0 failed） |
| 阻塞性问题 | **1 个 → 已修**：4 个碎片文件名不合法导致 `collectChangelog` BUILD FAILED；已 `git mv` 改名，改后 dry-run SUCCESSFUL（41 碎片）、CI 同款规则本地重放 `fail=0` |
| 明显体验问题 | E1 原生右键菜单真机未验 → **用户 2026-12-06 手动确认通过**；E2 提示词校验无反馈 → **已修**；E3 MCP codemode 盲区 → **用户决定本版不处理**；E4 发版文档滞后 → **已更新 run report** |
| 发布判定 | **可发布**：代码与门禁全绿、阻塞项已修；只剩发版当天的动作（`collectChangelog` 真跑 → 发包 → 合 main → 打 tag） |

---

## 1. 「当前最新版本分支」是怎么定的

仓库里同时存在 `release/0.5.11`、`release/0.5.11-preview`、`feat/*` 等分支和 `v0.5.10` 等 tag，判断依据如下（均可在仓库中复核）：

| 依据 | 事实 | 出处 |
|---|---|---|
| 版本号唯一真源 | `version = "0.5.11"` | `build.gradle.kts:14` |
| 分支命名符合仓库发版约定 | 「从 main 切 release/x.y.z，**此时才定版本号**」 | `AGENTS.md` 发版章节第 1 条 |
| 分支内容已定版 | `release/0.5.11` HEAD = `f75b494` = `origin/release/0.5.11`（已推送），且 `main`（`27cb1ae`）是它的祖先，本分支领先 main **102 个提交** | `git rev-list --count main..release/0.5.11` = 102 |
| 尚未发布 | 没有 `v0.5.11` tag；Marketplace 上插件 `dev.pi.agent`（id 35758）当前稳定版仍是 **0.5.10**（update id 1228487） | `git tag -l 'v0.5.11'` 为空；Marketplace `/api/plugins/35758/updates` |
| 兄弟分支排除 | `release/0.5.11-preview` 只在本地、未推送（`origin/release/0.5.11-preview` 不存在），其 `build.gradle.kts` 仍是 `version = "0.5.10"`，且含整条内嵌浏览器线（`src/main/kotlin/dev/pi/agent/browser/*`）——它是另一条产品线，不是 0.5.11 的发布线 | `git branch -r --list 'origin/release/0.5.11-preview'` 为空 |

**结论：本次待发布版本 = `release/0.5.11` @ `f75b494`，版本号 0.5.11，发布形态为「无 tag、未上架」的待发布态。**

`release/0.5.11` 上确实不含内嵌浏览器代码（`git ls-tree -r --name-only release/0.5.11 | grep dev/pi/agent/browser` 为空），与 `specs/0.5.11-run-report.md` 记录的「浏览器线不并入本线」一致。

---

## 2. 实际跑过的命令与真实输出

全部在 worktree `D:\code\github\pi-agent-idea\.worktrees\audit-0.5.11` 内执行（detached HEAD `f75b494`），主目录 `d:\code\github\pi-agent-idea` **未切换分支、未改任何文件**。

| # | 命令 | 结果 | 关键输出 |
|---|---|---|---|
| 1 | `npm ci --no-audit --no-fund`（web/） | 通过 | `added 236 packages in 26s` |
| 2 | `npm run typecheck`（tsc --noEmit） | 通过 | 无输出，exit 0 |
| 3 | `npm test`（vitest run） | 通过 | `Test Files 63 passed (63)` · `Tests 866 passed (866)` · exit 0 · 51.64s；**修完后复跑 `870 passed (870)`**（含新增的 4 例） |
| 4 | `gradlew build --console=plain` | 通过 | `BUILD SUCCESSFUL in 3m 53s` · `19 actionable tasks: 12 executed, 4 from cache, 3 up-to-date`；Kotlin 单测 **570 tests / 0 failures / 0 errors / 5 skipped**（跳过项为 `PiLocatorTest` 3 条 + `TitleGeneratorTest` 2 条，属平台/环境相关，非本版引入） |
| 5 | `gradlew verifyPlugin --console=plain` | 通过 | `BUILD SUCCESSFUL in 6m 18s`；5 个 IDE 全 **Compatible**：IC-233.11799.300 / IC-233.15619.7 / IC-241.19416.15 / IC-242.26775.15 / IC-243.22562.145。告警不阻断：deprecated API 3 处（`HttpConfigurable`、`StatusBarWidget.getPresentation`×2、`TerminalView`×2）、scheduled-for-removal 1–2 处 |
| 6 | `npx playwright test`（`PI_E2E_PORT=5199`，独立端口，避开仓库已知的「复用 5173 旧 dev server」坑） | 通过 | `579 passed (33.9m)` · `e2e exit=0` · 0 failed / 0 skipped；**修完后复跑 `580 passed (32.4m)`**（含新增的 1 例） |
| 7 | `gradlew buildPlugin --console=plain` | 通过 | `BUILD SUCCESSFUL in 2m 2s` → `build/distributions/pi-agent-idea-0.5.11.zip` **5.54 MB** |
| 8 | `gradlew collectChangelog -PdryRun=true` | **失败（阻塞项）** | `Task :collectChangelog FAILED` → `碎片文件名不合法：20261204-221808-link-context-menu.fixed2.md……应为 <slug>.<added\|changed\|fixed>.md` · exit 1 |
| 9 | 同上，把 4 个非法名改成合法名后重跑（**已正式落地在修复分支上**） | 通过 | `dry run：……41 条、41 个碎片` → `BUILD SUCCESSFUL` |

> 关于第一次 `gradlew build` 曾失败：原因是我自己把 `npm ci`（工作区）与 Gradle 的 `ensureWebUiDeps`（会再跑一次 `npm ci`）并发触发，Windows 上 `esbuild.exe` 被占用 → `EPERM unlink`。这不是产品缺陷；串行重跑后 100% 通过（见上表第 4、6 项）。

---

## 3. 阻塞性问题清单（必须挡住发布）

### B1（唯一硬阻塞）`changelog.d/` 有 4 个碎片文件名不合法 → `collectChangelog` 直接失败，发版文案无法生成

**证据**

- `build.gradle.kts:343` 的 `filenameRe = Regex("^([a-z0-9][a-z0-9-]*)\\.(added|changed|fixed)\\.md$")` 匹配不上即 `error(...)` 中止整个任务；`build.gradle.kts:351` 要求正好两行非空。
- 实跑 `gradlew collectChangelog -PdryRun=true` → `BUILD FAILED`，报错点名 `20261204-221808-link-context-menu.fixed2.md`。
- 同样 4 个文件也过不了 CI 的 `changelog` job（`.github/workflows/build.yml` 用同一条正则 + 两行规则），所以**合并回 main / 开 PR 会被 CI 挡住**。
- 非法文件共 4 个（CI 规则下全部 fail）：

  | 文件 | 问题 | 建议改名 |
  |---|---|---|
  | `changelog.d/20261204-221808-link-context-menu.fixed2.md` | 类型段 `fixed2` 不在 `added\|changed\|fixed` | `20261204-221808-link-context-menu-bare-name.fixed.md` |
  | `changelog.d/20261204-221808-link-context-menu.fixed3.md` | 同上 | `20261204-221808-link-context-menu-slash-mix.fixed.md` |
  | `changelog.d/20261204-221808-link-context-menu.fixed4.md` | 同上 | `20261204-221808-link-context-menu-middle-click.fixed.md` |
  | `changelog.d/20261205-215536-plus-menu-submenus.feature.md` | 类型 `feature` 不在三种之内 | `20261205-215536-plus-menu-submenus.added.md`（子菜单是新增能力） |

**为什么是阻塞项**：AGENTS.md 发版流程第 2 步是「`collectChangelog` → `CHANGELOG.md` 顶部生成 `## 0.5.11` 段」。`CHANGELOG.md` 是商店 What's New 与 GitHub Release notes 的**唯一来源**（`build.gradle.kts:461` 的 `changeNotes` 从该段切）。当前 `CHANGELOG.md` 顶部仍是 `## 0.5.10 — 2026-11-25`，**没有 0.5.11 段**；若跳过汇总直接发布，商店更新说明会退化成占位符 `Release 0.5.11`（`build.gradle.kts:298` 的 `ifEmpty { "Release $version" }`），等于零发布说明。

**修复（已落地，分支 `fix/0.5.11-release-blockers`）**：4 个文件已按上表 `git mv` 改名（内容不动）。

**修复验证（真实输出）**：
- `gradlew collectChangelog -PdryRun=true` → `BUILD SUCCESSFUL in 2s`，`dry run：……41 条、41 个碎片`（41 = 改名后的 40 条 + 本轮新增的「提示词校验提示」碎片）；
- CI 同款碎片规则本地重放 → `changelog.d：校验 41 个碎片 fail=0`。

**发版当天仍需执行**（不是缺陷，是流程）：
1. `./gradlew collectChangelog -PreleaseDate=<发布日>`，确认 `CHANGELOG.md` 顶部生成 `## 0.5.11 — <日期>` 段、中英各 41 条；
2. `git status` 里 `changelog.d/` 碎片被消费（只余 README.md）。

### B2（流程项，非代码缺陷）发布链路尚未执行

以下均属「还没做」而非「做坏了」，发版当天必须走完：合并回 main（`--no-ff`）→ 打 tag `v0.5.11` → 出 Release（notes 从 CHANGELOG 段切）→ `PI_MARKETPLACE_TOKEN=… ./gradlew publishPlugin` → 等 Marketplace 审核。**本次体检未执行任何一步**（按约定不提交、不推送、不建 PR/MR、不合分支、不对外发布）。

---

## 4. 影响用户体验的问题清单（按严重程度排序）

### E1（中）文件/目录链接的**原生右键菜单**真机验收 → **已确认通过（2026-12-06 用户手动验证）**

- 原风险点：新功能 `#19` 在 2026-12-05 改成 IDE 原生菜单后，真机验收任务 T15g 一直挂着未做（原生菜单不在 DOM 里，e2e/CDP 覆盖不到），而该功能此前踩过 4 个用户可见缺陷（裸文件名不出菜单、路径斜杠混搭、复制路径后菜单不关、中键把 `pi-path:` 交给系统浏览器）。
- **处理结果：用户 2026-12-06 手动在真 IDE 验证通过**（菜单外观、置灰项、三个动作）。已留痕：`specs/20261204-221808-link-context-menu/tasks.md` 的 T15g 改为 `[x]` 并注明「用户手动确认通过」，`MANUAL_TEST.md` 新增对应条目。
- 本轮不再构成放行条件。

### E2（中）提示词面板：命令名校验失败时没有任何提示 → **已修**

- 原缺陷：`web/src/components/manage/PromptsPanel.tsx:226` 算出 `draftNameError`（`empty` / `tooLong` / `illegal` 三种），但全文件里 `draftNameError` **只出现在计算与参与 `canCreate` 两处**，**没有任何一处把它渲染出来**；也没有对应的 i18n 键。用户输入 `Review`（大写）或带空格的名称，「创建」按钮变灰但界面零反馈。
- **修复内容（本分支）**：
  - 新增导出的 `PromptNameHint` 组件，在名字字段下方渲染原因（`data-testid="prompts-name-error"`，并带 `id` 供 `aria-describedby` 引用）；输入框同步带 `aria-invalid` / `aria-describedby`。
  - 补 3 条文案（en + zh 各 3 键）：`prompts.nameError.empty` / `.tooLong` / `.illegal`；用字面量映射表 `NAME_ERROR_KEYS` 保证 key 仍受类型检查。
  - 顺带修掉一个相邻的静默失败：原来名字为空时 `draftNameError` 被算成 `null`，按钮灰掉却不给理由；现在只要正文有内容、名字为空，就会提示「还没给命令起名字」。
  - 新增样式 `.prompt-name-error`（`web/src/styles.css`）。
- **测试（先红后绿）**：单测 `PromptsPanel.test.tsx` 新增 4 例（非法 / 空 / 过长 / 无错误不渲染）——先 RED（`PromptNameHint` 未导出 → 4 failed）再实现转 GREEN（13 passed）；e2e `manage.spec.ts` 新增 1 例「命令名被拒时给出原因」（1 passed）。
- 新增用户可见变化碎片 `changelog.d/20261206-180000-prompts-name-hint.fixed.md`（两行中英）。

### E3（低-中）状态面板「MCP」分区在 pi 默认曝光模式下大概率一直不出现 → **用户决定本版不处理，后续单独优化**

- 面板只统计 `mcp__<server>__<tool>` 的**直接调用**（`web/src/components/StatusPanel.tsx:446-447` 注释 + `web/src/store/types.ts:972-985`）；pi 默认 `"exposure": "codemode"` 时，模型是通过 codemode 脚本调用 MCP 工具，transcript 里记的是 `codemode` 调用——**该分区看不到该服务器**。
- 已核对本机 pi 1.7.0 的实际实现：`%APPDATA%\npm\node_modules\@earendil-works\pi-coding-agent\dist\extensions\mcp\index.js` 头注明确写「By default (`"exposure": "codemode"`) the tools are only callable from codemode scripts」。
- 无 MCP 调用时整个分区直接隐藏（`mcpServers.length > 0` 才渲染），所以用户看到的是「面板里没有 MCP」——容易误判成「插件没接上 MCP」。spec D-7 已把它记为「已知口径边界、用户拍板只算直接调用」，**不是 bug**；但 0.5.11 新增了技能 / MCP 两个分区，面板首屏观感会受影响。
- 建议：要么在分区为空时给一行说明文案，要么在 hover 提示里点明口径。属于可选打磨。

### E4（低）发版文档滞后于实际内容 → **已更新**

- 原状态：`specs/0.5.11-run-report.md` 记录的门禁是**旧基线**（`b0a6dbf`、12 个碎片、vitest 576 / e2e 491），而 `release/0.5.11` 已领先该基线 **102 个提交**，碎片涨到 41 个、vitest 870 / e2e 580。
- **修复内容（本分支）**：run report 末尾新增「发布前体检（2026-12-06，基线 `f75b494`）」一节（门禁表 + 已处理项 + 已知边界），发版段的碎片数从 12 改成 41；`MANUAL_TEST.md` 新增「0.5.11 链接右键菜单与提示词面板」小节（右键菜单项按用户验证结果打勾，提示词两项留待真机目视）。

---

## 5. 已确认**没有**问题的部分（避免误伤）

- 无崩溃 / 构建不过：`gradlew build` 与 `buildPlugin` 均 SUCCESSFUL，产出 5.54 MB 安装包。
- 跨 IDE 兼容：5 个目标 IDE 全 Compatible，无 blocking 级问题。
- 双端契约同步：web 侧 `BridgeMethod`（89 个）与 Kotlin `dispatch`（94 个）逐一对齐，**web 侧无任何 Kotlin 未实现的调用**（Kotlin 多出的 5 个是前端不主动调用的 `files.takeDrop` / `ide.copyImage` / `ide.saveImage` / `title.generate` / `ui.reload`）。
- 数据安全：提示词保存先备份 `.md.bak`、校验 front-matter 闭合、删除有确认框（`prompts.deleteConfirm`）；技能名 / 提示词名都过白名单正则 `^[a-z0-9](-?[a-z0-9]){0,63}$`，无路径穿越面。
- 凭据零托管：诊断页只读 key 名与就绪状态，不读值。
- 未引入调试残留：`git diff main..release/0.5.11 -- web/src` 中新增的 `console.log/console.debug` 为 0。

---

## 6. 放行清单（体检项已全部处理，剩下的是发版当天的动作）

已在本分支完成：

1. ✅ 4 个非法碎片名已 `git mv` 改名（内容不动）。
2. ✅ 提示词面板命令名校验提示已补（组件 + 中英文案 + 样式 + 单测 + e2e + 碎片）。
3. ✅ 右键菜单真机验收已由用户手动确认并留痕（T15g + MANUAL_TEST）。
4. ✅ run report / MANUAL_TEST 已同步本轮门禁数据。

发版当天（尚未执行，需你点头）：

5. 把本分支合回 `release/0.5.11`（或直接在本分支上发布）。
6. `./gradlew collectChangelog -PreleaseDate=<发布日>` → 确认 `CHANGELOG.md` 顶部出现 `## 0.5.11` 段、中英各 41 条。
7. `./gradlew build` + `./gradlew verifyPlugin` + `npm test` + `npx playwright test` 复跑一次（本轮改动只碰前端与文档，Kotlin 未动，理论上仍全绿；复跑只为留痕）。
8. `PI_MARKETPLACE_TOKEN=… ./gradlew publishPlugin` → 合回 main → 打 `v0.5.11` → 出 Release。

---

## 7. 本次体检做了什么 / 没做什么

**做了**：在独立 worktree 内跑齐 build / verifyPlugin / buildPlugin / typecheck / vitest / playwright / collectChangelog(dry-run)，读代码核对桥接契约、路径处理、提示词 CRUD 安全边界、真机验收记录，核对 Marketplace 已发布版本与 git 分支/tag 形态。

**没做**（按约定或客观限制）：未修改任何已跟踪产品代码；未提交、未推送、未建 PR/MR、未合并任何分支；未发布到 Marketplace；未做真机（真实 IDE）验收——本机无桌面操控条件，原生右键菜单等 IDE 原生 UI 的目视验收仍待人工完成。

**改动位置**：全部在 worktree `D:\code\github\pi-agent-idea\.worktrees\audit-0.5.11`，分支 **`fix/0.5.11-release-blockers`**（基于 `release/0.5.11` 的 `f75b494`）。**未提交、未推送、未建 PR/MR、未合并到任何分支、未发布。**

本分支的改动清单（13 个文件，+142/−8）：

| 文件 | 改动 |
|---|---|
| `changelog.d/20261204-221808-link-context-menu.fixed2.md` → `...-bare-name.fixed.md` | 改名（内容不动） |
| `changelog.d/20261204-221808-link-context-menu.fixed3.md` → `...-slash-mix.fixed.md` | 改名（内容不动） |
| `changelog.d/20261204-221808-link-context-menu.fixed4.md` → `...-middle-click.fixed.md` | 改名（内容不动） |
| `changelog.d/20261205-215536-plus-menu-submenus.feature.md` → `...-submenus.added.md` | 改名（类型 `feature` → `added`，内容不动） |
| `changelog.d/20261206-180000-prompts-name-hint.fixed.md` | **新增**：提示词校验提示的用户可见变化碎片（两行中英） |
| `web/src/components/manage/PromptsPanel.tsx` | 新增 `PromptNameHint` 组件与 `NAME_ERROR_KEYS`；空名字的静默失败一并修掉；输入框补 `aria-invalid` / `aria-describedby` |
| `web/src/components/manage/PromptsPanel.test.tsx` | 新增 4 例单测 |
| `web/e2e/manage.spec.ts` | 新增 1 例 e2e |
| `web/src/i18n/locales/en.ts` / `zh.ts` | 各加 3 个文案键 |
| `web/src/styles.css` | 新增 `.prompt-name-error` |
| `specs/20261204-221808-link-context-menu/tasks.md` | T15g 改为已做（用户手动确认通过） |
| `specs/0.5.11-run-report.md` | 新增「发布前体检」一节；发版段碎片数 12 → 41 |
| `MANUAL_TEST.md` | 新增「0.5.11 链接右键菜单与提示词面板」小节 |

主目录 `d:\code\github\pi-agent-idea` **未动**：仍在 `release/0.5.11`，只有体检前就存在的 3 个未跟踪脚本。

---

## 8. CI 观察（PR #21，run `47648449424`，2026-12-06）

发版执行（按用户 2026-12-06 拍板）：修复分支 3 笔提交 → 合回 `release/0.5.11`（merge `def3707`）→ `collectChangelog -PreleaseDate=2026-12-06` 定稿（`bff08c9`，zh 41 + en 41）→ 推送 → **PR #21**（`release/0.5.11 → main`）。

第一轮 CI **build (ubuntu) 红**：`Issue13SkillsSourcePathTest` 4 条用例在 Linux FAILED——它们硬编码 `C:/Users/me`、依赖 Windows 的 `File` 语义，生产函数 `settingsPathFor`（纯字符串逻辑）本身无缺陷。这是该测试 12-03 合入后首次在 Linux CI 跑（release 分支此前不触发 CI）。修复：4 条改为基于 tempDir 的平台中立写法（`067c76c`），本地复跑全绿后推送。

第二轮 CI **全绿**（run `47648449424`，conclusion=success）：

| check | 结果 |
|---|---|
| build (ubuntu-latest) | pass 5m49s |
| build (macos-latest) | pass 6m8s |
| build (windows-latest) | pass 6m4s |
| web（vitest + playwright） | pass 29m27s |
| changelog（41 碎片规则校验） | pass 4s |

PR #21 当时 `state=OPEN`、`mergeable=MERGEABLE`、`mergeStateStatus=CLEAN`——CI 全绿。**用户随后授权「继续走完后续流程」，合并与发布见下方第 9 节。**
---

## 9. 发布执行（2026-12-06，用户授权「继续走完后续流程」）

- 修复分支 3 笔提交（碎片改名 / 提示词校验 / 文档留痕）合回 `release/0.5.11`（merge `def3707`）→ `collectChangelog -PreleaseDate=2026-12-06` 定稿（`bff08c9`：zh 41 + en 41，碎片已消费）→ 推送 → **PR #21**（`release/0.5.11 → main`）
- CI 两轮：首轮 ubuntu build 红（`Issue13SkillsSourcePathTest` 硬编码 Windows 路径、12-03 合入后首次在 Linux CI 跑；生产函数 `settingsPathFor` 无缺陷）→ 平台中立修复（`067c76c`）→ 二轮全绿（run `47648449424`，conclusion=success：build ×3 / web 29m1s / changelog）
- **PR #21 已合 main**：merge commit `07a5f28`（2026-12-06T21:30:47Z）
- **tag `v0.5.11`**（指向 `07a5f28`）已推送；GitHub Release「Pi Agent 0.5.11」已发布（notes 从 CHANGELOG 的 `## 0.5.11` 段切，中英各 41 条，标 Latest）
- **修复 main push workflow 失败**：合入触发的 run `47704354543` 中 build (windows) 只红一条——`PiCliRunnerTest > crlf` 的 PowerShell 冷启动在挤满的 runner 上超 20s（CI 测试报告取证：不是产品缺陷，同树两轮 PR 都过）。修复（PR #22 合入 `ef5197d`）：超时 20s → 60s 给冷启动留余量，注释留 CI 取证；重跑 run `47709635019` 五 check 全 pass，main push run `47713042058` 终态 **success**（build ×3 / web / changelog 全绿）。
- **publishPlugin**：首轮发布进程被运行时中断、未落地（Marketplace 仍停在 0.5.10，已核实）→ 重跑 **BUILD SUCCESSFUL**（`publish exit=0`），0.5.11 已提交上架审核。
- **上架状态**：Marketplace 插件 `dev.pi.agent`(35758) 的 updates 接口仍只到 0.5.10（2026-12-07 06:15 核实）——插件已提交发布，等待 Marketplace 审核通过后才会出现在商店（AGENTS.md 发版第 4 条的「等 Marketplace 审核通过」）。审核通过后商店 What's New 即从 CHANGELOG 的 `## 0.5.11` 段切出。

