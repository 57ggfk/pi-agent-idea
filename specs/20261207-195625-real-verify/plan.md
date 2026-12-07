# Plan: 前端改动真机验收

## 步骤

1. 从整合 worktree 构建插件并安装进 WebStorm 2026.2.1。
2. 用空项目 untitled 打开 IDE，通过 CDP 端口驱动 JCEF webview。
3. 逐项验收（第 1→4 项），每项用 `scripts/capture-ide-window.ps1` 抓 IDE 窗口截图。
4. 第 4 项额外产出机器可读断言结果（CDP 派发真实键盘事件并读取 DOM 状态）。
5. 写验收报告与 spec 三件套到整合 worktree。
6. 清理临时文件，核对主目录未被改动。

## 取证方式

- **观感类**（第 1、2、3 项）：IDE 窗口截图 + DOM 几何读数（getBoundingClientRect）。
- **交互类**（第 4 项）：CDP `Input.dispatchKeyEvent` 派发真实方向键/回车/Esc，再读 `document.activeElement`、子菜单挂载状态与高亮项 —— 不靠 dispatchEvent 合成事件。

## 风险与对策

- **端口占用**：多个 worktree 的 vite 会抢 5173/5199，`reuseExistingServer` 会让测试跑到别的分支的旧代码。真机验收不走 vite，直接用 IDE 内的 JCEF，无此风险。
- **CDP 未开**：若 9223 未监听，需带调试端口重启 IDE 才能驱动。
- **模拟与真实不一致**：被测代码里若有「用 addStyleTag 模拟另一条改动」的测试假设，必须在真实合并结果上重验，以真实为准。