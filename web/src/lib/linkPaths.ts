/**
 * spec 20261204-221808 §7.1：链接文本的**分类**。
 *
 * 这里只回答「是不是文件系统路径」，**不做归一化**——分隔符语义、`~` 展开、
 * 相对/绝对基准、bash 虚拟路径、存在性全都依赖运行 OS 与项目根，前端拿不到
 * 权威信息（plan D3）。最终口径以 `ide.probePaths` 返回的 `kind` / `absPath` 为准。
 */

export type LinkClass = "fs-path" | "not-a-path";

/** 多字符 scheme（`https` / `file` / `mailto` …）。单字符盘符 `C:` 不算。 */
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]+:/;

/** 裸域名（`example.com/a`）与邮箱（`user@example.com`）。 */
const BARE_DOMAIN_RE = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(\/|$)/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

/** 明显不是路径的 token：无分隔符、无盘符、无 `~` 前缀。 */
const HAS_PATH_SHAPE_RE = /[\\/]|^[A-Za-z]:|^~/;

/**
 * 判定链接文本是否为文件系统路径。
 *
 * 排除项（§7.1）：任意 scheme、协议相对 `//`、`file://`、`mailto:`、裸域名、
 * 邮箱、含空格、无路径形状的 token。
 *
 * **注意**：含斜杠的 prose（`and/or`）与真目录（`src/components`）在这里**无法
 * 可靠区分**，因此一律放行为 `fs-path` 候选——不产生假链接的责任在后端：
 * 目录候选必须经 `ide.probePaths` 探测，只有 `kind=dir` 才成链接（§7.3
 * 「前端不得凭正则猜测」）。硬造前端启发式只会误杀真目录。
 */
export function classifyLink(text: string): LinkClass {
  if (!text || text.trim().length === 0) return "not-a-path";
  if (text.includes(" ")) return "not-a-path";

  // 协议相对 URL：必须先于 UNC 判定，且 UNC 用的是反斜杠。
  if (text.startsWith("//")) return "not-a-path";
  if (SCHEME_RE.test(text)) return "not-a-path";
  if (EMAIL_RE.test(text)) return "not-a-path";
  if (BARE_DOMAIN_RE.test(text) && !text.startsWith("~")) return "not-a-path";
  if (!HAS_PATH_SHAPE_RE.test(text)) return "not-a-path";

  return "fs-path";
}

/** 结尾 `:行` / `:行:列` 后缀（1–6 位数字）。只在结尾匹配，盘符 `C:` 不受影响。 */
const LINE_SUFFIX_RE = /:\d{1,6}(?::\d{1,6})?$/;

/**
 * 反引号 token 的路径形状：`^...$` 锚定，必须带扩展名（1–10 位字母数字），
 * 可带盘符 / `~` 前缀，可含 `/` `\`。**不要求分隔符**——`hello.py` 是合法 token。
 * 行号后缀支持 `:行` 与 `:行:列` 两段。
 */
const INLINE_FILE_RE =
  /^((?:[A-Za-z]:[\\/])?(?:~[\\/])?[A-Za-z0-9._\-\\/]+\.[A-Za-z0-9]{1,10})(?::(\d{1,6}(?::\d{1,6})?))?$/;

/** 互联网路径：任意 scheme、协议相对、裸域名、邮箱。反引号里也必须排除。 */
/** scheme 至少两个字符——单字符 `C:` 是 Windows 盘符，不是 scheme。 */
const SCHEME_ANY_RE = /^[a-zA-Z][a-zA-Z0-9+.-]+:/;
const PROTO_REL_RE = /^\/\//;
/**
 * 裸域名：`example.com/a`、`www.example.com/x.py`。**必须带路径分隔符**——
 * 否则 `hello.py` / `hello.py:12` 这类单文件名会被误判成域名（`name.tld` 形状
 * 相同）。反引号 token 已被 `INLINE_FILE_RE` 锚定为「带扩展名的单个 token」，
 * 所以这里只需排除**带路径的域名形式**。
 */
const BARE_DOMAIN_INLINE_RE = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+\//;
const EMAIL_ANY_RE = /^[^\s@]+@[^\s@]+$/;

/**
 * 反引号 token（`` `hello.py` `` / `` `src/App.tsx:42` ``）是否为文件路径。
 *
 * 与正文自动识别（`classifyLink`）的区别：反引号 token 已由 `INLINE_FILE_RE`
 * **严格锚定**（整段就是一个带扩展名的 token），所以**不再要求分隔符**——
 * `hello.py` 这种项目根下的单文件名必须能成链接。
 *
 * 真机验收（2026-12-05，PyCharm 2026.3）发现：`` `hello.py` `` 匹配了
 * `INLINE_FILE_RE`，却又被 `classifyLink`（要求分隔符/盘符/`~`）判成
 * `not-a-path` 而挡掉，而后端探测其实完全正确（`kind=file`）。这是前端多此一举。
 *
 * 仍然排除互联网路径：`https://example.com/a.ts` 也带扩展名，不能因为在反引号里
 * 就变成文件链接（§7.1）。是否真的存在仍由 `ide.probePaths` 决定。
 *
 * @returns 命中时返回 `{ path, line }`（`line` 可能为 `undefined`），否则 `null`。
 */
export function inlineCodePath(
  token: string,
): { path: string; line: string | undefined } | null {
  if (!token || token.includes(" ")) return null;
  // 互联网路径优先排除。**判定前必须先剥掉行号后缀**：`hello.py:12` 里的
  // `hello.py:` 形如 `scheme:`，不剥就会被 scheme 规则误杀（真机回归钉）。
  const bare = stripLineSuffix(token);
  if (PROTO_REL_RE.test(bare)) return null;
  if (SCHEME_ANY_RE.test(bare)) return null;
  if (EMAIL_ANY_RE.test(bare)) return null;
  if (BARE_DOMAIN_INLINE_RE.test(bare)) return null;

  const m = INLINE_FILE_RE.exec(token);
  if (!m) return null;
  return { path: m[1], line: m[2] };
}

/** 剥掉结尾的行号后缀；仅用于显示与预筛，最终以 `ide.probePaths` 为准。 */
export function stripLineSuffix(text: string): string {
  const stripped = text.replace(LINE_SUFFIX_RE, "");
  // 剥完只剩一个盘符（`C:`）说明剥错了——那是盘符不是行号。
  if (/^[A-Za-z]:$/.test(stripped)) return text;
  return stripped;
}

/**
 * 自定义 scheme：链接的 `href` 用它把路径带进 CEF 的原生右键菜单。
 *
 * 为什么需要它：CEF 的 `CefContextMenuParams.linkUrl` 只在目标是**真链接**
 * （有 `href`）时才有值，而我们的文件链接是 `<span data-path>`。加上这个
 * `href` 之后，`onBeforeContextMenu` 才拿得到路径，菜单才能走 CEF 原生模型
 * （与 `feat/in-app-browser` 的 URL 链接菜单同一条通道）。
 *
 * 它**不是**可导航的地址：Kotlin 的 `linkHandler` 见到 `pi-path:` 一律取消导航，
 * 前端左键也 `preventDefault`。
 */
export const PI_PATH_SCHEME = "pi-path:";

/** 路径 → `pi-path:<encoded>`（`encodeURIComponent` 保证反斜杠 / 空格 / 中文安全）。 */
export function piPathHref(path: string): string {
  return `${PI_PATH_SCHEME}${encodeURIComponent(path)}`;
}

/** `pi-path:<encoded>` → 原始路径；不是这个 scheme 返回 `null`。 */
export function parsePiPathHref(href: string | null | undefined): string | null {
  if (!href || !href.startsWith(PI_PATH_SCHEME)) return null;
  const encoded = href.slice(PI_PATH_SCHEME.length);
  try {
    const decoded = decodeURIComponent(encoded);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}
