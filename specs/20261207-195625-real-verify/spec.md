# Spec: 前端改动真机验收（Real-machine verification）

- 日期: 2026-12-07
- 范围: 对已整合到 `feat/ui-batch-integration` 的五条前端改动做真机（WebStorm + JCEF）验收
- 验收分支: `feat/ui-batch-integration`（基点 origin/main ef5197d，改动在工作区未提交）

## 背景

这批前端改动原本是五条并行任务，各自一个 worktree。整合到单一分支后必须确认：
1. 单独绿不等于合并后仍成立（真实反例已出现：聊天区留白把 `--content-max` 提到 1040px 后，±计数任务里依赖 780px 旧列宽的长路径省略断言失效）。
2. 自动化测试量的是 DOM 几何，用户看到的是 IDE 窗口里的观感，二者不能互相替代。
3. 有两条改动共享 `--content-max` 这个四列变量，必须在真机确认副作用范围。

## 验收对象

| # | 改动 | 来源分支 |
|---|---|---|
| 1 | 工具调用框紧凑化 | feat/tool-call-box-compact |
| 2 | write/edit 去掉时长、±计数移到最右 | feat/edit-diff-count-position |
| 3 | 聊天区左右留白收窄 | feat/chat-area-narrower |
| 4 | agent 同轮消息不再重复显示 PI 主体 | feat/agent-message-merge |
| 5 | 加号菜单子菜单右箭头与键盘往返 | feat/plus-menu-submenu-ux |

（插件懒加载 feat/plugin-lazy-load 不碰前端样式，不在本次验收范围。）

## 真机环境

- IDE: WebStorm 2026.2.1（`C:\Users\Administrator\AppData\Local\Programs\WebStorm`），独占占用。
- 项目: 空项目 `C:\Users\Administrator\IdeaProjects\untitled`。
- 驱动: JCEF 内 webview 通过 IDE 的 CDP 调试端口 9223 驱动，脚本参考 `scripts/realmachine-plus-menu.mjs` 与 `scripts/capture-ide-window.ps1`（IDE 窗口截图）。
- 插件从整合 worktree 构建并安装，不动主目录。

## 验收项与判据

### 第 1 项 工具卡头部
- 卡片外距 6px、头部内边距 5px、gap 6px、图标 20px、输出区内边距 7px 且最大高度 200px。
- write/edit 头部右侧不渲染耗时；± 计数为头部最右可见元素，右间距 10px。
- 判据：计数在最右、右间距 10px、无空洞不显挤、头部高度正常。

### 第 2 项 聊天区留白
- 共享内容列上限 780px → 1040px。
- 判据：宽窗正文变宽且行长观感可接受；窄窗（360/720）不横向溢出；**会话队列列是否被连带放宽**。

### 第 3 项 agent 消息合并
- 同一轮连续的 assistant 消息只在段首渲染 PI 主体；遇 user / system 断开。
- 判据：主体只出现一次；**并明确回答当前实现是否达到用户所说的「把消息都合并到一起展示」**。

### 第 4 项 加号菜单子菜单
- 仅 skill-submenu / command-submenu 两项渲染右箭头；普通项不渲染。
- 回车或 ArrowRight 展开子菜单并把焦点移入；ArrowLeft 或 Esc 退出、焦点回上级原项，再按一次 Esc 才关顶层。

## 产出

- 每项一张真 IDE 窗口截图：`web/test-results/real-verify/`。
- 第 4 项的机器可读结果：`web/test-results/real-verify/item4-results.json`。
- 验收报告：本目录 `verification-report.md`。
- 结论分三类标注：符合预期 / 符合预期但有副作用要提醒用户 / 不符合预期需要改。

## 约束

- 不修改被验收的五条改动的实现代码；发现问题只记录并回报。
- 不 push、不建 PR、不合 main、不发布、不动主目录。
- 临时文件放系统临时目录并事后清理。