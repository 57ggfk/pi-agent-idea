import { useMemo, useState } from "react";
import type { ContentBlock } from "../store/types";
import { usePiStore } from "../store/store";
import { useT } from "../i18n/useT";
import Icon from "./Icon";
import { defaultDiffFolded, shouldShowOutput, toolDiffFor, type ToolDiff } from "../lib/toolDiff";
import { markLocalLayoutChange } from "../lib/localLayout";
import { piPathHref } from "../lib/linkPaths";

function argSummary(argsJson: string, toolName: string): string {
  try {
    const args = JSON.parse(argsJson || "{}") as Record<string, unknown>;
    if (typeof args["command"] === "string") return args["command"];
    if (typeof args["file_path"] === "string") return args["file_path"];
    if (typeof args["path"] === "string") return args["path"];
    const first = Object.values(args)[0];
    if (typeof first === "string") return first;
    return toolName;
  } catch {
    return argsJson.slice(0, 120);
  }
}

/** The file a tool call operates on (path / file_path / file), if any. */
function filePathOf(argsJson: string): string | null {
  try {
    const args = JSON.parse(argsJson || "{}") as Record<string, unknown>;
    for (const key of ["path", "file_path", "file"]) {
      const value = args[key];
      if (typeof value === "string" && value.trim()) return value;
    }
    return null;
  } catch {
    return null;
  }
}

const MAX_DIFF_LINES = 500;

/**
 * 折叠状态与「显示全部」：模块级，键取工具卡 id（toolCallId）。
 *
 * **不能**放进组件 state：pi 的 message_end 会用权威消息整条替换 assistant
 * item（新的 item id → React 重挂载 → state 归零），流式结束的那一刻用户
 * 刚做的折叠/展开就丢了。理由与 Markdown 的 wrapStates 完全同构。
 */
const expandOverrides = new Map<string, boolean>();
const showAllCards = new Set<string>();
const EXPAND_STATE_MAX = 200;

/** 没有 id 的旧会话/回放卡片：用工具名 + 参数长度兜底，至少不互相串。 */
function diffKey(id: string, toolName: string, argsJson: string): string {
  return id || toolName + ":" + argsJson.length;
}

function readExpanded(key: string, fallback: boolean): boolean {
  const override = expandOverrides.get(key);
  return override === undefined ? fallback : override;
}

function writeExpanded(key: string, expanded: boolean) {
  if (!expandOverrides.has(key) && expandOverrides.size >= EXPAND_STATE_MAX) {
    const oldest = expandOverrides.keys().next();
    if (!oldest.done) expandOverrides.delete(oldest.value);
  }
  expandOverrides.set(key, expanded);
}

/**
 * edit / write 的 diff 行（B 档）：折叠状态由卡片头统一控制，这里只负责画。
 * **不再自己套一层滚动**——页面滚一层就够。
 */
function DiffLines({ stateKey, diff, expanded }: { stateKey: string; diff: ToolDiff; expanded: boolean }) {
  const [showAll, setShowAll] = useState(() => showAllCards.has(stateKey));
  const { t } = useT();
  if (!expanded) return null;
  const collapsed = !showAll && diff.lines.length > MAX_DIFF_LINES;
  const visible = collapsed ? diff.lines.slice(0, MAX_DIFF_LINES) : diff.lines;
  return (
    <div className="tool-diff-lines">
      {visible.map((l, i) => (
        <div key={i} className={"diff-line " + (l.sign === "-" ? "diff-del" : "diff-add")}>
          {l.sign} {l.text}
        </div>
      ))}
      {collapsed ? (
        <button
          className="btn diff-show-all"
          onClick={() => {
            setShowAll(true);
            showAllCards.add(stateKey);
          }}
        >
          {t("tool.showAll", { count: diff.lines.length })}
        </button>
      ) : null}
    </div>
  );
}

export default function ToolCard({
  block,
  forceOpen,
}: {
  block: Extract<ContentBlock, { kind: "toolcall" }>;
  /** Session search points at this card's output: expand it (spec 006 T011). */
  forceOpen?: boolean;
}) {
  // 折叠是整张卡片的统一状态：diff 与输出块一起展开/收起（B 档）。
  const [expandedOverride, setExpandedOverride] = useState<boolean | undefined>(undefined);
  const { t } = useT();
  const running = !block.done && block.result !== undefined;
  const isError = block.result?.isError ?? false;
  const output = block.result?.output ?? "";
  const duration = block.result?.durationMs;
  // 解析一次就够：argsJson 只在 toolcall_delta 期间增长，流式结束后不再变。
  const diff = useMemo(
    () => toolDiffFor(block.toolName, block.argsJson),
    [block.toolName, block.argsJson],
  );
  // write / edit：头部位移改由 ±计数承担度量展示，时长（0.0s 近零信息量）
  // 不再渲染；其它工具（bash 等）时长照旧。
  const isWriteOrEdit = ["write", "edit"].includes(block.toolName.toLowerCase());
  const filePath = filePathOf(block.argsJson);
  const stateKey = diffKey(block.id, block.toolName, block.argsJson);
  const defaultExpanded = diff ? !defaultDiffFolded(block.toolName) : false;
  const expanded = expandedOverride ?? (forceOpen === true ? true : readExpanded(stateKey, defaultExpanded));

  const hasResult = block.result !== undefined;
  // 有 diff 就能折叠；没有 diff 时沿用旧规则（有输出或已结束才有可看的东西）。
  const canExpand = !!diff || (hasResult && (output.length > 0 || block.done));
  // write / edit 成功时那句成功文案不渲染；失败时输出是唯一的错误原因。
  // 例外：会话内搜索命中这段输出时（forceOpen）必须放行 —— 搜索把卡片展开了却
  // 什么都不给看，等于把命中藏起来（spec 006 T011）。
  const showOutput = hasResult && (shouldShowOutput(block.toolName, isError) || forceOpen === true);
  const longOutput = output.length > 400;
  const shownOutput = longOutput && !expanded ? output.slice(0, 400) + "…" : output;

  const toggle = () => {
    if (!canExpand) return;
    // 本地折叠会让消息列变高/变矮：告诉列表「这次别跳底」，内容往下挤、
    // 卡片原地不动（见 lib/localLayout.ts 与 MessageList 的 ResizeObserver）。
    markLocalLayoutChange();
    const next = !expanded;
    setExpandedOverride(next);
    writeExpanded(stateKey, next);
  };

  return (
    <div
      className={"tool-card " + (isError ? "tool-error" : "")}
      data-testid="tool-card"
      data-expandable={canExpand}
      onClick={(e) => {
        // 只有**空白**区域是开关：按钮（路径 / 对比）、meta 里的时长与 ±计数、diff 正文
        // 都不折叠 —— 那些地方要么有独立动作，要么是用来读和选中的。
        const target = e.target as HTMLElement;
        // 输出框与 diff 正文是**用来读和选中的**：点它们不折叠。输出框里
        // 文字下面的空白也在框内（read 的输出框有固定高度），同样不折叠。
        if (target.closest("button, a, .tool-meta, .tool-diff, .tool-output")) return;
        toggle();
      }}
    >
      <div
        className="tool-card-head"
        aria-expanded={canExpand ? expanded : undefined}
        tabIndex={canExpand ? 0 : undefined}
        onKeyDown={(e) => {
          // 内层按钮（路径 / 对比）自己的 Enter 不该顺带折叠卡片。
          if (e.target !== e.currentTarget) return;
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          toggle();
        }}
      >
        <span className="tool-icon">{toolIcon(block.toolName)}</span>
        <span className="tool-name">{block.toolName}</span>
        {filePath ? (
          // A real <button>: a <span onClick> cannot be reached with the
          // keyboard, and the file path is the one thing in a tool card worth
          // opening. The card head toggles the folded state, hence
          // stopPropagation — the same rule the Diff button follows.
          <a
            className="tool-args tool-file-link"
            data-testid="tool-file-link"
            href={piPathHref(filePath)}
            title={block.argsJson + " · " + t("tool.openInIde")}
            onClick={(e) => {
              e.stopPropagation();
              // `pi-path:` 不可导航：拦掉默认行为，交给 IDE。
              e.preventDefault();
              // 20261204-221808 用户口径：能用 IDE 打开才触发；IDE 拒绝就
              // **不要触发**——不闪 ✗，点击不留任何痕迹（右键菜单仍可用）。
              void usePiStore.getState().openFile(filePath, 1);
            }}
          >
            {argSummary(block.argsJson, block.toolName)}
          </a>
        ) : (
          <span className="tool-args" title={block.argsJson}>
            {argSummary(block.argsJson, block.toolName)}
          </span>
        )}
        <span className="tool-meta">
          {diff && filePath ? (
            <button
              className="btn tool-diff-btn"
              data-testid="tool-diff-btn"
              title={t("tool.diffTitle")}
              onClick={(e) => {
                e.stopPropagation();
                void usePiStore.getState().showFileDiff(filePath);
              }}
            >
              {t("tool.diff")}
            </button>
          ) : null}
          {running ? <span className="spinner" /> : null}
          {isError ? <span className="tool-error-tag">{t("tool.error")}</span> : null}
          {duration != null && !isWriteOrEdit ? (
            <span className="tool-duration">{(duration / 1000).toFixed(1)}s</span>
          ) : null}
          {diff ? (
            // ±计数移到最右侧（meta 末位）：meta 贴右 → 计数即右端可见元素，
            // 与原时长同一锚点、同一间距（头部右内边距提供）。它在 tool-meta 内
            // → 命中 onClick 折叠排除名单：点它不折叠、不开文件（度量区语义，
            // 同原时长）。
            <span className="tool-diff-stat">
              <span className="diff-add">+{diff.added}</span>{" "}
              <span className="diff-del">-{diff.removed}</span>
            </span>
          ) : null}
        </span>
      </div>
      {diff ? (
        // 点 diff 正文不折叠：那是用来读和选中的，选中时误折叠最烦人。
        <div className="tool-diff" data-testid="tool-diff" onClick={(e) => e.stopPropagation()}>
          <DiffLines stateKey={stateKey} diff={diff} expanded={expanded} />
        </div>
      ) : null}
      {expanded && showOutput ? (
        <pre className="tool-output">{shownOutput || t("tool.noOutput")}</pre>
      ) : null}
    </div>
  );
}

function toolIcon(toolName: string) {
  switch (toolName) {
    case "bash":
    case "powershell":
      return <Icon name="terminal" className="ic-sm" />;
    case "read":
      return <Icon name="file" className="ic-sm" />;
    case "edit":
      return <Icon name="pencil" className="ic-sm" />;
    case "write":
      return <Icon name="download" className="ic-sm" />;
    case "grep":
    case "find":
      return <Icon name="search" className="ic-sm" />;
    default:
      return <Icon name="settings" className="ic-sm" />;
  }
}
