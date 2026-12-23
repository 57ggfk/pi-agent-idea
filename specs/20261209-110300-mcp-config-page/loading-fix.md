# loading 态修复与慢因诊断（2026-12-10 用户报告缺陷）

## 一、根因诊断

**现象**：MCP tab 一打开先显示空态「尚未配置任何 MCP 服务器。」，等约半分钟才列出真实服务器。

**空态渲染条件**（`McpPanel.tsx`）：
```ts
const servers = result?.raw?.servers ?? [];   // fetch 期间 result=null → servers=[]
{servers.length === 0 && !showForm ? <空态/> : null}
```
fetch 进行中（result 未落）servers 即空数组 → 空态渲染。**无 loading 区分**。

**pi mcp list 耗时实测**（用户真实配置：f1-check=npx 挂死 + jetbrains-mcp=http 正常）：
- 总耗时：**61s / 60s**（两次独立运行一致）
- 挂死证明：pi 无 `mcp list` 快模式（`--help` 只有 `--json`）；runtime.js 每服务器 `getClient()` 串行 await 连接；f1-check 的 npx 挂死把整条命令拖到全局超时（60s），正常服务器 jetbrains-mcp 的结果被一起吞掉——**串行探针 + 挂死阻塞整条命令**，不是缓存问题（每次打开 tab 都重新跑）。

## 二、修复（loading 态）

**改动文件**：
- `web/src/components/manage/McpPanel.tsx`：加 `loading` state，refresh 期间置 true，finally 置 false；空态条件改为 `showsEmptyState(loading, servers.length)`
- `web/src/lib/mcpPanelStates.ts`（新）：纯函数 `showsLoadingState(loading)` / `showsEmptyState(loading, count)`——fetch 期间空态永不渲染
- `web/src/lib/mcpPanelStates.test.ts`（新）：3 用例钉住「loading 时空态不渲染」（用户报告的 bug 场景）
- `web/src/i18n/locales/{en,zh}.ts`：`manage.mcp.loading` 文案（中英）
- `web/src/styles.css`：`.panel-loading` + 旋转 spinner 动画（mcp-spin）

**行为**：fetch 期间显示 spinner +「正在加载服务器…（pi 会连接每个启用的服务器以列出工具）」；确认返回空数组才显示「尚未配置任何 MCP 服务器。」

## 三、真机验证（IDEA 2026.2.3 / CDP 9222 / untitled）

- **首屏**（tab 切换后 600ms）：`loadingVisible=true`、`emptyVisible=false`、`rows=0`——不再闪空态（截图 loading-first-screen.png）
- **最终**（~60s 后）：`loadingGone=true`、`emptyShown=false`、`rows=2`——f1-check（failed）+ jetbrains-mcp（connected · 59 个工具）（截图 loading-final-list.png）

## 四、质量门禁

- vitest：`Test Files 73 passed (73)`、`Tests 985 passed (985)`（含新增 3 用例）
- typecheck：`TC_EXIT=0`
- Kotlin：`./gradlew compileKotlin` `BUILD SUCCESSFUL`、`K_EXIT=0`

## 五、commit

`0d80b80` — `fix(mcp): 打开 tab 首屏不再闪空态——fetch 期间显示 loading 态`，已 push（`ad35235..0d80b80`，PUSH_EXIT=0），分支 `feat/mcp-config-page` 与 origin 同步。

## 六、遗留（未做，留观察）

pi mcp list 慢的根治需 pi 侧支持（快模式/并行探针/单服务器短超时），插件侧只能缓解：
- 列表缓存（上次结果先渲染、后台刷新）——loading 态已消除误导，缓存收益递减，未做；
- 挂死的 f1-check 是用户配置问题（command=npx、args=[] 连不上），建议用户删除或改用真实命令。
