import type { ChatItem } from "../store/types";

/**
 * 022 同轮次消息合并：同一用户请求引发的、连续 assistant 消息只显示一次
 * PI 主体（header）。返回与 items 等长的布尔数组，第 i 项为 true 当且仅当
 * items[i] 是 assistant 且它前面不是 assistant（即「连续 assistant 段的
 * 首条」）。
 *
 * 判定规则（spec）：出现 user 消息或 system 消息即断开——user 开新一轮次，
 * system 是轮次边界（retry banner / compaction 提示不合并进组，其后的
 * assistant 重新显示主体）。与 fork 的 roundEnd 语义一致：system 不结束
 * 一轮，但合并只看相邻 assistant 的连续性。
 */
export function assistantGroupStarts(items: ChatItem[]): boolean[] {
  const out: boolean[] = [];
  let prevAssistant = false;
  for (const item of items) {
    const isAssistant = item.role === "assistant";
    out.push(isAssistant && !prevAssistant);
    prevAssistant = isAssistant;
  }
  return out;
}
