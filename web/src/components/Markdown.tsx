import { useEffect, useMemo, useRef, type MouseEvent } from "react";
import { marked } from "marked";
import markedFootnote from "marked-footnote";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { getBridge } from "../bridge";
import { usePiStore } from "../store/store";
import { i18n } from "../i18n";
import { copyText } from "../lib/clipboard";
import { rasterizeElement } from "../lib/copyAsImage";
import { parseDiffHeaderPath } from "../lib/diffPaths";
import { classifyLink, inlineCodePath, piPathHref, stripLineSuffix } from "../lib/linkPaths";

import { parseDelimited, type DelimitedTable } from "../lib/dsvTable";
import { normalizeFootnoteDefs } from "../lib/footnotePreprocess";
import { markedKatexExtended, LATEX_SOURCE_ATTR } from "../lib/katexInline";
import { isLatexFenceLang, renderLatexDisplay } from "../lib/latexFence";
import { renderMermaid, mermaidBuiltInTheme, type MermaidTheme } from "../lib/mermaidRender";
import { sourceEntriesForTokens, type BlockSourceEntry } from "../lib/markdownBlocks";
import { buildReadingPreviewPayload } from "../lib/readingPreview";

marked.setOptions({ gfm: true, breaks: true });
// 038 US2: marked ^15 has no GFM footnote support of its own (measured:
// `[^1]` passes through as literal text). This extension is the sanctioned
// add — one dependency, marked >=7 peer, renders sup refs + a footnotes
// section with in-page anchors.
marked.use(markedFootnote());
// 040 FR-001: LaTeX math ($…$ inline, $$…$$ block — the AI-output standard).
// throwOnError:false renders invalid input as source text instead of throwing
// (US1 degrades gracefully); output still passes DOMPurify below (FR-002).
// markedKatexExtended = upstream marked-katex-extension with TWO changes:
// 040 — the closing `$` may be followed by more trailing characters (`;` `)`
// `、` `」` …); 040（第二次）— a formula may also START right after punctuation
// (`素数定理：$…$`), and every punctuation mark counts as a trailing
// character instead of a hand-written shortlist. Both keep the currency
// guard: a `$` that touches a word character is never math — see
// lib/katexInline.ts.
marked.use(markedKatexExtended({ throwOnError: false }));

const MARKDOWN_SANITIZE_OPTIONS = {
  // 039 FR-002 (explicit whitelist posture): inline SVG renders via
  // DOMPurify's default svg profile; these are forbidden even if
  // a future DOMPurify default ever loosened them. Measured with
  // DOMPurify 3.x: script / on* / foreignObject are already stripped —
  // this pins the guarantee at our call site.
  // <style> 也禁掉：DOMPurify 不清洗 style 的文本内容，里面的
  // @import / url(http…) 是外链向量（039 FR-002 要求移除）。
  // 远程 href 不靠 DOMPurify（实测它放行 http/https），靠
  // registerPurifyHooks 里的 SVG 命名空间剥除。
  FORBID_TAGS: ["script", "foreignObject", "style"],
};

// Links must never navigate the SPA: the IDE (Kotlin) intercepts the click and
// opens the system browser; standalone the browser opens a new tab. The hook
// runs for every sanitize call, so it is registered exactly once at module load.
// Pure-hash links (footnote refs/backrefs, 038) are exempt: they must jump
// inside the page, and a target=_blank on them would pop a second window.
let hooksRegistered = false;
const SVG_NS = "http://www.w3.org/2000/svg";
function registerPurifyHooks() {
  if (hooksRegistered) return;
  hooksRegistered = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    // 039 修订（实测推翻旧结论）：DOMPurify 的默认 profile **不会**剥 SVG 里
    // 的远程 href / xlink:href —— 它的 ALLOWED_URI_REGEXP 放行 http/https
    // （它防 XSS，不防外链）。实测 `<svg><a xlink:href="http://evil.example">`
    // 原样留在 DOM 里，而插件的 linkHandler 会把点击交给系统浏览器 → 模型
    // 输出里的一个恶意 SVG 就能把用户带到任意外站。规格 039 写的「远程 href
    // 净化」此前只在纸面上成立，e2e 那条断言又因为选择器匹配不到命名空间
    // 属性而假绿（见 web/e2e/markdown-svg.spec.ts）。
    // 这里显式剥：SVG 命名空间下只允许纯片段引用（#id）。
    if (node.namespaceURI === SVG_NS) {
      for (const attr of ["href", "xlink:href"]) {
        const value = node.getAttribute(attr);
        if (value && !value.startsWith("#")) node.removeAttribute(attr);
      }
      return;
    }
    if (node.tagName === "A") {
      const href = node.getAttribute("href") ?? "";
      if (!href.startsWith("#")) {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
      }
    }
  });
}

// Backticked tokens go through `inlineCodePath`（`lib/linkPaths.ts`）——它用
// `^...$` 锚定 + 必须带扩展名，**不要求分隔符**（`hello.py` 是合法 token），
// 同时排除互联网路径。判定口径与测试都在那里，这里不再重复一份正则。
// Plain text runs: require at least one "/" (or a drive/tilde prefix) so prose
// like "e.g." or "3.14" is never linkified. Group 2 is the path, group 3 the
// optional :line suffix.
const TEXT_FILE_RE =
  /(^|[\s(])((?:(?:[A-Za-z]:[\\/]|~[\\/])(?:[A-Za-z0-9._\-]+[\\/])*|(?:[A-Za-z0-9._\-]+[\\/])+)[A-Za-z0-9._\-]+\.[A-Za-z0-9]{1,10})(?::(\d{1,6}))?/g;

function markFileLink(el: HTMLElement, path: string, line?: string) {
  el.classList.add("file-link");
  el.dataset.path = path;
  // 20261204-221808（原生菜单改造）：CEF 的 `CefContextMenuParams.linkUrl` 只对
  // 有 `href` 的目标有值，而这里原本是 `<span data-path>`——`linkUrl` 必为空，
  // 原生菜单就拿不到路径。挂一个 `pi-path:` href 把路径带过去（不可导航：
  // Kotlin `linkHandler` 见到它一律取消，前端左键也 preventDefault）。
  if (el instanceof HTMLAnchorElement) el.href = piPathHref(path);
  if (line) el.dataset.line = line;
}

/**
 * 20261204-221808 FR-6：目录**候选**（无扩展名、含分隔符）。
 *
 * 这里只圈候选，**不加链接样式**——是否真的是目录由 `ide.probePaths` 判定，
 * 只有 `kind=dir` 才回填成链接（§7.3：前端不得凭后缀猜）。
 */
const DIR_CANDIDATE_RE =
  /(^|[\s(])((?:[A-Za-z]:[\\/]|~[\\/]|[\\/])?(?:[A-Za-z0-9._\-]+[\\/])+[A-Za-z0-9._\-]*\/?)(?=[\s),.:;]|$)/g;

/**
 * 圈出目录候选并**异步回填**。探测未返回前不加链接样式，所以不会出现
 * 「先闪一下链接再消失」或假链接。
 */
function collectDirCandidates(root: ParentNode): HTMLElement[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = (node as Text).parentElement;
      if (!parent || parent.closest("pre, a, code, .file-link")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);

  const spans: HTMLElement[] = [];
  for (const node of nodes) {
    const text = node.textContent ?? "";
    DIR_CANDIDATE_RE.lastIndex = 0;
    if (!DIR_CANDIDATE_RE.test(text)) continue;
    DIR_CANDIDATE_RE.lastIndex = 0;

    const frag = document.createDocumentFragment();
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = DIR_CANDIDATE_RE.exec(text)) !== null) {
      const [, sep, path] = m;
      const start = m.index + sep.length;
      if (start > last) frag.appendChild(document.createTextNode(text.slice(last, start)));
      const candidate = stripLineSuffix(path);
      // 已经是文件链接的（带扩展名）交给既有通道，不重复处理。
      if (classifyLink(candidate) === "fs-path" && !/\.[A-Za-z0-9]{1,10}$/.test(candidate)) {
        // `<a>` 而不是 `<span>`：原生右键菜单要靠 `href` 把路径带进 CEF
        // （`CefContextMenuParams.linkUrl`）。目录候选先不加 `file-link`，
        // 探测确认 `kind=dir` 后才回填（见下方目录回填）。
        const span = document.createElement("a");
        span.dataset.dirCandidate = candidate;
        span.textContent = path;
        frag.appendChild(span);
        spans.push(span);
        last = start + path.length;
      } else {
        frag.appendChild(document.createTextNode(text.slice(start, start + path.length)));
        last = start + path.length;
      }
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    if (spans.length > 0) node.parentElement?.replaceChild(frag, node);
  }
  return spans;
}

/** Wraps path[:line] matches in plain text nodes with clickable spans. */
function linkifyTextNodes(root: ParentNode) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = (node as Text).parentElement;
      if (!parent || parent.closest("pre, a, code, .file-link")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  // Collect first: replacing nodes while walking is unsafe.
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);

  for (const node of nodes) {
    const text = node.textContent ?? "";
    TEXT_FILE_RE.lastIndex = 0;
    if (!TEXT_FILE_RE.test(text)) continue;
    TEXT_FILE_RE.lastIndex = 0;

    const frag = document.createDocumentFragment();
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = TEXT_FILE_RE.exec(text)) !== null) {
      const [, sep, path, line] = m;
      const start = m.index + sep.length;
      if (start > last) frag.appendChild(document.createTextNode(text.slice(last, start)));
      const span = document.createElement("a");
      markFileLink(span, path, line);
      span.textContent = m[0].slice(sep.length);
      frag.appendChild(span);
      last = start + path.length + (line ? line.length + 1 : 0);
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentElement?.replaceChild(frag, node);
  }
}

const COPY_FLASH_MS = 1200;

/**
 * 048/049: 每块的状态（换行开关、渲染/源码模式）。
 *
 * **不能**放在组件的 ref 里：pi 的 `message_end` 会用权威消息整条替换
 * assistant item（新的 item id → React 重挂载 → ref 归零），流式结束的那
 * 一刻状态就丢了。所以状态放在模块级，键取「语言 + 块序号 + 源码开头」——
 * 与消息、与组件实例都无关，重挂载后照样认得。
 */
const wrapStates = new Map<string, boolean>();
/** 049: 每块的显示模式——`render`（渲染成图）或 `source`（看源码）。 */
const viewModes = new Map<string, ViewMode>();
/** 状态条目的上限（防止长会话无限增长）。 */
const WRAP_STATE_MAX = 200;
const VIEW_STATE_MAX = 200;

/**
 * 块状态键：`lang#index:源码开头`。
 *
 * **带块序号**是为了让「前缀回溯」安全：源码在流式增长，键会变，早先记下的
 * 键是当前键的前缀 —— 但只有**同一个块**（同样的语言与序号）才该继承。
 * 没有序号时，源码还空着的块（键 = `mermaid:`）会匹配到消息里**每一个**
 * mermaid 块 → 用户在一个块上的选择会跑到别的块上。
 */
function blockStateKey(lang: string, index: number, text: string): string {
  // marked 给围栏内容补了一个结尾换行（渲染出来的 textContent 比原始源码多
  // 一个 "\n"）。**必须去掉它**：否则流式中途的源码前缀与下一段不再成前缀
  // （"...\n  \n" vs "...\n  A[Start] \n"），前缀回溯就认不出同一个块，
  // 用户在流式中途做的选择会丢。
  return `${lang}#${index}:${text.replace(/\n$/, "").slice(0, 48)}`;
}

/** 键里「lang#index:」前缀的长度 —— 比它短的键不算是同一个块。 */
function stateKeyPrefixLen(key: string): number {
  const hash = key.indexOf("#");
  if (hash < 0) return 0;
  const colon = key.indexOf(":", hash + 1);
  return colon < 0 ? 0 : colon + 1;
}

function readWrapState(key: string): boolean {
  const exact = wrapStates.get(key);
  if (exact !== undefined) return exact;
  // 流式期间源码在增长：源码没写满 48 字时键会变，早先记下的键是当前键的
  // 前缀 → 沿用它（用户在源码还没写完时就切了换行，那个状态不能丢）。
  const min = stateKeyPrefixLen(key);
  for (const [k, v] of wrapStates) {
    if (v && k.length >= min && key.startsWith(k)) return true;
  }
  return false;
}

function writeWrapState(key: string, on: boolean) {
  if (!wrapStates.has(key) && wrapStates.size >= WRAP_STATE_MAX) {
    const oldest = wrapStates.keys().next();
    if (!oldest.done) wrapStates.delete(oldest.value);
  }
  wrapStates.set(key, on);
}

/**
 * 049: 块的显示模式。
 *
 * - `render`：默认。```svg / ```mermaid 这类块渲染成图，源码隐藏。
 * - `source`：看源码。图形收起、源码显示、换行开关恢复可用。
 *
 * 状态存在模块级（理由同 `wrapStates`）：`message_end` 会整条替换 assistant
 * item，组件 ref 会被冲掉；键取「语言 + 块序号 + 源码开头」，流式中源码变长
 * 时按前缀回溯（用户在源码还没写完时切的模式不能丢）。
 */
type ViewMode = "render" | "source";

function readViewMode(key: string): ViewMode {
  const exact = viewModes.get(key);
  if (exact) return exact;
  // 流式期间源码在增长 → 当前键比早先记下的键长，且早先的键是它的前缀
  // → 沿用最长的那个前缀（用户切了模式，那个选择不能丢）。
  const min = stateKeyPrefixLen(key);
  let bestLen = 0;
  let best: ViewMode = "render";
  for (const [k, v] of viewModes) {
    if (k.length >= min && key.startsWith(k) && k.length > bestLen) {
      bestLen = k.length;
      best = v;
    }
  }
  return best;
}

function writeViewMode(key: string, mode: ViewMode) {
  if (!viewModes.has(key) && viewModes.size >= VIEW_STATE_MAX) {
    const oldest = viewModes.keys().next();
    if (!oldest.done) viewModes.delete(oldest.value);
  }
  viewModes.set(key, mode);
}

/**
 * 049: 把状态跟着增长的源码一起往前带。
 *
 * 键随源码变长 → 早先记下的键只能靠前缀回溯认出来；认出来之后顺手记到
 * **当前**键上，下一次就不用再靠回溯了（源码还没写满 4 个字就点开关的
 * 那种情况，早先的键短到认不出来 —— 记到当前键上就稳了）。
 *
 * 只带「非默认」的状态：默认的「渲染 / 不换行」不写，免得盖掉用户更晚
 * 做的选择。
 */
function carryForwardState(key: string) {
  if (readViewMode(key) === "source") writeViewMode(key, "source");
  if (readWrapState(key)) writeWrapState(key, true);
}

/** 围栏语言（`language-*`）——多个地方要用，抽一个。 */
function langOf(code: Element | null): string {
  return /language-([\w+#-]+)/.exec(code?.className ?? "")?.[1] ?? "";
}

/** 049: 哪些语言的代码块默认渲染成图（因而需要「渲染 ⇄ 源码」切换）。 */
const RENDERABLE_LANGS = new Set(["svg", "mermaid", "csv", "tsv", "latex", "math"]);

/**
 * 048: 代码块标题栏 —— 左侧语言类型、右侧操作按钮。
 *
 * 语言名不翻译：它是代码块的属性（跟 IDE 的代码块标题一致），不是界面文案。
 * 未标注语言的围栏按 `text` 处理（对齐 IDE 的 "Plain Text"）。
 */
const LANG_LABELS: Record<string, string> = {
  bash: "Shell",
  c: "C",
  cpp: "C++",
  csv: "CSV",
  css: "CSS",
  diff: "Diff",
  go: "Go",
  html: "HTML",
  java: "Java",
  javascript: "JavaScript",
  json: "JSON",
  kotlin: "Kotlin",
  markdown: "Markdown",
  mermaid: "Mermaid",
  latex: "LaTeX",
  math: "Math",
  python: "Python",
  rust: "Rust",
  shell: "Shell",
  sql: "SQL",
  svg: "SVG",
  typescript: "TypeScript",
  tsv: "TSV",
  xml: "XML",
  yaml: "YAML",
};

function languageLabel(code: Element | null): string {
  const lang = /language-([\w+#-]+)/.exec(code?.className ?? "")?.[1] ?? "";
  if (!lang) return "text";
  return LANG_LABELS[lang.toLowerCase()] ?? lang;
}

/**
 * 048: 换行开关。默认**不换行**（保持横向滚动），开关按块保存状态。
 *
 * 两种状态都显式写死 `white-space`：窄屏媒体查询里的 `pre-wrap` 兜底不得
 * 盖过用户的开关——否则窄窗口下点开关看不到任何变化。
 */
function applyWrap(pre: HTMLElement, on: boolean) {
  pre.style.whiteSpace = on ? "pre-wrap" : "pre";
  pre.style.overflowWrap = on ? "anywhere" : "";
}

/** 代码的行盒高度（px）——行号槽按它对齐。 */
function codeLineHeight(code: HTMLElement): number {
  const rects = Array.from(code.getClientRects());
  // 一个 inline 元素跨 N 行时，浏览器按行盒返回多个 rect；相邻行盒顶边
  // 的间距就是行高（含 line-height 的额外间距，比字体内容高更准）。
  const tops = Array.from(new Set(rects.map((r) => Math.round(r.top * 2) / 2))).sort((a, b) => a - b);
  if (tops.length >= 2) return (tops[tops.length - 1] - tops[0]) / (tops.length - 1);
  const cs = getComputedStyle(code);
  const lh = Number.parseFloat(cs.lineHeight);
  if (Number.isFinite(lh)) return lh;
  return rects[0]?.height ?? Number.parseFloat(cs.fontSize) * 1.2;
}

/** 逻辑行数：结尾的换行不另起一行。 */
function codeLineCount(text: string): number {
  if (!text) return 0;
  let n = text.split("\n").length;
  if (text.endsWith("\n")) n -= 1;
  return Math.max(0, n);
}

/**
 * 换行模式下每个逻辑行占了几个视觉行——用 Range 量真实排版，不估算。
 * 不换行时每行恒为 1 行，不必量（省掉流式期间每增量的 O(行数) 开销）。
 */
function measureWrappedLineHeights(code: HTMLElement, text: string, count: number, lineHeight: number): number[] {
  const nodes: { node: Text; start: number }[] = [];
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let acc = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    nodes.push({ node: t, start: acc });
    acc += t.data.length;
  }
  const locate = (offset: number): { node: Text; offset: number } | null => {
    let lo = 0;
    let hi = nodes.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const entry = nodes[mid];
      const len = entry.node.data.length;
      if (offset < entry.start) hi = mid - 1;
      else if (offset > entry.start + len) lo = mid + 1;
      else return { node: entry.node, offset: offset - entry.start };
    }
    const last = nodes[nodes.length - 1];
    return last ? { node: last.node, offset: last.node.data.length } : null;
  };
  const heights: number[] = [];
  let start = 0;
  for (let i = 0; i < count; i++) {
    const nl = text.indexOf("\n", start);
    const end = nl === -1 ? text.length : nl;
    const from = locate(start);
    const to = locate(end);
    let rows = 1;
    if (from && to) {
      const range = document.createRange();
      try {
        range.setStart(from.node, from.offset);
        range.setEnd(to.node, to.offset);
        const h = range.getBoundingClientRect().height;
        if (h > 0) rows = Math.max(1, Math.round(h / lineHeight));
      } catch {
        rows = 1;
      }
    }
    heights.push(rows * lineHeight);
    start = end + 1;
  }
  return heights;
}

/**
 * 048: 行号槽。
 *
 * 槽在 `pre` **之外**（`pre` 横向滚动，越界元素会被裁掉），并且
 * `user-select: none` + `aria-hidden` —— 鼠标框选代码时行号既不会被选中、
 * 也不会被复制进剪贴板。源码本身一个字节都没动（复制 / 在 IDE 打开读到的
 * 仍是纯代码文本）。
 */
function syncGutter(pre: HTMLElement) {
  const shell = pre.closest<HTMLElement>(".block-shell");
  const gutter = shell?.querySelector<HTMLElement>(":scope > .code-gutter");
  if (!shell || !gutter) return;
  const code = pre.querySelector("code");
  const text = code?.textContent ?? "";
  const count = code && code.style.display !== "none" ? codeLineCount(text) : 0;
  if (!count) {
    gutter.replaceChildren();
    gutter.hidden = true;
    return;
  }
  const cs = getComputedStyle(code!);
  const lineHeight = codeLineHeight(code!);
  gutter.style.fontFamily = cs.fontFamily;
  gutter.style.fontSize = cs.fontSize;
  gutter.style.lineHeight = `${lineHeight}px`;
  // 与 pre 的上内边距一致：代码的第一行盒才和第一行行号齐平。
  gutter.style.paddingTop = getComputedStyle(pre).paddingTop;
  const wrapped = shell.dataset.wrap === "on";
  const heights = wrapped ? measureWrappedLineHeights(code!, text, count, lineHeight) : null;
  while (gutter.childElementCount > count) gutter.lastElementChild?.remove();
  while (gutter.childElementCount < count) {
    const span = document.createElement("span");
    span.className = "code-line-no";
    gutter.appendChild(span);
  }
  for (let i = 0; i < count; i++) {
    const span = gutter.children[i] as HTMLElement;
    const label = String(i + 1);
    if (span.textContent !== label) span.textContent = label;
    span.style.height = `${heights ? heights[i] : lineHeight}px`;
  }
  gutter.hidden = false;
}

/**
 * 047 FR-001: a "copy as image" affordance on every graphic render block that
 * passed the probe (SVG / Mermaid figure / KaTeX display). The button hides
 * until the block is hovered; the click rasterizes the SANITIZED rendered DOM
 * (039/040 FR-002/003 — no second render path) and hands the PNG data URL to
 * the 012 `ide.copyImage` bridge (Q3 复核: the machine-verified channel — a
 * direct clipboard write cannot pass the focus check under CDP). ✗ flash on
 * failure — never a silent no-op (003). React rebuilds the HTML per streaming
 * delta, so the per-render injection is naturally idempotent (FR-007).
 */
function addImageCopyButtons(root: ParentNode) {
  const label = i18n.t("markdown.copyAsImage");
  const targets: Element[] = [];
  const sources = new WeakMap<Element, () => string>();
  root.querySelectorAll(".markdown svg").forEach((el) => {
    if (el.closest(".copyable-frame") || el.closest("pre")) return;
    try {
      // A degraded (malformed) SVG paints nothing — no entry for it (FR-007).
      const bbox = (el as SVGGraphicsElement).getBBox();
      if (bbox.width === 0 || bbox.height === 0) return;
    } catch {
      // getBBox needs a rendered tree — wrap anyway and let the click report.
    }
    targets.push(el);
    sources.set(el, () => (el instanceof SVGElement ? new XMLSerializer().serializeToString(el) : el.outerHTML));
  });
  // 058: 行内公式（`.katex`）也要有「复制源码 / 复制为图片」。展示级走
  // wrapWithImageCopy（图形块、有操作条槽位）；行内公式必须保持 inline 流式，
  // 不能套 inline-block frame（会让公式变原子、被 max-width 压缩、lane 的
  // padding-top 撑高行盒），因此走独立的 inline 悬浮包装 wrapInlineMath。
  root.querySelectorAll(".katex-display, .katex").forEach((el) => {
    if (el.closest(".copyable-frame") || el.closest(".inline-math-wrap")) return;
    if (el.classList.contains("katex") && el.closest(".katex-display")) return;
    targets.push(el);
    sources.set(el, () => readLatexSource(el));
  });
  for (const el of targets) {
    // SVG keeps its graphic-block wrapper (lane + hover bar). Only inline
    // KaTeX uses the flow-preserving inline wrapper.
    if (el instanceof SVGGraphicsElement) {
      wrapWithImageCopy(el, label, sources.get(el));
    } else if (el.classList.contains("katex-display")) {
      wrapWithImageCopy(el, label, sources.get(el));
    } else {
      wrapInlineMath(el, label, sources.get(el));
    }
  }
}

/**
 * 052: 读出一份展示级 KaTeX 的原始公式串。
 *
 * 优先读 KaTeX 根元素上的 `data-latex-source`（marked-katex 扩展渲染时挂上的，
 * `lib/katexInline.ts`），它才是**原始 LaTeX 文本**；KaTeX 渲染后的 DOM 里
 * MathML 分支的 `math` 元素自带一份 `annotation`（语义同源码），DOMPurify 会把
 * 它剥掉（`data-latex-source` 过得去），这里作为兜底 —— 兜底也没有就给空串，
 * 调用方不挂「复制源码」入口。永远不抛。
 */
function readLatexSource(el: Element): string {
  const attr = el.getAttribute(LATEX_SOURCE_ATTR);
  if (attr) return attr;
  const annotation = el.querySelector("annotation");
  return annotation?.textContent ?? "";
}

/**
 * 047/049: 把「复制为图片」入口挂到代码块标题栏的**最左**（复制按钮之前）。
 *
 * 入口是等图形渲染出来后才有的（图形没画出来就没有可复制的图），所以它天然
 * 是「后到」的——append 就会掉到操作栏最右边。改成 insertBefore(firstChild)
 * 才能让它稳定待在最左：图形后到、按钮先到，顺序不受到达时机影响。
 *
 * 052: 可选传入 `getSource` —— 拿到原始源码（SVG 标签文本 / LaTeX 公式串 /
 * Mermaid DSL）时，「复制为图片」旁边再挂一个「复制源码」，直接把图形背后的
 * 源码文本复制进剪贴板，不必切到源码模式。
 */
function addImageCopyEntry(
  actions: Element | null | undefined,
  getTarget: () => Element | null,
  getSource?: () => string,
) {
  if (!actions) return;
  if (actions.querySelector(".copy-image-btn")) return;
  // 图片按钮先按既有口径插到最左（`actions.firstChild` 此时仍是原有的第一个
  // 节点）；「复制源码」再插到图片按钮**之前**。反过来先插源码按钮会让
  // `firstChild` 变成那个尚未接进 actions 的游离节点，jsdom/浏览器都会抛
  // NotFoundError（052 实测），整个操作栏就挂不上了。
  const btn = makeImageCopyButton(i18n.t("markdown.copyAsImage"), getTarget);
  actions.insertBefore(btn, actions.firstChild);
  if (getSource) {
    actions.insertBefore(makeCopySourceButton(getSource), btn);
  }
}

/** Builds the shared 「复制为图片」 button. `getTarget` reads the graphic at
 * click time; failures flash ✗ and recover — never a silent no-op (003). */
function makeImageCopyButton(label: string, getTarget: () => Element | null) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-image-btn block-action-btn";
  btn.dataset.testid = "copy-image-btn";
  btn.textContent = label;
  const recover = () => {
    setTimeout(() => {
      btn.textContent = i18n.t("markdown.copyAsImage");
    }, COPY_FLASH_MS);
  };
  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    void (async () => {
      const target = getTarget();
      if (!target) throw new Error("the graphic has not rendered yet");
      const data = await rasterizeElement(target);
      const api = (await getBridge()) as unknown as {
        request: (m: string, p?: unknown) => Promise<{ ok: boolean; error?: string }>;
      };
      const res = await api.request("ide.copyImage", { data });
      if (!res.ok) throw new Error(res.error ?? "copy failed");
    })().then(
      () => {
        btn.textContent = "✓";
        recover();
      },
      () => {
        btn.textContent = "✗";
        recover();
      },
    );
  });
  return btn;
}

/**
 * 052: 渲染块操作栏上的「复制源码」按钮。
 *
 * 与「复制为图片」是**互补**而非重复：图形入口（复制按钮 / 在 IDE 打开）给的
 * 是**渲染前的源码**，这里给的是**图形背后的源码**（SVG 标签文本 / LaTeX 公式
 * 串 / Mermaid DSL），用户不必切到源码模式就能拿到它。走既有 `copyText` 通道
 * （JCEF 下 navigator.clipboard 会拒，`execCommand` 回退才是真路径）；失败闪 ✗
 * 并恢复文案，与图片按钮的反馈同构（003）。
 */
function makeCopySourceButton(getSource: () => string) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-source-btn block-action-btn";
  btn.dataset.testid = "copy-source-btn";
  const label = () => i18n.t("markdown.copySource");
  btn.textContent = label();
  const recover = () => {
    setTimeout(() => {
      btn.textContent = label();
    }, COPY_FLASH_MS);
  };
  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    void copyText(getSource()).then(
      (ok) => {
        btn.textContent = ok ? "✓" : "✗";
        recover();
      },
      () => {
        btn.textContent = "✗";
        recover();
      },
    );
  });
  return btn;
}

/**
 * Wraps ONE rendered block with the hover copy-as-image button (047).
 *
 * The button lives in a `.block-actions` bar that sits **above the graphic and
 * outside it** — the graphic's own box stays clean (no pill painted over the
 * artwork), and the bar's transparent bottom padding bridges the gap so the
 * pointer can travel from the graphic up to the button without the button
 * disappearing on the way.
 */
function wrapWithImageCopy(el: Element, label: string, getSource?: () => string) {
  if (el.closest(".copyable-frame")) return;
  const frame = document.createElement("span");
  frame.className = "copyable-frame";
  el.parentNode?.insertBefore(frame, el);
  frame.appendChild(el);
  const actions = document.createElement("span");
  actions.className = "block-actions";
  const btn = makeImageCopyButton(label, () => el);
  if (getSource) {
    actions.appendChild(makeCopySourceButton(getSource));
  }
  actions.appendChild(btn);
  frame.insertBefore(actions, el);
  // A narrow graphic (an inline icon) cannot host the bar above itself: the
  // bar is WIDER than the graphic, so it would hang over the text on the line
  // above and hide it. Reserve a lane inside the frame for the bar instead —
  // the graphic keeps its place and nothing gets covered.
  requestAnimationFrame(() => {
    const barW = actions.offsetWidth;
    const frameW = frame.getBoundingClientRect().width;
    // A data attribute, not a class: the frame's class stays exactly
    // "copyable-frame" so existing selectors keep matching it.
    if (barW <= frameW + 8) return;
    frame.dataset.lane = "1";
    // The lane is exactly as tall as the bar (plus 2px of air), so the bar
    // sits fully ABOVE the graphic and never overlaps its top edge.
    frame.style.paddingTop = `${actions.offsetHeight + 2}px`;
    // Which way the bar may grow: the message column clips horizontally, so a
    // bar that grows past the column's edge loses its left (or right) end and
    // the button becomes unclickable. Grow towards the roomier side.
    const r = frame.getBoundingClientRect();
    let clip: Element | null = frame.parentElement;
    while (clip && getComputedStyle(clip).overflowX === "visible") clip = clip.parentElement;
    const cr = clip ? clip.getBoundingClientRect() : { left: 0, right: window.innerWidth };
    const spaceLeft = r.left - cr.left;
    const spaceRight = cr.right - r.right;
    frame.dataset.align = spaceLeft >= barW + 8 || spaceLeft >= spaceRight ? "right" : "left";
  });
  wireBlockActions(frame, actions);
}

/**
 * 058 regression fix: give an INLINE formula ($…$, .katex) its copy buttons
 * WITHOUT changing inline flow. wrapWithImageCopy wraps in an inline-block
 * frame with a lane padding-top; that turns the formula into an unbreakable
 * atom and inflates the line box (measured: paragraph 23px -> 57px), which
 * looked like a forced line break. Here the wrapper stays display:inline and
 * carries NO padding; the bar is absolutely positioned in its own layer and
 * revealed on hover, so the formula keeps sitting inline with the surrounding
 * text. Display formulas (.katex-display) keep wrapWithImageCopy unchanged.
 */
function wrapInlineMath(el: Element, label: string, getSource?: () => string) {
  if (el.closest(".inline-math-wrap")) return;
  if (el instanceof SVGGraphicsElement) return;
  const wrap = document.createElement("span");
  wrap.className = "inline-math-wrap";
  el.parentNode?.insertBefore(wrap, el);
  wrap.appendChild(el);
  const actions = document.createElement("span");
  actions.className = "inline-math-actions";
  const btn = makeImageCopyButton(label, () => el);
  if (getSource) actions.appendChild(makeCopySourceButton(getSource));
  actions.appendChild(btn);
  wrap.appendChild(actions);
  wireBlockActions(wrap, actions);
}

/**
 * Last known pointer position.
 *
 * The browser's `:hover` state cannot be trusted right after React rebuilds
 * the DOM (every streaming delta replaces the whole innerHTML): the new
 * element reports no hover until the pointer moves again, so a hover-revealed
 * bar would blink out mid-stream. The pointer's coordinates are stable, so
 * the reveal is driven by them instead.
 */
let pointerAt: { x: number; y: number } | null = null;
let pointerBound = false;

function rememberPointer() {
  if (pointerBound) return;
  pointerBound = true;
  window.addEventListener(
    "mousemove",
    (e) => {
      pointerAt = { x: e.clientX, y: e.clientY };
    },
    { passive: true },
  );
}

/** Is the remembered pointer inside this element's box? */
function pointerInside(el: Element): boolean {
  if (!pointerAt) return false;
  const r = el.getBoundingClientRect();
  return pointerAt.x >= r.left && pointerAt.x <= r.right && pointerAt.y >= r.top && pointerAt.y <= r.bottom;
}

/**
 * Wires the hover behaviour of a block's action bar (041/047).
 *
 * The bar sits OUTSIDE the block (above its top-right corner), so the pointer
 * has to cross a gap on its way up — a plain `:hover` rule would hide the bar
 * the moment the pointer left the block, and the button could not be clicked.
 * Hence: show on hover, hide with a short delay, cancel the hide while the
 * pointer is on the bar (the same treatment the 044 hover preview needed).
 *
 * React rebuilds the whole innerHTML on every streaming delta, so the bar is
 * re-created too: the pointer may not have moved at all — re-check the
 * pointer's position after the rebuild, otherwise the buttons blink out
 * mid-stream.
 */
function wireBlockActions(block: HTMLElement, actions: HTMLElement) {
  rememberPointer();
  let hideTimer: number | null = null;
  let showTimer: number | null = null;
  const show = () => {
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
    block.classList.add("is-actions-visible");
  };
  const hideSoon = () => {
    if (showTimer !== null) {
      window.clearTimeout(showTimer);
      showTimer = null;
    }
    if (hideTimer !== null) window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      hideTimer = null;
      block.classList.remove("is-actions-visible");
    }, 300);
  };
  // A short dwell before enabling clicks: a bar appearing on hover must not
  // steal an in-flight click on an inline link or on the message-level toolbar.
  const showSoon = () => {
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (showTimer !== null) window.clearTimeout(showTimer);
    showTimer = window.setTimeout(() => {
      showTimer = null;
      show();
    }, 260);
  };
  block.addEventListener("mouseenter", showSoon);
  block.addEventListener("mouseleave", hideSoon);
  actions.addEventListener("mouseenter", show);
  actions.addEventListener("mouseleave", hideSoon);
  requestAnimationFrame(() => {
    if (!pointerInside(block) && !pointerInside(actions)) return;
    showSoon();
    // The bar was just rebuilt (React replaces the whole innerHTML on every
    // streaming delta): show it WITHOUT the fade, otherwise the buttons
    // flicker half-transparent while the reply is still streaming.
    actions.style.transition = "none";
    requestAnimationFrame(() => {
      actions.style.transition = "";
    });
  });
}

/**
 * 041 #9 (feedback batch): pi summarizes new/changed files as ```diff blocks
 * in the message text, and the path in the header lines was inert text —
 * the exact path users click to open the file in the IDE. Wrap the path in a
 * `.file-link` span (same channel as every other file link; the delegated
 * container click calls `ide.openFile`). Runs after hljs highlighting and
 * splits text nodes so the surrounding token markup survives; React rebuilds
 * the HTML on every streaming delta, so this is naturally re-applied.
 */
function linkifyDiffHeaders(code: HTMLElement) {
  // Idempotent: StrictMode (dev) double-invokes effects — a second pass over
  // already-wrapped text would nest .file-link spans inside each other.
  if (code.querySelector(".file-link")) return;
  const text = code.textContent ?? "";
  const ranges: { start: number; end: number; path: string }[] = [];
  for (const m of text.matchAll(/^(?:---|\+\+\+|diff --git)\s+([^\n]*)/gm)) {
    // parseDiffHeaderPath expects the FULL header line (marker included) —
    // feeding it m[1] (marker stripped) always returned null, which made the
    // whole linkify dead until the 047-window re-verification caught it.
    const path = parseDiffHeaderPath(m[0]);
    if (!path) continue;
    const idx = m[0].lastIndexOf(path);
    if (idx < 0) continue;
    const start = m.index + idx;
    ranges.push({ start, end: start + path.length, path });
  }
  for (const { start, end, path } of ranges) wrapTextRange(code, start, end, path);
}

/** Wraps [start, end) of `code`'s text content in a file-link span. */
function wrapTextRange(code: HTMLElement, start: number, end: number, path: string) {
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let offset = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    const len = node.textContent?.length ?? 0;
    const s = start - offset;
    const e = end - offset;
    offset += len;
    if (s >= len || e <= 0) continue;
    const tail = s > 0 ? node.splitText(s) : node;
    if (e - s < (tail.textContent?.length ?? 0)) tail.splitText(e - s);
    const span = document.createElement("a");
    span.className = "file-link";
    span.dataset.path = path;
    span.href = piPathHref(path);
    tail.parentNode?.insertBefore(span, tail);
    span.appendChild(tail);
    return;
  }
}

/**
 * marked separates block-level elements with "\n" and ends the document with
 * one. `.item-body` renders `white-space: pre-wrap`, so those decorative
 * newlines became real empty line boxes — the visible reason a one-line user
 * message measured two lines tall (spec 010 T001 baseline). Strip them
 * everywhere outside `<pre>`, where a newline is content.
 */
function stripDecorativeNewlines(html: string): string {
  const parts = html.split(/(<pre[\s\S]*?<\/pre>)/gi);
  return parts
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/>\n+</g, "><").trim()))
    .join("");
}

/**
 * Block-level Markdown source, keyed by the `.md-block` wrapper created for
 * each top-level token. A WeakMap keeps long sources out of DOM attributes
 * and lets old streaming DOM trees be collected.
 */
const blockSources = new WeakMap<Element, string>();

/**
 * Wraps each top-level rendered element group in `.md-block` and pairs it
 * with the Markdown source of the token that produced it. Raw HTML tokens can
 * produce more than one top-level element, so `entry.count` drives the walk.
 */
function wrapMarkdownBlocks(root: HTMLElement, entries: BlockSourceEntry[]) {
  if (!root.firstElementChild) return;
  if (root.firstElementChild.classList.contains("md-block")) return;
  const nodes = Array.from(root.childNodes);
  let nodeIndex = 0;
  let entryIndex = 0;
  while (nodeIndex < nodes.length) {
    while (entryIndex < entries.length && entries[entryIndex].count <= 0) entryIndex++;
    const entry = entryIndex < entries.length ? entries[entryIndex] : null;
    const wanted = entry ? Math.max(1, entry.count) : 1;
    const group: Node[] = [];
    let elementCount = 0;
    while (nodeIndex < nodes.length && elementCount < wanted) {
      const node = nodes[nodeIndex++];
      group.push(node);
      if (node.nodeType === Node.ELEMENT_NODE) elementCount++;
    }
    if (elementCount === 0) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "md-block";
    const elements = group.filter((node): node is HTMLElement => node.nodeType === Node.ELEMENT_NODE);
    if (elements.length === 1 && elements[0].tagName === "PRE") wrapper.dataset.mdKind = "code";
    if (entry?.source) blockSources.set(wrapper, entry.source);
    root.insertBefore(wrapper, group[0]);
    for (const node of group) wrapper.appendChild(node);
    if (entry) entryIndex++;
  }
}

function isZoomableBlock(block: HTMLElement): boolean {
  const elements = Array.from(block.children).filter((child) => !child.classList.contains("md-block-actions"));
  return elements.length > 0 && !elements.every((child) => child.tagName === "HR");
}

/** Block-level 「复制 Markdown」 button; flashes ✓/✗ like the other copy actions. */
function makeCopyMarkdownButton(getSource: () => string) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-markdown-btn block-action-btn";
  btn.dataset.testid = "copy-markdown-btn";
  const label = () => i18n.t("markdown.copyMarkdown");
  btn.setAttribute("aria-label", label());
  btn.title = label();
  btn.dataset.label = label();
  const recover = () => {
    setTimeout(() => {
      btn.dataset.label = label();
    }, COPY_FLASH_MS);
  };
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    void copyText(getSource()).then(
      (ok) => {
        btn.dataset.label = ok ? "✓" : "✗";
        recover();
      },
      () => {
        btn.dataset.label = "✗";
        recover();
      },
    );
  });
  return btn;
}

function makeBlockZoomButton(
  getTarget: () => Element | null,
  kind: "block" | "message",
  label: string,
) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "block-zoom-btn block-action-btn";
  btn.dataset.testid = "block-zoom-btn";
  btn.dataset.label = i18n.t("markdown.zoom");
  btn.title = i18n.t("markdown.zoomTitle");
  btn.setAttribute("aria-label", i18n.t("markdown.zoomTitle"));
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    const target = getTarget();
    if (!target) return;
    usePiStore.getState().openReadingPreview(buildReadingPreviewPayload(target, kind, label));
  });
  return btn;
}

function addBlockZoomEntry(
  actions: Element | null | undefined,
  getTarget: () => Element | null,
  label: string,
) {
  if (!actions || actions.querySelector(".block-zoom-btn")) return;
  actions.appendChild(makeBlockZoomButton(getTarget, "block", label));
}

/** Adds the hover bar for ordinary rendered blocks (code blocks use their header). */
function addMarkdownBlockActions(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>(":scope > .md-block").forEach((block) => {
    if (block.dataset.mdKind === "code") return;
    if (block.querySelector(":scope > .md-block-actions")) return;
    const source = blockSources.get(block) ?? null;
    const zoomable = isZoomableBlock(block);
    if (!source && !zoomable) return;
    const actions = document.createElement("div");
    actions.className = "block-actions md-block-actions";
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", i18n.t("markdown.blockActions"));
    if (source) {
      actions.appendChild(
        makeCopyMarkdownButton(() => blockSources.get(block) ?? ""),
      );
    }
    if (zoomable) {
      actions.appendChild(makeBlockZoomButton(() => block, "block", i18n.t("reading.blockLabel")));
    }
    block.appendChild(actions);
    block.classList.add("has-block-actions");
    wireBlockActions(block, actions);
  });
}

/**
 * Adds the block action bar **above** every fenced code block: Copy + "open
 * in IDE" (041 FR-001, side by side in one container so they never overlap).
 *
 * The bar is a sibling of the `pre`, not a child: the code block scrolls
 * horizontally (`overflow-x: auto`), which would clip an absolutely
 * positioned bar reaching outside the block's box. The shell `.block-shell`
 * is the positioning context, so the bar can sit in the block's top-right
 * corner, OUTSIDE the block (the code text is no longer covered by a pill).
 *
 * The ✓/✗ feedback lives in `copiedUntil` (keyed by pre index): React
 * replaces the whole innerHTML on every streaming delta, so the freshly
 * injected button must restore the "✓" state itself until the flash window
 * expires. The IDE button reads `code.textContent` and the `language-*`
 * class at click time (041 US3: streaming, several blocks).
 */
function addCopyButtons(
  root: ParentNode,
  copiedUntil: Map<number, number>,
  openSnippet: (language: string, text: string) => Promise<boolean>,
  theme: MermaidTheme,
) {
  const now = Date.now();
  const copyLabel = i18n.t("common.copy");
  const ideLabel = i18n.t("markdown.openInIde");
  const wrapLabel = i18n.t("markdown.wrap");
  const sourceLabel = i18n.t("markdown.source");
  for (const [idx, until] of copiedUntil) {
    if (until <= now) copiedUntil.delete(idx);
  }
  Array.from(root.querySelectorAll("pre")).forEach((pre, idx) => {
    const host = pre.parentElement;
    // Already wrapped (this effect ran twice on the same DOM).
    if (host?.classList.contains("block-shell") && host.querySelector(".code-copy-btn")) return;
    const mdBlock = pre.closest(".md-block");
    const markdownSource = mdBlock ? blockSources.get(mdBlock) ?? null : null;
    const shell = document.createElement("div");
    shell.className = "block-shell";
    host?.insertBefore(shell, pre);

    // ── 048 标题栏：左侧语言类型，右侧操作按钮（常驻，不再悬浮出现）──
    const header = document.createElement("div");
    header.className = "block-header";
    const langLabel = document.createElement("span");
    langLabel.className = "block-lang";
    langLabel.textContent = languageLabel(pre.querySelector("code"));
    const actions = document.createElement("div");
    actions.className = "block-actions";
    header.appendChild(langLabel);
    header.appendChild(actions);

    // ── 048 行号槽：在 pre 之外（pre 横向滚动会裁掉越界的元素）──
    const gutter = document.createElement("div");
    gutter.className = "code-gutter";
    gutter.setAttribute("aria-hidden", "true");

    shell.appendChild(header);
    shell.appendChild(gutter);
    shell.appendChild(pre);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "code-copy-btn block-action-btn";
    const remaining = (copiedUntil.get(idx) ?? 0) - now;
    btn.textContent = remaining > 0 ? "✓" : copyLabel;
    if (remaining > 0) {
      setTimeout(() => {
        btn.textContent = copyLabel;
      }, remaining + 20);
    }
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      copiedUntil.set(idx, Date.now() + COPY_FLASH_MS);
      // Read at click time: the block may still be streaming.
      const code = pre.querySelector("code")?.textContent ?? "";
      void copyText(code).then((ok) => {
        btn.textContent = ok ? "✓" : "✗";
        setTimeout(() => {
          btn.textContent = i18n.t("common.copy");
        }, COPY_FLASH_MS);
      });
    });
    const ideBtn = document.createElement("button");
    ideBtn.type = "button";
    ideBtn.className = "code-ide-btn block-action-btn";
    ideBtn.textContent = ideLabel;
    ideBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      // Read at click time: the block may still be streaming (041 US3).
      const code = pre.querySelector("code");
      const lang = langOf(code);
      void openSnippet(lang, code?.textContent ?? "").then((ok) => {
        if (ok) return;
        ideBtn.textContent = "✗";
        setTimeout(() => {
          ideBtn.textContent = i18n.t("markdown.openInIde");
        }, COPY_FLASH_MS);
      });
    });
    if (markdownSource !== null) {
      actions.appendChild(
        makeCopyMarkdownButton(() => {
          const owner = pre.closest(".md-block");
          return (owner && blockSources.get(owner)) || markdownSource;
        }),
      );
    }
    actions.appendChild(btn);
    actions.appendChild(ideBtn);

    const codeEl = pre.querySelector("code");
    const lang = langOf(codeEl);
    const stateKey = blockStateKey(lang, idx, codeEl?.textContent ?? "");

    // ── 049 模式开关：只有「默认渲染成图」的块才有（svg / mermaid / csv / tsv /
    //    latex / math）。普通代码块本来就是源码，没有可切的模式 ──
    if (RENDERABLE_LANGS.has(lang.toLowerCase())) {
      const modeBtn = document.createElement("button");
      modeBtn.type = "button";
      modeBtn.className = "code-source-btn block-action-btn";
      modeBtn.textContent = sourceLabel;
      modeBtn.setAttribute("aria-pressed", "false");
      modeBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        // 意图取反：源码模式锁定 ⇄ 回到渲染。
        const next: ViewMode = modeBtn.getAttribute("aria-pressed") === "true" ? "render" : "source";
        // 键按**当前**源码算（流式中源码在长，键跟着长）。
        writeViewMode(blockStateKey(lang, idx, codeEl?.textContent ?? ""), next);
        void applyBlockViewMode(codeEl as HTMLElement, theme, next, idx).then((ok) => {
          if (ok) return;
          // 这个块渲染不出来（语法错的 Mermaid / 画不出的 SVG）：告诉用户
          // 「切不过去」，而不是让按钮灰着、点了没反应。
          modeBtn.textContent = "✗";
          setTimeout(() => {
            modeBtn.textContent = i18n.t("markdown.source");
          }, COPY_FLASH_MS);
        });
      });
      actions.appendChild(modeBtn);
    }

    // ── 048 换行开关：默认不换行；状态存在模块级（组件会被 message_end
    //    重挂载，见 wrapStates 的注释）──
    const wrapBtn = document.createElement("button");
    wrapBtn.type = "button";
    wrapBtn.className = "code-wrap-btn block-action-btn";
    wrapBtn.textContent = wrapLabel;
    const setWrap = (on: boolean) => {
      writeWrapState(stateKey, on);
      shell.dataset.wrap = on ? "on" : "off";
      applyWrap(pre, on);
      wrapBtn.setAttribute("aria-pressed", on ? "true" : "false");
      wrapBtn.classList.toggle("is-on", on);
      syncGutter(pre);
    };
    wrapBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      setWrap(!readWrapState(stateKey));
    });
    actions.appendChild(wrapBtn);
    setWrap(readWrapState(stateKey));
  });
}

/**
 * 048: ```svg 围栏渲染成图。
 *
 * 与 Mermaid 同构：围栏里的 SVG 源码被净化后渲染成图形，源码隐藏但**仍然
 * 可复制、可在 IDE 中打开**（复制按钮读的是 `code.textContent`，与图形无关）。
 * 净化走 DOMPurify 的 svg profile（039 FR-002/003：单一净化入口），远程
 * href / xlink:href 由 registerPurifyHooks 的 SVG 命名空间钩子剥除。
 *
 * 画不出东西的（空壳、畸形、只剩 <script>）降级回源码显示，不给「复制为图片」
 * 入口（047 FR-007）。
 */
function renderSvgFence(code: HTMLElement): boolean {
  const pre = code.closest("pre");
  if (!pre) return false;
  const source = code.textContent ?? "";
  const clean = DOMPurify.sanitize(source, {
    USE_PROFILES: { svg: true },
    // <style> 里的 @import / url(http…) 是外链向量（039 FR-002 要求移除），
    // DOMPurify 不清洗 style 的文本内容，只能在这里禁掉标签本身。
    FORBID_TAGS: ["script", "foreignObject", "style"],
  });
  let fig = pre.querySelector<HTMLDivElement>(".svg-figure");
  const svg = clean.trim() && /^\s*<svg[\s>]/i.test(clean) ? clean : "";
  if (!svg) {
    fig?.remove();
    code.style.display = "";
    syncGutter(pre);
    return false;
  }
  if (!fig) {
    fig = document.createElement("div");
    fig.className = "svg-figure";
    pre.insertBefore(fig, code);
  }
  fig.innerHTML = svg;
  const painted = fig.querySelector("svg");
  let ok = true;
  if (painted) {
    try {
      const bbox = (painted as SVGGraphicsElement).getBBox();
      ok = bbox.width > 0 && bbox.height > 0;
    } catch {
      // getBBox needs a rendered tree — wrap anyway and let the click report.
      ok = true;
    }
  } else {
    ok = false;
  }
  if (!ok) {
    // 画不出东西 → 降级回源码（和 Mermaid 的空图同构处理）。
    fig.remove();
    code.style.display = "";
    syncGutter(pre);
    return false;
  }
  code.style.display = "none";
  syncGutter(pre);
  const actions = pre.closest(".block-shell")?.querySelector(".block-actions");
  addImageCopyEntry(actions, () => fig?.querySelector("svg") ?? null, () => source);
  addBlockZoomEntry(actions, () => fig, languageLabel(code));
  return true;
}

/**
 * 040（补兑现）：``\latex / ```math 围栏渲染成展示级公式。
 *
 * 与 048 的 ```svg 围栏同构（同步渲染、失败降级回源码、挂复用的复制为图片入口）：
 *   - KaTeX 渲染成功 → 插 .latex-figure（内含 katex-display），源码隐藏；
 *   - 语法非法 / 空围栏 → 返回 false，由 049 的机制降级回源码（不给「复制为
 *     图片」入口，与画不出东西的 SVG 同构，047 FR-007）。
 *
 * 净化仍走 DOMPurify 单一入口（039/040 FR-002）：围栏里的内容是纯 LaTeX 文本，
 * KaTeX 输出是固定结构，转义由 KaTeX 自身完成，这里只把既有净化口径原样套上。
 * ``\$…$`$ 这类块级公式块与本路径并存互不干扰（那条在 marked 解析期就出图）。
 */
function renderLatexFence(code: HTMLElement): boolean {
  const pre = code.closest("pre");
  if (!pre) return false;
  const html = renderLatexDisplay(code.textContent ?? "");
  if (!html) {
    pre.querySelector(".latex-figure")?.remove();
    code.style.display = "";
    syncGutter(pre);
    return false;
  }
  const clean = DOMPurify.sanitize(html);
  if (!clean) {
    pre.querySelector(".latex-figure")?.remove();
    code.style.display = "";
    syncGutter(pre);
    return false;
  }
  let fig = pre.querySelector<HTMLDivElement>(".latex-figure");
  if (!fig) {
    fig = document.createElement("div");
    fig.className = "latex-figure";
    pre.insertBefore(fig, code);
  }
  fig.innerHTML = clean;
  code.style.display = "none";
  syncGutter(pre);
  const actions = pre.closest(".block-shell")?.querySelector(".block-actions");
  addImageCopyEntry(
    actions,
    () => fig?.querySelector(".katex-display") ?? fig,
    // 052：复制 LaTeX 原始公式串。优先 KaTeX 根元素上的 `data-latex-source`
    // （marked-katex 渲染时挂上），兜底 MathML annotation（渲染成功时存在）。
    () => {
      const katexEl = fig?.querySelector(".katex-display") ?? fig;
      if (!katexEl) return "";
      const attr = katexEl.getAttribute(LATEX_SOURCE_ATTR);
      if (attr) return attr;
      return katexEl.querySelector("annotation")?.textContent ?? "";
    },
  );
  addBlockZoomEntry(actions, () => fig, languageLabel(code));
  return true;
}

/**
 * 050: code 元素 → 它渲染出来的表格容器。
 *
 * 模块级 WeakMap：React 每帧重建 .markdown 的 innerHTML，旧的容器随旧元素一起
 * 消失（WeakMap 不会泄漏）；而「渲染 ⇄ 源码」切换时 code 元素不变，靠它认出
 * 同一个块该换掉哪张表 —— 不靠 DOM 结构猜（pre 的前一个兄弟是行号槽，不是表）。
 */
const csvTableWraps = new WeakMap<Element, HTMLDivElement>();

/**
 * 050: ```csv / ```tsv 围栏渲染成表格。
 *
 * 与 048 的 ```svg 围栏同构（同步渲染、失败降级回源码）：
 *   - 解析成功 → 插 .csv-table-wrap（内含 <table>，表头进 thead），源码隐藏；
 *   - 解析失败（这不是一张表）→ 返回 false，由 049 的机制降级回源码，
 *     「渲染」按钮点下去闪 ✗，不给点了没反应的按钮。
 *
 * 表格放在 .block-shell 里、pre **之外**（有自己的横向滚动容器）：放进 pre 会
 * 被 pre 的 overflow-x:auto 再套一层滚动，宽表两头不靠。
 *
 * 单元格一律用 textContent 写入：内容里的 HTML 不会被解析（FR-008）。
 */
function renderDelimitedTable(code: HTMLElement): boolean {
  const pre = code.closest("pre");
  if (!pre) return false;
  const source = code.textContent ?? "";
  const parsed = parseDelimited(source, langOf(code).toLowerCase());
  if (!parsed) return false;

  let wrap = csvTableWraps.get(code);
  if (!wrap || !wrap.isConnected) {
    wrap = document.createElement("div");
    wrap.className = "csv-table-wrap";
    // 插在 pre 之前：表格在上、源码在下（与 mermaid/svg 的观感一致）。
    pre.parentElement?.insertBefore(wrap, pre);
    csvTableWraps.set(code, wrap);
  }
  wrap.replaceChildren();

  // 截断标注（FR-005）：表格上方，如实告诉用户下面不是全部数据。
  for (const note of truncationNotes(parsed)) {
    const el = document.createElement("div");
    el.className = "csv-table-note";
    el.textContent = note;
    wrap.appendChild(el);
  }

  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const label of parsed.header) {
    const th = document.createElement("th");
    th.textContent = label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  for (const row of parsed.rows) {
    const tr = document.createElement("tr");
    for (const cell of row) {
      const td = document.createElement("td");
      td.textContent = cell;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);

  code.style.display = "none";
  // 表格在 pre **之外**（自己的横向滚动容器），pre 里只剩被隐藏的源码 ——
  // 不收起来的话，pre 的上下内边距会在表格底下留一条 16px 的空条
  // （实测：表格底 310、空 pre 底 326）。源码模式再把它放回来。
  pre.style.display = "none";
  syncGutter(pre);
  const actions = pre.closest(".block-shell")?.querySelector(".block-actions");
  addBlockZoomEntry(actions, () => wrap, languageLabel(code));
  return true;
}

/** 050: 截断标注的文案（行 / 列各一条）。 */
function truncationNotes(parsed: DelimitedTable): string[] {
  const notes: string[] = [];
  if (parsed.truncatedRows) {
    notes.push(
      i18n.t("markdown.tableRowsTruncated", {
        total: String(parsed.totalRows),
        shown: String(parsed.rows.length),
      }),
    );
  }
  if (parsed.truncatedCols) {
    notes.push(
      i18n.t("markdown.tableColsTruncated", {
        total: String(parsed.totalCols),
        shown: String(parsed.header.length),
      }),
    );
  }
  return notes;
}

/**
 * 049: 源码模式 —— 收起图形、显示源码、撤掉「复制为图片」入口。
 *
 * 这是「源码模式」的唯一入口（渲染失败降级也走这里），保证两种模式互斥：
 * 图形在，源码就不在；源码在，图形就不在。
 */
function showSourceBlock(pre: HTMLElement, code: HTMLElement) {
  pre.querySelector(".mermaid-figure")?.remove();
  pre.querySelector(".svg-figure")?.remove();
  // 040（补兑现）：围栏公式块同理（KaTeX 图形收起源码显示）
  pre.querySelector(".latex-figure")?.remove();
  // 050: CSV/TSV 表格不在 pre 内（在 .block-shell 里），按 code 精确移除。
  csvTableWraps.get(code)?.remove();
  csvTableWraps.delete(code);
  code.style.display = "";
  // 050: CSV 表格渲染时把空 pre 收起来了（见 renderDelimitedTable）——
  // 回到源码模式必须放回来，否则代码是「隐藏的」。
  pre.style.display = "";
  // 渲染标记作废：切回渲染模式时必须重新渲染（否则会被「已渲染过」跳过）。
  delete code.dataset.mermaidDone;
  pre.closest(".block-shell")?.querySelector(".copy-image-btn")?.remove();
  // 052: 「复制源码」与「复制为图片」同生共死（都是渲染成功才挂、切回源码都撤）。
  pre.closest(".block-shell")?.querySelector(".copy-source-btn")?.remove();
  // Issue #38: 放大入口也只属于渲染态；源码模式不提供放大。
  pre.closest(".block-shell")?.querySelector(".block-zoom-btn")?.remove();
  syncGutter(pre);
}

/**
 * 049: Mermaid 渲染（040 的渲染路径，提到模块级以便模式切换复用）。
 *
 * 返回 `true` 表示图形已就位；`false` 表示渲染失败（降级回源码）。
 *
 * **图形必须记住自己是从哪份源码画出来的**（`data-mermaid-marker`）：流式
 * 期间同一个块会被反复重建，同一份源码可能同时有多个渲染请求在飞，而
 * `renderMermaid` 的并发保护会让后来的请求直接返回 `null`。`null` 只说明
 * 「这次没画成」，**不代表屏幕上那张图是错的** —— 只有当图属于**另一份**
 * 源码（流式里源码变长了）时才能把它撤掉，否则刚画好的图会被后来的
 * `null` 请求拆掉，块永远停在源码上。
 */
async function renderMermaidBlock(code: HTMLElement, theme: MermaidTheme): Promise<boolean> {
  const pre = code.closest("pre");
  if (!pre) return false;
  const source = code.textContent ?? "";
  if (!source.trim()) return false;
  // The theme is part of the marker: switching the panel theme must
  // re-render the diagram in the new palette.
  const marker = `${theme}#${source}`;

  // 已经画好、且就是这份源码画出来的 → 认它，不必重画。
  const existing = pre.querySelector<HTMLDivElement>(".mermaid-figure");
  if (existing?.dataset.mermaidMarker === marker) {
    code.style.display = "none";
    syncGutter(pre);
    return true;
  }

  code.dataset.mermaidDone = marker;
  const svg = await renderMermaid(source, theme);
  if (!pre.isConnected) return false;
  // The rendered source must still be the block's CURRENT text: a late
  // resolution for an older streaming prefix must not paint its (wrong)
  // diagram over the grown block, nor heal a figure it does not own.
  const current = pre.querySelector("code.language-mermaid")?.textContent ?? "";
  if (current !== source) return false;
  // Nor may a late render of the PREVIOUS theme paint over the new one:
  // a theme switch starts a second render, which then owns this block.
  if (code.dataset.mermaidDone !== marker) return false;
  // 049: 用户在渲染途中切到了源码模式 → 这张图已经没人要了，不能再画出来。
  if (code.dataset.viewMode !== "render") return false;
  if (!svg) {
    // 047 找到的 040 流式遗留：a VALID streaming prefix rendered a
    // figure whose block later grew into a broken source — nothing
    // removed the stale figure, so the user saw a WRONG diagram with
    // the source hidden. The final (broken) render heals it: drop the
    // stale figure and show the source again (the action-bar button is
    // never appended for null renders, FR-007).
    const stale = pre.querySelector<HTMLDivElement>(".mermaid-figure");
    if (stale) {
      // 同一份源码的图已经画好了 → 这次只是撞上了并发保护，认它。
      if (stale.dataset.mermaidMarker === marker) {
        code.style.display = "none";
        syncGutter(pre);
        return true;
      }
      stale.remove();
      code.style.display = "";
      syncGutter(pre);
    }
    return false;
  }
  let fig = pre.querySelector<HTMLDivElement>(".mermaid-figure");
  if (!fig) {
    fig = document.createElement("div");
    fig.className = "mermaid-figure";
    pre.insertBefore(fig, code);
  }
  fig.innerHTML = svg;
  // 这张图属于哪份源码（换源码 / 换主题都要重画，见上面的说明）。
  fig.dataset.mermaidMarker = marker;
  code.style.display = "none";
  // 048: 源码隐藏了，行号槽也一起收起（槽量的是隐藏源码的行数）。
  syncGutter(pre);
  // Which mermaid theme the figure was drawn with — the diagram must
  // follow the panel, not stay a light-mode widget in a dark bubble.
  fig.dataset.mermaidTheme = mermaidBuiltInTheme() ?? "default";
  // 047: the figure landed after the effect ran — ride its pre's shared
  // action bar (degraded blocks never get a figure, hence no entry).
  const actions = pre.closest(".block-shell")?.querySelector(".block-actions");
  addImageCopyEntry(actions, () => fig!.querySelector("svg"), () => source);
  addBlockZoomEntry(actions, () => fig, languageLabel(code));
  return true;
}

/**
 * 049: 模式按钮的状态。
 *
 * - `aria-pressed=true` ⇔ **源码模式已锁定**（按钮高亮 = 「源码模式开着」，
 *   与「换行」按钮同构：文案是状态名，aria-pressed 表示该状态是否开启）。
 * - 按钮**永不置灰**：切到源码必须永远可用 —— 流式期间源码还没写完、
 *   渲染不出来是常态，把按钮灰掉等于「用户想看源码却不让看」。
 *   切不到渲染的情形（语法错的 Mermaid / 画不出的 SVG）由点击时闪 ✗ 告知。
 */
function setModeButton(shell: HTMLElement | null, source: boolean) {
  const btn = shell?.querySelector<HTMLButtonElement>(".code-source-btn");
  if (!btn) return;
  btn.setAttribute("aria-pressed", source ? "true" : "false");
  btn.classList.toggle("is-on", source);
}

/** 049: 换行开关只在「代码真的显示着」时有效（渲染成图时没有行可换）。 */
function setWrapEnabled(shell: HTMLElement | null, enabled: boolean) {
  const btn = shell?.querySelector<HTMLButtonElement>(".code-wrap-btn");
  if (btn) btn.disabled = !enabled;
}

/**
 * 049: 把一个块切到指定模式。
 *
 * `intent` 是**用户意图**（不是当前显示）：
 * - `render`：渲染成图（```svg / ```mermaid / ```csv / ```tsv / ```latex / ```math）；渲染不出来（降级）就落到源码，
 *   但**不**改写意图 —— 流式中源码还没写完时渲染失败是常态，等源码合法了
 *   自然会出图。
 * - `source`：显示源码、收起图形、换行开关可用。
 *
 * 返回值：请求的渲染模式是否真的渲染出来了（`false` = 这个块渲染不出来）。
 */
async function applyBlockViewMode(
  code: HTMLElement,
  theme: MermaidTheme,
  intent: ViewMode,
  index: number,
): Promise<boolean> {
  const pre = code.closest("pre");
  if (!pre) return false;
  const shell = pre.closest<HTMLElement>(".block-shell");
  const lang = langOf(code);
  // 渲染途中的竞态守卫：切走之后这张图就不该再画出来。
  code.dataset.viewMode = intent;
  let rendered = false;
  if (intent === "render") {
    const tag = lang.toLowerCase();
    rendered =
      tag === "svg"
        ? renderSvgFence(code)
        : tag === "csv" || tag === "tsv"
          ? renderDelimitedTable(code)
          : isLatexFenceLang(tag)
            ? renderLatexFence(code)
            : await renderMermaidBlock(code, theme);
    // 用户在渲染途中切到了源码 → 渲染结果作废（renderMermaidBlock 自查）。
    if (code.dataset.viewMode !== "render") return false;
  }
  if (!rendered) {
    // 源码模式，或渲染失败降级 —— 代码在屏幕上，换行开关就该可用。
    showSourceBlock(pre, code);
    applyWrap(pre, readWrapState(blockStateKey(lang, index, code.textContent ?? "")));
  }
  // 按钮显示的是**意图**：源码模式锁定 = 高亮。
  setModeButton(shell, intent === "source");
  setWrapEnabled(shell, !rendered);
  return intent === "source" ? true : rendered;
}

export default function Markdown({ text }: { text: string }) {
  registerPurifyHooks();
  const rendered = useMemo(() => {
    const tokens = marked.lexer(normalizeFootnoteDefs(text));
    // marked.parse() runs walkTokens after lexing; marked-footnote keeps
    // per-lexer state that walkTokens resets. Calling lexer directly without
    // this step leaks state between streaming prefixes (a `[^1]` reference
    // before its definition arrives crashes the next render).
    if (marked.defaults.walkTokens) {
      marked.walkTokens(tokens, marked.defaults.walkTokens);
    }
    const entries = sourceEntriesForTokens(tokens, (token) =>
      String(DOMPurify.sanitize(marked.parser([token]) as string, MARKDOWN_SANITIZE_OPTIONS)),
    );
    const rawHtml = marked.parser(tokens) as string;
    const html = stripDecorativeNewlines(
      String(DOMPurify.sanitize(rawHtml, MARKDOWN_SANITIZE_OPTIONS)),
    );
    return { html, entries };
  }, [text]);
  const { html, entries } = rendered;
  const ref = useRef<HTMLDivElement>(null);
  const copiedUntil = useRef<Map<number, number>>(new Map());
  const openFile = usePiStore((s) => s.openFile);
  const openSnippet = usePiStore((s) => s.openSnippet);
  const probePaths = usePiStore((s) => s.probePaths);
  // The panel theme drives the mermaid palette (2026-11-20): a diagram must
  // follow the bubble it is drawn in, not stay light in a dark IDE.
  const theme = usePiStore((s) => s.theme);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.querySelectorAll("pre code:not(.hljs)").forEach((el) => {
      hljs.highlightElement(el as HTMLElement);
    });
    // 049: 状态跟着增长的源码往前带（键随源码变长，早先的键只能靠前缀回溯
    // 认出来 —— 认出来后记到当前键上，下一次就不用再靠回溯）。
    const pres = Array.from(root.querySelectorAll("pre"));
    pres.forEach((pre, idx) => {
      const code = pre.querySelector("code");
      if (!code) return;
      carryForwardState(blockStateKey(langOf(code), idx, code.textContent ?? ""));
    });
    // Issue #38: pair every top-level rendered block with its original
    // Markdown source, then mount the hover Copy Markdown / Zoom bar.
    wrapMarkdownBlocks(root, entries);
    addMarkdownBlockActions(root);
    addCopyButtons(root, copiedUntil.current, openSnippet, theme);
    // Inline code tokens (`path.ts:12`) become clickable file links.
    // 20261204-221808 T12c：反引号 token 已由 `INLINE_FILE_RE` 严格锚定，不再叠加
    // 要求分隔符的 `classifyLink`——否则 `hello.py` 这类项目根下的单文件名会被
    // 挡掉（真机验收发现，后端探测其实完全正确）。
    root.querySelectorAll("code").forEach((el) => {
      if (el.closest("pre") || el.classList.contains("file-link") || el.closest(".file-link")) return;
      const hit = inlineCodePath(el.textContent ?? "");
      if (!hit) return;
      // `<code>` 本身挂不了 `href`（CEF 只认真链接），所以包一层 `<a>`：
      // 外层 `<a>` 承担 file-link 语义与 `pi-path:` href，内层 `<code>` 保持
      // 等宽样式。`el.closest(".file-link")` 已排除重复包裹。
      const anchor = document.createElement("a");
      markFileLink(anchor, hit.path, hit.line);
      el.parentNode?.insertBefore(anchor, el);
      anchor.appendChild(el);
    });
    // Plain-text path references outside code blocks too.
    linkifyTextNodes(root);
    // 20261204-221808 FR-6：目录候选 → 探测 → 只把真实目录回填成链接。
    // 探测未返回前不加链接样式（避免假链接与闪烁）。
    const candidates = collectDirCandidates(root);
    if (candidates.length > 0) {
      const paths = candidates.map((el) => el.dataset.dirCandidate ?? "");
      void probePaths(paths).then((results) => {
        const byPath = new Map(results.map((r) => [r.path, r]));
        for (const el of candidates) {
          // React 重挂载 / 流式重渲染后节点可能已不在文档里，忽略即可。
          if (!el.isConnected) continue;
          const probe = byPath.get(el.dataset.dirCandidate ?? "");
          if (probe?.kind !== "dir") continue;
          el.classList.add("file-link", "dir-link");
          el.dataset.path = el.dataset.dirCandidate ?? "";
          el.dataset.kind = "dir";
          // 目录候选是 `<a>`（见 collectDirCandidates）：确认成目录后才挂
          // `pi-path:` href，让原生右键菜单拿得到路径。
          if (el instanceof HTMLAnchorElement) el.href = piPathHref(el.dataset.dirCandidate ?? "");
          delete el.dataset.dirCandidate;
        }
      });
    }
    // 041 #9: ```diff block headers link their file path to ide.openFile.
    root.querySelectorAll("pre code.language-diff").forEach((el) => {
      linkifyDiffHeaders(el as HTMLElement);
    });
    // 047: 「复制为图片」 on the graphic render blocks.
    addImageCopyButtons(root);
    // 049: 默认渲染成图的块（```svg / ```mermaid）按当前模式呈现：
    // 渲染模式 → 出图、源码隐藏；源码模式 → 出源码、图形收起。
    // 渲染不出来（语法错的 mermaid / 画不出的 svg）落到源码，但不改写意图 ——
    // 流式中源码还没写完时渲染失败是常态，源码合法了自然出图。
    pres.forEach((pre, idx) => {
      const code = pre.querySelector("code");
      if (!code) return;
      const lang = langOf(code);
      if (!RENDERABLE_LANGS.has(lang.toLowerCase())) return;
      const mode = readViewMode(blockStateKey(lang, idx, code.textContent ?? ""));
      void applyBlockViewMode(code, theme, mode, idx);
    });
  }, [html, entries, openSnippet, theme, probePaths]);

  // One delegated handler covers links rendered via dangerouslySetInnerHTML.
  const onContainerClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const link = target.closest(".file-link");
    if (!(link instanceof HTMLElement)) return;
    const path = link.dataset.path;
    if (!path) return;
    e.preventDefault();
    // 20261204-221808 用户口径：页面上直接点击，**能用 IDE 打开才触发**；
    // 不能用 IDE 打开就**不要触发**——不打开系统目录、不闪 ✗、不留任何痕迹。
    // 目录不能在编辑器里打开，所以目录链接的左键什么都不做（右键菜单仍在）。
    if (link.dataset.kind === "dir") return;
    // 文件链接：IDE 拒绝（不存在 / 远程 / 无项目根）时同样不触发任何反馈。
    void openFile(path, Number(link.dataset.line ?? "0"));
  };

  /**
   * 20261204-221808（原生菜单改造）：链接上的右键**不再由前端接管**——
   * 交给 CEF 的原生菜单，Kotlin 的 `contextMenuHandler` 往里追加我们的项
   * （与 `feat/in-app-browser` 的 URL 链接菜单同一条通道）。
   *
   * 因此这里既不 `preventDefault` 也不 `stopPropagation`：拦掉就等于没有菜单。
   */
  const onContainerContextMenu = (_e: MouseEvent<HTMLDivElement>) => {
    // 故意留空：见上方说明。
  };

  return (
    <>
      <div
        className="markdown"
        ref={ref}
        onClick={onContainerClick}
        onContextMenu={onContainerContextMenu}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </>
  );
}
