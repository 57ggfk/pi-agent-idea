import { describe, expect, it } from "vitest";
import { defaultDiffFolded, shouldShowOutput, toolDiffFor } from "./toolDiff";

/**
 * write / edit 工具卡的 diff 预览（A 档）。
 *
 * 真源形状出处：pi dist/core/tools/edit.d.ts:5-11（edit 是
 * `{path, edits:[{oldText,newText}]}`）、write.d.ts:4-7（`{path,content}`），
 * 见 specs/20261128-092912-status-panel/plan.md:186。旧 mock 的
 * `old_string/new_string` 是 Claude 风格兼容形状，必须继续认。
 */
describe("toolDiffFor（edit：权威 edits[] 形状）", () => {
  it("把 edits 的每一对摊成「先删后加」的行", () => {
    const args = JSON.stringify({
      path: "src/lib/util.ts",
      edits: [{ oldText: "alpha", newText: "beta" }],
    });

    const diff = toolDiffFor("edit", args);

    expect(diff).toEqual({
      lines: [
        { sign: "-", text: "alpha" },
        { sign: "+", text: "beta" },
      ],
      added: 1,
      removed: 1,
    });
  });

  it("多对 edits 按数组顺序全部摊开", () => {
    const args = JSON.stringify({
      path: "src/lib/util.ts",
      edits: [
        { oldText: "alpha", newText: "beta" },
        { oldText: "gamma", newText: "delta" },
      ],
    });

    const diff = toolDiffFor("edit", args);

    expect(diff?.lines.map((l) => l.sign + l.text)).toEqual([
      "-alpha",
      "+beta",
      "-gamma",
      "+delta",
    ]);
    expect(diff?.added).toBe(2);
    expect(diff?.removed).toBe(2);
  });

  it("edits 为空数组时没有可预览的内容", () => {
    expect(toolDiffFor("edit", JSON.stringify({ path: "a.ts", edits: [] }))).toBeNull();
  });

  it("edits 里缺 oldText / newText 的那一对只摊已有的一侧", () => {
    const args = JSON.stringify({
      path: "a.ts",
      edits: [{ oldText: "gone" }, { newText: "fresh" }],
    });

    const diff = toolDiffFor("edit", args);

    expect(diff?.lines).toEqual([
      { sign: "-", text: "gone" },
      { sign: "+", text: "fresh" },
    ]);
    expect(diff?.removed).toBe(1);
    expect(diff?.added).toBe(1);
  });
});

describe("toolDiffFor（edit：Claude 兼容形状）", () => {
  it("仍然认 old_string / new_string", () => {
    const args = JSON.stringify({
      path: "src/main.tsx",
      old_string: "createRoot(el).render(\n  <App />\n);",
      new_string: "createRoot(el).render(\n  <StrictMode><App /></StrictMode>,\n);",
    });

    const diff = toolDiffFor("edit", args);

    expect(diff?.removed).toBe(3);
    expect(diff?.added).toBe(3);
    expect(diff?.lines[0]).toEqual({ sign: "-", text: "createRoot(el).render(" });
  });

  it("只有 old_string 时只摊删除行", () => {
    const diff = toolDiffFor("edit", JSON.stringify({ path: "a.ts", old_string: "x\ny" }));

    expect(diff?.lines).toEqual([
      { sign: "-", text: "x" },
      { sign: "-", text: "y" },
    ]);
    expect(diff?.added).toBe(0);
  });
});

describe("toolDiffFor（write）", () => {
  it("把 content 整份摊成新增行", () => {
    const diff = toolDiffFor("write", JSON.stringify({ path: "a.ts", content: "one\ntwo\n" }));

    expect(diff?.lines).toEqual([
      { sign: "+", text: "one" },
      { sign: "+", text: "two" },
    ]);
    expect(diff?.added).toBe(2);
    expect(diff?.removed).toBe(0);
  });

  it("认 text 作为 content 的别名", () => {
    expect(toolDiffFor("write", JSON.stringify({ path: "a.ts", text: "hi" }))?.lines).toEqual([
      { sign: "+", text: "hi" },
    ]);
  });

  it("CRLF 与结尾换行不产生多余空行", () => {
    const diff = toolDiffFor("write", JSON.stringify({ path: "a.ts", content: "a\r\nb\r\n" }));

    expect(diff?.lines).toEqual([
      { sign: "+", text: "a" },
      { sign: "+", text: "b" },
    ]);
  });
});

describe("toolDiffFor（不该出 diff 的调用）", () => {
  it("参数不是 JSON 时返回 null", () => {
    expect(toolDiffFor("edit", "{not json")).toBeNull();
  });

  it("空参数串返回 null", () => {
    expect(toolDiffFor("write", "")).toBeNull();
  });

  it("bash 这类工具永远返回 null", () => {
    expect(toolDiffFor("bash", JSON.stringify({ command: "ls" }))).toBeNull();
  });

  it("edit 没有任何可摊的字段时返回 null", () => {
    expect(toolDiffFor("edit", JSON.stringify({ path: "a.ts" }))).toBeNull();
  });
});

describe("defaultDiffFolded", () => {
  it("edit 默认折叠——小改动不该把会话挤开", () => {
    expect(defaultDiffFolded("edit")).toBe(true);
  });

  it("write 默认折叠——避免一次写文件就把 diff 铺开", () => {
    expect(defaultDiffFolded("write")).toBe(true);
  });

  it("其它工具没有 diff，谈不上折叠", () => {
    expect(defaultDiffFolded("bash")).toBe(false);
  });
});

/**
 * write / edit 的输出块：成功时那一句「Successfully wrote to …」信息量为零
 * （diff 已经说清改了什么），失败时输出是唯一的错误原因，必须留下。
 * 按 isError 分流，不按文案匹配 —— 文案会随 pi 版本与语言漂移。
 */
describe("shouldShowOutput（write/edit 成功不渲染输出）", () => {
  it("write 成功不渲染", () => {
    expect(shouldShowOutput("write", false)).toBe(false);
  });

  it("edit 成功不渲染", () => {
    expect(shouldShowOutput("edit", false)).toBe(false);
  });

  it("write 失败照旧渲染——错误原因只能从这里看", () => {
    expect(shouldShowOutput("write", true)).toBe(true);
  });

  it("edit 失败照旧渲染", () => {
    expect(shouldShowOutput("edit", true)).toBe(true);
  });

  it("bash 成功照旧渲染（不受本轮改动影响）", () => {
    expect(shouldShowOutput("bash", false)).toBe(true);
  });

  it("read 成功照旧渲染", () => {
    expect(shouldShowOutput("read", false)).toBe(true);
  });

  it("工具名大小写不敏感", () => {
    expect(shouldShowOutput("WRITE", false)).toBe(false);
  });
});
