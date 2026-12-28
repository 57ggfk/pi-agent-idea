import type { Bridge, BridgeEventName } from "./types";
import { KNOWN_PROVIDERS } from "../lib/knownProviders";
import { describeTemplate, frontmatterBalanced, validatePromptName } from "../lib/prompts";

type Listener = (name: BridgeEventName, data: unknown) => void;

/** Query-string knobs for e2e; null outside a browser (vitest). */
function query(): URLSearchParams | null {
  return typeof location !== "undefined" ? new URLSearchParams(location.search) : null;
}

/**
 * `?fail=<name>[:<count>][,<name>[:<count>]...]` — makes the first `count`
 * requests for that name fail (default 1). Names are the spec-003 source ids
 * (`files`, `commands`, `models`, `thinkingLevels`, `policy`, `prefs`,
 * `sessions`, `stats`) plus `prompt`.
 *
 * A *finite* failure budget is the point: "fail once, then work" is what makes
 * "Retry recovers in place" testable, and it keeps a multi-step test honest
 * about how many attempts it really made.
 */
/** Registry per install source; `default` deliberately has none. */
const MOCK_REGISTRIES: Record<string, string> = {
  official: "https://registry.npmjs.org",
  china: "https://registry.npmmirror.com",
};

function mockSources() {
  return [
    { id: "default", registry: "" },
    { id: "official", registry: MOCK_REGISTRIES.official },
    { id: "china", registry: MOCK_REGISTRIES.china },
  ];
}

/**
 * `?setup=missing|nonode` turns the mock machine into one the setup card has to
 * deal with, so the card (and its registry options) can be driven through the
 * real UI instead of only unit-tested. `?npmregistry=<url>` stands in for a
 * corporate `npm config get registry`.
 */
function mockSetup(state: string, npmRegistry: string) {
  // 028: `nonode` = neither node nor npm (the vendor-script target); `nodeold`
  // = a Node below the corrected 22.19 gate; everything else = current node.
  const nodeless = state === "nonode";
  const nodeold = state === "nodeold";
  const nodeVersion = nodeless ? "" : nodeold ? "v20.11.0" : "v22.19.0";
  const nodeOk = !nodeless && !nodeold;
  return {
    ok: true,
    node: nodeless
      ? { found: false, path: "", version: "" }
      : { found: true, path: "/usr/local/bin/node", version: nodeVersion },
    npm: nodeless
      ? { found: false, path: "", version: "" }
      : { found: true, path: "/usr/local/bin/npm", version: "10.0.0" },
    pi: { found: false, path: "", version: "" },
    nodeMajor: nodeless ? null : nodeold ? 20 : 22,
    nodeVersion,
    nodeOk,
    minNode: "22.19",
    installBlocker: nodeless ? "no-node" : nodeold ? "node-version" : "",
    scriptSupported: true,
    canInstall: nodeOk,
    piPackage: "@earendil-works/pi-coding-agent",
    agentDir: "/tmp/mock-home/.pi/agent",
    customPath: "",
    sources: mockSources(),
    defaultSource: "default",
    customSource: "custom",
    npmRegistry,
    needsSetup: true,
  };
}

function parseFailPlan(raw: string | null | undefined): Map<string, number> {
  const plan = new Map<string, number>();
  if (!raw) return plan;
  for (const entry of raw.split(",")) {
    const [name, count] = entry.split(":");
    if (!name) continue;
    const n = count === undefined ? 1 : Number(count);
    plan.set(name.trim(), Number.isFinite(n) && n > 0 ? n : 1);
  }
  return plan;
}

/**
 * `?slow=files:800` delays the first request for that name by 800 ms. The
 * "loading" state is otherwise a single microtask and impossible to assert.
 */
function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// -- 033 package fixtures -----------------------------------------------------

/** `npm:name` vs `npm:name@1.2.3` compare on the name part only. */
function sameNpmSource(line: string, source: string): boolean {
  return stripVersionSuffix(line) === stripVersionSuffix(source);
}

/** `npm:x@1.2.3` → `npm:x`; other schemes keep their tail (mock-only aid). */
function stripVersionSuffix(source: string): string {
  const at = source.lastIndexOf("@");
  return at > source.indexOf(":") + 1 && /@[\w.+-]+$/.test(source)
    ? source.slice(0, at)
    : source;
}

/** `npm:x@1.2.3` → `1.2.3`, else undefined. */
function versionSuffix(source: string): string | undefined {
  const m = /@([\w.+-]+)$/.exec(source);
  return m?.[1];
}

/** TS twin of PiPackages.webRepoUrl — the mock mirrors backend shaping. */
function webRepoUrl(raw: string): string {
  let url = raw.trim();
  const sh = /^(github|gitlab|bitbucket):(.+)$/.exec(url);
  if (sh) url = `https://${sh[1]}.com/${sh[2]}`;
  else if (url.startsWith('git@') && url.includes(':')) return '';
  url = url.replace(/^git\+/, '');
  if (url.startsWith('git://')) url = 'https://' + url.slice('git://'.length);
  else if (url.startsWith('ssh://')) {
    const body = url.slice('ssh://'.length);
    const host = body.split('/')[0].split('@').pop() ?? '';
    const path = body.includes('/') ? body.slice(body.indexOf('/') + 1) : '';
    if (!host || !path) return '';
    url = `https://${host}/${path}`;
  } else if (!url.startsWith('https://') && !url.startsWith('http://')) return '';
  return url.replace(/\.git$/, '');
}
function bumpVersion(version: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) return version;
  return `${m[1]}.${Number(m[2]) + 1}.0`;
}

/** The gallery the market tab renders: 137 deterministic entries (P15 shape). */
function marketFixture(): Array<{
  name: string;
  version: string;
  description: string;
  author: string;
  downloads: number;
  updated: string;
  badges: string[];
  linkNpm: string;
  linkRepo: string;
}> {
  const curated = [
    {
      name: "billion-context",
      version: "0.1.213",
      description: "A context-compression plugin for pi and other agents",
      author: "ranxianglei",
      downloads: 3257276,
      updated: "2026-11-13T16:02:38.501Z",
      badges: ["package"],
      linkNpm: "https://www.npmjs.com/package/billion-context",
      linkRepo: "git+https://github.com/ranxianglei/billion-context.git",
    },
    {
      name: "pi-mcp-adapter",
      version: "7.0.1",
      description: "Bridge MCP servers into pi sessions",
      author: "nicobailon",
      downloads: 41230,
      updated: "2026-11-10T08:00:00.000Z",
      badges: ["package"],
      linkNpm: "https://www.npmjs.com/package/pi-mcp-adapter",
      linkRepo: "git+https://github.com/nicobailon/pi-mcp-adapter.git",
    },
    {
      name: "pi-web-access",
      version: "0.47.0",
      description: "Give pi web search and fetch tools",
      author: "nicobailon",
      downloads: 128004,
      updated: "2026-11-12T09:30:00.000Z",
      badges: ["extension"],
      linkNpm: "https://www.npmjs.com/package/pi-web-access",
      linkRepo: "git+https://github.com/nicobailon/pi-web-access.git",
    },
    {
      name: "pi-subagents",
      version: "0.88.1",
      description: "Spawn focused subagents from a pi session",
      author: "nicobailon",
      downloads: 96012,
      updated: "2026-11-11T21:00:00.000Z",
      badges: ["package"],
      linkNpm: "https://www.npmjs.com/package/pi-subagents",
      linkRepo: "git+https://github.com/nicobailon/pi-subagents.git",
    },
    {
      name: "openwiki",
      version: "0.9.0",
      description: "Wikipedia research skills for pi",
      author: "langchain-ai",
      downloads: 2561,
      updated: "2026-11-05T12:00:00.000Z",
      badges: ["package"],
      linkNpm: "https://www.npmjs.com/package/openwiki",
      linkRepo: "git+https://github.com/langchain-ai/openwiki.git",
    },
  ];
  const filler = Array.from({ length: 132 }, (_, i) => {
    const n = i + 6;
    const name = `pi-sample-${String(n).padStart(3, "0")}`;
    return {
      name,
      version: `1.${n}.0`,
      description: `Sample gallery package number ${n} for pagination tests`,
      author: `mock-author-${n % 5}`,
      downloads: n * 1000,
      updated: "2026-11-01T00:00:00.000Z",
      badges: n % 7 === 0 ? ["extension"] : ["package"],
      linkNpm: `https://www.npmjs.com/package/${name}`,
      linkRepo: `git+https://github.com/mock/${name}.git`,
    };
  });
  return [...curated, ...filler].map((p) => ({ ...p, linkRepo: webRepoUrl(p.linkRepo) }));
}

/** The keys the MCP form owns; every other key on an entry is preserved. */
const MCP_FORM_OWNED_KEYS = [
  "command", "args", "env", "cwd", "url", "headers", "exposure", "description", "type",
];

/** pi's exposure vocabulary; anything else is a typo, not a new mode. */
const MCP_EXPOSURES = new Set(["codemode", "deferred", "direct", "hidden"]);

/** bridge method / rpc command → the source id it feeds (spec 003). */
const METHOD_SOURCE: Record<string, string> = {
  "files.list": "files",
  "sessions.list": "sessions",
  // 024: a dedicated source id so `?slow=sessionsFork:…` can hold ONLY the
  // fork (sessions.list shares the "sessions" source and must stay fast).
  "sessions.fork": "sessionsFork",
  "approval.getPolicy": "policy",
  "config.getPrefs": "prefs",
};

const COMMAND_SOURCE: Record<string, string> = {
  get_commands: "commands",
  get_available_models: "models",
  get_available_thinking_levels: "thinkingLevels",
  get_session_stats: "stats",
};

const MOCK_PROJECT_PATH = "/tmp/mock-project";
const MOCK_TRUST_STORE = "/tmp/mock-home/.pi/agent/trust.json";

/** The four project-local categories pi gates on trust. */
const MOCK_TRUST_RESOURCES = [
  { type: "skills", label: "Project skills", path: `${MOCK_PROJECT_PATH}/.pi/skills` },
  { type: "mcp", label: "MCP servers", path: `${MOCK_PROJECT_PATH}/.pi/mcp.json` },
  { type: "settings", label: "Project settings", path: `${MOCK_PROJECT_PATH}/.pi/settings.json` },
  { type: "extensions", label: "Extensions", path: `${MOCK_PROJECT_PATH}/.pi/extensions` },
] as const;

interface MockModel {
  id: string;
  name: string;
  provider: string;
  contextWindow: number;
  reasoning: boolean;
}

/**
 * In-memory pi simulator used outside the IDE (vite dev server and Playwright
 * frontend e2e). Mirrors the subset of the RPC protocol the UI relies on so
 * the same React code runs with and without the IDE.
 */
export class MockBridge implements Bridge {
  readonly kind = "mock" as const;

  /**
   * 20261204-221808: 探测结果 / 能力 / 远程后端的 knob。
   *
   * e2e 与 vitest 都通过 [setPathKnobs] 注入——vitest 下 `location` 不存在，
   * `query()` 返回 null，所以不能只靠 query 参数。
   */
  private pathKnobs: {
    probe: Record<string, "file" | "dir" | "none">;
    capabilities: { canRevealFile: boolean; canOpenDirectory: boolean };
    remote: boolean;
  } = {
    probe: {},
    capabilities: { canRevealFile: true, canOpenDirectory: true },
    remote: false,
  };

  setPathKnobs(knobs: {
    probe?: Record<string, "file" | "dir" | "none">;
    capabilities?: { canRevealFile: boolean; canOpenDirectory: boolean };
    remote?: boolean;
  }): void {
    if (knobs.probe) this.pathKnobs.probe = { ...this.pathKnobs.probe, ...knobs.probe };
    if (knobs.capabilities) this.pathKnobs.capabilities = { ...knobs.capabilities };
    if (knobs.remote !== undefined) this.pathKnobs.remote = knobs.remote;
  }

  private seq = 0;
  /**
   * 20261204-221808: 最近一次 `ide.revealPath` 收到的路径。
   *
   * sessionStorage 的 echo 在浏览器里给 e2e 用；vitest 是 node 环境，没有
   * sessionStorage，所以另存一份内存回显供单测断言。
   */
  lastRevealPath: string | null = null;
  /** Issue #36: last snapshot published to the Kotlin status bar popup. */
  lastStatusSnapshot: Record<string, unknown> | null = null;
  /** 024: monotonic counter for list-level fork file names. */
  private forkSeq = 0;
  private listeners: Listener[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];

  private isStreaming = false;
  private currentModel: MockModel = MOCK_MODELS[0];
  private thinkingLevel = "medium";
  private messageCount = 0;
  private aborted = false;
  private emittedForPrompt = false;
  private sessionSeq = 0;
  private autoCompactionEnabled = true;
  private autoRetryEnabled: boolean | null = null;
  private themePreference: "system" | "light" | "dark" = "system";
  /** Issue #37: e2e can inject IDE logical font sizes via ?editorFontSize / ?uiFontSize. */
  private editorFontSize: number = (() => {
    const raw = query()?.get("editorFontSize");
    const n = raw == null ? NaN : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 13;
  })();
  private uiFontSize: number = (() => {
    const raw = query()?.get("uiFontSize");
    const n = raw == null ? NaN : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 13;
  })();
  private fontSizePreference: string = (() => {
    try {
      return localStorage.getItem("pi-agent.font-size-preference") ?? "medium";
    } catch {
      return "medium";
    }
  })();
  private chatWidthPreference: string = (() => {
    try {
      return localStorage.getItem("pi-agent.chat-width-preference") ?? "medium";
    } catch {
      return "medium";
    }
  })();
  /** Language preference mirror (spec 008 FR-001); persisted via setPrefs. */
  private languagePreference: string = (() => {
    try {
      // Same key the store writes: survives reloads in standalone runs the
      // way PiUserPrefs does inside the IDE.
      return localStorage.getItem("pi-agent.language-preference") ?? "system";
    } catch {
      return "system";
    }
  })();
  /** Issue #39 streaming send mode; localStorage fallback for standalone runs. */
  private sendModePreference: "immediate" | "steer" | "followUp" = (() => {
    const raw = (() => {
      try {
        return globalThis.localStorage?.getItem("pi-agent.send-mode") ?? null;
      } catch {
        return null;
      }
    })();
    return raw === "immediate" || raw === "followUp" ? raw : "steer";
  })();
  // Project trust. Defaults to trusted so the standalone UI looks like a
  // normal working project; `?trusted=0` exercises the untrusted banner and
  // `?trust=broken` the unreadable-store path.
  private projectTrusted = query()?.get("trusted") !== "0";
  private readonly trustBroken = query()?.get("trust") === "broken";
  // Mirrors the plugin default (auto-approve). ?approval=1 starts in "ask" so
  // the gated approval-card specs still see a dialog.
  private approvalMode: "ask" | "yolo" =
    typeof location !== "undefined" && new URLSearchParams(location.search).has("approval")
      ? "ask"
      : "yolo";
  /** Resolver of the currently pending approval/dialog request, if any. */
  private approvalResolve: ((answer: boolean | string | null) => void) | null = null;
  // Approval gating for the bash tool call, enabled via ?approval=1 so the
  // existing specs keep the ungated timing.
  private readonly approvalScenario =
    typeof location !== "undefined" && new URLSearchParams(location.search).has("approval");
  /**
   * `?dialog=select|input|editor` — a run that asks a non-confirm question, the
   * way a pi extension does through ctx.ui.select/input/editor. The answer is
   * echoed into the transcript so a spec can assert it made the round trip.
   */
  private readonly dialogScenario =
    typeof location !== "undefined" ? new URLSearchParams(location.search).get("dialog") : null;
  /**
   * `?panel=1` — status-panel fixtures ride one scripted run (plan U5):
   * write + edit×2 in authoritative argsJson shapes (output expectations: 3
   * paths, one of them ×2), a setStatus appear→clear pair, and
   * setWidget(subagent-async) in three frames ≥250ms apart (the throttle
   * window) so each lands in the store on its own. `?panel=todo` — one todo
   * toolcall snapshot (5 items: 2✓ 1◌ 2○). Queue events stay untouched
   * (FR-005: the queue never enters the panel).
   */
  private readonly panelScenario =
    typeof location !== "undefined" ? (query()?.get("panel") ?? "") : "";
  /**
   * `?toolError=1` —— 让默认 edit 调用以**错误**结果收场。
   * write / edit 成功时不渲染输出块，失败时输出是唯一的错误原因，必须留下：
   * 没有这个开关，「失败仍显示输出」这条断言在 e2e 里就永远绿不了。
   */
  /**
   * `?longPath=1` —— 把默认 edit 的目标路径换成「深目录 + 长文件名」，
   * 验证头部少了时长之后路径仍走 ellipsis 省略、不把右侧 ±计数挤走
   *（spec 20261207-124311-edit-count-position FR-5）。
   */
  private readonly longPathScenario =
    typeof location !== "undefined" && new URLSearchParams(location.search).has("longPath");
  private readonly toolErrorScenario =
    typeof location !== "undefined" ? (query()?.get("toolError") ?? "") : "";
  /**
   * FR-011 channel D: the transcript records of two sub-agent runs — a
   * background one (subagent-notify → details.runs[]) and a foreground one
   * (subagent tool result → details.results[]). The shapes are
   * pi-subagents' own (extension-api.md:666 / :157). Seeded at construction so
   * the boot replay already carries them — the panel must show the runs even
   * before the user sends anything.
   */
  /**
   * FR-011 channel D: the sub-agent records this session produced. They
   * travel as EVENTS while the run happens — a `message_end` carrying the
   * `subagent-notify` custom message (background), and the `subagent` tool's
   * `tool_execution_end` (foreground). pi delivers them the same way
   * (agent-session.js:823 / :1590), so the panel learns about a sub-agent
   * while it runs, not only after a replay.
   *
   * Kept as data so the mock can emit both the live events and the replayed
   * transcript records.
   */
  private subagentRecords: unknown[] = [];
  // Transcript of the current branch. Kept so get_messages / fork behave like
  // pi 1.5.0 (measured, see specs/007-message-fork/fork-semantics.json): a fork
  // branches *before* the chosen user entry, so that entry and everything after
  // it belong to the abandoned side of the tree.
  private history: Array<{ role: "user" | "assistant"; content: unknown; entryId?: string }> = [];
  private forkEntries: Array<{ entryId: string; text: string }> = [];
  private entrySeq = 0;
  /** `?cancelfork=1` — a pi extension cancels the branch (007 US1-7). */
  private readonly cancelFork = query()?.get("cancelfork") === "1";
  /** `?sessname=` — get_state reports this session name (018 US7 e2e). */
  private readonly sessNameKnob = query()?.get("sessname");
  /** `?md=table` — the mock reply is a markdown table (018 US4 e2e). */
  private readonly mdKnob = query()?.get("md");
  /** The session file the live transcript belongs to (fork / switch target). */
  private currentFile: string | null = null;
  /** Saved transcripts per session file, so switching back restores them. */
  private snapshots = new Map<
    string,
    {
      history: Array<{ role: "user" | "assistant"; content: unknown; entryId?: string }>;
      forkEntries: Array<{ entryId: string; text: string }>;
    }
  >();
  /** Prompt → times sent. Drives the "regenerated answer differs" scenario. */
  private promptCounts = new Map<string, number>();
  // `?fail=prompt` rejects the first prompt so the error-visibility path (spec
  // 003) has an item-error to render; nothing else can produce one in the UI.
  private readonly failPlan = parseFailPlan(query()?.get("fail"));
  /** How many failures each name has already served. */
  private failServed = new Map<string, number>();
  /** `?slow=files:800` — first request for that name is held back (loading state).
   *  021 T315: the same knob also accepts rpc command names
   *  (`?slow=switch_session:1200,get_messages:400`), so the switch timing
   *  thresholds can be asserted without a slow machine. */
  private readonly slowPlan = parseFailPlan(query()?.get("slow"));
  private slowServed = new Map<string, number>();
  private slowCommands = new Map<string, number>();
  /**
   * `?slowN=get_messages#2:1000` delays the *Nth* call of a command (026 US2).
   * The boot replay already spends the one-shot `?slow=` on `get_messages` /
   * `get_state` (init replays the transcript), so a scenario that needs the
   * switch's own read to land late must address it by call number.
   */
  private readonly slowNPlan = (() => {
    const plan = new Map<string, number>();
    for (const entry of (query()?.get("slowN") ?? "").split(",")) {
      const [name, nth, ms] = entry.split(":");
      if (!name || !nth || !ms) continue;
      const n = Number(nth);
      const delay = Number(ms);
      if (Number.isFinite(n) && n >= 1 && Number.isFinite(delay) && delay > 0) {
        plan.set(`${name.trim()}#${n}`, delay);
      }
    }
    return plan;
  })();
  private commandCalls = new Map<string, number>();
  /** `?failcmd=switch_session` — fails the first call of that rpc command, so
   *  the optimistic-switch rollback (021 US3) has a failure to roll back. */
  private readonly failCmdPlan = parseFailPlan(query()?.get("failcmd"));
  private failCmdServed = new Map<string, number>();
  /** `?hang=switch_session` — the first call(s) of that rpc command never
   *  answer at all (026 US1): not an error, not a delay, a swallowed response.
   *  Only a local deadline can converge a page in this state. */
  private readonly hangPlan = parseFailPlan(query()?.get("hang"));
  private hangServed = new Map<string, number>();
  /** `?unsupported=policy` — that source answers `not_implemented` (FR-009). */
  private readonly unsupported = new Set(
    (query()?.get("unsupported") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  /** `?files=volatile` — the file list loses one entry after the first read. */
  private readonly volatileFiles = query()?.get("files") === "volatile";
  private fileReads = 0;
  /** 044: fake temp-file sequence for files.saveTemp. */
  private saveTempSeq = 0;
  /** `?drop=a,b` — the first `files.takeDrop` returns these, then nothing. */
  private dropConsumed = false;
  /** `?install=hang` — the in-flight install, resolvable only by a cancel. */
  private pendingInstall: { output: string; resolve?: (cancelled: boolean) => void } | null = null;
  /**
   * `?pistate=1` — report starting → running, so auto-recovery can be observed.
   * `?pistate=notice` / `?pistate=exited` — 051's two new pi-state shapes
   * (the stale-model notice, the exit cause).
   */
  private readonly piStateFixture = query()?.get("pistate") ?? "";
  private readonly reportPiState = this.piStateFixture !== "";
  /** `?longerror=1` — pad bridge errors past the 200-char summary limit (FR-011). */
  private readonly longErrors = query()?.get("longerror") === "1";
  // MCP servers as `pi mcp list --json` reports them: a disabled entry stays in
  // the list with `state: "disabled"` and `enabled: false` (checked against pi
  // 1.4.0), which is what lets the panel offer a switch instead of a re-add form.
  private mcpServers: Array<Record<string, unknown>> = [
    { name: "filesystem", state: "connected", toolCount: 11, enabled: true, scope: "global" },
    { name: "docs", state: "needs-login", enabled: true, scope: "global" },
    { name: "internal-tools", state: "disabled", enabled: false, scope: "project" },
    // The plugin's own session-level server (spec 20261211-145322): read-only,
    // provided by the running IDE, so it is in no config file. `auto` is the
    // 2026-12-14 contract field — the panel announces that the row was
    // registered without the user ticking anything, so the mock has to carry
    // it or the e2e would render a banner the real backend never sends.
    {
      name: "jetbrains",
      state: "connected",
      enabled: true,
      scope: "session",
      transport: "http",
      url: "http://127.0.0.1:64342/stream",
      exposure: "deferred",
      readonly: true,
      ideAvailable: true,
      auto: true,
      source: "JetBrains IDE (this session)",
    },
  ];
  /**
   * The saved entries as the backend's file holds them, keyed by
   * `${scope}:${name}` — including the keys the form does not own
   * (`timeout`, `toolExposure`, `oauth`), so an edit can be shown to leave
   * them alone (the real write is [PiMcpConfig.updateServer]).
   */
  private mcpConfigs = new Map<string, Record<string, unknown>>([
    [
      "global:filesystem",
      {
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
        env: { FS_ROOT: "/tmp/mock-project" },
        cwd: "/tmp/mock-project",
        description: "Read and write files",
        exposure: "deferred",
        timeout: 30,
        toolExposure: { read_file: "direct" },
      },
    ],
    [
      "global:docs",
      {
        url: "https://docs.example.com/mcp",
        headers: { Authorization: "Bearer mock" },
        description: "Search the product docs",
        exposure: "direct",
        oauth: { clientId: "mock-client" },
      },
    ],
    [
      "project:internal-tools",
      {
        command: "uvx",
        args: ["internal-tools"],
        description: "Internal tooling",
        exposure: "deferred",
        enabled: false,
      },
    ],
  ]);
  private readonly addedMcpVm = new Set<string>();
  /** `?mcpoverride=1` — the write lands but another layer still decides the value. */
  private readonly mcpOverride = query()?.get("mcpoverride") === "1";
  /**
   * `?mcpprobe=timeout|auth|format|spawn|protocol|unknown` — the shape the
   * connection test reports (spec 20261209-110300 US4). Empty/unset = a clean
   * success, matching the real IDE server probe (59 tools, ~40ms).
   */
  private readonly mcpProbeKnob = query()?.get("mcpprobe") ?? "";
  /**
   * `?mcptools=deferred|direct|rich|empty` — the tool catalog shape the tab
   * renders (spec 20261209-110300 US5). "rich" ships three tools with nested
   * schemas so the param table has rows; deferred/direct drive the hint bar.
   */
  private readonly mcpToolsKnob = query()?.get("mcptools") ?? "";
  /**
   * `?mcpsession=portunknown|ideoff|off` — what this IDE's own MCP server is
   * doing right now (2026-12-14 auto registration). The default row is the
   * live, automatically connected one; these three are the states the panel
   * has to explain instead of failing silently:
   *
   *  - `portunknown`: the IDE's MCP server is on, its port is not published
   *    yet — the row is pending and carries the backend's hint key;
   *  - `ideoff`: the IDE's MCP server is off — the row is unavailable and
   *    says where to turn it on;
   *  - `off`: the master switch is off — there is no session row at all.
   */
  private readonly mcpSessionKnob = query()?.get("mcpsession") ?? "";
  /** Session-level master switch (mutable via the card toggle — Issue #49). */
  private sessionMasterEnabled = query()?.get("mcpsession") !== "off";
  /** Reported by manage.env; bumped by a successful manage.envUpdate. */
  private piVersion = "1.4.0-mock";
  /** Installed packages as `pi list` source lines; the structured entries the
   *  panel consumes are derived per call (033). A version-pinned install moves
   *  the line's version. `?pkgs=2` adds a git package, `?pkgs=0` empties the
   *  list (the empty state its button must refuse), and `?pkgbroken=1` adds a
   *  source line without a resolved path — the "declared but not installed /
   *  files missing" shape (probe P13/P18). */
  private packages = [
    ...(query()?.get("pkgs") === "0" ? [] : ["npm:@example/pi-tools@1.0.0"]),
    ...(query()?.get("pkgs") === "2" ? ["git:github.com/example/pi-git-pkg@0.3.0"] : []),
    ...(query()?.get("pkgbroken") === "1" ? ["npm:@example/pi-broken"] : []),
  ];
  /** spec 20261204-013800: prompt templates — the '/name' slash commands. */
  private mockPrompts: Array<{
    name: string;
    scope: "user" | "project";
    path: string;
    displayPath: string;
    text: string;
  }> = [
    {
      name: "review",
      scope: "user",
      path: "/tmp/mock-home/.pi/agent/prompts/review.md",
      displayPath: "~/.pi/agent/prompts/review.md",
      text: "---\ndescription: Review the diff against the spec.\nargument-hint: <files>\n---\n# Review the diff\n",
    },
    {
      name: "commit-msg",
      scope: "user",
      path: "/tmp/mock-home/.pi/agent/prompts/commit-msg.md",
      displayPath: "~/.pi/agent/prompts/commit-msg.md",
      text: "# Write a concise commit message\n",
    },
    {
      name: "release-notes",
      scope: "project",
      path: "/tmp/mock-project/.pi/prompts/release-notes.md",
      displayPath: "/tmp/mock-project/.pi/prompts/release-notes.md",
      text: "---\ndescription: Draft release notes from the commit range.\n---\n# Release notes\n",
    },
  ];
  /** 034: skill fixture state — grouped sources, switches and external dirs. */
  private mockSkills: Array<{
    name: string;
    description: string;
    path: string;
    displayPath?: string;
    scope: "user" | "project";
    source: "user-pi" | "user-agents" | "project-pi" | "project-agents" | "package" | "external";
    disableModelInvocation: boolean;
    enabled: boolean;
    duplicate: boolean;
  }> = [
    {
      name: "pdf-tools",
      description: "Extract text and tables from PDF files.",
      path: "/tmp/mock-home/.pi/agent/skills/pdf-tools",
      scope: "user",
      source: "user-pi",
      disableModelInvocation: false,
      enabled: true,
      duplicate: false,
    },
    ...(query()?.get("skills") === "rich"
      ? [
          {
            name: "beta-skill",
            description: "Excluded via a settings entry (the hard switch demo).",
            path: "/tmp/mock-home/.pi/agent/skills/beta-skill",
            displayPath: "~/.pi/agent/skills/beta-skill",
            scope: "user" as const,
            source: "user-agents" as const,
            disableModelInvocation: false,
            enabled: false,
            duplicate: false,
          },
          {
            name: "manual-skill",
            description: "Only reachable through /skill:manual-skill.",
            path: "/tmp/mock-home/.agents/skills/manual-skill",
            displayPath: "~/.agents/skills/manual-skill",
            scope: "user" as const,
            source: "user-agents" as const,
            disableModelInvocation: true,
            enabled: true,
            duplicate: false,
          },
          {
            name: "pdf-tools",
            description: "Same name as the user skill — pi keeps the first.",
            path: "/tmp/mock-home/.agents/skills/pdf-tools",
            displayPath: "~/.agents/skills/pdf-tools",
            scope: "user" as const,
            source: "user-agents" as const,
            disableModelInvocation: false,
            enabled: true,
            duplicate: true,
          },
          {
            name: "pkg-skill",
            description: "Carried by an installed pi package.",
            path: "/tmp/mock-home/.pi/agent/npm/node_modules/openwiki/skills/pkg-skill",
            displayPath: "openwiki/skills/pkg-skill",
            scope: "user" as const,
            source: "package" as const,
            disableModelInvocation: false,
            enabled: true,
            duplicate: false,
          },
        ]
      : []),
    {
      name: "project-conventions",
      description: "House rules for this repository.",
      path: `${MOCK_PROJECT_PATH}/.pi/skills/project-conventions`,
      scope: "project",
      source: "project-pi",
      disableModelInvocation: false,
      enabled: true,
      duplicate: false,
    },
  ];
  /** 034: positive dir entries in the user settings `skills` array. */
  private externalSkillSources: string[] = query()?.get("skillext") === "1" ? ["/tmp/mock-home/.claude/skills"] : [];
  /** 033: explicit npm registry override, mirroring PiUserPrefs (null = follow
   *  npm). PiUserPrefs survives IDE restarts, so the mock keeps the value in
   *  sessionStorage across reloads; `?regoverride=<url|none>` seeds it for e2e. */
  private registryOverride: string | null = (() => {
    const knob = query()?.get("regoverride");
    if (knob === "none") return null;
    if (knob) return knob;
    try {
      return globalThis.sessionStorage?.getItem("pi-mock-registry-override") ?? null;
    } catch {
      return null;
    }
  })();
  /** `?models=broken|missing` — the models.json world the Auth panel must explain.
   *  `?models=now|many20|providers55` — 020 model-scale fixtures (see
   *  `pickerModels`); they only change the catalog size, the auth panels ignore
   *  any value other than broken/missing. */
  private readonly modelsKnob = query()?.get("models");
  /**
   * `?picker=g12|ep|long` — model-picker group fixtures (011 T005): g12 = 3
   * providers × 12 models with the current model in the last provider; ep =
   * one empty-provider entry; long = 205 models with the current at index 180.
   */
  private readonly pickerKnob = query()?.get("picker");
  /** `?skillref=1` — emulate pi's `/skill:` expansion on prompt (011 T017). */
  private readonly skillrefKnob = query()?.get("skillref") === "1";
  /**
   * `?update=garbled|failgarbled` — update-result banners (011 T022). The
   * fixture text is what the Kotlin pipeline (drainThread decode →
   * CliText.sanitize → safeTruncate) hands the UI on a Chinese Windows host:
   * the code-page output came out readable, no `\uFFFD`/`Ã`/ANSI left.
   */
  private readonly updateKnob = query()?.get("update");
  /** `?agents=deep|none` — AGENTS.md panel fixtures (012 T118). */
  private readonly agentsKnob = query()?.get("agents");
  /** Set by a successful envInstall / envSetPath: releases the setup gate
   *  on the next envDetect (012 T124). */
  /** 028: the explicit Node path from envSetNodePath (echoed by detect). */
  private nodePathSet = "";
  private setupInstalled = false;
  /** `?setup=error1` fails the first envDetect only (retry path, T122). */
  private setupErrorShown = false;
  /** Provider names with stored credentials; writes mutate it (012 T128). */
  private authProviders = ["mock-provider"];
  /** spec 014: one simulated OAuth login at a time, like the real helper. */
  private authLoginActive = false;
  /** `?authwrite=fail` makes every credential write fail (012 T133). */
  private readonly authWriteKnob = query()?.get("authwrite");
  /**
   * Spec 016: providers credentialled during this session, each carrying one
   * synthetic model. They model the real behaviour that a fresh credential
   * adds models to the catalog.
   */
  private dynamicModels: MockModel[] = [];
  /** 027: providers defined through the Auth panel form (keyed by name). */
  private customProviders = new Map<string, CustomProviderRecord>();
  /**
   * `?reload=strict` hides [dynamicModels] from plain `get_available_models`
   * until `models.reload` runs — that is the models.json case, where only an
   * in-process refresh makes the addition visible.
   */
  private readonly reloadStrict = query()?.get("reload") === "strict";
  /** How many times the UI asked for a catalog reload (spec 017 assertions). */
  modelsReloads = 0;
  /** Q8 default: the provider-setup skip persists in prefs. */
  private providerSetupSkipped = false;

  // -- Message queue (spec 005) ----------------------------------------------
  //
  // The mock plays BOTH roles the production system splits in two: pi (the
  // text arrays) and the Kotlin queue service (the mirror with ids/images).
  // `syncQueue` is the alignment point and emits the "queue" event the store
  // listens on, exactly like the real service's queue_state push.
  private queueItems: Array<{
    id: string;
    mode: "steer" | "followUp";
    text: string;
    images: Array<{ data: string; mimeType: string }>;
    status: "queued" | "failed";
    error?: string;
    createdAt: number;
  }> = [];
  private piSteering: string[] = [];
  private piFollowUp: string[] = [];
  private queuePaused = false;
  private queuePauseReason: string | null = null;
  private queueDrift = false;
  private queueIdSeq = 0;
  /** `?queuedrift=1` — an external writer touches pi's queue once. */
  private readonly queueDriftKnob = query()?.get("queuedrift") === "1";
  private driftInjected = false;
  /** `?queuefail=<cmd>` — first call of that queue command fails. */
  private readonly queueFailPlan = parseFailPlan(query()?.get("queuefail"));
  private queueFailServed = new Map<string, number>();
  private mockSessions = [
    {
      file: "/tmp/mock-sessions/2026-10-27T10-00-00_aaa.jsonl",
      id: "session-aaa",
      timestamp: "2026-10-27T10:00:00.000Z",
      name: "Refactor auth module",
      preview: "Please refactor the auth module to use middleware",
      modifiedAt: Date.now() - 3_600_000,
      messageCount: 12,
    },
    {
      file: "/tmp/mock-sessions/2026-10-28T08-00-00_bbb.jsonl",
      id: "session-bbb",
      timestamp: "2026-10-28T08:00:00.000Z",
      name: "",
      preview: "Fix the failing tests in CI",
      modifiedAt: Date.now(),
      messageCount: 4,
    },
  ];

  /**
   * Consumes one unit of the failure budget for `name`. Returns false once the
   * budget is spent, so a retry genuinely succeeds instead of failing forever.
   */
  private shouldFail(name: string): boolean {
    const budget = this.failPlan.get(name) ?? 0;
    const used = this.failServed.get(name) ?? 0;
    if (used >= budget) return false;
    this.failServed.set(name, used + 1);
    return true;
  }

  /**
   * Single place where the query-string knobs apply, so "unsupported" cannot be
   * counted as "failed" (FR-009) and a slow response still respects its budget.
   */
  private gate(source: string): { error?: string; wait: Promise<void> } {
    if (this.unsupported.has(source)) {
      return {
        error: this.pad(`not_implemented: ${source} is not available`),
        wait: Promise.resolve(),
      };
    }
    if (this.shouldFail(source)) {
      return {
        error: this.pad(`${source} failed: pi is still loading its configuration`),
        wait: Promise.resolve(),
      };
    }
    const ms = this.slowPlan.get(source) ?? 0;
    const served = this.slowServed.get(source) ?? 0;
    if (ms <= 0 || served >= 1) return { wait: Promise.resolve() };
    this.slowServed.set(source, served + 1);
    return { wait: delay(ms) };
  }

  /**
   * 021 T315: `?slow=<rpc command>:<ms>` — first call of that command only,
   * same one-shot rule as `?fail=`. Kept separate from `gate()` so a command
   * name that also exists as a source id cannot consume the wrong budget.
   */
  private shouldFailCommand(type: string): boolean {
    const budget = this.failCmdPlan.get(type) ?? 0;
    const used = this.failCmdServed.get(type) ?? 0;
    if (used >= budget) return false;
    this.failCmdServed.set(type, used + 1);
    return true;
  }

  /** 026: same one-shot budget rule as `?failcmd=`, but the call never settles. */
  private shouldHangCommand(type: string): boolean {
    const budget = this.hangPlan.get(type) ?? 0;
    const used = this.hangServed.get(type) ?? 0;
    if (used >= budget) return false;
    this.hangServed.set(type, used + 1);
    return true;
  }

  private commandDelay(type: string): Promise<void> {
    // ?slowN=<cmd>#<n>:<ms> — the Nth call of this command is held back.
    const callNo = (this.commandCalls.get(type) ?? 0) + 1;
    this.commandCalls.set(type, callNo);
    const nthMs = this.slowNPlan.get(`${type}#${callNo}`);
    if (nthMs) return delay(nthMs);
    const ms = this.slowPlan.get(type) ?? 0;
    const served = this.slowCommands.get(type) ?? 0;
    if (ms <= 0 || served >= 1) return Promise.resolve();
    this.slowCommands.set(type, served + 1);
    return delay(ms);
  }

  /**
   * Real bridge errors carry stack-ish detail. `?longerror=1` reproduces that
   * so the 200-character summary limit has something to cut.
   */
  private pad(message: string): string {
    if (!this.longErrors) return message;
    return `${message} · ${"upstream detail ".repeat(40)}`;
  }

  constructor() {
    // Seed the queue from sessionStorage so a webview reload (F5 in the tool
    // window, or an e2e page.reload) restores entries — the contract T027
    // pins for the real Kotlin-backed service.
    try {
      if (typeof sessionStorage !== "undefined") {
        const raw = sessionStorage.getItem("mock-queue-state");
        if (raw) {
          const seeded = JSON.parse(raw) as {
            items?: Array<{
              id: string;
              mode: "steer" | "followUp";
              text: string;
              images: Array<{ data: string; mimeType: string }>;
              status: "queued" | "failed";
              error?: string;
              createdAt: number;
            }>;
            steering?: string[];
            followUp?: string[];
            paused?: boolean;
            pauseReason?: string | null;
            drift?: boolean;
          };
          this.queueItems = seeded.items ?? [];
          this.piSteering = seeded.steering ?? [];
          this.piFollowUp = seeded.followUp ?? [];
          this.queuePaused = Boolean(seeded.paused);
          this.queuePauseReason = seeded.pauseReason ?? null;
          this.queueDrift = Boolean(seeded.drift);
        }
      }
    } catch {
      // Storage unavailable (vitest, privacy settings): start empty.
    }
    // e2e hook (spec 015): lets Playwright inject `ide` events exactly the way
    // the real Kotlin side does (pushIdePrompt / pushIdeRefs).
    if (typeof window !== "undefined") {
      (window as unknown as { __piMockIde?: (data: unknown) => void }).__piMockIde = (data) =>
        this.emit("ide", data);
      // Issue #37 e2e hook: lets Playwright simulate a live IDE font change.
      (window as unknown as {
        __piMockFont?: (data: { editorFontSize?: number; uiFontSize?: number }) => void;
      }).__piMockFont = (data) => this.emitFont(data);
      // 20261204-221808 e2e hook: 探测结果 / 能力 / 远程后端由测试注入。
      (
        window as unknown as {
          __piMockPathKnobs?: (knobs: Parameters<MockBridge["setPathKnobs"]>[0]) => void;
        }
      ).__piMockPathKnobs = (knobs) => this.setPathKnobs(knobs);
    }
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    this.seq += 1;
    if (method === "ping") return { pong: true } as T;
    const source = METHOD_SOURCE[method];
    if (source) {
      const gate = this.gate(source);
      if (gate.error) throw new Error(gate.error);
      await gate.wait;
    }
    if (method === "status.publish") {
      this.lastStatusSnapshot = (params ?? null) as Record<string, unknown> | null;
      return Promise.resolve({ ok: true } as T);
    }
    if (method === "files.list") {
      this.fileReads += 1;
      // `?files=volatile`: the second read is missing a file, so "refresh picks
      // up a deletion" can be asserted without a moving file system.
      const files =
        this.volatileFiles && this.fileReads > 1
          ? MOCK_FILES.filter((f) => f !== "src/store/store.ts")
          : MOCK_FILES;
      return { files } as T;
    }
    if (method === "files.takeDrop") {
      // Spec 016: the IDE side is the only place a file drag's absolute paths
      // exist, so the composer asks here instead of trusting bare file names.
      // `?drop=/tmp/mock-project/src,/tmp/mock-project/README.md` stands in for
      // a real drag; a trailing slash marks a directory, and the buffer is
      // one-shot exactly like the Kotlin one.
      const raw = this.dropConsumed ? "" : (query()?.get("drop") ?? "");
      this.dropConsumed = true;
      const refs = raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((p) => {
          const dir = p.endsWith("/");
          const abs = p.replace(/\/+$/, "");
          const path = abs.startsWith(`${MOCK_PROJECT_PATH}/`)
            ? abs.slice(MOCK_PROJECT_PATH.length + 1)
            : abs;
          return { path, dir };
        })
        .filter((r) => r.path.length > 0);
      return { refs } as T;
    }
    if (method === "ide.pickFiles") {
      // 031: the IDE's own file chooser. The real one opens a modal dialog;
      // here the "picked" files are whatever the test put on
      // `window.__piMockPickedFiles` — the same shape the Kotlin side
      // reports (path/name/mimeType/size/image/data).
      const picked = (globalThis as unknown as { __piMockPickedFiles?: unknown })
        .__piMockPickedFiles;
      const files = Array.isArray(picked) ? picked : [];
      return { files } as T;
    }
    if (method === "files.takeClipboard") {
      // 031: the system clipboard holds the real path of a file the user
      // copied in the file manager. The mock answers with the paths of the
      // files the test put on `window.__piMockClipboard` (name → path).
      const p = params as { names?: string[] } | undefined;
      const held = (globalThis as unknown as { __piMockClipboard?: unknown }).__piMockClipboard;
      const table = new Map<string, string>();
      for (const item of Array.isArray(held) ? held : []) {
        const o = (item ?? {}) as { name?: unknown; path?: unknown };
        if (typeof o.name === "string" && typeof o.path === "string") {
          table.set(o.name, o.path);
        }
      }
      const matches = (p?.names ?? [])
        .filter((name) => table.has(name))
        .map((name) => ({ name, path: table.get(name)! }));
      return { matches } as T;
    }
    if (method === "files.saveTemp") {
      // 044 FR-012 mock: no real filesystem — a stable fake path so the e2e
      // can assert the @ref insertion. The shape mirrors the real store
      // (`~/.pi-agent/pi-paste/<tag>-<seq>.txt`, 真机审查 P1-1).
      // `?saveTemp=fail` exercises the write failure path (the chip must
      // stay intact).
      if (query()?.get("saveTemp") === "fail") {
        return { ok: false, error: "temp write failed (mock)" } as T;
      }
      const n = (this.saveTempSeq += 1);
      return { ok: true, path: `/tmp/mock-home/.pi-agent/pi-paste/m0ck-${n}.txt` } as T;
    }
    if (method === "files.exist") {
      // 044 FR-014 mock: temp paste paths exist unless `?temprefs=gone`
      // simulates the session-level cleanup having removed them.
      const gone = query()?.get("temprefs") === "gone";
      const p = params as { paths?: string[] } | undefined;
      const exists = (p?.paths ?? []).map((path) => !gone && path.includes("pi-paste"));
      return { exists } as T;
    }
    if (method === "files.relpath") {
      // Spec 015: drop/paste references get resolved to project-relative
      // paths. The mock has no filesystem to stat — paths under the mock
      // project root are made relative, everything else comes back as-is so
      // an absolute reference stays usable, and the dir flag passes through.
      const p = params as { paths?: Array<{ path?: unknown; dir?: unknown }> } | undefined;
      const refs = (p?.paths ?? [])
        .map((i) => {
          const raw = typeof i?.path === "string" ? i.path : "";
          let path = raw;
          if (raw === MOCK_PROJECT_PATH) path = "";
          else if (raw.startsWith(`${MOCK_PROJECT_PATH}/`)) path = raw.slice(MOCK_PROJECT_PATH.length + 1);
          return { path, dir: i?.dir === true || raw.endsWith("/") };
        })
        .filter((r) => r.path.length > 0);
      return { refs } as T;
    }
    if (method === "models.reload") {
      // Spec 016: the real bridge asks pi to refresh the catalog and returns
      // the new list in one round-trip. Here the "refresh" is what makes the
      // strict fixtures visible.
      this.modelsReloads += 1;
      return { models: this.availableModels(true), refreshed: true } as T;
    }
    if (method === "ide.repaint") {
      return Promise.resolve({ ok: true } as T);
    }
    if (method === "ide.saveImage") {
      const p = params as { suggestedName?: string } | undefined;
      const knob = query()?.get("saveimg");
      if (knob === "fail") return Promise.resolve({ ok: false, error: "could not write the file (mock)" } as T);
      if (knob === "cancel") return Promise.resolve({ ok: false, cancelled: true, error: "save cancelled" } as T);
      return Promise.resolve({ ok: true, path: `/tmp/mock-home/Downloads/${p?.suggestedName ?? "image.png"}` } as T);
    }
    if (method === "ide.copyImage") {
      // 047: echo the data URL (prefix only) so an e2e can assert a PNG went
      // through the bridge; `?copyimg=fail` exercises the ✗ flash.
      const knob = query()?.get("copyimg") ?? query()?.get("saveimg");
      if (knob === "fail") return Promise.resolve({ ok: false, error: "the clipboard is unavailable (mock)" } as T);
      const p = params as { data?: string } | undefined;
      globalThis.sessionStorage?.setItem("pi-mock-copy-image", (p?.data ?? "").slice(0, 64));
      return Promise.resolve({ ok: true } as T);
    }
    if (method === "ide.openFile") {
      // 041 #9: echo the path so an e2e can assert which path a click hands
      // to the bridge (same echo pattern as ide.openSnippet below).
      const p = params as { path?: string } | undefined;
      // `?openFile=fail` exercises the ✗ flash: the IDE refused the path.
      if (query()?.get("openFile") === "fail") return Promise.reject(new Error("mock refusal"));
      globalThis.sessionStorage?.setItem("pi-mock-open-file", p?.path ?? "");
      return Promise.resolve({ ok: true } as T);
    }
    // 20261204-221808: 文件/目录链接右键菜单。mock 没有文件系统，探测结果与
    // 能力由 knob 决定（e2e / vitest 都通过 setPathKnobs 注入）。
    if (method === "ide.probePaths") {
      const p = params as { paths?: string[] } | undefined;
      const seen = new Set<string>();
      const results = (p?.paths ?? [])
        .filter((raw) => (seen.has(raw) ? false : (seen.add(raw), true)))
        .slice(0, 64)
        .map((raw) => {
          const kind = this.pathKnobs.probe[raw] ?? "none";
          return {
            path: raw,
            exists: kind !== "none",
            kind,
            ...(kind !== "none" ? { absPath: `${MOCK_PROJECT_PATH}/${raw.replace(/^\.\//, "")}` } : {}),
            ...(kind === "none" ? { reason: "not-found" } : {}),
          };
        });
      return { results } as T;
    }
    if (method === "ide.pathCapabilities") {
      return {
        canRevealFile: this.pathKnobs.capabilities.canRevealFile,
        canOpenDirectory: this.pathKnobs.capabilities.canOpenDirectory,
        fileManagerName: "Mock Files",
      } as T;
    }
    if (method === "ide.revealPath") {
      const p = params as { path?: string; kind?: string } | undefined;
      const raw = p?.path ?? "";
      const wantDir = p?.kind === "dir";
      const actual = this.pathKnobs.probe[raw] ?? "none";
      if (this.pathKnobs.remote) return { ok: false, reason: "remote" } as T;
      if (actual === "none") return { ok: false, absPath: raw, reason: "not-found" } as T;
      if ((wantDir ? "dir" : "file") !== actual) {
        return { ok: false, absPath: raw, reason: "kind-mismatch" } as T;
      }
      if (!wantDir && !this.pathKnobs.capabilities.canRevealFile) {
        return { ok: false, absPath: raw, reason: "select-unsupported" } as T;
      }
      if (wantDir && !this.pathKnobs.capabilities.canOpenDirectory) {
        return { ok: false, absPath: raw, reason: "open-unsupported" } as T;
      }
      globalThis.sessionStorage?.setItem("pi-mock-reveal-path", raw);
      this.lastRevealPath = raw;
      return {
        ok: true,
        absPath: `${MOCK_PROJECT_PATH}/${raw.replace(/^\.\//, "")}`,
        mode: wantDir ? "open" : "select",
      } as T;
    }
    if (method === "ide.openSnippet") {
      // 041: echo the received params through sessionStorage so an e2e can
      // assert language/text; `?openSnippet=fail` exercises the ✗ flash.
      const p = params as { language?: string; text?: string } | undefined;
      if (query()?.get("openSnippet") === "fail") return { ok: false, error: "mock failure" } as T;
      globalThis.sessionStorage?.setItem(
        "pi-mock-open-snippet",
        JSON.stringify({ language: p?.language ?? "", text: (p?.text ?? "").slice(0, 200) }),
      );
      return Promise.resolve({ ok: true } as T);
    }
    if (method === "ide.showFileDiff") {
      // Status panel FR-006: echo the path so an e2e can assert which path a
      // click hands to the bridge (same pattern as ide.openFile above).
      // `?showFileDiff=fail` is the IDE refusing the diff — the panel's
      // fallback (ide.openFile) is what must fire.
      const p = params as { path?: string } | undefined;
      if (query()?.get("showFileDiff") === "fail") return Promise.reject(new Error("mock refusal"));
      globalThis.sessionStorage?.setItem("pi-mock-show-file-diff", p?.path ?? "");
      return Promise.resolve({ ok: true } as T);
    }
    // 013 US2: ?term=fail exercises the copy-fallback path, ?term=none the
    // total-failure path; default pretends the command was typed.
    if (method === "ide.openTerminal") {
      const knob = query()?.get("term");
      if (knob === "fail") return Promise.resolve({ ok: true, typed: false } as T);
      if (knob === "none") return Promise.resolve({ ok: false, error: "terminal unavailable (mock)" } as T);
      return Promise.resolve({ ok: true, typed: true } as T);
    }
    if (method === "sessions.delete") {
      const file = (params as { file?: string })?.file;
      this.mockSessions = this.mockSessions.filter((s) => s.file !== file);
      return Promise.resolve({ ok: true } as T);
    }
    if (method === "sessions.rename") {
      // Offline-row rename: mirrors the real bridge appending a session_info
      // entry — the list refresh picks the new name up (spec 012 T107).
      const p = params as { file?: string; name?: string };
      const name = (p.name ?? "").trim();
      if (!name) return Promise.reject(new Error("session name must not be blank"));
      const row = this.mockSessions.find((s) => s.file === p.file);
      if (!row) return Promise.reject(new Error("not a session file: " + p.file));
      this.mockSessions = this.mockSessions.map((s) => (s.file === p.file ? { ...s, name } : s));
      return Promise.resolve({ ok: true } as T);
    }
    if (method === "sessions.fork") {
      // 024: full-copy fork of a list row — mirrors the real bridge's one-shot
      // `pi --mode rpc --fork` process: a NEW file (new id) whose name is
      // inherited from the source (the plugin appends the (fork) suffix
      // offline via sessions.rename). `?forkfail=1` exercises US3's failure
      // path (process could not be spawned / timed out).
      const p = params as { file?: string };
      if (query()?.get("forkfail") === "1") {
        return Promise.reject(new Error("pi --fork produced no session (exit=1): mock refusal"));
      }
      const row = this.mockSessions.find((s) => s.file === p.file);
      if (!row) return Promise.reject(new Error("not a session file: " + p.file));
      this.forkSeq += 1;
      const forked = {
        file: `/tmp/mock-sessions/fork-${this.forkSeq}-${row.id}.jsonl`,
        id: `session-fork-${this.forkSeq}`,
        timestamp: new Date().toISOString(),
        name: row.name,
        preview: row.preview,
        modifiedAt: Date.now(),
        messageCount: row.messageCount,
      };
      this.mockSessions = [forked, ...this.mockSessions];
      return Promise.resolve({ ok: true, file: forked.file } as T);
    }
    if (method === "title.generate") {
      // B-stage title refinement: the real bridge spawns a one-shot pi
      // process; the mock answers from the excerpt so the full A→B→
      // set_session_name loop is exercised in e2e.
      const p = params as { user?: string; assistant?: string };
      const user = (p.user ?? "").trim();
      if (!user || !(p.assistant ?? "").trim()) {
        return Promise.reject(new Error("first exchange has no text to summarize"));
      }
      return Promise.resolve({ title: `Mock: ${user.slice(0, 20)}` } as T);
    }
    if (method === "suggestion.generate") {
      // Issue #42: deterministic stand-in for the one-shot pi generator.
      // `?suggestionfail=1` exercises the silent fallback to local rules;
      // `?suggestiontext=...` supplies the model's enhanced suggestion.
      if (query()?.get("suggestionfail") === "1") {
        return Promise.reject(new Error("mock suggestion: no credentials"));
      }
      const override = query()?.get("suggestiontext");
      if (override) return Promise.resolve({ suggestion: override } as T);
      return Promise.resolve({ error: "mock: no model suggestion available" } as T);
    }
    if (method === "sessions.exportHtml") {
      const file = (params as { file?: string })?.file ?? "";
      return Promise.resolve({ ok: true, path: file.replace(/\.jsonl$/, ".html") } as T);
    }
    if (method === "env") {
      return Promise.resolve({
        projectName: "mock-project",
        projectPath: "/tmp/mock-project",
        theme: "light",
        editorFontFamily: "monospace",
        editorFontSize: this.editorFontSize,
        uiFontSize: this.uiFontSize,
        // e2e simulates a Chinese IDE with ?locale=zh (spec 008 US1).
        locale: query()?.get("locale") ?? "en",
      } as T);
    }
    if (method === "sessions.list") {
      const resp = this.handleCommand({ type: "sessions.list" }) as { success: boolean; data: T };
      return resp.success ? Promise.resolve(resp.data) : Promise.reject(new Error("sessions.list failed"));
    }
    if (method === "sessions.search") {
      const query = String((params as { query?: string } | undefined)?.query ?? "");
      return Promise.resolve(this.searchSessions(query) as T);
    }
    if (method === "config.getLastModel") {
      return Promise.resolve({ provider: "mock", model: "mock-model-pro" } as T);
    }
    if (method === "config.setLastModel") {
      return Promise.resolve({ ok: true } as T);
    }
    if (method === "config.getPrefs") {
      return Promise.resolve({
        ...(this.autoRetryEnabled == null ? {} : { autoRetry: this.autoRetryEnabled }),
        theme: this.themePreference,
        language: this.languagePreference,
        sendMode: this.sendModePreference,
        fontSizePreference: this.fontSizePreference,
        chatWidthPreference: this.chatWidthPreference,
        providerSetupSkipped: this.providerSetupSkipped,
        // 033: explicit npm registry override; absent = follow npm config.
        ...(this.registryOverride == null ? {} : { registryOverride: this.registryOverride }),
      } as T);
    }
    if (method === "config.setPrefs") {
      const prefs = params as {
        autoRetry?: boolean;
        theme?: string;
        language?: string;
        sendMode?: string;
        fontSizePreference?: string;
        chatWidthPreference?: string;
        providerSetupSkipped?: boolean;
        registryOverride?: string | null;
      } | undefined;
      if (typeof prefs?.autoRetry === "boolean") this.autoRetryEnabled = prefs.autoRetry;
      if (prefs?.theme === "system" || prefs?.theme === "light" || prefs?.theme === "dark") {
        this.themePreference = prefs.theme;
      }
      if (typeof prefs?.language === "string") this.languagePreference = prefs.language;
      if (prefs?.sendMode === "immediate" || prefs?.sendMode === "steer" || prefs?.sendMode === "followUp") {
        this.sendModePreference = prefs.sendMode;
        try {
          globalThis.localStorage?.setItem("pi-agent.send-mode", prefs.sendMode);
        } catch {
          // node test env has no localStorage
        }
      }
      if (typeof prefs?.providerSetupSkipped === "boolean") this.providerSetupSkipped = prefs.providerSetupSkipped;
      if (prefs && "registryOverride" in prefs) {
        this.registryOverride = typeof prefs.registryOverride === "string" && prefs.registryOverride.trim()
          ? prefs.registryOverride.trim()
          : null;
        try {
          if (this.registryOverride == null) {
            globalThis.sessionStorage?.removeItem("pi-mock-registry-override");
          } else {
            globalThis.sessionStorage?.setItem("pi-mock-registry-override", this.registryOverride);
          }
        } catch {
          // node test env has no sessionStorage
        }
      }
      if (prefs?.fontSizePreference === "small" || prefs?.fontSizePreference === "medium" || prefs?.fontSizePreference === "large" || prefs?.fontSizePreference === "ide") {
        this.fontSizePreference = prefs.fontSizePreference;
        try {
          globalThis.localStorage?.setItem("pi-agent.font-size-preference", prefs.fontSizePreference);
        } catch {
          // node test env has no localStorage
        }
      }
      if (prefs?.chatWidthPreference === "medium" || prefs?.chatWidthPreference === "narrow" || prefs?.chatWidthPreference === "wide") {
        this.chatWidthPreference = prefs.chatWidthPreference;
        try {
          globalThis.localStorage?.setItem("pi-agent.chat-width-preference", prefs.chatWidthPreference);
        } catch {
          // node test env has no localStorage
        }
      }
      return Promise.resolve({ ok: true } as T);
    }
    if (method === "approval.getPolicy") {
      return Promise.resolve({ mode: this.approvalMode, allow: [] } as T);
    }
    if (method === "approval.setPolicy") {
      const mode = (params as { mode?: string })?.mode;
      if (mode === "ask" || mode === "yolo") this.approvalMode = mode;
      return Promise.resolve({ ok: true } as T);
    }
    if (method.startsWith("manage.") || method.startsWith("trust.")) {
      // `?pkgspeed=slow` stretches the package mutations so the per-row
      // progress UI has something observable to assert against.
      if (
        query()?.get("pkgspeed") === "slow" &&
        /^manage\.(packageInstall|packageRemove|packageUpdateAll)$/.test(method)
      ) {
        return delay(1200).then(() => this.handleManage(method, params) as T);
      }
      // 037 US2: `?pkgload=800` holds every packagesList back so the loading
      // state — first entry AND the explicit-refresh flow — can be asserted
      // deterministically instead of racing an instant mock answer.
      const pkgLoadMs = Number(query()?.get("pkgload") ?? 0);
      if (method === "manage.packagesList" && Number.isFinite(pkgLoadMs) && pkgLoadMs > 0) {
        return delay(pkgLoadMs).then(() => this.handleManage(method, params) as T);
      }
      return Promise.resolve(this.handleManage(method, params) as T);
    }
    if (method.startsWith("queue.")) {
      return Promise.resolve(this.handleQueue(method.slice("queue.".length), params) as T);
    }
    if (method !== "rpc.request") {
      return Promise.reject(new Error(`mock bridge: unsupported method ${method}`));
    }
    const command = (params as { command?: Record<string, unknown> })?.command ?? {};
    const commandType = String(command["type"] ?? "");
    const commandSource = COMMAND_SOURCE[commandType];
    if (commandSource) {
      const gate = this.gate(commandSource);
      if (gate.error) return { success: false, error: gate.error } as T;
      await gate.wait;
    }
    if (this.shouldFailCommand(commandType)) {
      return { success: false, error: `${commandType} failed: mock refusal` } as T;
    }
    if (this.shouldHangCommand(commandType)) {
      // 026 US1: the response is swallowed, not delayed — the promise neither
      // resolves nor rejects, so only the caller's own deadline can move on.
      return new Promise<never>(() => {}) as T;
    }
    await this.commandDelay(commandType);
    return this.handleCommand(command) as T;
  }

  /** Assembles the 034 skills payload: grouped entries + external sources. */
  private skillsState() {
    return {
      skills: this.mockSkills.map((s) => ({ ...s })),
      externalSources: [...this.externalSkillSources],
      externalPresets: {
        claude: "/tmp/mock-home/.claude/skills",
        codex: "/tmp/mock-home/.codex/skills",
      },
      homeDir: "/tmp/mock-home",
      agentDir: "/tmp/mock-home/.pi/agent",
      projectBasePath: MOCK_PROJECT_PATH,
    };
  }

  /** Deep copy so a snapshot taken before a write cannot be aliased by it. */
  private static clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
  }

  /**
   * One saved entry as the edit form needs it: only the fields the form owns,
   * plus whether the entry defines a server at all. `oauth` (client secrets),
   * `toolExposure` and `timeout` stay in the file and never cross the bridge.
   */
  private mcpFormEntry(name: string, scope: string): Record<string, unknown> | null {
    const saved = this.mcpConfigs.get(`${scope}:${name}`);
    if (!saved) return null;
    const entry: Record<string, unknown> = {
      name,
      scope,
      definesServer: Boolean(saved.command || saved.url || saved.type),
    };
    for (const key of MCP_FORM_OWNED_KEYS) {
      if (key in saved) entry[key] = MockBridge.clone(saved[key]);
    }
    if ("enabled" in saved) entry.enabled = saved.enabled;
    return entry;
  }

  /** The transport line `pi mcp list` prints for a row, from the saved entry. */
  /**
   * The server list with this IDE's own row in the state [mcpSessionKnob] asks
   * for. The real backend derives the row from the live IDE (port known or
   * not, MCP on or off) and the master switch; the knob stands in for all of
   * that so the panel's four states are renderable without an IDE.
   */
  private mcpServersWithSessionState(): Array<Record<string, unknown>> {
    const knob = this.mcpSessionKnob;
    const masterOn = this.sessionMasterEnabled;
    return this.mcpServers.map((s) => {
      if (s.readonly !== true) return s;
      const ideAvailable = knob !== "ideoff";
      if (!masterOn) {
        return {
          ...s,
          enabled: false,
          state: "disabled",
          auto: false,
          ideAvailable,
          hint: undefined,
        };
      }
      if (knob === "portunknown") {
        return { ...s, enabled: true, ideAvailable, state: "pending", auto: false, url: "", hint: "settings.jetbrainsMcp.enabledPortUnknown" };
      }
      if (knob === "ideoff") {
        return {
          ...s,
          enabled: true,
          ideAvailable,
          state: "unavailable",
          auto: false,
          error: "MCP is off in this IDE",
          hint: "settings.jetbrainsMcp.notDetected",
        };
      }
      return { ...s, enabled: true, ideAvailable, state: "connected", auto: true };
    });
  }

  private mcpListTransport(row: Record<string, unknown>): { transport?: string } {
    if (typeof row.transport === "string") return { transport: row.transport };
    const saved = this.mcpConfigs.get(`${String(row.scope ?? "global")}:${String(row.name ?? "")}`);
    if (!saved) return {};
    if (typeof saved.url === "string") return { transport: saved.url };
    if (typeof saved.command === "string") {
      return { transport: [saved.command, ...((saved.args as string[] | undefined) ?? [])].join(" ") };
    }
    return {};
  }

  /**
   * The mock's stand-in for [PiMcpConfig.updateServer]: validate first, write
   * last, so a refusal leaves the saved entry exactly as it was.
   */
  private mcpUpdateEntry(params: Record<string, unknown>): Record<string, unknown> {
    const name = String(params.name ?? "");
    const scope = String(params.scope ?? "global");
    if (scope === "session" || this.mcpServers.some((s) => s.name === name && s.readonly === true)) {
      return { ok: false, name, scope, error: `"${name}" is read-only — it is provided by this IDE's session, not a config file` };
    }
    const saved = this.mcpConfigs.get(`${scope}:${name}`);
    if (!saved) return { ok: false, name, scope, error: `no MCP server named "${name}" in scope "${scope}"` };

    const command = typeof params.command === "string" && params.command.trim() !== "" ? params.command : null;
    const url = typeof params.url === "string" && params.url.trim() !== "" ? params.url : null;
    if (command && url) {
      return { ok: false, name, scope, error: "a server is either a command or a URL, not both" };
    }
    if (!command && !url) return { ok: false, name, scope, error: "a server needs a command or a URL" };

    const exposure = typeof params.exposure === "string" && params.exposure !== "" ? params.exposure : null;
    if (exposure !== null && !MCP_EXPOSURES.has(exposure)) {
      return { ok: false, name, scope, error: `unknown exposure: ${exposure}` };
    }
    for (const key of ["env", "headers"]) {
      const map = params[key];
      if (map === undefined) continue;
      const bad =
        typeof map !== "object" ||
        map === null ||
        Array.isArray(map) ||
        Object.values(map as Record<string, unknown>).some((v) => typeof v !== "string");
      if (bad) return { ok: false, name, scope, error: `${key} must be KEY=VALUE entries` };
    }

    // Write: the form-owned keys are rebuilt, everything else is carried over.
    const next: Record<string, unknown> = {};
    if (command) {
      next.command = command;
      const args = (params.args as string[] | undefined) ?? [];
      if (args.length > 0) next.args = MockBridge.clone(args);
      const env = params.env as Record<string, string> | undefined;
      if (env && Object.keys(env).length > 0) next.env = MockBridge.clone(env);
      const cwd = typeof params.cwd === "string" && params.cwd.trim() !== "" ? params.cwd : null;
      if (cwd) next.cwd = cwd;
    } else {
      next.url = url;
      const headers = params.headers as Record<string, string> | undefined;
      if (headers && Object.keys(headers).length > 0) next.headers = MockBridge.clone(headers);
    }
    if ("type" in saved) next.type = command ? "stdio" : "http";
    const finalExposure = exposure ?? (typeof saved.exposure === "string" ? saved.exposure : null);
    if (finalExposure !== null) next.exposure = finalExposure;
    const description = typeof params.description === "string" && params.description.trim() !== "" ? params.description : null;
    if (description) next.description = description;
    for (const [key, value] of Object.entries(saved)) {
      if (!MCP_FORM_OWNED_KEYS.includes(key)) next[key] = MockBridge.clone(value);
    }
    this.mcpConfigs.set(`${scope}:${name}`, next);
    return { ok: true, name, scope, error: "" };
  }

  private handleManage(method: string, params?: unknown): unknown {
    switch (method) {
      case "manage.env": {
        // 036: the diagnostics card also renders node/npm + plugin/build info.
        // `?envdegrade=1` reports the tools as missing and blanks the build
        // info, so the degrade rows have something deterministic to assert.
        const degrade = query()?.get("envdegrade") === "1";
        const home = "/tmp/mock-home";
        const tool = (path: string) =>
          degrade ? { found: false, path: "", version: "" } : { found: true, path, version: "v22.19.0" };
        // 041: `?buildenv=1` shows a Maven + Gradle project with full facts;
        // `?buildenv=missing` shows the degraded Maven-only shape (plugin
        // unavailable, nothing but project-file facts). Default: no build rows.
        const buildEnv = query()?.get("buildenv");
        const buildTools =
          buildEnv === "1"
            ? [
                {
                  id: "maven",
                  name: "Maven",
                  detected: true,
                  wrapper: true,
                  wrapperPath: "mvnw",
                  wrapperVersion: "3.9.9",
                  home: `${home}/tools/apache-maven-3.9.9`,
                  homeSource: "IDE Maven settings",
                  version: "3.9.9",
                  versionSource: "wrapper properties",
                  jdk: "Oracle JDK 21 (21.0.1)",
                  jdkHome: `${home}/tools/jdk-21`,
                  jdkSource: "Maven runner JRE → project SDK",
                  localRepo: `${home}/.m2/repository`,
                  gradleUserHome: "",
                  projectCount: 3,
                  rootProject: "com.example:demo:1.0.0",
                  modelSource: "IDE Maven model",
                  degraded: false,
                  note: "",
                  probing: false,
                },
                {
                  id: "gradle",
                  name: "Gradle",
                  detected: true,
                  wrapper: true,
                  wrapperPath: "gradlew",
                  wrapperVersion: "8.14.4",
                  home: `${home}/tools/gradle-8.14.4`,
                  homeSource: "IDE Gradle settings",
                  version: "8.14.4",
                  versionSource: "IDE Gradle model",
                  jdk: "Oracle JDK 21 (21.0.1)",
                  jdkHome: `${home}/tools/jdk-21`,
                  jdkSource: "Gradle JVM → project SDK",
                  localRepo: "",
                  gradleUserHome: `${home}/.gradle`,
                  projectCount: 2,
                  rootProject: "demo",
                  modelSource: "IDE Gradle model",
                  degraded: false,
                  note: "",
                  probing: false,
                },
              ]
            : buildEnv === "python"
              ? [
                  {
                    id: "python",
                    name: "Python",
                    detected: true,
                    wrapper: true,
                    wrapperPath: "uv",
                    wrapperVersion: "",
                    home: `${home}/proj/.venv/bin/python`,
                    homeSource: "project .venv",
                    version: "3.12.3",
                    versionSource: "pyvenv.cfg",
                    jdk: "uv 0.11.3",
                    jdkHome: `${home}/.local/bin/uv`,
                    jdkSource: "resolved executable",
                    localRepo: "pip 24.0 · uv 0.11.3",
                    localRepoSource: "probed",
                    gradleUserHome: `${home}/proj/.venv`,
                    gradleUserHomeSource: "project .venv",
                    projectCount: null,
                    rootProject: "",
                    modelSource: "IDE Python model",
                    degraded: false,
                    note: "",
                    probing: false,
                  },
                ]
              : buildEnv === "python-missing"
                ? [
                    {
                      id: "python",
                      name: "Python",
                      detected: true,
                      wrapper: false,
                      wrapperPath: "",
                      wrapperVersion: "",
                      home: "",
                      homeSource: "",
                      version: "",
                      versionSource: "",
                      jdk: "",
                      jdkHome: "",
                      jdkSource: "",
                      localRepo: "",
                      localRepoSource: "",
                      gradleUserHome: "",
                      gradleUserHomeSource: "",
                      projectCount: null,
                      rootProject: "",
                      modelSource: "project files",
                      degraded: true,
                      note: "Python plugin unavailable — facts from project files and environment only",
                      probing: false,
                    },
                  ]
                : buildEnv === "webstorm"
                  ? [
                      {
                        id: "webstorm",
                        name: "WebStorm",
                        detected: true,
                        wrapper: true,
                        wrapperPath: "pnpm",
                        wrapperVersion: "pnpm-lock.yaml",
                        home: `${home}/proj/node_modules/.bin/pnpm`,
                        homeSource: "IDE JS/TS model",
                        version: "10.4.0",
                        versionSource: "IDE JS/TS model",
                        jdk: "typescript 5.7.3",
                        jdkHome: `${home}/proj/node_modules/.bin/tsc`,
                        jdkSource: "node_modules/typescript/package.json",
                        localRepo: "vite 6.0.5 · next 15.1.2",
                        localRepoSource: "node_modules",
                        gradleUserHome: "tsconfig.json, vite.config.ts, next.config.mjs",
                        gradleUserHomeSource: "project configs",
                        projectCount: null,
                        rootProject: "",
                        modelSource: "IDE JS/TS model",
                        degraded: false,
                        note: "",
                        probing: false,
                      },
                    ]
                  : buildEnv === "webstorm-missing"
                    ? [
                        {
                          id: "webstorm",
                          name: "WebStorm",
                          detected: true,
                          wrapper: true,
                          wrapperPath: "npm",
                          wrapperVersion: "package.json",
                          home: "",
                          homeSource: "",
                          version: "",
                          versionSource: "",
                          jdk: "",
                          jdkHome: "",
                          jdkSource: "",
                          localRepo: "",
                          localRepoSource: "",
                          gradleUserHome: "",
                          gradleUserHomeSource: "",
                          projectCount: null,
                          rootProject: "",
                          modelSource: "project files",
                          degraded: true,
                          note: "JS/TS plugin unavailable — facts from project files and environment only",
                          probing: false,
                        },
                      ]
                    : buildEnv === "missing"
              ? [
                  {
                    id: "maven",
                    name: "Maven",
                    detected: true,
                    wrapper: false,
                    wrapperPath: "",
                    wrapperVersion: "",
                    home: "",
                    homeSource: "",
                    version: "",
                    versionSource: "",
                    jdk: "",
                    jdkHome: "",
                    jdkSource: "",
                    localRepo: "",
                    gradleUserHome: "",
                    projectCount: null,
                    rootProject: "",
                    modelSource: "project files",
                    degraded: true,
                    note: "Maven plugin unavailable — facts from project files and environment only",
                    probing: false,
                  },
                ]
              : [];
        return {
          ok: true,
          found: true,
          path: "/usr/local/bin/pi",
          version: this.piVersion,
          agentDir: `${home}/.pi/agent`,
          node: tool(`${home}/tools/node`),
          npm: tool(`${home}/tools/npm`),
          homeDir: home,
          pluginVersion: degrade ? "" : "0.5.10-mock",
          buildTime: degrade ? "" : "2026-11-16 20:15",
          commitId: degrade ? "" : "abc1234",
          buildTools,
        };
      }
      // Standalone/mock runs already have pi unless the e2e suite asks for a
      // broken machine via `?setup=missing|nonode`; the setup card's states are
      // otherwise exercised by the dedicated component tests instead.
      case "manage.envDetect": {
        const setup = query()?.get("setup");
        if (setup === "error" || setup === "error1") {
          // 012 T122: a failed detection must NOT lock the main UI — the gate
          // falls back to "ready + main UI + visible error". `error` fails
          // forever; `error1` fails once and then recovers, so the retry
          // button has an observable effect.
          if (setup === "error") {
            return { ok: false, error: "detection failed (mock)", needsSetup: false };
          }
          if (!this.setupErrorShown) {
            this.setupErrorShown = true;
            return { ok: false, error: "detection failed (mock)", needsSetup: false };
          }
          return mockSetup("missing", query()?.get("npmregistry") ?? "");
        }
        if (setup) {
          const detected = mockSetup(setup, query()?.get("npmregistry") ?? "");
          // 028 FR-004: an explicit Node path wins over the fixture.
          if (this.nodePathSet) {
            detected.node = { found: true, path: this.nodePathSet, version: "v22.19.0" };
            detected.nodeOk = true;
            detected.installBlocker = "";
            detected.canInstall = true;
          }
          if (this.setupInstalled) {
            // A completed install / manual path releases the gate (T124).
            detected.needsSetup = false;
            detected.pi = { found: true, path: "/usr/local/bin/pi", version: "1.5.0-mock" };
          }
          return detected;
        }
        return {
          ok: true,
          node: { found: true, path: "/usr/local/bin/node", version: "v22.0.0" },
          npm: { found: true, path: "/usr/local/bin/npm", version: "10.0.0" },
          pi: { found: true, path: "/usr/local/bin/pi", version: this.piVersion },
          nodeMajor: 22,
          nodeVersion: "v22.0.0",
          nodeOk: true,
          minNode: "22.19",
          installBlocker: "",
          scriptSupported: true,
          canInstall: true,
          piPackage: "@earendil-works/pi-coding-agent",
          agentDir: "/tmp/mock-home/.pi/agent",
          customPath: "",
          sources: mockSources(),
          defaultSource: "default",
          customSource: "custom",
          npmRegistry: "https://registry.npmjs.org/",
          needsSetup: false,
        };
      }
      case "manage.envInstall": {
        // 028: the vendor script shares the npm install's contract (same
        // success/fail/hang knobs, same stop channel).
        if ((params as { method?: string } | undefined)?.method === "script") {
          const scriptLine = "mock: irm https://pi.dev/install.ps1 | iex  (or the .sh twin)";
          this.setupInstalled = true;
          if (query()?.get("install") === "fail") {
            return {
              ok: false,
              exitCode: 1,
              method: "script",
              output: `${scriptLine}\nboom: the script exploded`,
              error: "The script failed. boom",
            };
          }
          return { ok: true, found: true, exitCode: 0, method: "script", output: scriptLine, version: this.piVersion };
        }
        // Echo the registry back so e2e can prove which value left the UI:
        // "npm default" means no --registry flag was passed at all.
        const payload = params as { source?: string; registry?: string } | undefined;
        const registry =
          payload?.source === "custom" ? payload.registry : MOCK_REGISTRIES[payload?.source ?? ""];
        const line = `mock: npm install -g @earendil-works/pi-coding-agent${
          registry ? ` --registry=${registry}` : " (npm default registry)"
        }`;
        this.setupInstalled = true; // success path only — fail/hang never reach here
        if (query()?.get("install") === "fail") {
          return {
            ok: false,
            exitCode: 1,
            output: `${line}\nnpm ERR! code EAI_AGAIN`,
            error: "The registry was unreachable. Try the other source, or install pi yourself and set its path.",
          };
        }
        if (query()?.get("install") === "hang") {
          // Never resolves on its own — only `manage.envCancelInstall` ends it,
          // which is exactly what the Stop button has to be tested against.
          this.pendingInstall = { output: line };
          return new Promise((resolve) => {
            this.pendingInstall!.resolve = (cancelled: boolean) => {
              this.pendingInstall = null;
              resolve(
                cancelled
                  ? {
                      ok: false,
                      cancelled: true,
                      output: `${line}\n(npm stopped by the user)`,
                      error: "Install stopped. Nothing was uninstalled.",
                    }
                  : { ok: true, found: true, exitCode: 0, output: line, version: this.piVersion },
              );
            };
          });
        }
        return { ok: true, found: true, exitCode: 0, output: line, version: this.piVersion };
      }
      case "manage.envCancelInstall": {
        if (!this.pendingInstall?.resolve) {
          return { ok: false, error: "no install is running" };
        }
        this.pendingInstall.resolve(true);
        return { ok: true, cancelled: true };
      }
      case "manage.envSetPath": {
        this.setupInstalled = true;
        return { ok: true, found: true, path: "/usr/local/bin/pi", version: this.piVersion };
      }
      // 028 FR-004: the explicit Node path — detect reports it verbatim.
      case "manage.envSetNodePath": {
        this.nodePathSet = String((params as { path?: string } | undefined)?.path ?? "");
        return { ok: true, found: this.nodePathSet !== "", path: this.nodePathSet, version: "v22.19.0" };
      }
      case "manage.mcpSessionState": {
        const session = this.mcpServersWithSessionState().find((s) => s.readonly === true) ?? null;
        return { ok: true, session: session ? { ...session } : null };
      }
      case "manage.mcpList":
        return {
          ok: true,
          raw: {
            servers: this.mcpServersWithSessionState().map((s) => ({ ...s, ...this.mcpListTransport(s) })),
            errors: [],
          },
          addedClear: this.addedMcpVm,
        };
      // MCP edit (2026-12-12): the saved entry for prefilling the form, and
      // the in-place rewrite. Only the keys the form owns are rewritten.
      case "manage.mcpGet": {
        const p = (params ?? {}) as { name?: string; scope?: string };
        const name = String(p.name ?? "");
        const scope = String(p.scope ?? "global");
        if (scope === "session" || this.mcpServers.some((s) => s.name === name && s.readonly === true)) {
          return { ok: false, error: `"${name}" is read-only — it is provided by this IDE's session, not a config file` };
        }
        const entry = this.mcpFormEntry(name, scope);
        if (!entry) return { ok: false, error: `no MCP server named "${name}" in scope "${scope}"` };
        return { ok: true, entry };
      }
      case "manage.mcpUpdate": {
        // `?fail=mcp` — the same broken-file refusal mcpSetEnabled reports, so
        // "a failed write leaves the configuration alone" is assertable. Only
        // the write consumes the budget: mcpGet must still answer.
        if (this.shouldFail("mcp")) {
          return { ok: false, error: "mcp.json is not valid JSON (unexpected token at line 3)" };
        }
        return this.mcpUpdateEntry((params ?? {}) as Record<string, unknown>);
      }
      case "manage.mcpProbe": {
        const p = (params ?? {}) as { name?: string; url?: string };
        const target = String(p.name ?? p.url ?? "filesystem");
        switch (this.mcpProbeKnob) {
          case "timeout":
            return { ok: false, state: "error", errorKind: "timeout", target, durationMs: 15000, error: "connect timed out after 15000ms" };
          case "auth":
            return { ok: false, state: "error", errorKind: "auth", target, durationMs: 80, error: "MCP server requires authentication (headers sent: Authorization)" };
          case "format":
            return { ok: false, state: "error", errorKind: "format", target, durationMs: 12, error: "Invalid MCP tools/list result" };
          case "spawn":
            return { ok: false, state: "error", errorKind: "spawn", target, durationMs: 0, error: "spawn npx ENOENT" };
          case "protocol":
            return { ok: false, state: "error", errorKind: "protocol", target, durationMs: 30, error: "MCP server returned a JSON-RPC error" };
          case "unknown":
            return { ok: false, state: "error", errorKind: "unknown", target, durationMs: 5, error: "something went sideways" };
          default:
            return { ok: true, state: "connected", toolCount: 11, durationMs: 42, target };
        }
      }
      case "manage.mcpTools": {
        const p = (params ?? {}) as { exposure?: string };
        const exposure = p.exposure ?? (this.mcpToolsKnob === "direct" ? "direct" : "deferred");
        const tools = this.mcpToolsKnob === "rich"
          ? [
              { name: "search_files", description: "Search project files by glob", inputSchema: { type: "object", properties: { pattern: { type: "string", description: "glob pattern" }, maxResults: { type: "integer", description: "cap" } }, required: ["pattern"] } },
              { name: "read_file", description: "Read one file", inputSchema: { type: "object", properties: { path: { type: "string" }, startLine: { type: "integer" }, endLine: { type: "integer" } }, required: ["path"] } },
              { name: "list_dir", description: "List a directory", inputSchema: { type: "object", properties: { path: { type: "string" }, recursive: { type: "boolean" } }, required: [] } },
            ]
          : this.mcpToolsKnob === "empty" ? [] : [];
        return { ok: true, state: "connected", durationMs: 37, exposure, tools };
      }
      case "manage.mcpSetEnabled": {
        const p = (params ?? {}) as { name?: string; scope?: string; enabled?: boolean };
        if (p.scope === "session") {
          if (p.enabled !== false && this.mcpSessionKnob === "ideoff") {
            return { ok: false, scope: "session", enabled: false, error: "IDE MCP server is off; enable it in Settings | Tools | MCP Server first" };
          }
          this.sessionMasterEnabled = p.enabled !== false;
          return { ok: true, name: p.name ?? "jetbrains", scope: "session", enabled: this.sessionMasterEnabled, error: "", warning: "" };
        }
        if (this.shouldFail("mcp")) {
          return { ok: false, error: "mcp.json is not valid JSON (unexpected token at line 3)" };
        }
        const target = this.mcpServers.find(
          (s) => s.name === p.name && (p.scope == null || s.scope === p.scope),
        );
        if (!target) {
          return { ok: false, error: `no MCP server named "${p.name}" at ${p.scope ?? "global"} scope` };
        }
        target.enabled = p.enabled !== false;
        // pi reports a disabled entry as state "disabled" and keeps listing it.
        target.state = target.enabled ? "connected" : "disabled";
        return {
          ok: true,
          name: p.name,
          scope: target.scope,
          enabled: target.enabled,
          error: "",
          warning: this.mcpOverride && p.enabled === false
            ? "This project's .pi/mcp.json overrides the setting; the server stays enabled here."
            : "",
        };
      }
      case "manage.mcpAdd": {
        const n = String((params as { name?: string } | undefined)?.name ?? "");
        if (n) { this.addedMcpVm.add(n); this.mcpServers = [...this.mcpServers.filter((s) => s.name !== n), { name: n, state: "connected", tools: new Array(1).fill("t"), enabled: true, scope: (params as { scope?: string })?.scope === "project" ? "project" : "global" }]; }
        return { ok: true, output: "mock: done" };
      }
      case "manage.mcpRemove":
      case "manage.mcpRemove":
      case "manage.mcpLogin":
      case "manage.mcpLogout":
      case "manage.packageRemove":
      case "manage.skillCreate":
        return { ok: true, output: "mock: done" };
      case "manage.packageInstall": {
        const p = (params ?? {}) as { source?: string };
        if (!p.source) return { ok: false, error: "missing source" };
        if (this.shouldFail("update")) {
          return {
            ok: false,
            exitCode: 1,
            output:
              "npm error code E404\nnpm error 404 '@example/pi-extra' is not in the npm registry",
          };
        }
        // 033: upgrades arrive as version-pinned installs. One that names an
        // installed package moves its version (the physical reinstall, P10/P11);
        // a new source appends, so the market-install e2e sees the row appear.
        const idx = this.packages.findIndex((l) => sameNpmSource(l, p.source!));
        const pinned = versionSuffix(p.source!) ?? "";
        if (idx >= 0) {
          if (pinned) this.packages[idx] = stripVersionSuffix(this.packages[idx]) + "@" + pinned;
          return { ok: true, exitCode: 0, output: `changed 1 package in 2s\nInstalled ${p.source}` };
        }
        this.packages.push(p.source);
        return { ok: true, exitCode: 0, output: `added 1 package in 5s\nInstalled ${p.source}` };
      }
      case "manage.packageCheck": {
        const p = (params ?? {}) as { source?: string };
        if (!p.source) return { ok: false, error: "missing source" };
        const checkKnob = query()?.get("check");
        if (checkKnob === "offline") return { ok: true, source: p.source, state: "unknown", reason: "offline" };
        if (checkKnob === "auth") return { ok: true, source: p.source, state: "unknown", reason: "auth" };
        if (!p.source.startsWith("npm:")) {
          return {
            ok: true,
            source: p.source,
            state: "unknown",
            reason: p.source.startsWith("git:") ? "git-ref" : "local",
          };
        }
        const idx = this.packages.findIndex((l) => sameNpmSource(l, p.source!));
        if (idx < 0) return { ok: true, source: p.source, state: "unknown", reason: "not-found" };
        const installed = versionSuffix(this.packages[idx]) ?? "1.0.0";
        const latest =
          query()?.get("pkgold") === "1" ? bumpVersion(installed) : installed;
        return {
          ok: true,
          source: p.source,
          installed,
          latest,
          state: latest === installed ? "up-to-date" : "upgradable",
          reason: "",
        };
      }
      case "manage.marketSearch": {
        const p = (params ?? {}) as { query?: string; page?: number; pageSize?: number; type?: string };
        const knob = query()?.get("market");
        if (knob === "offline") return { ok: false, code: "offline", error: "registry unreachable" };
        if (knob === "unavailable") return { ok: false, code: "unavailable", error: "market search failed" };
        if (knob === "auth") return { ok: false, code: "auth", error: "market search failed" };
        const page = Math.max(1, Number(p.page ?? 1) || 1);
        const pageSize = Math.min(50, Math.max(1, Number(p.pageSize ?? 50) || 50));
        if (knob === "empty") return { ok: true, total: 0, page, pageSize, degraded: false, packages: [] };
        // P21: mirror the backend's server-side type refinement.
        const type = (p.type ?? "").trim();
        const all = marketFixture().filter((pkg) => !type || pkg.badges.includes(type));
        const needle = (p.query ?? "").trim().toLowerCase();
        const filtered = needle
          ? all.filter((m) => (m.name + " " + m.description).toLowerCase().includes(needle))
          : all;
        const start = (page - 1) * pageSize;
        return {
          ok: true,
          total: filtered.length,
          page,
          pageSize,
          degraded: knob === "degraded",
          packages: filtered.slice(start, start + pageSize),
        };
      }
      case "manage.packageUpdateAll": {
        // Mirrors `pi update --extensions`: pi reports one line per package in
        // its own output, and every version in the list moves (018 US6).
        if (this.packages.length === 0) {
          return { ok: true, exitCode: 0, output: "no extensions installed" };
        }
        if (this.shouldFail("update")) {
          return {
            ok: false,
            exitCode: 1,
            output:
              "npm error code E404\nnpm error update failed for @example/pi-extra@latest",
          };
        }
        const lines = this.packages.map((l, i) => {
          const bumped = l.replace(
            /(\d+)\.(\d+)\.(\d+)/,
            (_m, a: string, b: string, c: string) => `${a}.${Number(b) + 1}.${c}`,
          );
          this.packages[i] = bumped;
          return `updated ${l} -> ${bumped}`;
        });
        return { ok: true, exitCode: 0, output: lines.join("\n") };
      }
      case "manage.envUpdate": {
        if (this.updateKnob === "garbled") {
          this.piVersion = "1.5.0-mock";
          return {
            ok: true,
            exitCode: 0,
            output:
              "安装完成 → pi 1.5.0-mock（安装路径 D:\\软件\\nodejs 显示正常）\nadded 1 package in 12.4s ✅",
            version: this.piVersion,
          };
        }
        if (this.updateKnob === "failgarbled") {
          return {
            ok: false,
            exitCode: 1,
            version: this.piVersion,
            output:
              "npm error code EACCES\nnpm warn 已跳过可选依赖 fsevents@2.3.3（安装路径含中文）\nnpm error 权限不足：/usr/local/lib/node_modules",
          };
        }
        if (this.shouldFail("update")) {
          return {
            ok: false,
            exitCode: 1,
            version: this.piVersion,
            output:
              "npm error code EACCES\nnpm error mkdir /usr/local/lib/node_modules: permission denied",
          };
        }
        this.piVersion = "1.5.0-mock";
        return { ok: true, exitCode: 0, output: "pi updated to 1.5.0-mock", version: this.piVersion };
      }
      case "manage.packagesList": {
        const brokenLine = "npm:@example/pi-broken";
        return {
          ok: true,
          entries: this.packages.map((line) => {
            if (line === brokenLine) {
              // The probe-P13 shape: a source line with no resolved path.
              return { source: line, scope: "user", broken: true };
            }
            const name = stripVersionSuffix(line);
            return {
              source: line,
              scope: "user",
              path: `/tmp/mock-agent/npm/node_modules/${name.replace(/^[a-z]+:/, "")}`,
              version: versionSuffix(line) ?? undefined,
              broken: false,
            };
          }),
        };
      }
      case "manage.agentsList":
        return agentsListFixture(this.agentsKnob);
      case "manage.agentsOpen":
        return { ok: true, path: (params as { path?: string } | undefined)?.path ?? "" };
      case "manage.agentsCreate": {
        const path = (params as { path?: string } | undefined)?.path ?? "/tmp/mock-project/AGENTS.md";
        return { ok: true, path, created: this.agentsKnob !== "exists" };
      }
      case "manage.skillsList":
        return { ok: true, ...this.skillsState() };
      case "manage.skillSetEnabled": {
        const p = (params ?? {}) as { path?: string; enabled?: boolean };
        const skill = this.mockSkills.find((s) => s.path === p.path);
        if (!skill) return { ok: false, error: `unknown skill: ${p.path}` };
        skill.enabled = p.enabled === true;
        return { ok: true, changed: true, enabled: skill.enabled };
      }
      case "manage.skillSetSourceEnabled": {
        const p = (params ?? {}) as { dir?: string; enabled?: boolean };
        if (!p.dir) return { ok: false, error: "missing dir" };
        const dir = p.dir.replace(/\\/g, "/").replace(/\/+$/, "");
        if (p.enabled) {
          if (!this.externalSkillSources.includes(dir)) this.externalSkillSources.push(dir);
          // Enabling a preset mirrors what the reload would discover.
          if (dir.includes(".claude")) {
            this.mockSkills.push({
              name: "claude-skill",
              description: "Skill discovered from the external dir.",
              displayPath: dir.replace("/tmp/mock-home", "~") + "/claude-skill",
              path: `${dir}/claude-skill`,
              scope: "user",
              source: "external",
              disableModelInvocation: false,
              enabled: true,
              duplicate: false,
            });
          }
        } else {
          this.externalSkillSources = this.externalSkillSources.filter((d) => d !== dir);
          this.mockSkills = this.mockSkills.filter((s) => s.source !== "external" || !s.path.startsWith(`${dir}/`));
        }
        return { ok: true, enabled: p.enabled === true };
      }
      case "manage.skillToggleModelInvocation": {
        const p = (params ?? {}) as { path?: string; disable?: boolean };
        const skill = this.mockSkills.find((s) => s.path === p.path);
        if (!skill) return { ok: false, error: `unknown skill: ${p.path}` };
        skill.disableModelInvocation = p.disable === true;
        return { ok: true, changed: true, disable: skill.disableModelInvocation };
      }
      case "manage.authOverview": {
        // 027: models.json customs join the provider list (no credentials —
        // their key lives in models.json and never crosses the bridge).
        const names = [...new Set([...this.authProviders, ...this.customProviders.keys()])];
        const base = {
          ok: true,
          providers: names,
          withCredentials: [...this.authProviders],
          // Mock rows read as stored API keys (PiManage derives the same
          // shape from auth.json's per-entry `type`; never secret material).
          credentialTypes: Object.fromEntries(this.authProviders.map((name) => [name, "api_key"])),
        };
        if (this.modelsKnob === "broken") {
          return {
            ...base,
            modelsState: "corrupt",
            modelsPath: "/tmp/mock-home/.pi/agent/models.json",
            modelsError:
              "models.json is not valid JSON (Unexpected JSON token at offset 42: Expected ',' or '}') (line 3, column 8)",
          };
        }
        if (this.modelsKnob === "missing") {
          return {
            ...base,
            modelsState: "missing",
            modelsPath: "/tmp/mock-home/.pi/agent/models.json",
          };
        }
        return { ...base, modelsState: "ok", modelsPath: "/tmp/mock-home/.pi/agent/models.json" };
      }
      // -- 027: custom provider definition (models.json form) ----------------
      case "manage.providerGet": {
        const name = String((params as { name?: string } | undefined)?.name ?? "");
        const rec = this.customProviders.get(name);
        if (!rec) {
          return { ok: true, exists: false, name };
        }
        return {
          ok: true,
          exists: true,
          name,
          provider: {
            name,
            displayName: rec.displayName,
            baseUrl: rec.baseUrl,
            api: rec.api,
            models: rec.models.map((m) => ({
              id: m.id,
              name: m.name,
              reasoning: m.reasoning,
              inputImage: m.inputImage,
              thinkingLevels: m.thinkingLevels,
              contextWindow: m.contextWindow,
              maxTokens: m.maxTokens,
            })),
            hasKey: rec.apiKey != null,
            keyMasked: rec.apiKey ? maskMockKey(rec.apiKey) : null,
          },
        }
      }
      case "manage.providerSave": {
        const p = (params ?? {}) as { provider?: CustomProviderFormPayload; overwrite?: boolean };
        const form = p.provider;
        const name = form?.name ?? "";
        if (KNOWN_PROVIDERS.some((k) => k.id === name) && !p.overwrite) {
          return { ok: false, code: "builtin", error: `"${name}" is a bundled pi provider` }
        }
        if (this.customProviders.has(name) && !p.overwrite) {
          return { ok: false, code: "exists", error: `a custom provider named "${name}" already exists` }
        }
        const previous = this.customProviders.get(name);
        const apiKey =
          form?.apiKey?.trim() || (previous?.apiKey ?? null);
        const record: CustomProviderRecord = {
          displayName: form?.displayName?.trim() || undefined,
          baseUrl: form?.baseUrl ?? "",
          api: form?.api ?? "",
          apiKey,
          models: (form?.models ?? []).map((m: CustomProviderModelPayload) => ({
            ...m,
            contextWindow: m.contextWindow ?? undefined,
            maxTokens: m.maxTokens ?? undefined,
          })),
        };
        this.customProviders.set(name, record);
        // The picker sees the new models once the flow reloads (017 mock).
        this.dynamicModels = this.dynamicModels.filter((m) => m.provider !== name);
        for (const m of record.models) {
          this.dynamicModels.push({
            id: m.id,
            name: m.name || m.id,
            provider: name,
            contextWindow: m.contextWindow ?? 128000,
            reasoning: m.reasoning,
          });
        }
        return { ok: true, name, reloaded: true }
      }
      case "manage.providerDelete": {
        const name = String((params as { name?: string } | undefined)?.name ?? "");
        if (KNOWN_PROVIDERS.some((k) => k.id === name)) {
          return { ok: false, code: "builtin", error: `"${name}" is a bundled pi provider` }
        }
        if (!this.customProviders.delete(name)) {
          return { ok: false, error: `no provider named "${name}"` }
        }
        this.dynamicModels = this.dynamicModels.filter((m) => m.provider !== name);
        return { ok: true, name }
      }
      case "manage.providerTest": {
        const knob = query()?.get("providertest");
        if (knob === "401") {
          return { ok: false, status: 401, ms: 120, error: "HTTP 401: Unauthorized" }
        }
        if (knob === "timeout") {
          return { ok: false, ms: 10_000, error: "request timed out after 10s" }
        }
        return { ok: true, status: 200, ms: 140 }
      }
      case "manage.modelsReadProvider": {
        if (this.modelsKnob === "broken") {
          return {
            ok: false,
            error:
              "models.json is not valid JSON (Unexpected JSON token at offset 42: Expected ',' or '}') (line 3, column 8)",
          };
        }
        if (this.modelsKnob === "missing") {
          return {
            ok: false,
            missing: true,
            error: "models.json not found at /tmp/mock-home/.pi/agent/models.json",
          };
        }
        const p = (params ?? {}) as { name?: string };
        const name = p.name ?? "";
        if (name !== "mock-provider") {
          return { ok: false, error: `no provider named "${name}" in models.json` };
        }
        return {
          ok: true,
          name,
          path: "/tmp/mock-home/.pi/agent/models.json",
          // The values at sensitive keys are already booleans on the wire —
          // the secret never crosses the bridge (spec 001 T019).
          config: {
            type: "openai_completions",
            baseUrl: "https://api.mock.dev/v1",
            apiKey: true,
            headers: { Authorization: false },
            models: [
              { id: "mock-model-pro", contextWindow: 200000 },
              { id: "mock-model-mini", contextWindow: 128000 },
            ],
          },
        };
      }
      case "manage.modelsOpenFile":
        return {
          ok: true,
          path: "/tmp/mock-home/.pi/agent/models.json",
          created: this.modelsKnob === "missing",
        };
      case "manage.authCheck":
        return { ok: true, status: "ready", detail: { provider: "mock-provider" } };
      case "manage.authSet":
      case "manage.providerSetKey": {
        const p = (params ?? {}) as { provider?: string; key?: string };
        if (this.authWriteKnob === "fail") {
          return { ok: false, error: "invalid or rejected key (mock)" };
        }
        if (!p.provider || !p.key) return { ok: false, error: "missing provider or key" };
        // The mock keeps provider names only — it models the contract that the
        // key material never round-trips (012 T133).
        if (!this.authProviders.includes(p.provider)) {
          this.authProviders.push(p.provider);
          // Spec 016: a fresh credential brings that provider's models along.
          this.dynamicModels.push({
            id: `${p.provider}-auto-1`,
            name: `${p.provider} Auto`,
            provider: p.provider,
            contextWindow: 128000,
            reasoning: false,
          });
        }
        return { ok: true, provider: p.provider };
      }
      case "manage.authDelete": {
        const p = (params ?? {}) as { provider?: string };
        if (p.provider === "mock-provider") return { ok: false, error: "the default credential cannot be removed (mock)" };
        this.authProviders = this.authProviders.filter((n) => n !== p.provider);
        // Removing a credential takes that provider's models away (spec 017).
        for (let i = this.dynamicModels.length - 1; i >= 0; i -= 1) {
          if (this.dynamicModels[i].provider === p.provider) this.dynamicModels.splice(i, 1);
        }
        return { ok: true, provider: p.provider ?? "" };
      }
      case "manage.authLoginStart": {
        // spec 014 mock: a compact replay of the real helper's wire traffic —
        // auth_url (browser opened), a manual_code prompt, then success once
        // answered. Cancel aborts. Enough to exercise the full panel flow.
        const p = (params ?? {}) as { provider?: string };
        if (!p.provider) return { ok: false, error: "missing provider" };
        if (this.authLoginActive) return { ok: false, error: "a login is already in progress — cancel it first" };
        this.authLoginActive = true;
        const provider = p.provider;
        setTimeout(() => {
          this.emit("auth", { kind: "started", provider });
          this.emit("auth", {
            kind: "event",
            browserOpened: true,
            ev: { type: "auth_url", url: "https://mock.pi.dev/oauth/authorize", instructions: "Complete sign-in in your browser." },
          });
          this.emit("auth", {
            kind: "prompt",
            id: 1,
            p: { type: "manual_code", message: "Complete login in your browser, or paste the final redirect URL here:", placeholder: "http://127.0.0.1:1455/auth/callback" },
          });
        }, 30);
        return { ok: true, provider };
      }
      case "manage.authLoginAnswer": {
        const p = (params ?? {}) as { id?: number; value?: string };
        if (!this.authLoginActive) return { ok: false, error: "no login in progress" };
        if (!p.value || !p.value.startsWith("http")) {
          return { ok: false, error: "The pasted callback URL must start with http://127.0.0.1:1455/auth/callback" };
        }
        this.authLoginActive = false;
        setTimeout(() => {
          this.emit("auth", { kind: "event", ev: { type: "progress", message: "Exchanging authorization code for tokens..." } });
          this.emit("auth", { kind: "done", ok: true });
          if (!this.authProviders.includes("mock-oauth")) this.authProviders.push("mock-oauth");
        }, 30);
        return { ok: true };
      }
      case "manage.authLoginCancel": {
        const wasActive = this.authLoginActive;
        this.authLoginActive = false;
        if (wasActive) setTimeout(() => this.emit("auth", { kind: "done", ok: false, cancelled: true, error: "login cancelled" }), 20);
        return { ok: true, wasActive };
      }
      case "manage.settingsRead":
        return {
          ok: true,
          path: "/tmp/mock-home/.pi/agent/settings.json",
          text: "{\n  \"theme\": \"dark\"\n}",
          homeDir: "/tmp/mock-home",
        };
      case "manage.settingsWrite":
        return { ok: true, output: "saved" };
      // 032 Q6-b: ?envsnapshot=off|empty|fail rotates the viewer's three
      // states; default returns a realistic snapshot body.
      case "manage.envSnapshot": {
        const knob = query()?.get("envsnapshot");
        if (knob === "fail") return { ok: false, error: "snapshot unavailable (mock)" };
        if (knob === "off") return { ok: true, enabled: false, collectedAt: "", text: "", file: "/tmp/pi-ide-env.json" };
        if (knob === "empty") return { ok: true, enabled: true, collectedAt: "", text: "", file: "/tmp/pi-ide-env.json" };
        return {
          ok: true,
          enabled: true,
          collectedAt: "2026-11-13T03:30:00Z",
          text:
            "# IDE environment snapshot\n" +
            "Provided by the Pi Agent JetBrains plugin. Collected: 2026-11-13T03:30:00Z.\n" +
            "Sources present: sdk, shell-env.\n\n" +
            "## Project SDK (tier: sdk)\n- Project SDK: Oracle JDK 21 (21.0.1)\n- SDK home: /opt/jdk-21\n\n" +
            "## Build-relevant environment (tier: shell-env)\n- JAVA_HOME=/opt/jdk-21\n",
          file: "/tmp/pi-ide-env.json",
        };
      }
      // spec 20261204-013800: prompt templates — the '/name' slash commands.
      case "manage.promptsList": {
        const userDir = "/tmp/mock-home/.pi/agent/prompts";
        const projectDir = `${MOCK_PROJECT_PATH}/.pi/prompts`;
        return {
          ok: true,
          userDir,
          projectDir,
          homeDir: "/tmp/mock-home",
          templates: this.mockPrompts.map((tpl) => {
            const described = describeTemplate(tpl.text);
            return {
              name: tpl.name,
              scope: tpl.scope,
              path: tpl.path,
              displayPath: tpl.displayPath,
              description: described.description,
              ...(described.argumentHint === undefined ? {} : { argumentHint: described.argumentHint }),
            };
          }),
        };
      }
      case "manage.promptRead": {
        const p = (params ?? {}) as { name?: string; scope?: string };
        const scope = p.scope === "project" ? "project" : "user";
        const found = this.mockPrompts.find((tpl) => tpl.name === p.name && tpl.scope === scope);
        if (!found) return { ok: false, error: `unknown prompt template: ${p.name}` };
        return { ok: true, text: found.text };
      }
      case "manage.promptSave": {
        const p = (params ?? {}) as { name?: string; scope?: string; text?: string };
        const name = p.name ?? "";
        const scope = p.scope === "project" ? "project" : "user";
        const nameError = validatePromptName(name);
        if (nameError) {
          return {
            ok: false,
            error:
              nameError === "empty"
                ? "prompt name is empty"
                : nameError === "tooLong"
                  ? "prompt name exceeds 64 characters"
                  : `invalid prompt name: ${name}`,
          };
        }
        const text = p.text ?? "";
        if (!frontmatterBalanced(text)) {
          return { ok: false, error: "front matter block is not closed with ---" };
        }
        if (scope === "project" && !this.projectTrusted) {
          return { ok: false, code: "untrusted", error: "project is not trusted" };
        }
        const dir =
          scope === "project" ? `${MOCK_PROJECT_PATH}/.pi/prompts` : "/tmp/mock-home/.pi/agent/prompts";
        const path = `${dir}/${name}.md`;
        const existing = this.mockPrompts.find((tpl) => tpl.name === name && tpl.scope === scope);
        if (existing) {
          existing.text = text;
          return { ok: true, path, backedUp: true };
        }
        this.mockPrompts.push({
          name,
          scope,
          path,
          displayPath: scope === "user" ? `~/.pi/agent/prompts/${name}.md` : path,
          text,
        });
        return { ok: true, path };
      }
      case "manage.promptDelete": {
        const p = (params ?? {}) as { name?: string; scope?: string };
        const scope = p.scope === "project" ? "project" : "user";
        if (scope === "project" && !this.projectTrusted) {
          return { ok: false, code: "untrusted", error: "project is not trusted" };
        }
        const before = this.mockPrompts.length;
        this.mockPrompts = this.mockPrompts.filter((tpl) => !(tpl.name === p.name && tpl.scope === scope));
        if (this.mockPrompts.length === before) {
          return { ok: false, error: `unknown prompt template: ${p.name}` };
        }
        return { ok: true };
      }
      case "trust.get": {
        if (this.trustBroken) {
          return {
            ok: false,
            error: "trust.json is not valid JSON (unexpected token at line 1)",
            trusted: false,
            path: MOCK_PROJECT_PATH,
            store: MOCK_TRUST_STORE,
            exists: true,
            resources: [],
          };
        }
        return {
          ok: true,
          trusted: this.projectTrusted,
          path: MOCK_PROJECT_PATH,
          store: MOCK_TRUST_STORE,
          exists: true,
          resources: MOCK_TRUST_RESOURCES.map((r) => ({
            type: r.type,
            label: r.label,
            scope: "project" as const,
            active: this.projectTrusted,
            path: r.path,
            ...(this.projectTrusted ? {} : { reason: "project is not trusted" }),
          })),
        };
      }
      case "trust.grant": {
        if ((params as { confirmed?: boolean } | undefined)?.confirmed !== true) {
          return { ok: false, error: "confirmation required" };
        }
        if (this.trustBroken) {
          return { ok: false, error: "trust.json is not valid JSON; fix or delete it first" };
        }
        this.projectTrusted = true;
        return { ok: true, trusted: true, path: MOCK_PROJECT_PATH, restartRequired: false };
      }
      case "trust.revoke": {
        if ((params as { confirmed?: boolean } | undefined)?.confirmed !== true) {
          return { ok: false, error: "confirmation required" };
        }
        if (this.trustBroken) {
          return { ok: false, error: "trust.json is not valid JSON; fix or delete it first" };
        }
        this.projectTrusted = false;
        return { ok: true, trusted: false, path: MOCK_PROJECT_PATH, restartRequired: false };
      }
      default:
        return { ok: false, error: `mock bridge: unsupported method ${method}` };
    }
  }

  // -- queue machinery (the Kotlin service's stand-in) -----------------------

  private shouldFailQueue(cmd: string): boolean {
    const budget = this.queueFailPlan.get(cmd) ?? 0;
    const used = this.queueFailServed.get(cmd) ?? 0;
    if (used >= budget) return false;
    this.queueFailServed.set(cmd, used + 1);
    return true;
  }

  private newQueueItem(
    mode: "steer" | "followUp",
    text: string,
    images: Array<{ data: string; mimeType: string }>,
  ): {
    id: string;
    mode: "steer" | "followUp";
    text: string;
    images: Array<{ data: string; mimeType: string }>;
    status: "queued" | "failed";
    error?: string;
    createdAt: number;
  } {
    this.queueIdSeq += 1;
    return {
      id: `q-${this.queueIdSeq}`,
      mode,
      text,
      images: images.map((img) => ({ ...img })),
      status: "queued" as const,
      createdAt: Date.now(),
    };
  }

  /** Canonical display order: steering (fires during the run) first. */
  private normalizeQueue() {
    this.queueItems.sort((a, b) => (a.mode === "steer" ? 0 : 1) - (b.mode === "steer" ? 0 : 1));
  }

  /** pi's arrays, re-derived from the queued mirror items. */
  private rebuildPiFromMirror() {
    this.piSteering = this.queueItems
      .filter((i) => i.status === "queued" && i.mode === "steer")
      .map((i) => i.text);
    this.piFollowUp = this.queueItems
      .filter((i) => i.status === "queued" && i.mode === "followUp")
      .map((i) => i.text);
  }

  private emitQueueUpdate() {
    this.emit("pi", {
      type: "queue_update",
      steering: [...this.piSteering],
      followUp: [...this.piFollowUp],
    });
  }

  private emitFont(data: { editorFontSize?: number; uiFontSize?: number }) {
    this.emit("font", {
      editorFontSize: data.editorFontSize ?? this.editorFontSize,
      uiFontSize: data.uiFontSize ?? this.uiFontSize,
    });
  }

  /**
   * Aligns the mirror against pi's arrays (by text, item by item — spec 005
   * plan decision 3), then pushes a full queue_state snapshot. This is the
   * exact contract the Kotlin service implements against a real pi.
   */
  private syncQueue() {
    if (this.queueDriftKnob && !this.driftInjected) {
      this.driftInjected = true;
      // Someone queued from another terminal; the mirror cannot know it yet.
      this.piFollowUp = [...this.piFollowUp, "queued from another terminal"];
    }
    // While paused the mirror intentionally diverges (pi's queue is empty by
    // design) — an alignment here would wipe it, exactly what the service
    // guards against.
    if (!this.queuePaused) {
      const piOrder = [
        ...this.piSteering.map((text) => ({ text, mode: "steer" as const })),
        ...this.piFollowUp.map((text) => ({ text, mode: "followUp" as const })),
      ];
      const queued = this.queueItems.filter((i) => i.status === "queued");
      const equal =
        queued.length === piOrder.length &&
        queued.every((item, i) => item.text === piOrder[i].text && item.mode === piOrder[i].mode);
      if (!equal) {
        // Rebuild from pi: no images, fresh ids (identical texts cannot be
        // matched reliably); failed items survive in their section.
        const failed = this.queueItems.filter((i) => i.status === "failed");
        const rebuilt = piOrder.map((p) => this.newQueueItem(p.mode, p.text, []));
        for (const f of failed) {
          const sectionEnd = rebuilt.map((r) => r.mode).lastIndexOf(f.mode) + 1;
          rebuilt.splice(sectionEnd, 0, f);
        }
        this.queueItems = rebuilt;
        this.queueDrift = true;
      }
    }
    this.persistQueue();
    this.emit("queue", {
      type: "queue_state",
      items: this.queueItems.map((i) => ({ ...i, images: i.images.map((img) => ({ ...img })) })),
      paused: this.queuePaused,
      pauseReason: this.queuePauseReason,
      drift: this.queueDrift,
    });
  }

  private persistQueue() {
    try {
      if (typeof sessionStorage === "undefined") return;
      sessionStorage.setItem(
        "mock-queue-state",
        JSON.stringify({
          items: this.queueItems,
          steering: this.piSteering,
          followUp: this.piFollowUp,
          paused: this.queuePaused,
          pauseReason: this.queuePauseReason,
          drift: this.queueDrift,
        }),
      );
    } catch {
      // Storage unavailable; the queue still works in memory.
    }
  }

  /** Follow-ups run one at a time, each as its own turn after the previous settles. */
  private scheduleFollowUp() {
    if (this.queuePaused || this.piFollowUp.length === 0) return;
    const next = this.piFollowUp.shift()!;
    this.emitQueueUpdate();
    this.syncQueue();
    this.timers.push(
      setTimeout(() => {
        const take = (this.promptCounts.get(next) ?? 0) + 1;
        this.promptCounts.set(next, take);
        this.entrySeq += 1;
        const entryId = `entry-${this.entrySeq}`;
        this.history.push({ role: "user", content: next, entryId });
        this.forkEntries.push({ entryId, text: next });
        void this.startRun(next, take);
      }, 250),
    );
  }

  /** abort parks the queue: pi's own queue state after abort is untrustworthy. */
  private pauseQueueOnAbort() {
    const queued = this.queueItems.filter((i) => i.status === "queued");
    if (queued.length === 0 || this.queuePaused) return;
    this.piSteering = [];
    this.piFollowUp = [];
    this.queuePaused = true;
    this.queuePauseReason = "aborted";
    this.syncQueue();
  }

  private handleQueue(cmd: string, params?: unknown): unknown {
    const p = (params ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "get":
        return {
          items: this.queueItems.map((i) => ({ ...i, images: i.images.map((img) => ({ ...img })) })),
          paused: this.queuePaused,
          pauseReason: this.queuePauseReason,
          drift: this.queueDrift,
        };
      case "enqueue": {
        const mode = p.mode === "steer" ? "steer" : "followUp";
        const text = String(p.text ?? "");
        const images = Array.isArray(p.images)
          ? (p.images as Array<{ data?: unknown; mimeType?: unknown }>).map((img) => ({
              data: String(img.data ?? ""),
              mimeType: String(img.mimeType ?? "image/png"),
            }))
          : [];
        const item = this.newQueueItem(mode, text, images);
        if (this.shouldFailQueue(cmd)) {
          // Production contract: the entry is retained and marked failed, the
          // raw error stays visible (US5-4) — never a silent loss.
          item.status = "failed";
          item.error = "steer failed: the model endpoint is unavailable (?queuefail)";
          this.queueItems.push(item);
          this.normalizeQueue();
          this.syncQueue();
          return { ok: false, retained: true, id: item.id, error: item.error };
        }
        this.queueItems.push(item);
        if (mode === "steer") this.piSteering = [...this.piSteering, text];
        else this.piFollowUp = [...this.piFollowUp, text];
        this.normalizeQueue();
        this.emitQueueUpdate();
        this.syncQueue();
        return { ok: true, id: item.id };
      }
      case "move": {
        if (this.shouldFailQueue(cmd)) return { ok: false, error: "queue.move failed (?queuefail)" };
        const id = String(p.id ?? "");
        const delta = Number(p.delta ?? 0);
        const idx = this.queueItems.findIndex((i) => i.id === id);
        if (idx < 0) return { ok: false, error: `no queue item ${id}` };
        const target = idx + delta;
        if (
          target < 0 ||
          target >= this.queueItems.length ||
          this.queueItems[target].mode !== this.queueItems[idx].mode
        ) {
          // Edge (or section crossing): pi untouched (T016).
          return { ok: false, error: "at edge" };
        }
        const swapped = [...this.queueItems];
        [swapped[idx], swapped[target]] = [swapped[target], swapped[idx]];
        this.queueItems = swapped;
        if (this.queuePaused) {
          // Parked: the mirror is the only truth — same guard as the service.
          this.syncQueue();
          return { ok: true };
        }
        this.rebuildPiFromMirror();
        this.emitQueueUpdate();
        this.syncQueue();
        return { ok: true };
      }
      case "remove": {
        if (this.shouldFailQueue(cmd)) return { ok: false, error: "queue.remove failed (?queuefail)" };
        const id = String(p.id ?? "");
        const target = this.queueItems.find((i) => i.id === id);
        if (!target || target.status === "failed") return { ok: false, error: `no queue item ${id}` };
        this.queueItems = this.queueItems.filter((i) => i.id !== id);
        if (this.queuePaused) {
          this.syncQueue();
          return { ok: true };
        }
        this.rebuildPiFromMirror();
        this.emitQueueUpdate();
        this.syncQueue();
        return { ok: true };
      }
      case "restore": {
        if (this.shouldFailQueue(cmd)) return { ok: false, error: "queue.restore failed (?queuefail)" };
        const id = String(p.id ?? "");
        const target = this.queueItems.find((i) => i.id === id);
        if (!target) return { ok: false, error: `no queue item ${id}` };
        this.queueItems = this.queueItems.filter((i) => i.id !== id);
        if (!this.queuePaused) {
          this.rebuildPiFromMirror();
          this.emitQueueUpdate();
        }
        this.syncQueue();
        return { ok: true, id, text: target.text, images: target.images.map((img) => ({ ...img })) };
      }
      case "promote": {
        if (this.shouldFailQueue(cmd)) return { ok: false, error: "queue.promote failed (?queuefail)" };
        const id = String(p.id ?? "");
        const target = this.queueItems.find((i) => i.id === id);
        if (!target) return { ok: false, error: `no queue item ${id}` };
        if (target.mode === "steer") return { ok: true };
        target.mode = "steer";
        if (this.queuePaused) {
          this.normalizeQueue();
          this.syncQueue();
          return { ok: true };
        }
        this.rebuildPiFromMirror();
        this.emitQueueUpdate();
        this.syncQueue();
        return { ok: true };
      }
      case "pause": {
        if (this.shouldFailQueue(cmd)) return { ok: false, error: "queue.pause failed (?queuefail)" };
        this.queuePaused = true;
        this.queuePauseReason = typeof p.reason === "string" ? p.reason : "manual";
        // pi's queue is truly empty now; the mirror keeps everything.
        this.piSteering = [];
        this.piFollowUp = [];
        this.syncQueue();
        return { ok: true };
      }
      case "resume": {
        if (this.shouldFailQueue(cmd)) return { ok: false, error: "queue.resume failed (?queuefail)" };
        this.queuePaused = false;
        this.queuePauseReason = null;
        this.rebuildPiFromMirror();
        this.emitQueueUpdate();
        this.syncQueue();
        if (!this.isStreaming) this.scheduleFollowUp();
        return { ok: true };
      }
      case "clear": {
        if (this.shouldFailQueue(cmd)) return { ok: false, error: "queue.clear failed (?queuefail)" };
        this.queueItems = [];
        this.piSteering = [];
        this.piFollowUp = [];
        this.queuePaused = false;
        this.queuePauseReason = null;
        this.queueDrift = false;
        this.emitQueueUpdate();
        this.syncQueue();
        return { ok: true };
      }
      default:
        return { ok: false, error: `mock bridge: unsupported queue method ${cmd}` };
    }
  }

  /**
   * The catalog the UI sees. [afterReload] marks a read made right after
   * `models.reload`: under `?reload=strict` only then do providers credentialled
   * in this session appear (models.json semantics); otherwise they show up as
   * soon as the credential is stored (auth.json semantics — pi handles that on
   * its own, no refresh needed).
   */
  private availableModels(afterReload: boolean): MockModel[] {
    const merged = pickerModels(this.pickerKnob, this.modelsKnob).slice();
    if (this.reloadStrict && !afterReload) return merged;
    for (const m of this.dynamicModels) {
      if (!merged.some((e) => e.provider === m.provider && e.id === m.id)) merged.push(m);
    }
    return merged;
  }

  private handleCommand(command: Record<string, unknown>): unknown {
    const type = command["type"] as string;
    switch (type) {
      case "get_state":
        return {
          success: true,
          data: {
            model: this.currentModel,
            thinkingLevel: this.thinkingLevel,
            isStreaming: this.isStreaming,
            sessionId: "session-aaa", // matches mockSessions[0]: the live session row (012 title editing)
            // Normally pi reports a name only after a rename, so boot state
            // stays nameless (the auto-titler owns it). The knob exists for
            // the 018 US7 fork-suffix e2e, which needs a named session.
            sessionName: this.sessNameKnob ?? undefined,
            sessionFile: "/tmp/mock-project/session.jsonl",
            autoCompactionEnabled: this.autoCompactionEnabled,
            messageCount: this.messageCount,
            pendingMessageCount: 0,
          },
        };
      case "get_available_models":
        return { success: true, data: { models: this.availableModels(false) } };
      case "get_available_thinking_levels":
        return { success: true, data: { levels: ["off", "minimal", "low", "medium", "high"] } };
      case "get_session_stats":
        return {
          success: true,
          data: {
            sessionId: "session-aaa", // matches mockSessions[0]: the live session row (012 title editing)
            userMessages: Math.max(1, Math.floor(this.messageCount / 2)),
            assistantMessages: Math.floor(this.messageCount / 2),
            toolCalls: 2,
            totalMessages: this.messageCount,
            tokens: { input: 4200, output: 980, cacheRead: 12000, cacheWrite: 900, total: 18080 },
            cost: 0.0421,
            contextUsage: { tokens: 18080, contextWindow: 200000, percent: 9 },
          },
        };
      case "get_commands":
        return {
          success: true,
          data: {
            commands: [
              { name: "skill:pdf-tools", description: "Extract text from PDFs", source: "skill" },
              { name: "fix-tests", description: "Fix failing tests", source: "prompt" },
              // Spec 016: real bridged pi lists the plugin's own extension
              // command; the store must filter it out of slash completion.
              {
                name: "pi-agent-reload-models",
                description: "Reload the model catalog (Pi Agent plugin)",
                source: "extension",
              },
              // ?commands=N adds N extension commands: the "+" menu shows every
              // command, while the slash menu truncates to 8 — a menu that
              // cuts the tail is a menu nobody can reach the end of.
              ...extraCommands(Number(query()?.get("commands") ?? 0)),
            ],
          },
        };
      case "sessions.list":
        return { success: true, data: { sessions: this.mockSessions } };
      case "get_messages":
        return {
          success: true,
          data: {
            messages: [
              ...this.history.map(({ role, content }) => ({ role, content })),
              ...this.subagentRecords,
            ],
          },
        };      case "get_fork_messages":
        // pi 1.5.0 wraps the list — {data:{messages:[{entryId,text}]}} — and
        // reports user entries only; measured in
        // specs/007-message-fork/fork-semantics.json.
        return { success: true, data: { messages: this.forkEntries.map((e) => ({ ...e })) } };
      case "prompt": {
        const message = String(command["message"] ?? "");
        if (this.shouldFail("prompt")) {
          return { success: false, error: "the model endpoint is unavailable" };
        }
        if (this.isStreaming && !command["streamingBehavior"]) {
          return { success: false, error: "agent is streaming; specify streamingBehavior" };
        }
        // `?skillref=1` (011 T017): pi rewrites a `/skill:<name> …` prompt into
        // the expanded single-text-block message before it reaches the
        // transcript — emulate that so the folding path is exercised end to
        // end. Raw `/skill:` text is never stored, matching the real jsonl.
        const wireMessage = this.skillrefKnob ? expandSkillCommand(message) : message;
        const disposition = this.isStreaming ? "queued" : "started";
        if (!this.isStreaming) {
          // First prompt of a session: give the transcript a file so a later
          // fork can keep this branch on "disk" (007 US1-6).
          if (!this.currentFile) this.currentFile = "/tmp/mock-sessions/live-session.jsonl";
          const take = (this.promptCounts.get(wireMessage) ?? 0) + 1;
          this.promptCounts.set(wireMessage, take);
          this.entrySeq += 1;
          const entryId = `entry-${this.entrySeq}`;
          this.history.push({ role: "user", content: wireMessage, entryId });
          this.forkEntries.push({ entryId, text: wireMessage });
          void this.startRun(wireMessage, take);
        } else {
          this.emit("pi", { type: "queue_update", steering: [wireMessage], followUp: [] });
        }
        return { success: true, data: { disposition } };
      }
      case "abort": {
        this.aborted = true;
        // An aborted run unwinds a pending approval dialog (denied).
        this.approvalResolve?.(false);
        this.approvalResolve = null;
        return { success: true };
      }
      case "new_session":
        this.saveSnapshot();
        this.messageCount = 0;
        this.currentFile = null;
        this.resetBranch();
        return { success: true, data: { cancelled: false } };
      case "switch_session": {
        const target = String(command["sessionPath"] ?? "");
        this.saveSnapshot();
        this.messageCount = 0;
        this.currentFile = target || null;
        const snapshot = target ? this.snapshots.get(target) : undefined;
        this.resetBranch();
        if (snapshot) {
          this.history = [...snapshot.history];
          this.forkEntries = [...snapshot.forkEntries];
          this.messageCount = this.history.length;
        }
        return { success: true, data: { cancelled: false } };
      }
      case "fork": {
        // Verbatim pi 1.5.0 semantics (fork-semantics.json): {entryId} branches
        // *before* that user entry — the entry itself is not in the new
        // session — and the response is { text, cancelled } with the text of
        // the message that was left behind. No sessionPath, no sessionId.
        const entryId = String(command["entryId"] ?? "");
        const entryIndex = this.forkEntries.findIndex((e) => e.entryId === entryId);
        const historyIndex = this.history.findIndex((m) => m.entryId === entryId);
        if (!entryId || entryIndex < 0 || historyIndex < 0) {
          return { success: false, error: "Invalid entry ID for forking" };
        }
        const text = this.forkEntries[entryIndex].text;
        if (this.cancelFork) return { success: true, data: { cancelled: true } };
        // Snapshot + new session row first: pushBranchSession files the tree we
        // are leaving under its own file, and only then does the transcript get
        // truncated to the branch point.
        this.pushBranchSession("fork");
        this.history = this.history.slice(0, historyIndex);
        this.forkEntries = this.forkEntries.slice(0, entryIndex);
        // The row was created while the transcript was still complete.
        this.mockSessions[0].messageCount = this.history.length;
        return { success: true, data: { text, cancelled: false } };
      }
      case "clone": {
        // pi 1.5.0: clone duplicates the whole active branch into a new session
        // file (new sessionId, stats recomputed, queue not carried over). The
        // in-process session keeps its transcript, so only the session list has
        // to change here; the response carries no path for the UI to follow.
        if (this.cancelFork) return { success: true, data: { cancelled: true } };
        this.pushBranchSession("clone");
        return { success: true, data: { cancelled: false } };
      }
      case "set_session_name": {
        // pi rejects empty names (T101 evidence) and echoes the change as an
        // event; the list row follows on the next sessions.list.
        const name = String(command["name"] ?? "");
        if (!name) return { success: false, error: "Session name cannot be empty" };
        if (this.mockSessions[0]) this.mockSessions[0] = { ...this.mockSessions[0], name };
        this.emit("pi", { type: "session_info_changed", name });
        return { success: true };
      }
      case "set_model": {
        const found = this.availableModels(false).find(
          (m) => m.provider === command["provider"] && m.id === command["modelId"],
        );
        if (!found) return { success: false, error: "Model not found" };
        this.currentModel = found;
        return { success: true, data: found };
      }
      case "set_thinking_level":
        this.thinkingLevel = String(command["level"]);
        this.emit("pi", { type: "thinking_level_changed", level: this.thinkingLevel });
        return { success: true };
      case "extension_ui_response": {
        const resolve = this.approvalResolve;
        this.approvalResolve = null;
        // confirm 回布尔，select/input/editor 回字符串，cancelled 表示放弃。
        const answer =
          typeof command["value"] === "string"
            ? command["value"]
            : command["cancelled"] === true
              ? null
              : command["confirmed"] === true;
        resolve?.(answer);
        return { success: true };
      }
      case "set_auto_compaction":
        this.autoCompactionEnabled = command["enabled"] !== false;
        return { success: true };
      case "compact":
        // 031: realistic figures so the compacted notice shows a
        // locale-formatted before → after comparison.
        return { success: true, data: { tokensBefore: 12000, estimatedTokensAfter: 3400 } };
      case "set_auto_retry":
        return { success: true };
      default:
        return { success: false, error: `mock bridge: unsupported command ${type}` };
    }
  }

  /** Empties the simulated transcript (new / switch session). */
  private resetBranch() {
    this.history = [];
    this.forkEntries = [];
    this.promptCounts.clear();
  }

  /**
   * Keeps the live session on disk the way pi does: forking must not destroy
   * the branch it came from, and switching back has to show that branch again
   * (spec 007 US1-6).
   */
  private saveSnapshot() {
    if (!this.currentFile) return;
    this.snapshots.set(this.currentFile, {
      history: [...this.history],
      forkEntries: [...this.forkEntries],
    });
    if (!this.mockSessions.some((s) => s.file === this.currentFile)) {
      this.mockSessions = [
        {
          file: this.currentFile,
          id: `session-previous-${this.sessionSeq}`,
          timestamp: new Date().toISOString(),
          name: "Previous session",
          preview: "Branched away from here",
          modifiedAt: Date.now(),
          messageCount: this.history.length,
        },
        ...this.mockSessions,
      ];
    }
  }

  /**
   * Full-text scan over every mock session's transcript (spec 006 US3):
   * the live session reads `history`, the others their saved snapshots.
   * Same shape as the Kotlin side — results, scanned, truncated.
   */
  private searchSessions(raw: string): unknown {
    const needle = raw.trim().toLowerCase();
    if (!needle) return { results: [], scanned: 0, truncated: false };
    const results: Array<Record<string, unknown>> = [];
    let scanned = 0;
    // The live session is searchable even before its first snapshot puts it
    // into mockSessions.
    const entries = this.mockSessions.map((s) => ({
      file: s.file,
      id: s.id,
      name: s.name,
      modifiedAt: s.modifiedAt,
    }));
    if (this.currentFile && !entries.some((e) => e.file === this.currentFile)) {
      entries.unshift({ file: this.currentFile, id: "live", name: "Current session", modifiedAt: Date.now() });
    }
    for (const entry of entries) {
      scanned++;
      const history =
        entry.file === this.currentFile
          ? this.history
          : (this.snapshots.get(entry.file)?.history ?? []);
      let hitCount = 0;
      const hits: Array<Record<string, unknown>> = [];
      for (const { role, content } of history) {
        const text =
          typeof content === "string"
            ? content
            : Array.isArray(content)
              ? content
                  .filter((b) => (b as { type?: string })?.type === "text")
                  .map((b) => String((b as { text?: string }).text ?? ""))
                  .join("\n")
              : "";
        let from = 0;
        for (;;) {
          const at = text.toLowerCase().indexOf(needle, from);
          if (at < 0) break;
          if (hits.length < 2) {
            const start = Math.max(0, at - 60);
            const end = Math.min(text.length, at + needle.length + 60);
            hits.push({
              role,
              snippet:
                (start > 0 ? "…" : "") +
                text.slice(start, end).replace(/\s+/g, " ").trim() +
                (end < text.length ? "…" : ""),
              hitIndex: hitCount,
            });
          }
          hitCount++;
          from = at + needle.length;
        }
      }
      if (hitCount > 0) {
        results.push({
          file: entry.file,
          id: entry.id,
          name: entry.name,
          modifiedAt: entry.modifiedAt,
          hitCount,
          hits,
        });
      }
    }
    // The e2e suite asks for the truncation path explicitly (?searchtruncate=1).
    return { results, scanned, truncated: query()?.get("searchtruncate") === "1" && scanned > 0 };
  }

  /** fork / clone land in a new session file; the list has to show it. */
  private pushBranchSession(kind: "fork" | "clone") {
    // The branch we are leaving stays on disk with its own transcript.
    this.saveSnapshot();
    this.sessionSeq += 1;
    const id = `session-${kind}-${this.sessionSeq}`;
    const file = `/tmp/mock-sessions/2026-10-29T09-00-00_${id}.jsonl`;
    this.currentFile = file;
    this.mockSessions = [
      {
        file,
        id,
        timestamp: new Date().toISOString(),
        name: kind === "clone" ? "Cloned session" : "Forked session",
        preview: "Branched conversation",
        modifiedAt: Date.now(),
        messageCount: this.history.length,
      },
      ...this.mockSessions,
    ];
  }

  /**
   * Emits a confirm dialog and waits for extension_ui_response (or abort),
   * mirroring the extension_ui round-trip of the real pi-approve extension.
   */
  private requestApproval(id: string, title: string, message: string): Promise<boolean> {
    return new Promise((resolve) => {
      this.approvalResolve = (answer) => {
        this.approvalResolve = null;
        resolve(answer === true);
      };
      this.emit("pi", { type: "extension_ui_request", id, method: "confirm", title, message, timeout: 300000 });
    });
  }

  /**
   * Emits a select/input/editor dialog and waits for the answer, exactly like
   * an extension calling ctx.ui.select/input/editor over RPC. `null` is the
   * cancellation reply (pi resolves the extension's promise with undefined).
   */
  private requestDialog(id: string, method: string, title: string, extra: Record<string, unknown>): Promise<string | null> {
    return new Promise((resolve) => {
      this.approvalResolve = (answer) => {
        this.approvalResolve = null;
        resolve(typeof answer === "string" ? answer : null);
      };
      this.emit("pi", { type: "extension_ui_request", id, method, title, timeout: 300000, ...extra });
    });
  }

  private async startRun(prompt: string, take = 1) {
    this.isStreaming = true;
    this.aborted = false;
    this.emittedForPrompt = false;
    const sleep = (ms: number) => new Promise<void>((r) => this.timers.push(setTimeout(r, ms)));
    const emit = (event: Record<string, unknown>) => {
      if (this.aborted && String(event["type"]) !== "agent_settled") return;
      this.emit("pi", event);
    };

    await sleep(30);
    emit({ type: "agent_start" });
    await sleep(20);
    emit({ type: "turn_start" });
    await sleep(20);
    emit({
      type: "message_start",
      message: { role: "user", content: prompt, timestamp: Date.now() },
    });
    await sleep(20);
    emit({
      type: "message_end",
      message: { role: "user", content: prompt, timestamp: Date.now() },
    });
    await sleep(20);
    emit({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });

    // thinking block
    const thinking = "The user asked a question. Let me check the project first.";
    await sleep(30);
    emit({ type: "message_update", usage: {}, assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } });
    for (const chunk of chunkWords(thinking)) {
      await sleep(40);
      emit({ type: "message_update", usage: {}, assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: chunk } });
    }
    await sleep(30);
    emit({ type: "message_update", usage: {}, assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: thinking } });

    // text block
    const text =
      this.mdKnob === "table"
        ? "| Column A | Column B |\n| --- | --- |\n| one | two |\n| three | four |"
        : this.mdKnob === "longline"
          ? // 048 真机缺陷回归（r57）：最长行超过窄面板宽时，pre 的
            // max-content basis 会把它 wrap 到行号槽下面自己一行。
            // 100+ 字符的一行在 460px 视口里必然溢出。
            "Counts:\n\n```python\nshort = 1\nname_to_lengths = {n: len(n) for n in [\"alpha\", \"beta\", \"gamma\", \"delta\", \"epsilon\", \"zeta\", \"eta\", \"theta\"]}\nprint(short)\n```\n"
          : this.mdKnob === "diff"
          ? // 038: a ```diff block plus GFM footnotes — the two "easy" format
            // extensions asserted end-to-end.
            "Applied the change[^1] with a diff:\n\n" +
            "```diff\n--- a/src/main.tsx\n+++ b/src/main.tsx\n@@ -1,2 +1,2 @@\n-console.log(\"old\");\n+console.log(\"new\");\n context stays\n```\n\n" +
            "More notes[^2].\n\n" +
            "[^1]: The change record.\n" +
            "[^2]: Follow-up notes."
          : this.mdKnob === "math"
            ? // 040: inline and block LaTeX via KaTeX, plus a nasty math body —
              // the sanitizer must keep the math but strip script vectors.
              // 040 revision: the last line carries formulas whose closing `$`
              // is followed by a clause mark (`;` `)` `、`) — the upstream rule
              // left those as raw text, which is what the revision fixes.
              "Energy:\n\n$E=mc^2$ inline, and a block:\n\n$$\\sum_{i=1}^{n} x_i$$\n\nTrailing marks: $x+1$; $y+2$); $z+3$、\n\nChinese punctuation: 素数定理：$\\pi(x)\\sim\\frac{x}{\\ln x}$\n\nMoney stays text: 价格 $5 到 $10\n\nNow a nasty one: $\\text{<script>alert(1)</script>}$\n"
            : this.mdKnob === "mermaid"
            ? // 040 US2: one valid diagram + two broken diagrams (distinct
              // sources = distinct failure keys) — the valid one renders, the
              // broken ones degrade to their source blocks, and 040 #5
              // asserts neither leaks an error node into <body>.
              "Valid:\n\n```mermaid\ngraph TD;\n  A[Start] --> B{Q?};\n  B -- yes --> C[End];\n```\n\nBroken:\n\n```mermaid\ngraph TD;\n  A --> ];\n```\n\nBroken 2:\n\n```mermaid\ngraph TD\n  A[start] --> B( bad syntax >>>\n```\n"
            : this.mdKnob === "svg"
            ? // 039: a legal inline SVG plus a malicious one — the sanitizer
              // must render the first and strip the second's vectors.
              // 039 #6 (feedback batch): the same markup inside a ```svg fence
              // is SOURCE — it must stay a code block (copyable / open-in-IDE,
              // 041) and never render as a graphic; the fenced malicious sample
              // must stay inert text too.
              "Icon:\n\n" +
              '<svg viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="8" fill="#1a7f37"></circle></svg>\n\n' +
              "Danger:\n\n" +
              '<svg viewBox="0 0 20 20" width="20"><script>alert(1)</script><foreignObject><body>x</body></foreignObject><a xlink:href="http://evil.example"><rect width="10" height="10"></rect></a></svg>\n\n' +
              'Malformed: <svg viewBox="0 0 20 20"><rect width="10" ' +
              "\n\nSource (fenced):\n\n" +
              "```svg\n" +
              '<svg viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="8" fill="#1a7f37"></circle></svg>\n' +
              "```\n\n" +
              "Fenced danger:\n\n" +
              "```svg\n" +
              '<svg viewBox="0 0 20 20" width="20"><script>alert(1)</script></svg>\n' +
              "```"
              : this.mdKnob === "reading"
                ? [
                    "Reading sample SELECT_ME.",
                    "",
                    "| A | B |",
                    "| --- | --- |",
                    "| 1 | 2 |",
                    "",
                    "```ts",
                    "const answer = 42;",
                    "```",
                    "",
                    "```mermaid",
                    "graph TD;",
                    "  A --> B;",
                    "```",
                    "",
                    "```svg",
                    '<svg viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="8"></circle></svg>',
                    "```",
                    "",
                    "```latex",
                    "E = mc^2",
                    "```",
                    "",
                    "$$",
                    "\\sum_{i=1}^{2} i",
                    "$$",
                  ].join("\n")
              : this.mdKnob === "csv" || this.mdKnob === "csv-big" || this.mdKnob === "csv-wide"
                ? // 050: the delimited-text fixtures — see csvScenarioText.
                  csvScenarioText(this.mdKnob ?? "")
              : `Here is my plan for **${prompt.slice(0, 60)}**:\n\n` +
                "1. Inspect the repository layout\n" +
                "2. Run a quick sanity check\n\n" +
                "Let me start with a shell command.";
    await sleep(30);
    emit({ type: "message_update", usage: {}, assistantMessageEvent: { type: "text_start", contentIndex: 1 } });
    for (const chunk of chunkWords(text)) {
      await sleep(40);
      emit({ type: "message_update", usage: {}, assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: chunk } });
    }
    await sleep(30);
    emit({ type: "message_update", usage: {}, assistantMessageEvent: { type: "text_end", contentIndex: 1, content: text } });

    // tool call
    await sleep(40);
    emit({
      type: "message_update",
      usage: {},
      assistantMessageEvent: { type: "toolcall_start", contentIndex: 2, id: "call_mock_1", toolName: "bash" },
    });
    await sleep(60);
    const toolCall = { id: "call_mock_1", name: "bash", arguments: { command: "echo hello from mock pi" } };
    emit({
      type: "message_update",
      usage: {},
      assistantMessageEvent: { type: "toolcall_end", contentIndex: 2, toolCall },
    });

    // second (edit) tool call — exercises the diff view in ToolCard.
    // 权威形状（pi dist/core/tools/edit.d.ts:5-11）：edit 是
    // `{path, edits:[{oldText,newText}]}`，不是 Claude 的 old_string/new_string。
    const editArgs = {
      path: this.longPathScenario
        ? "src/features/workspace/layouts/very-deep/nested/components/ExtremelyLongFileNameThatShouldEllipsize.tsx"
        : "src/main.tsx",
      edits: [
        {
          oldText: 'createRoot(document.getElementById("root")!).render(\n  <App />\n);',
          newText: 'createRoot(document.getElementById("root")!).render(\n  <React.StrictMode>\n    <App />\n  </React.StrictMode>,\n);',
        },
      ],
    };
    await sleep(40);
    emit({
      type: "message_update",
      usage: {},
      assistantMessageEvent: { type: "toolcall_start", contentIndex: 3, id: "call_mock_2", toolName: "edit" },
    });
    await sleep(60);
    emit({
      type: "message_update",
      usage: {},
      assistantMessageEvent: {
        type: "toolcall_end",
        contentIndex: 3,
        toolCall: { id: "call_mock_2", name: "edit", arguments: editArgs },
      },
    });

    // assistant message completes with all blocks
    const assistantMessage = {
      role: "assistant",
      content: [
        { type: "thinking", thinking },
        { type: "text", text },
        { type: "toolCall", id: "call_mock_1", name: "bash", arguments: { command: "echo hello from mock pi" } },
        { type: "toolCall", id: "call_mock_2", name: "edit", arguments: editArgs },
      ],
      stopReason: "toolUse",
      usage: { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0, totalTokens: 1200 },
      timestamp: Date.now(),
    };
    await sleep(30);
    emit({ type: "message_end", message: assistantMessage });
    await sleep(20);
    emit({ type: "turn_end", message: assistantMessage, toolResults: [] });

    // tool execution
    await sleep(40);
    emit({ type: "tool_execution_start", toolCallId: "call_mock_1", toolName: "bash", args: { command: "echo hello from mock pi" } });
    let bashApproved = true;
    if (this.approvalScenario && this.approvalMode === "ask") {
      bashApproved = await this.requestApproval(
        "ui-approval-1",
        "Allow bash?",
        JSON.stringify({ command: "echo hello from mock pi" }, null, 2),
      );
    }
    if (bashApproved) {
      await sleep(80);
      emit({
        type: "tool_execution_update",
        toolCallId: "call_mock_1",
        toolName: "bash",
        args: { command: "echo hello from mock pi" },
        partialResult: { content: [{ type: "text", text: "hello from mock " }] },
      });
      await sleep(60);
      emit({
        type: "tool_execution_end",
        toolCallId: "call_mock_1",
        toolName: "bash",
        result: { content: [{ type: "text", text: "hello from mock pi" }] },
        isError: false,
        durationMs: 15,
      });
    } else {
      // Blocked by the approval gate: error result, nothing executed.
      await sleep(30);
      emit({
        type: "tool_execution_end",
        toolCallId: "call_mock_1",
        toolName: "bash",
        result: { content: [{ type: "text", text: "bash was not approved" }] },
        isError: true,
        durationMs: 0,
      });
    }
    await sleep(40);
    emit({ type: "tool_execution_start", toolCallId: "call_mock_2", toolName: "edit", args: editArgs });
    await sleep(60);
    emit({
      type: "tool_execution_end",
      toolCallId: "call_mock_2",
      toolName: "edit",
      result: {
        content: [
          {
            type: "text",
            text:
              this.toolErrorScenario === "1"
                ? "Failed to edit src/main.tsx: permission denied"
                : "Patch applied to src/main.tsx",
          },
        ],
      },
      isError: this.toolErrorScenario === "1",
      durationMs: 8,
    });

    // ?panel=todo —— 处理清单夹具：一次 todo 类工具调用快照，5 项 2✓ 1◌ 2○。
    // 字段形状 {todos:[{label,state}]} 是 mock 自造（plan D4/U5：本机没有 todo
    // 类扩展、无权威 schema，形状以真机遇到为准扩展；断言 mock-only 是有意的）。
    // 独立 assistant 消息（同 dialog 回声先例），不碰既有轮次结构。
    if (!this.aborted && this.panelScenario === "todo") {
      const todoArgs = {
        todos: [
          { label: "Ship the login flow", state: "done" },
          { label: "Write the e2e for login", state: "done" },
          { label: "Wire the telemetry hook", state: "active" },
          { label: "Cut the 0.6.0 release notes", state: "pending" },
          { label: "Update the demo video", state: "pending" },
          { label: "Migrate the saved transcripts", state: "pending" },
          { label: "Add the retry backoff", state: "pending" },
          { label: "Review the plugin compatibility matrix", state: "pending" },
        ],
      };
      await sleep(30);
      emit({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });
      await sleep(40);
      emit({
        type: "message_update",
        usage: {},
        assistantMessageEvent: { type: "toolcall_start", contentIndex: 0, id: "call_mock_todo", toolName: "todowrite" },
      });
      await sleep(50);
      emit({
        type: "message_update",
        usage: {},
        assistantMessageEvent: {
          type: "toolcall_end",
          contentIndex: 0,
          toolCall: { id: "call_mock_todo", name: "todowrite", arguments: todoArgs },
        },
      });
      const todoMessage = {
        role: "assistant",
        content: [{ type: "toolCall", id: "call_mock_todo", name: "todowrite", arguments: todoArgs }],
        stopReason: "toolUse",
        usage: { input: 120, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 170 },
        timestamp: Date.now(),
      };
      await sleep(30);
      emit({ type: "message_end", message: todoMessage });
      await sleep(40);
      emit({ type: "tool_execution_start", toolCallId: "call_mock_todo", toolName: "todowrite", args: todoArgs });
      await sleep(50);
      emit({
        type: "tool_execution_end",
        toolCallId: "call_mock_todo",
        toolName: "todowrite",
        result: { content: [{ type: "text", text: "5 todos recorded" }] },
        isError: false,
        durationMs: 4,
      });
    }

    // ?panel=skills —— 技能 / MCP 分区夹具（FR-014 / FR-015）。三条痕迹：
    // ① read 读 SKILL.md → 技能「pdf-tools」（来源=读取）；
    // ② MCP 工具 mcp__docs__search → 服务器「docs」；
    // ③ 扩展裸名工具 pi_browser → 两边都不该出现（护栏断言：前缀是唯一判据）。
    // 另加一条 /skill: 展开的用户消息 → 技能「release-notes」（来源=引用）。
    // 独立 assistant 消息（同 panel=todo 先例），不碰既有轮次结构。
    if (!this.aborted && this.panelScenario === "skills") {
      // ① 用户显式 /skill: 引用 —— pi 会把命令展开成 <skill name=… location=…>
      // 块（lib/skillDisplay.ts 的 parseSkillBlock 读的就是这个形状）。
      // 先发这条用户消息，技能「release-notes」的来源 = 引用。
      await sleep(20);
      emit({
        type: "message_end",
        message: {
          role: "user",
          content:
            '<skill name="release-notes" location="C:/skills/release-notes/SKILL.md">\n' +
            "How to write release notes.\n" +
            "</skill>",
          timestamp: Date.now(),
        },
      });

      const skillCalls = [
        {
          id: "call_mock_skill_read",
          name: "read",
          args: { path: "C:/skills/pdf-tools/SKILL.md" },
        },
        {
          id: "call_mock_mcp_search",
          name: "mcp__docs__search",
          args: { query: "status panel" },
        },
        {
          id: "call_mock_ext_browser",
          name: "pi_browser",
          args: { url: "https://example.com" },
        },
      ];
      await sleep(30);
      emit({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });
      for (const [i, call] of skillCalls.entries()) {
        await sleep(40);
        emit({
          type: "message_update",
          usage: {},
          assistantMessageEvent: { type: "toolcall_start", contentIndex: i, id: call.id, toolName: call.name },
        });
        await sleep(50);
        emit({
          type: "message_update",
          usage: {},
          assistantMessageEvent: {
            type: "toolcall_end",
            contentIndex: i,
            toolCall: { id: call.id, name: call.name, arguments: call.args },
          },
        });
      }
      const skillMessage = {
        role: "assistant",
        content: skillCalls.map((c) => ({ type: "toolCall", id: c.id, name: c.name, arguments: c.args })),
        stopReason: "toolUse",
        usage: { input: 200, output: 60, cacheRead: 0, cacheWrite: 0, totalTokens: 260 },
        timestamp: Date.now(),
      };
      await sleep(30);
      emit({ type: "message_end", message: skillMessage });
      for (const call of skillCalls) {
        await sleep(40);
        emit({ type: "tool_execution_start", toolCallId: call.id, toolName: call.name, args: call.args });
        await sleep(50);
        emit({
          type: "tool_execution_end",
          toolCallId: call.id,
          toolName: call.name,
          result: { content: [{ type: "text", text: call.name + " ok" }] },
          isError: false,
          durationMs: 4,
        });
      }
    }

    // ?panel=skills-many —— 长技能列表夹具：8 个技能（远超面板单区封顶的 5 行）。
    // 用来断言「一个长分区不会把后面的分区标题挤出首屏」——面板是限高浮层，
    // 单区过长会把别的分区顶到折叠线以下，用户连标题都点不到。
    if (!this.aborted && this.panelScenario === "skills-many") {
      const manyCalls = [
        ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
          id: "call_mock_many_" + n,
          name: "read",
          args: { path: "C:/skills/skill-" + n + "/SKILL.md" },
        })),
      ];
      await sleep(30);
      emit({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });
      for (const [i, call] of manyCalls.entries()) {
        await sleep(25);
        emit({
          type: "message_update",
          usage: {},
          assistantMessageEvent: { type: "toolcall_start", contentIndex: i, id: call.id, toolName: call.name },
        });
        await sleep(30);
        emit({
          type: "message_update",
          usage: {},
          assistantMessageEvent: {
            type: "toolcall_end",
            contentIndex: i,
            toolCall: { id: call.id, name: call.name, arguments: call.args },
          },
        });
      }
      const manyMessage = {
        role: "assistant",
        content: manyCalls.map((c) => ({ type: "toolCall", id: c.id, name: c.name, arguments: c.args })),
        stopReason: "toolUse",
        usage: { input: 200, output: 60, cacheRead: 0, cacheWrite: 0, totalTokens: 260 },
        timestamp: Date.now(),
      };
      await sleep(30);
      emit({ type: "message_end", message: manyMessage });
      for (const call of manyCalls) {
        await sleep(25);
        emit({ type: "tool_execution_start", toolCallId: call.id, toolName: call.name, args: call.args });
        await sleep(30);
        emit({
          type: "tool_execution_end",
          toolCallId: call.id,
          toolName: call.name,
          result: { content: [{ type: "text", text: call.name + " ok" }] },
          isError: false,
          durationMs: 4,
        });
      }
    }

    // ?panel=1 —— 状态面板夹具（plan U5）。setStatus 出现→清除两帧；write +
    // edit×2 走权威 argsJson 形状（产出区期望 = 3 路径、其一 ×2，与默认 edit
    // 各占一路径）；setWidget(subagent-async) 三帧：空态注册 / chain 2/3 运行
    // 中 / 完成+已完成作业。帧间隔 ≥250ms 节流窗（400/2200ms），每帧独立落
    // store，UI 才能断言「运行中→已完成」与 chain 步骤流文本。队列事件不动。
    if (!this.aborted && this.panelScenario === "1") {
      // FR-011 channel D: the sub-agent records this run produced. Seeded
      // with the run so a session that never ran a sub-agent still shows the
      // panel's empty states.
      const backgroundRuns = [
        { runId: "mock-bg-1", agent: "worker", status: "completed" },
        { runId: "mock-bg-2", agent: "scout", status: "failed" },
      ];
      const foregroundRuns = [{ runId: "mock-fg-1", agent: "reviewer", status: "completed" }];
      this.subagentRecords = [
        {
          role: "custom",
          customType: "subagent-notify",
          content: "Background subagent finished and verified.",
          details: { runs: backgroundRuns },
        },
        {
          role: "toolResult",
          toolName: "subagent",
          toolCallId: "call_mock_fg_1",
          details: { results: foregroundRuns },
        },
      ];

      // setStatus: the entry shows while the run streams, clears near the end.
      emit({
        type: "extension_ui_request",
        id: "ui-status-1",
        method: "setStatus",
        statusKey: "mock-indexer",
        statusText: "Indexing project files…",
      });

      // write + edit×2 as a separate assistant message (first-appearance order
      // behind the default edit; edit×2 on one path exercises the dedupe).
      const extraCalls = [
        { id: "call_mock_3", name: "write", args: { path: "src/feature.ts", content: "export const feature = true;\n" } },
        { id: "call_mock_4", name: "edit", args: { path: "src/lib/util.ts", edits: [{ oldText: "alpha", newText: "beta" }] } },
        { id: "call_mock_5", name: "edit", args: { path: "src/lib/util.ts", edits: [{ oldText: "gamma", newText: "delta" }] } },
      ];
      await sleep(30);
      emit({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });
      for (const [i, call] of extraCalls.entries()) {
        await sleep(40);
        emit({
          type: "message_update",
          usage: {},
          assistantMessageEvent: { type: "toolcall_start", contentIndex: i, id: call.id, toolName: call.name },
        });
        await sleep(50);
        emit({
          type: "message_update",
          usage: {},
          assistantMessageEvent: {
            type: "toolcall_end",
            contentIndex: i,
            toolCall: { id: call.id, name: call.name, arguments: call.args },
          },
        });
      }
      const extraMessage = {
        role: "assistant",
        content: extraCalls.map((c) => ({ type: "toolCall", id: c.id, name: c.name, arguments: c.args })),
        stopReason: "toolUse",
        usage: { input: 300, output: 80, cacheRead: 0, cacheWrite: 0, totalTokens: 380 },
        timestamp: Date.now(),
      };
      await sleep(30);
      emit({ type: "message_end", message: extraMessage });
      for (const call of extraCalls) {
        await sleep(40);
        emit({ type: "tool_execution_start", toolCallId: call.id, toolName: call.name, args: call.args });
        await sleep(50);
        emit({
          type: "tool_execution_end",
          toolCallId: call.id,
          toolName: call.name,
          result: { content: [{ type: "text", text: `${call.name} ok` }] },
          isError: false,
          durationMs: 5,
        });
      }

      // FR-011 channel D, LIVE: the foreground sub-agent run arrives as the
      // `subagent` tool's tool_execution_end (details.results[]), and the
      // background run as a `message_end` carrying the subagent-notify custom
      // message (details.runs[]). pi delivers both this way.
      await sleep(60);
      emit({
        type: "tool_execution_end",
        toolCallId: "call_mock_fg_1",
        toolName: "subagent",
        result: { content: [{ type: "text", text: "reviewer finished" }] },
        details: { results: [{ runId: "mock-fg-1", agent: "reviewer", status: "completed" }] },
        isError: false,
        durationMs: 12,
      });
      await sleep(60);
      emit({
        type: "message_end",
        message: {
          role: "custom",
          customType: "subagent-notify",
          content: "Background subagent finished and verified.",
          display: true,
          details: {
            runs: [
              { runId: "mock-bg-1", agent: "worker", status: "completed" },
              { runId: "mock-bg-2", agent: "scout", status: "failed" },
            ],
          },
          timestamp: Date.now(),
        },
      });

      // Frame 1: the empty registration frame (probe §4 — 扩展已装信号).
      emit({ type: "extension_ui_request", id: "ui-widget-1", method: "setWidget", widgetKey: "subagent-async" });
      await sleep(400);
      // Frame 2: one chain job running at step 2/3.
      emit({
        type: "extension_ui_request",
        id: "ui-widget-2",
        method: "setWidget",
        widgetKey: "subagent-async",
        widgetLines: [subagentAsyncFrame([MOCK_CHAIN_JOB])],
      });
      await sleep(2200);
      // Frame 3: the completed job joins; the chain keeps running 2/3.
      emit({
        type: "extension_ui_request",
        id: "ui-widget-3",
        method: "setWidget",
        widgetKey: "subagent-async",
        widgetLines: [subagentAsyncFrame([MOCK_DONE_JOB, MOCK_CHAIN_JOB])],
      });
      await sleep(150);
      // Clear the setStatus entry (missing statusText = clear, rpc-mode.js:
      // JSON drops the undefined key).
      emit({ type: "extension_ui_request", id: "ui-status-2", method: "setStatus", statusKey: "mock-indexer" });
    }

    // ?dialog=select|input|editor|multi —— 扩展在工具之间问用户（ctx.ui.select 等）。
    // 答案回显进对话，spec 才能断言这一次 round-trip 真的把值送回了 pi。
    // multi 复现 rpiv-ask-user-question 在 RPC 下的降级形态：编号选项写在
    // input 的标题里，占位符提示 "1,3; custom answer"。
    if (!this.aborted && this.dialogScenario) {
      const scenario = this.dialogScenario;
      const multiTitle = [
        "你想先盖哪几个？（可多选）",
        "",
        "1. Flyway 迁移能干净跑通 — 从 V1 跑到 V2",
        "2. 唯一索引冲突 → 业务异常 — 真库抛 DuplicateKeyException",
        "3. 分页 + 排序 SQL 正确性 — 验证 count 与 order by",
        "",
        'Enter the numbers of all that apply, comma-separated (e.g. "1,3").',
      ].join("\n");
      const method = scenario === "multi" ? "input" : scenario;
      const title = scenario === "multi" ? multiTitle : `mock ${scenario}`;
      const extra: Record<string, unknown> =
        scenario === "select"
          ? { options: ["Fast", "Balanced", "Thorough"] }
          : scenario === "input"
            ? { placeholder: "type a name" }
            : scenario === "multi"
              ? { placeholder: "1,3; custom answer" }
              : { prefill: "line one\nline two" };
      const answer = await this.requestDialog("ui-dialog-1", method, title, extra);
      if (this.aborted) return;
      const text = `dialog answer: ${answer ?? "(cancelled)"}`;
      const dialogMessage = {
        role: "assistant",
        content: [{ type: "text", text }],
        timestamp: Date.now(),
      };
      await sleep(30);
      emit({ type: "message_start", message: dialogMessage });
      await sleep(30);
      emit({ type: "message_end", message: dialogMessage });
    }

    // pi injects one queued steering message at the next turn boundary; the
    // mock reproduces that so the queue bar can be watched draining (US5).
    if (!this.aborted && this.piSteering.length > 0) {
      const injected = this.piSteering.shift()!;
      this.entrySeq += 1;
      const entryId = `entry-${this.entrySeq}`;
      this.history.push({ role: "user", content: injected, entryId });
      this.forkEntries.push({ entryId, text: injected });
      emit({
        type: "message_start",
        message: { role: "user", content: injected, timestamp: Date.now() },
      });
      emit({
        type: "message_end",
        message: { role: "user", content: injected, timestamp: Date.now() },
      });
      this.emitQueueUpdate();
      this.syncQueue();
    }

    // second turn: final text (with a fenced code block for the copy button)
    await sleep(40);
    emit({ type: "turn_start" });
    // Sending the same prompt again (regenerate) must produce a visibly
    // different answer, otherwise an e2e cannot tell "regenerated" from "the
    // old reply never went away".
    const finalText =
      (take > 1 ? `Regenerated answer, take ${take}.\n\n` : "") +
      "The command printed `hello from mock pi`. All good ✅\n\n" +
      "```bash\necho hello from mock pi\n```\n\n" +
      "Also see src/main.tsx and src/store/store.ts:1 for details.";
    await sleep(20);
    emit({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });
    for (const chunk of chunkWords(finalText)) {
      await sleep(40);
      emit({ type: "message_update", usage: {}, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: chunk } });
    }
    const finalMessage = {
      role: "assistant",
      content: [{ type: "text", text: finalText }],
      stopReason: "endTurn",
      usage: { input: 1400, output: 90, cacheRead: 0, cacheWrite: 0, totalTokens: 1490 },
      timestamp: Date.now(),
    };
    await sleep(30);
    emit({ type: "message_end", message: finalMessage });
    await sleep(20);
    emit({ type: "turn_end", message: finalMessage, toolResults: [] });
    await sleep(30);
    emit({ type: "agent_end", messages: [finalMessage], willRetry: false });
    await sleep(50);

    // An aborted run never made it into the transcript, so neither does it here.
    if (!this.aborted) {
      this.history.push(
        { role: "assistant", content: assistantMessage.content },
        { role: "assistant", content: finalMessage.content },
      );
    }

    if (!this.emittedForPrompt) {
      this.emittedForPrompt = true;
      this.isStreaming = false;
      this.messageCount += 2;
      emit({ type: "agent_settled", aborted: this.aborted });
      // Queue continuation (spec 005): an aborted run parks the queue; a
      // settled one hands the next follow-up to pi as a fresh turn.
      if (this.aborted) {
        this.pauseQueueOnAbort();
      } else {
        this.scheduleFollowUp();
      }
    }
  }

  private emit(name: BridgeEventName, data: unknown) {
    this.listeners.forEach((l) => l(name, data));
  }

  onEvent(listener: Listener) {
    this.listeners.push(listener);
    if (!this.reportPiState) return;
    // The real bridge reports the process lifecycle; the mock is silent by
    // default so a `?fail=` fixture is not healed by auto-recovery (FR-005)
    // before a test can look at the failed state.
    //
    // 051: `?pistate=notice` / `?pistate=exited` replay the two shapes the
    // real bridge added — the stale-model notice and the exit cause — so the
    // e2e drives the actual event → store → screen path.
    if (this.piStateFixture === "notice") {
      this.timers.push(
        setTimeout(
          () =>
            this.emit("pi-state", {
              status: "running",
              version: "1.4.0-mock",
              notice: { kind: "staleModel", provider: "ds", model: "deepseek-flash" },
            }),
          0,
        ),
      );
      return;
    }
    if (this.piStateFixture === "exited") {
      this.timers.push(
        setTimeout(
          () =>
            this.emit("pi-state", {
              status: "exited",
              message: "pi process closed stdout (exit code 1)",
              cause: 'Unknown provider "ds". Use --list-models to see available providers/models.',
              stderr:
                'Error: Unknown provider "ds". Use --list-models to see available providers/models.',
            }),
          0,
        ),
      );
      return;
    }
    this.timers.push(setTimeout(() => this.emit("pi-state", { status: "starting" }), 0));
    this.timers.push(
      setTimeout(() => this.emit("pi-state", { status: "running", version: "1.4.0-mock" }), 300),
    );
  }
}

// -- status panel fixtures (?panel=1, specs/20261128-092912-status-panel) -----
// Wire shapes follow probe-036 (specs/20261128-092912-status-panel/probe.md
// §4/§5): setWidget(subagent-async) with widgetLines[0] carrying
// `PI_SUBAGENT_ASYNC_JSON:<AsyncStatusSnapshot JSON>`; a frame without
// widgetLines is the empty registration (the extension announcing itself).

const SUBAGENT_SNAPSHOT_CAPS = {
  maxRuns: 20,
  maxChildrenPerNode: 50,
  maxDepth: 4,
  maxStringLength: 4000,
  maxSerializedBytes: 262144,
};
const SUBAGENT_SNAPSHOT_OMITTED = { runs: 0, children: 0, byteLimitExceeded: false };

/** One chain job running at step 2/3 (US5-1): scout done, worker running, reviewer queued. */
const MOCK_CHAIN_JOB = {
  id: "async-run-chain-1",
  kind: "subagent",
  label: "refactor-auth",
  state: "running",
  children: [
    { id: "chain-step-1", kind: "step", label: "scout", state: "complete" },
    { id: "chain-step-2", kind: "step", label: "worker", state: "running" },
    { id: "chain-step-3", kind: "step", label: "reviewer", state: "queued" },
  ],
};

/** One already-completed job (joins the view in the final frame). */
const MOCK_DONE_JOB = {
  id: "async-run-docs-1",
  kind: "subagent",
  label: "docs-sync",
  state: "complete",
};

const subagentAsyncFrame = (runs: unknown[]): string =>
  "PI_SUBAGENT_ASYNC_JSON:" +
  JSON.stringify({
    kind: "pi-subagents.async-status-snapshot",
    version: 1,
    generatedAt: new Date().toISOString(),
    caps: SUBAGENT_SNAPSHOT_CAPS,
    omitted: SUBAGENT_SNAPSHOT_OMITTED,
    runs,
  });

const MOCK_MODELS: MockModel[] = [
  {
    id: "mock-model-pro",
    name: "Mock Model Pro",
    provider: "mock",
    contextWindow: 200000,
    reasoning: true,
  },
  {
    id: "mock-model-mini",
    name: "Mock Model Mini",
    provider: "mock",
    contextWindow: 128000,
    reasoning: false,
  },
];

/**
 * Model-picker fixtures (011 T005), selected with `?picker=`. Every variant
 * keeps `mock/mock-model-pro` (the mock's current model) present so the
 * picker's "locate current on open" path has a real target. The default list
 * is untouched so existing chat.spec model assertions stay meaningful.
 */
/** Bodies for the `?skillref=1` fixture skills; the expansion below mirrors
 *  pi's `_expandSkillCommand` output (T001 evidence): frontmatter stripped,
 *  body trimmed, references line first. */
const MOCK_SKILL_BODIES: Record<string, string> = {
  "demo-skill": "# Demo Skill\n\nMOCK-SKILL-DEMO-BODY-MARKER-XYZ\n\nStep-by-step usage instructions.",
  "second-skill": "# Second Skill\n\nMOCK-SKILL-SECOND-BODY-MARKER-XYZ",
};

/**
 * Emulates pi's `/skill:` expansion (011 T017): the raw command never reaches
 * the transcript — it is replaced by one text block with the SKILL.md body
 * between `<skill>` tags and the user's question appended after. A message
 * without the prefix (and an unknown skill name, like the real CLI passes
 * unmatched commands through) keeps its raw form: no boundary, no folding.
 */
function expandSkillCommand(message: string): string {
  const match = /^\/skill:(\S+)(?:\s+([\s\S]*))?$/.exec(message.trim());
  if (!match) return message;
  const name = match[1];
  const args = (match[2] ?? "").trim();
  const body = MOCK_SKILL_BODIES[name] ?? `# ${name}\n\nMOCK-SKILL-BODY-MARKER-${name}`;
  const dir = `/tmp/mock-project/.pi/skills/${name}`;
  const block = `<skill name="${name}" location="${dir}/SKILL.md">\nReferences are relative to ${dir}.\n\n${body}\n</skill>`;
  return args ? `${block}\n\n${args}` : block;
}

/** 020 model-scale fixtures reachable through `?models=` as well (`?picker=`
 *  stays the 011 knob; both are accepted so the two vocabularies never clash). */
const MODEL_SCALE_KNOBS = new Set(["now", "many20", "providers55"]);

function pickerModels(knob: string | null | undefined, scaleKnob?: string | null): MockModel[] {
  if (scaleKnob && MODEL_SCALE_KNOBS.has(scaleKnob)) knob = scaleKnob;
  if (!knob || knob === "default") return MOCK_MODELS;
  const mk = (provider: string, id: string, name: string): MockModel => ({
    id,
    name,
    provider,
    contextWindow: 128000,
    reasoning: false,
  });

  if (knob === "g12") {
    // 3 providers × 12 models; pi order alpha → beta → mock, current model in
    // the mock group so "current group pinned first" is observable.
    return [
      mk("alpha", "alpha-1", "Alpha One"),
      mk("alpha", "alpha-2", "Alpha Two"),
      mk("alpha", "alpha-3", "Alpha Three"),
      mk("alpha", "alpha-4", "Alpha Four"),
      mk("beta", "beta-1", "Beta One"),
      mk("beta", "beta-2", "Beta Two"),
      mk("beta", "beta-3", "Beta Three"),
      mk("mock", "mock-1", "Mock One"),
      mk("mock", "mock-model-pro", "Mock Model Pro"),
      mk("mock", "mock-3", "Mock Three"),
      mk("mock", "mock-4", "Mock Four"),
      mk("mock", "mock-5", "Mock Five"),
    ];
  }

  if (knob === "ep") {
    // One model without a provider → the fallback group, rendered last.
    return [
      mk("mock", "mock-model-pro", "Mock Model Pro"),
      mk("alpha", "alpha-1", "Alpha One"),
      { ...mk("", "orphan-1", "orphan-1") },
    ];
  }

  if (knob === "long") {
    // 205 entries with the current model buried at index 180: open-locate and
    // per-group truncation both need a list larger than the cap.
    const models: MockModel[] = [];
    for (let i = 0; i < 205; i++) {
      if (i === 180) {
        models.push(mk("mock", "mock-model-pro", "Mock Model Pro"));
      } else {
        const n = String(i).padStart(3, "0");
        models.push(mk("bulk", `bulk-${n}`, `Bulk Model ${n}`));
      }
    }
    return models;
  }

  // -- 020 US1/US4 scale fixtures (real catalog shape: 355 + 4) --------------
  if (knob === "now") {
    // 2 providers / 359 models — the machine's real openrouter(355)+custom(4)
    // shape. The current model sits at #300 of the big group so the
    // "truncated but still located" exemption (US4) is exercised.
    const models: MockModel[] = [];
    for (let i = 0; i < 355; i++) {
      if (i === 300) models.push(mk("mock", "mock-model-pro", "Mock Model Pro"));
      else models.push(mk("mock", `mock-${String(i).padStart(3, "0")}`, `Mock ${String(i).padStart(3, "0")}`));
    }
    for (let i = 0; i < 4; i++) models.push(mk("xiami", `xiami-${i}`, `Xiami ${i}`));
    return models;
  }
  if (knob === "many20") {
    // 20 providers × 100 models → groupCap(20) = 50, every group 50/100.
    const models: MockModel[] = [];
    for (let p = 0; p < 20; p++) {
      const provider = p === 0 ? "mock" : `prov-${String(p).padStart(2, "0")}`;
      for (let i = 0; i < 100; i++) {
        if (p === 0 && i === 0) models.push(mk("mock", "mock-model-pro", "Mock Model Pro"));
        else models.push(mk(provider, `${provider}-${String(i).padStart(3, "0")}`, `${provider} ${i}`));
      }
    }
    return models;
  }
  if (knob === "providers55") {
    // 55 providers × 3 models → 50 headers rendered, 5 providers dropped.
    const models: MockModel[] = [];
    for (let p = 0; p < 55; p++) {
      const provider = p === 0 ? "mock" : `vend-${String(p).padStart(2, "0")}`;
      for (let i = 0; i < 3; i++) {
        if (p === 0 && i === 0) models.push(mk("mock", "mock-model-pro", "Mock Model Pro"));
        else models.push(mk(provider, `${provider}-${i}`, `${provider} ${i}`));
      }
    }
    return models;
  }

  return MOCK_MODELS;
}

// -- 027: custom provider form payloads (manage.providerSave/Get) ------------

export interface CustomProviderModelPayload {
  id: string;
  name?: string;
  reasoning: boolean;
  inputImage: boolean;
  thinkingLevels: string[];
  contextWindow?: number;
  maxTokens?: number;
}

export interface CustomProviderFormPayload {
  name: string;
  displayName?: string;
  api: string;
  baseUrl: string;
  apiKey?: string;
  thinkingFormat?: string;
  models: CustomProviderModelPayload[];
}

interface CustomProviderRecord {
  displayName?: string;
  baseUrl: string;
  api: string;
  apiKey: string | null;
  models: Array<Required<Pick<CustomProviderModelPayload, "id" | "reasoning" | "inputImage" | "thinkingLevels">> &
    Partial<CustomProviderModelPayload>>;
}

function maskMockKey(key: string): string {
  return key.length <= 6 ? "•••" : `${key.slice(0, 3)}…${key.slice(-2)}`;
}

/**
 * The extension commands the `?commands=N` knob adds.
 *
 * The "+" menu shows every command pi knows; the slash menu cuts the list at
 * 8. A fixture that can grow past that is what makes the difference
 * observable.
 */
function extraCommands(count: number): Array<{ name: string; description: string; source: string }> {
  if (!Number.isFinite(count) || count <= 0) return [];
  return Array.from({ length: count }, (_, i) => ({
    name: `extra-command-${i + 1}`,
    description: `Extra extension command ${i + 1}`,
    source: "extension",
  }));
}

// Sample project-relative paths served for the `files.list` bridge method
// (drives the Composer's @ file completion).
const MOCK_FILES: string[] = [
  "src/App.tsx",
  "src/main.tsx",
  "src/store/store.ts",
  "package.json",
  "README.md",
  "web/src/components/Markdown.tsx",
  "web/src/components/Composer.tsx",
  "web/e2e/chat.spec.ts",
];

/**
 * 050: the `?md=csv` fixtures — the delimited-text cases the e2e asserts on.
 *
 * Three knobs, not one: the mock streams one chunk per whitespace-delimited
 * run (40ms apart), so a 205-row table alone would add ~8s of wall clock to
 * every test that used it. `csv` carries the parsing cases, `csv-big` the
 * row truncation, `csv-wide` the column truncation + horizontal scrolling.
 *
 * The samples are deliberately nasty: a quoted field holding the delimiter
 * (RFC4180), a doubled quote, a quoted field holding a newline, a TSV body
 * tagged as `csv` (models do that), and two blocks that are not tables at all.
 */
function csvScenarioText(knob: string): string {
  if (knob === "csv-big") {
    const rows = ["id,name"];
    for (let i = 1; i <= 205; i++) rows.push(`${i},name${i}`);
    return ["Big:", "", "```csv", ...rows, "```"].join("\n");
  }
  if (knob === "csv-wide") {
    const cells = (n: number, prefix: string) =>
      Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(2, "0")}`).join(",");
    return [
      "Wide:",
      "",
      "```csv",
      cells(30, "col"),
      cells(30, "value"),
      cells(30, "other"),
      "```",
      "",
      "Too many columns:",
      "",
      "```csv",
      cells(60, "field"),
      cells(60, "value"),
      "```",
    ].join("\n");
  }
  return [
    "Small:",
    "",
    "```csv",
    "name,role,note",
    'Alice,dev,"likes, commas"',
    'Bob,ops,"says ""hi"""',
    "```",
    "",
    "Tsv:",
    "",
    "```tsv",
    "name\tage",
    "Alice\t31",
    "Bob\t28",
    "```",
    "",
    "Mislabeled (a TSV body in a csv fence):",
    "",
    "```csv",
    "name\trole",
    "Alice\tdev",
    "```",
    "",
    "Newline:",
    "",
    "```csv",
    "note,value",
    '"multi',
    'line",7',
    "```",
    "",
    "Not a table:",
    "",
    "```csv",
    "just one line of prose",
    "```",
    "",
    "One row only:",
    "",
    "```csv",
    "only,one,row",
    "```",
  ].join("\n");
}

function chunkWords(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [text];
}

/**
 * AGENTS.md panel fixture (012 T118), driven by `?agents=`. Default mirrors a
 * realistic machine: global file missing, root file present, two subdirs with
 * files; `?agents=none` strips everything (root exists=false); `?agents=deep`
 * adds a nested directory. Order = pi's load order (global → root → subdirs).
 */
function agentsListFixture(knob: string | null | undefined): {
  ok: boolean;
  agentDir: string;
  candidates: string[];
  entries: Array<{
    scope: string;
    dir: string;
    relativePath?: string;
    fileName: string;
    path: string;
    exists: boolean;
    priority: number;
  }>;
} {
  const candidates = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];
  const entries: AgentsEntryShape[] = [
    {
      scope: "global",
      dir: "/tmp/mock-home/.pi/agent",
      displayPath: "~/.pi/agent/AGENTS.md",
      fileName: "AGENTS.md",
      path: "/tmp/mock-home/.pi/agent/AGENTS.md",
      exists: knob === "deep" || knob === "none" ? false : true,
      priority: 0,
    },
    {
      scope: "root",
      dir: "/tmp/mock-project",
      displayPath: "AGENTS.md",
      fileName: "AGENTS.md",
      path: "/tmp/mock-project/AGENTS.md",
      exists: knob !== "none",
      priority: 1,
    },
  ];
  if (knob !== "none") {
    entries.push(
      {
        scope: "subdirectory",
        dir: "/tmp/mock-project/packages/web",
        relativePath: "packages/web",
        fileName: "AGENTS.md",
        path: "/tmp/mock-project/packages/web/AGENTS.md",
        exists: true,
        priority: 2,
      },
      {
        scope: "subdirectory",
        dir: "/tmp/mock-project/packages/web/src",
        relativePath: "packages/web/src",
        fileName: "AGENTS.md",
        path: "/tmp/mock-project/packages/web/src/AGENTS.md",
        exists: knob === "deep",
        priority: 3,
      },
    );
  }
  return { ok: true, agentDir: "/tmp/mock-home/.pi/agent", candidates, entries };
}

type AgentsEntryShape = {
  scope: string;
  dir: string;
  relativePath?: string;
  displayPath?: string;
  fileName: string;
  path: string;
  exists: boolean;
  priority: number;
};
