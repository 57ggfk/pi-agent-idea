import { useMemo, useState } from "react";
import type { ContentBlock } from "../store/types";
import { usePiStore } from "../store/store";
import { useT } from "../i18n/useT";
import Icon from "./Icon";
import { defaultDiffFolded, toolDiffFor, type ToolDiff } from "../lib/toolDiff";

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
const foldOverrides = new Map<string, boolean>();
const showAllCards = new Set<string>();
const FOLD_STATE_MAX = 200;

/** 没有 id 的旧会话/回放卡片：用工具名 + 参数长度兜底，至少不互相串。 */
function diffKey(id: string, toolName: string, argsJson: string): string {
  return id || toolName + ":" + argsJson.length;
}

function readFolded(key: string, fallback: boolean): boolean {
  const override = foldOverrides.get(key);
  return override === undefined ? fallback : override;
}

function writeFolded(key: string, folded: boolean) {
  if (!foldOverrides.has(key) && foldOverrides.size >= FOLD_STATE_MAX) {
    const oldest = foldOverrides.keys().next();
    if (!oldest.done) foldOverrides.delete(oldest.value);
  }
  foldOverrides.set(key, folded);
}

/**
 * edit / write 的 diff 预览（A 档）：一条折叠条（增删行数 + 折叠开关）加上
 * 按需展开的行。**不再自己套一层滚动**——页面滚一层就够，卡片里再滚一层
 * 正是「怪怪的」的直接来源。
 */
function DiffView({
  diffKey: key,
  diff,
  defaultFolded,
}: {
  diffKey: string;
  diff: ToolDiff;
  defaultFolded: boolean;
}) {
  const [folded, setFolded] = useState(() => readFolded(key, defaultFolded));
  const [showAll, setShowAll] = useState(() => showAllCards.has(key));
  const { t } = useT();
  const collapsed = !showAll && diff.lines.length > MAX_DIFF_LINES;
  const visible = folded ? [] : collapsed ? diff.lines.slice(0, MAX_DIFF_LINES) : diff.lines;

  const toggleFold = () => {
    const next = !folded;
    setFolded(next);
    writeFolded(key, next);
  };

  return (
    <div className="tool-diff" data-testid="tool-diff">
      <div className="tool-diff-bar">
        <span className="tool-diff-stat">
          <span className="diff-add">+{diff.added}</span>{" "}
          <span className="diff-del">-{diff.removed}</span>
        </span>
        <button
          type="button"
          className="btn tool-diff-toggle"
          data-testid="tool-diff-toggle"
          aria-expanded={!folded}
          onClick={toggleFold}
        >
          {folded ? t("tool.diffUnfold") : t("tool.diffFold")}
        </button>
      </div>
      {folded ? null : (
        <div className="tool-diff-lines">
          {visible.map((l, i) => (
            <div
              key={i}
              className={"diff-line " + (l.sign === "-" ? "diff-del" : "diff-add")}
            >
              {l.sign} {l.text}
            </div>
          ))}
          {collapsed ? (
            <button
              className="btn diff-show-all"
              onClick={() => {
                setShowAll(true);
                showAllCards.add(key);
              }}
            >
              {t("tool.showAll", { count: diff.lines.length })}
            </button>
          ) : null}
        </div>
      )}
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
  const [open, setOpen] = useState(false);
  // The IDE refused the path: show it, like the code-block buttons do. A
  // link that opens nothing must not look like a link that worked.
  const [openFailed, setOpenFailed] = useState(false);
  const isOpen = open || forceOpen === true;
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
  const filePath = filePathOf(block.argsJson);

  const longOutput = output.length > 400;
  const shownOutput = longOutput && !isOpen ? output.slice(0, 400) + "…" : output;
  // A finished call with an empty output still has a detail pane worth opening
  // ("(no output)"): otherwise the whole card looks dead. A call that is still
  // running only expands once it has something to show.
  const hasResult = block.result !== undefined;
  const canExpand = hasResult && (output.length > 0 || block.done);

  return (
    <div className={"tool-card " + (isError ? "tool-error" : "")} data-testid="tool-card">
      <div
        className="tool-card-head"
        data-expandable={canExpand}
        aria-expanded={canExpand ? isOpen : undefined}
        onClick={() => canExpand && setOpen((o) => !o)}
      >
        <span className="tool-icon">{toolIcon(block.toolName)}</span>
        <span className="tool-name">{block.toolName}</span>
        {filePath ? (
          // A real <button>: a <span onClick> cannot be reached with the
          // keyboard, and the file path is the one thing in a tool card worth
          // opening. The card head toggles the output pane, hence
          // stopPropagation — the same rule the Diff button follows.
          <button
            type="button"
            className="tool-args tool-file-link"
            data-testid="tool-file-link"
            title={block.argsJson + " · " + t("tool.openInIde")}
            onClick={(e) => {
              e.stopPropagation();
              void usePiStore.getState().openFile(filePath, 1).then((ok) => {
                if (ok) return;
                setOpenFailed(true);
                setTimeout(() => setOpenFailed(false), 1200);
              });
            }}
          >
            {openFailed ? "✗" : argSummary(block.argsJson, block.toolName)}
          </button>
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
          {duration != null ? <span className="tool-duration">{(duration / 1000).toFixed(1)}s</span> : null}
        </span>
      </div>
      {diff ? (
        <DiffView
          diffKey={diffKey(block.id, block.toolName, block.argsJson)}
          diff={diff}
          defaultFolded={defaultDiffFolded(block.toolName)}
        />
      ) : null}
      {isOpen && canExpand ? <pre className="tool-output">{shownOutput || t("tool.noOutput")}</pre> : null}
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
