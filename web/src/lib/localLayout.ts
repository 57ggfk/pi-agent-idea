/**
 * 用户本地折叠引起的高度变化，不该让消息列表跳到底。
 *
 * 消息列表对 `.message-col` 挂了 ResizeObserver：内容一变高，pinned（贴底）
 * 状态就会 `scrollTop = scrollHeight` 跳到底。工具卡展开时列高了几百像素
 * → 视图跳底 → 卡片自己往上跑出视野，鼠标下的内容换位（真机内测反馈：
 * 「展开应该内容往下挤」「read 展开后点下方会折叠」）。
 *
 * 这里是那台置底机器的「本次别跳」标记：工具卡折叠时打一个短时标记，
 * ResizeObserver 看到它就不跳底 —— scrollTop 保持不变，列变高 → 内容自然
 * 往下挤，卡片原地不动。
 */

let pendingAt = 0;

/** 标记「接下来的高度变化来自用户本地折叠」。 */
export function markLocalLayoutChange(): void {
  pendingAt = Date.now();
}

/**
 * 这次高度变化是不是用户本地折叠造成的？
 *
 * 窗口内反复问都算数 —— 一次折叠可能触发多次 resize（输出块渲染、行号槽
 * 同步、late-loading 内容）。窗口过期后标记作废，否则会一直压住置底。
 */
export function consumeLocalLayoutChange(windowMs = 600): boolean {
  if (pendingAt === 0) return false;
  if (Date.now() - pendingAt >= windowMs) {
    pendingAt = 0;
    return false;
  }
  return true;
}

/** 清掉标记（测试用）。 */
export function resetLocalLayoutChange(): void {
  pendingAt = 0;
}
