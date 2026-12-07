# 真机验收报告：前端五条改动

- 日期: 2026-12-07
- 环境: WebStorm 2026.2.1 + 空项目 untitled + JCEF webview（CDP 9223）
- 验收对象: `feat/ui-batch-integration`（整合分支，改动在工作区）
- 截图目录: `web/test-results/real-verify/`

## 总结

四项全部在真 IDE 里跑通。**三项符合预期**，**一项（聊天区留白）符合预期但有副作用需要用户拍板**，**一项（agent 消息合并）未完全达到用户「合并到一起展示」的原意，需确认口径**。

---

## 第 1 项 工具卡头部 — 符合预期

截图: `web/test-results/real-verify/01-tool-card-compact.png`

真机确认：
- write 卡片头部右端是「对比 +1 -0」，**耗时（0.0s）已不渲染**，± 计数是最右可见元素。
- `bash git status --short` 这类工具仍保留自己的耗时（1.5s），没有被误伤 —— 只有 write/edit 去时长。
- 卡片整体高度明显下降：外距 6px、头部内边距 5px、gap 6px、图标 20px、输出区 7px 内边距且最大高度 200px。
- 头部右侧没有出现「去掉耗时后留下的空洞」：计数补位后右间距仍是 10px，与头部右内边距一致。

结论：符合预期，无副作用。

---

## 第 2 项 聊天区左右留白 — 符合预期，但有副作用需要拍板

截图: `web/test-results/real-verify/02-chat-area-width.png`

真机确认：
- 宽工具窗下正文列明显变宽，横向空间利用更充分；1040px 的行长在中文界面下可读，未见明显别扭。
- **关键发现（副作用）**：消息列、**会话队列列**、输入框三者的左右边界完全一致（左 26px / 右 583px，宽度均为 557px）。也就是说 `--content-max` 是三者共用的变量，**会话队列列被一起放宽了**，不是只放宽了聊天区。
- 窄面板在 360/720 档没有横向溢出（自动化侧已锁：document.scrollWidth - clientWidth ≤ 0）。

结论：功能本身符合预期；但**改了聊天区就顺带改了会话队列列**，超出了用户「聊天区留白收窄」的原话范围。需要用户拍板：接受这个连带效果，还是改成只给聊天区单独设上限（会话队列列保持原宽）。

---

## 第 3 项 agent 消息合并 — 未完全达到用户原意，需确认口径

截图: `web/test-results/real-verify/03-agent-message-merge.png`

真机确认：
- 同一条用户请求引发的连续消息里，**「π Pi」主体只在开头出现一次**，后面的「文件已写入。」「修改完成。」「这是同一轮的第四条消息。」都不再重复主体 —— 这一点符合预期。
- 用户发新消息后新的一轮重新显示主体 —— 断组行为正确。

### 与用户原话的差距

用户原话是「agent 消息多轮次循环不用每一轮都显示 PI 主体。把消息都合并到一起展示。」

**当前实现只做到了前半句。** 后半句「合并到一起展示」没有真正做到：每条消息仍然是各自独立的 `.item-assistant` 块（`web/src/components/MessageList.tsx` 里按 `items` 逐条渲染 `ItemView`），块与块之间保留原有间距与各自的 `item-body`，视觉上仍是「一条条往下排」，而不是「连成一片」。

**要真正连成一片，需要动的地方**（本次未改动，仅给建议）：
- 渲染层：`web/src/components/MessageList.tsx` 的 `ItemView` 列表渲染处，需要把同一组（`assistantGroupStarts` 判定为一段）的连续 assistant item 包进一个组容器，而不是每条各自成 `.item-assistant`。
- 样式层：`web/src/styles.css` 里 `.item-assistant`（第 331 行附近，`padding: 2px 0`）与 `.item`（第 321 / 2468 行）的块间距；组内相邻条目之间的外距需要归零，让组内消息连贯。
- 需要额外考虑：组内每条消息的操作栏（复制 / Fork / 重新生成）与成本行（`.item-cost`）的归属，以及搜索高亮（`activeHitBlockIndex`）跨组时的行为。

结论：**需要用户确认口径**。若用户要的是「连成一片」，需要追加一轮实现；若用户要的只是「别每条都显示 PI 主体」，当前实现已经达成。

---

## 第 4 项 加号菜单子菜单 — 符合预期

截图: `web/test-results/real-verify/04-plus-menu-arrows.png`、`04b-submenu-open-keyboard.png`、`04c-submenu-closed-focus-back.png`、`04d-submenu-opened-by-enter.png`
机器可读结果: `web/test-results/real-verify/item4-results.json`（19 条断言全部通过）

真机确认（用 CDP `Input.dispatchKeyEvent` 派发真实按键，非合成事件）：
- 加号菜单四项为 attach / file-ref / skill-submenu / command-submenu；**只有 skill-submenu 与 command-submenu 带右箭头**，普通两项没有 —— 不会出现一个按不动的箭头。
- 箭头距行右边缘 12px，位置正确。
- ArrowRight 展开技能子菜单并把焦点移入子菜单搜索框（activeElement = `plus-submenu-search`），子菜单完整落在工具窗内。
- ArrowLeft 退出子菜单：子菜单关闭、加号菜单仍开着、上级「引用 Skill」高亮保留、焦点回到输入框（`composer-input`）。
- Esc 分层正确：**第一次 Esc 只关子菜单**（加号菜单仍开），**第二次 Esc 才关顶层加号菜单**。
- Enter 与 ArrowRight 行为一致，都能展开并移焦。

结论：符合预期。

---

## 待用户拍板

1. **会话队列列被连带放宽** —— `--content-max` 四列共享。接受，还是只给聊天区单独设上限？
2. **agent 消息合并口径** —— 现状是「不重复显示 PI 主体」，消息仍是独立块。是否要追加实现「连成一片」？
3. 插件懒加载（独立分支 feat/plugin-lazy-load）是否与这五条一起提一个 PR。