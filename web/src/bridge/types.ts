/**
 * Wire types for the Java bridge envelope protocol.
 *
 * JS → Java request : { t: method, id: reqId, p: params }
 * Java → JS response: { t: "resp", id: reqId, ok: boolean, data? , error? }
 * Java → JS event   : { t: "event", name: eventName, data }
 */

export type BridgeEventName =
  | "pi"
  | "pi-state"
  // The pi version installed on disk — separate from the running process
  // version carried by "pi-state" (issue #6).
  | "pi-disk-version"
  | "ide"
  | "theme"
  | "font"
  | "queue"
  | "auth";

/**
 * Every method the Java side dispatches (keep in sync with
 * `BridgeService.dispatch`). Typing the name here makes a typo in a caller a
 * compile error instead of a runtime "unknown bridge method".
 */
export type BridgeMethod =
  | "ping"
  | "env"
  | "rpc.request"
  | "rpc.restart"
  | "models.reload"
  | "sessions.list"
  | "sessions.search"
  | "sessions.delete"
  | "sessions.rename"
  | "sessions.fork"
  | "sessions.exportHtml"
  | "files.list"
  | "files.saveTemp"
  | "files.exist"
  | "files.relpath"
  | "files.takeClipboard"
  | "ide.repaint"
  | "ide.composerFocus"
  | "ide.pickFiles"
  | "ide.openFile"
  // 20261204-221808: 文件/目录链接右键菜单。
  | "ide.revealPath"
  | "ide.probePaths"
  | "ide.pathCapabilities"
  | "ide.openSnippet"
  | "ide.showFileDiff"
  | "ide.openTerminal"
  | "config.getLastModel"
  | "config.setLastModel"
  | "config.getPrefs"
  | "config.setPrefs"
  | "approval.getPolicy"
  | "approval.setPolicy"
  | "status.publish"
  | "manage.env"
  | "manage.envDetect"
  | "manage.envInstall"
  | "manage.envCancelInstall"
  | "manage.envSetPath"
  | "manage.envSetNodePath"
  | "manage.mcpList"
  | "manage.mcpSessionState"
  | "manage.mcpProbe"
  | "manage.mcpTools"
  | "manage.mcpAdd"
  | "manage.mcpRemove"
  | "manage.mcpLogin"
  | "manage.mcpLogout"
  | "manage.mcpSetEnabled"
  // MCP edit (2026-12-12): the saved entry for the form, and the in-place rewrite.
  | "manage.mcpGet"
  | "manage.mcpUpdate"
  | "manage.packagesList"
  | "manage.packageInstall"
  | "manage.packageRemove"
  // 033: version check and gallery search; the single-package `pi update
  // <source>` RPC is gone — pi 1.5.0 rejects every notation (FR-004).
  | "manage.packageCheck"
  | "manage.marketSearch"
  | "manage.packageUpdateAll"
  | "manage.envUpdate"
  | "manage.modelsReadProvider"
  | "manage.providerGet"
  | "manage.providerSave"
  | "manage.providerDelete"
  | "manage.providerTest"
  | "manage.modelsOpenFile"
  | "manage.agentsList"
  | "manage.agentsOpen"
  | "manage.agentsCreate"
  | "manage.skillsList"
  | "manage.skillSetEnabled"
  | "manage.skillSetSourceEnabled"
  | "manage.skillToggleModelInvocation"
  | "manage.skillCreate"
  // spec 20261204-013800: prompt templates ('/commands' backed by *.md files)
  | "manage.promptsList"
  | "manage.promptRead"
  | "manage.promptSave"
  | "manage.promptDelete"
  | "manage.authOverview"
  | "manage.authCheck"
  | "manage.authLoginStart"
  | "manage.authLoginAnswer"
  | "manage.authLoginCancel"
  | "manage.authSet"
  | "manage.authDelete"
  | "manage.providerSetKey"
  | "manage.settingsRead"
  | "manage.settingsWrite"
  | "manage.envSnapshot"
  | "trust.get"
  | "trust.grant"
  | "trust.revoke"
  | "queue.get"
  | "queue.enqueue"
  | "queue.move"
  | "queue.remove"
  | "queue.restore"
  | "queue.promote"
  | "queue.pause"
  | "queue.resume"
  | "queue.clear"
  | "suggestion.generate";

export type AppTheme = "light" | "dark";
export type ThemePreference = "system" | "light" | "dark";

export interface EnvInfo {
  projectName: string;
  projectPath: string;
  theme: AppTheme;
  editorFontFamily: string;
  /** IDE logical editor font size (chat body / input / code). */
  editorFontSize?: number;
  /** IDE logical UI font size (tabs / buttons / menus / status bar). */
  uiFontSize?: number;
  /** IDE language (Locale.getDefault().language), e.g. "en" / "zh" (008). */
  locale?: string;
}

export interface ThemeEventData {
  theme: AppTheme;
}

export interface FontEventData {
  editorFontSize?: number;
  uiFontSize?: number;
}

export interface PiStateEvent {
  status: "notStarted" | "starting" | "running" | "exited";
  version?: string;
  message?: string;
  stderr?: string;
}

export interface Bridge {
  readonly kind: "jcef" | "mock";
  /** [timeoutMs] overrides the default deadline; 0 waits indefinitely. */
  request<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T>;
  onEvent(listener: (name: BridgeEventName, data: unknown) => void): void;
}

// ---------------------------------------------------------------------------
// 20261204-221808 文件/目录链接右键菜单。
// 存在性与类型一律由后端判定（§7.3），前端不得凭后缀猜。
// ---------------------------------------------------------------------------

/** `ide.probePaths` 单条结果。`kind` 是唯一权威的「文件 / 目录 / 不存在」。 */
export interface ProbeResult {
  path: string;
  exists: boolean;
  kind: "file" | "dir" | "none";
  absPath?: string;
  reason?: string;
}

/** `ide.pathCapabilities` —— 两项能力**不等价**（Linux 常见能开目录、不能选中）。 */
export interface PathCapabilities {
  canRevealFile: boolean;
  canOpenDirectory: boolean;
  fileManagerName: string;
}

/** `ide.revealPath` 结果。`reason` 在 `ok=false` 时必有。 */
export interface RevealResult {
  ok: boolean;
  absPath?: string;
  /** `select` = 定位并选中文件；`open` = 打开目录。 */
  mode?: "select" | "open";
  reason?: string;
}

/** Send an rpc command through the bridge and unwrap the pi response. */
export async function rpc<T = unknown>(
  bridge: Bridge,
  command: Record<string, unknown>,
): Promise<T> {
  const resp = await bridge.request<{ command?: string; success?: boolean; data?: T; error?: string }>(
    "rpc.request",
    { command },
  );
  if (!resp.success) {
    throw new Error(resp.error ?? "rpc command failed");
  }
  return resp.data as T;
}
