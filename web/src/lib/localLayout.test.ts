import { beforeEach, describe, expect, it } from "vitest";
import {
  consumeLocalLayoutChange,
  markLocalLayoutChange,
  resetLocalLayoutChange,
} from "./localLayout";

/**
 * 用户本地折叠（工具卡展开/收起）会让消息列变高或变矮。列表的置底机器
 * （MessageList 的 ResizeObserver）看到高度变化就跳到底 → 卡片自己往上跑、
 * 鼠标下的内容换位。本模块给「这次高度变化来自本地折叠」打一个短时标记，
 * 让那台机器这一次别跳底。
 */
describe("localLayout（本地折叠的高度变化标记）", () => {
  beforeEach(() => {
    resetLocalLayoutChange();
  });

  it("没有标记时不算数", () => {
    expect(consumeLocalLayoutChange()).toBe(false);
  });

  it("标记之后算一次", () => {
    markLocalLayoutChange();
    expect(consumeLocalLayoutChange()).toBe(true);
  });

  it("一次折叠可能触发多次 resize，窗口内反复问都算数", () => {
    markLocalLayoutChange();
    expect(consumeLocalLayoutChange()).toBe(true);
    expect(consumeLocalLayoutChange()).toBe(true);
    expect(consumeLocalLayoutChange()).toBe(true);
  });

  it("过期的标记不再算数（否则会一直压住置底）", () => {
    markLocalLayoutChange();
    expect(consumeLocalLayoutChange(0)).toBe(false);
  });

  it("reset 清掉标记", () => {
    markLocalLayoutChange();
    resetLocalLayoutChange();
    expect(consumeLocalLayoutChange()).toBe(false);
  });
});
