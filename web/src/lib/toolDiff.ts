/**
 * write / edit 工具卡的 diff 预览数据（A 档）。
 *
 * 形状真源是 pi 自己的工具 schema：edit 是
 * `{path, edits:[{oldText,newText}]}`（dist/core/tools/edit.d.ts:5-11）、
 * write 是 `{path,content}`（write.d.ts:4-7），见
 * specs/20261128-092912-status-panel/plan.md:186。Claude 风格的
 * `old_string` / `new_string` 是兼容形状，仍要认（旧会话与旧 mock 都是它）。
 *
 * 纯函数、不碰 React：折叠状态在 ToolCard 里按工具卡 id 记（模块级 map，
 * 理由同 Markdown 的 wrapStates —— message_end 会整条替换 assistant item，
 * 组件重挂载后 state 归零）。
 */

export interface DiffLine {
  sign: "-" | "+";
  text: string;
}

export interface ToolDiff {
  lines: DiffLine[];
  added: number;
  removed: number;
}

/** 统一换行、去掉结尾那一个换行（marked/pi 都会补），避免多出空行。 */
function splitLines(value: unknown): string[] | null {
  if (typeof value !== "string") return null;
  return value.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** edit 的每一对 old/new —— 权威 `edits` 优先，兼容 `old_string`/`new_string`。 */
function editPairs(args: Record<string, unknown>): Array<{ oldText: unknown; newText: unknown }> {
  if (Array.isArray(args["edits"])) {
    return args["edits"]
      .map(asRecord)
      .filter((e): e is Record<string, unknown> => e !== null)
      .map((e) => ({ oldText: e["oldText"], newText: e["newText"] }));
  }
  return [{ oldText: args["old_string"], newText: args["new_string"] }];
}

/**
 * 这个工具调用该不该出 diff；出的话摊成「先删后加」的行。
 * 认不出来（参数不是 JSON、没有可摊的字段、别的工具）一律 null ——
 * 卡片退回普通形态，而不是崩掉或显示空框。
 */
export function toolDiffFor(toolName: string, argsJson: string): ToolDiff | null {
  let args: Record<string, unknown> | null;
  try {
    args = asRecord(JSON.parse(argsJson || "{}"));
  } catch {
    return null;
  }
  if (!args) return null;

  const name = toolName.toLowerCase();
  const lines: DiffLine[] = [];

  if (name === "edit") {
    for (const pair of editPairs(args)) {
      const oldLines = splitLines(pair.oldText);
      const newLines = splitLines(pair.newText);
      if (oldLines === null && newLines === null) continue;
      for (const text of oldLines ?? []) lines.push({ sign: "-", text });
      for (const text of newLines ?? []) lines.push({ sign: "+", text });
    }
  } else if (name === "write") {
    const newLines = splitLines(args["content"] ?? args["text"]);
    if (newLines !== null) {
      for (const text of newLines) lines.push({ sign: "+", text });
    }
  } else {
    return null;
  }

  if (lines.length === 0) return null;
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.sign === "+") added += 1;
    else removed += 1;
  }
  return { lines, added, removed };
}

/**
 * 默认折叠与否：edit / write 都默认折叠，
 * 避免一次写文件就把整段 diff 铺开会话。
 */
export function defaultDiffFolded(toolName: string): boolean {
  return toolName.toLowerCase() === "edit" || toolName.toLowerCase() === "write";
}

/** 成功时输出块只是「Successfully wrote to …」这类零信息文案，不渲染。 */
const OUTPUTLESS_TOOLS = new Set(["write", "edit"]);

/**
 * 这个工具调用该不该渲染输出块。
 *
 * write / edit 成功时那一句成功文案信息量为零（diff 已经说清改了什么），
 * 不渲染；失败时输出是唯一的错误原因，必须留下。按 isError 分流而不是按
 * 文案匹配 —— 文案会随 pi 版本与语言漂移，匹配是脆的。
 */
export function shouldShowOutput(toolName: string, isError: boolean): boolean {
  if (isError) return true;
  return !OUTPUTLESS_TOOLS.has(toolName.toLowerCase());
}
