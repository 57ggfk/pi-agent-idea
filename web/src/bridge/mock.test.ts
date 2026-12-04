import { describe, expect, it, vi } from "vitest";
import { MockBridge } from "./mock";
import { rpc } from "./types";

/** Resolves when the mock run finishing its current prompt settles. */
function waitForSettle(bridge: MockBridge): Promise<void> {
  return new Promise((resolve) => {
    bridge.onEvent((name, data) => {
      const ev = data as { type?: string };
      if (name === "pi" && ev.type === "agent_settled") resolve();
    });
  });
}

/** Collects the Markdown-ish text of every assistant message_end. */
function collectAssistantReplies(bridge: MockBridge): string[] {
  const replies: string[] = [];
  bridge.onEvent((name, data) => {
    if (name !== "pi") return;
    const ev = data as {
      type?: string;
      message?: { role?: string; content?: Array<{ type?: string; text?: string }> };
    };
    if (ev.type !== "message_end" || ev.message?.role !== "assistant") return;
    const text = (ev.message.content ?? [])
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("");
    replies.push(text);
  });
  return replies;
}

/**
 * The mock is the only place the UI's fork/regenerate orchestration can be
 * exercised without a real pi process, so its protocol fidelity is tested
 * directly rather than only through e2e.
 */
describe("MockBridge session branching (pi 1.5.0 semantics)", () => {
  it("answers get_fork_messages with entry ids and forks at that entry", async () => {
    const bridge = new MockBridge();
    const settled = waitForSettle(bridge);
    await rpc(bridge, { type: "prompt", message: "hello fork" });
    await settled;

    // pi wraps the list: {data:{messages:[…]}} (fork-semantics.json).
    const { messages: entries } = await rpc<{ messages: Array<{ entryId: string; text: string }> }>(
      bridge,
      { type: "get_fork_messages" },
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].text).toBe("hello fork");
    expect(entries[0].entryId).toBeTruthy();

    const fork = await rpc<{ text?: string; cancelled?: boolean }>(bridge, {
      type: "fork",
      entryId: entries[0].entryId,
    });
    // pi answers { text, cancelled } only — the UI must not expect a path.
    expect(fork.cancelled).toBe(false);
    expect(fork.text).toBe("hello fork");
    expect(fork as Record<string, unknown>).not.toHaveProperty("sessionPath");
    expect(fork as Record<string, unknown>).not.toHaveProperty("sessionId");

    // The branch point is *before* that user entry, so the new session
    // history starts out empty.
    const replayed = await rpc<{ messages: unknown[] }>(bridge, { type: "get_messages" });
    expect(replayed.messages).toHaveLength(0);

    const sessions = await bridge.request<{ sessions: Array<{ name: string }> }>("sessions.list");
    expect(sessions.sessions.some((s) => s.name === "Forked session")).toBe(true);
  }, 30_000);

  it("branches at a middle entry and keeps everything before it (US1 scenario 1)", async () => {
    const bridge = new MockBridge();
    for (const [prompt] of [["第一问"], ["第二问"]] as const) {
      const settled = waitForSettle(bridge);
      await rpc(bridge, { type: "prompt", message: prompt });
      await settled;
    }

    const { messages: entries } = await rpc<{ messages: Array<{ entryId: string }> }>(bridge, {
      type: "get_fork_messages",
    });
    expect(entries).toHaveLength(2);

    // Forking at the second question leaves the first round behind.
    await rpc(bridge, { type: "fork", entryId: entries[1].entryId });

    const replayed = await rpc<{ messages: Array<{ role: string; content: string }> }>(bridge, {
      type: "get_messages",
    });
    // The first round survives; the second question and its answer do not.
    expect(replayed.messages[0]).toMatchObject({ role: "user", content: "第一问" });
    expect(replayed.messages.some((m) => m.content === "第二问")).toBe(false);
    expect(replayed.messages[replayed.messages.length - 1].role).toBe("assistant");

    // And the surviving entry list is the one entry still inside the branch.
    const after = await rpc<{ messages: Array<{ text: string }> }>(bridge, {
      type: "get_fork_messages",
    });
    expect(after.messages.map((m) => m.text)).toEqual(["第一问"]);
  }, 30_000);

  it("clones the whole branch into a new session without losing the old one", async () => {
    const bridge = new MockBridge();
    for (const [prompt] of [["第一问"], ["第二问"]] as const) {
      const settled = waitForSettle(bridge);
      await rpc(bridge, { type: "prompt", message: prompt });
      await settled;
    }
    const before = await rpc<{ messages: unknown[] }>(bridge, { type: "get_messages" });

    const clone = await rpc<{ cancelled?: boolean }>(bridge, { type: "clone" });
    expect(clone.cancelled).toBe(false);

    // Same transcript after the clone: "fork at the last reply" must not drop
    // the answer it was asked from.
    const after = await rpc<{ messages: unknown[] }>(bridge, { type: "get_messages" });
    expect(after.messages).toHaveLength(before.messages.length);

    const sessions = await bridge.request<{ sessions: Array<{ name: string }> }>("sessions.list");
    expect(sessions.sessions.some((s) => s.name === "Cloned session")).toBe(true);
  }, 30_000);

  it("rejects an unknown entry id instead of silently forking", async () => {
    const bridge = new MockBridge();
    await expect(rpc(bridge, { type: "fork", entryId: "entry-does-not-exist" })).rejects.toThrow(
      /Invalid entry ID for forking/,
    );
  });

  it("gives the same prompt a different answer the second time (regenerate)", async () => {
    const bridge = new MockBridge();
    const replies = collectAssistantReplies(bridge);

    for (let i = 0; i < 2; i++) {
      const settled = waitForSettle(bridge);
      await rpc(bridge, { type: "prompt", message: "same question" });
      await settled;
    }

    // Two assistant message_ends per run (tool turn + final answer).
    expect(replies).toHaveLength(4);
    const firstAnswer = replies[1];
    const regenerated = replies[3];
    expect(firstAnswer).not.toContain("Regenerated answer");
    expect(regenerated).toContain("Regenerated answer, take 2");
    expect(regenerated).not.toBe(firstAnswer);
    // The regenerated answer must still carry the fenced block the copy button
    // and the code-copy spec depend on.
    expect(regenerated).toContain("```bash");
  }, 30_000);
});

describe("MockBridge sessions.search (spec 006 US3)", () => {
  it("finds a hit in the live session transcript and reports snippets", async () => {
    const bridge = new MockBridge();
    const settled = waitForSettle(bridge);
    await rpc(bridge, { type: "prompt", message: "the uniq-token-abc plan" });
    await settled;

    const resp = await bridge.request<{
      results: Array<{ file: string; hitCount: number; hits: Array<{ role: string; snippet: string; hitIndex: number }> }>;
      scanned: number;
      truncated: boolean;
    }>("sessions.search", { query: "uniq-token" });

    expect(resp.scanned).toBeGreaterThan(0);
    expect(resp.truncated).toBe(false);
    expect(resp.results).toHaveLength(1);
    expect(resp.results[0].hitCount).toBeGreaterThanOrEqual(1);
    expect(resp.results[0].hits[0].hitIndex).toBe(0);
    expect(resp.results[0].hits[0].snippet).toContain("uniq-token");
  });

  it("counts every hit but caps the returned snippets at two", async () => {
    const bridge = new MockBridge();
    const settled = waitForSettle(bridge);
    await rpc(bridge, { type: "prompt", message: "needle needle needle" });
    await settled;
    const resp = await bridge.request<{
      results: Array<{ hitCount: number; hits: unknown[] }>;
    }>("sessions.search", { query: "needle" });
    expect(resp.results[0].hitCount).toBeGreaterThanOrEqual(6);
    expect(resp.results[0].hits.length).toBeLessThanOrEqual(2);
  });

  it("returns an empty result set for a query that matches nothing", async () => {
    const bridge = new MockBridge();
    const resp = await bridge.request<{ results: unknown[]; scanned: number }>("sessions.search", {
      query: "no-such-token-anywhere",
    });
    expect(resp.results).toHaveLength(0);
    expect(resp.scanned).toBeGreaterThan(0);
  });

  it("answers a blank query with an empty scan instead of searching", async () => {
    const bridge = new MockBridge();
    const resp = await bridge.request<{ results: unknown[]; scanned: number }>("sessions.search", {
      query: "   ",
    });
    expect(resp.results).toHaveLength(0);
    expect(resp.scanned).toBe(0);
  });
});

describe("MockBridge model catalog reload (spec 017)", () => {
  it("brings a freshly credentialled provider into the reloaded catalog", async () => {
    const bridge = new MockBridge();
    const before = await bridge.request<{ models: Array<{ provider: string }> }>("models.reload");

    await bridge.request("manage.authSet", { provider: "deepseek", key: "not-a-real-key" });
    const after = await bridge.request<{ models: Array<{ provider: string }>; refreshed: boolean }>(
      "models.reload",
    );

    expect(after.refreshed).toBe(true);
    expect(after.models.some((m) => m.provider === "deepseek")).toBe(true);
    expect(after.models.length).toBe(before.models.length + 1);
    expect(bridge.modelsReloads).toBe(2);
  });

  it("drops that provider again when the credential is deleted", async () => {
    const bridge = new MockBridge();
    await bridge.request("manage.authSet", { provider: "deepseek", key: "not-a-real-key" });
    await bridge.request("manage.authDelete", { provider: "deepseek" });

    const after = await bridge.request<{ models: Array<{ provider: string }> }>("models.reload");

    expect(after.models.some((m) => m.provider === "deepseek")).toBe(false);
  });
});

describe("MockBridge ?hang= knob (026 US1)", () => {
  it("swallows the first matching rpc command and answers the next one", async () => {
    vi.stubGlobal("location", { search: "?hang=switch_session" });
    try {
      const bridge = new MockBridge();

      const hung = bridge.request("rpc.request", {
        command: { type: "switch_session", sessionPath: "/s/a.jsonl" },
      });
      let settled = false;
      void hung.then(
        () => (settled = true),
        () => (settled = true),
      );
      // Not an error, not a delay: nothing settles on its own.
      await new Promise((r) => setTimeout(r, 25));
      expect(settled).toBe(false);

      const second = await bridge.request<{ success?: boolean }>("rpc.request", {
        command: { type: "switch_session", sessionPath: "/s/b.jsonl" },
      });
      expect(second.success).not.toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("MockBridge sessions.fork (024)", () => {
  it("creates a new row that inherits the source name, without touching the live session", async () => {
    const bridge = new MockBridge();
    const before = await bridge.request<{ sessions: Array<{ file: string; id: string; name: string }> }>(
      "sessions.list",
    );
    const src = before.sessions[0];
    expect(src.name).toBe("Refactor auth module");

    const forked = await bridge.request<{ ok: boolean; file: string }>("sessions.fork", { file: src.file });
    expect(forked.ok).toBe(true);
    expect(forked.file).not.toBe(src.file);

    const after = await bridge.request<{ sessions: Array<{ file: string; id: string; name: string }> }>(
      "sessions.list",
    );
    expect(after.sessions.length).toBe(before.sessions.length + 1);
    const row = after.sessions.find((s) => s.file === forked.file);
    expect(row?.name).toBe("Refactor auth module");
    expect(row?.id).not.toBe(src.id);
    // The live session row is untouched.
    expect(after.sessions.find((s) => s.file === src.file)).toBeTruthy();
  });

  it("rejects when ?forkfail=1 is set (US3 failure path)", async () => {
    vi.stubGlobal("location", { search: "?forkfail=1" });
    try {
      const bridge = new MockBridge();
      await expect(bridge.request("sessions.fork", { file: "/tmp/mock-sessions/x.jsonl" })).rejects.toThrow(
        /mock refusal/,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("MockBridge custom provider (027)", () => {
  const FORM = {
    name: "my-relay",
    displayName: "My Relay",
    api: "openai-completions",
    baseUrl: "https://relay.example.com",
    apiKey: "sk-relay-secret-9",
    models: [
      { id: "relay-large", name: "Relay Large", reasoning: true, inputImage: false, thinkingLevels: ["low", "medium", "high"] },
      { id: "relay-vision", reasoning: false, inputImage: true, thinkingLevels: [] },
    ],
  };

  it("save registers the provider and the picker sees its models after reload", async () => {
    const bridge = new MockBridge();
    const saved = await bridge.request<{ ok: boolean; reloaded: boolean }>("manage.providerSave", {
      provider: FORM,
    });
    expect(saved.ok).toBe(true);
    expect(saved.reloaded).toBe(true);

    const after = await bridge.request<{ models: Array<{ provider: string; id: string }> }>("models.reload");
    expect(after.models.some((m) => m.provider === "my-relay" && m.id === "relay-large")).toBe(true);
    expect(after.models.some((m) => m.provider === "my-relay" && m.id === "relay-vision")).toBe(true);

    // The key never comes back: masked only.
    const got = await bridge.request<{ exists: boolean; provider: { hasKey: boolean; keyMasked: string } }>(
      "manage.providerGet",
      { name: "my-relay" },
    );
    expect(got.exists).toBe(true);
    expect(got.provider.hasKey).toBe(true);
    expect(JSON.stringify(got)).not.toContain("sk-relay-secret-9");
    expect(got.provider.keyMasked).toContain("…");
  });

  it("refuses builtin names without overwrite", async () => {
    const bridge = new MockBridge();
    const res = await bridge.request<{ ok: boolean; code?: string }>("manage.providerSave", {
      provider: { ...FORM, name: "openai" },
    });
    expect(res.ok).toBe(false);
    expect(res.code).toBe("builtin");
  });

  it("delete removes the provider and its models", async () => {
    const bridge = new MockBridge();
    await bridge.request("manage.providerSave", { provider: FORM });
    const del = await bridge.request<{ ok: boolean }>("manage.providerDelete", { name: "my-relay" });
    expect(del.ok).toBe(true);
    const after = await bridge.request<{ models: Array<{ provider: string }> }>("models.reload");
    expect(after.models.some((m) => m.provider === "my-relay")).toBe(false);
  });

  it("providerTest answers both failure shapes via ?providertest", async () => {
    vi.stubGlobal("location", { search: "?providertest=401" });
    let bridge = new MockBridge();
    const denied = await bridge.request<{ ok: boolean; status?: number; error?: string }>("manage.providerTest", {
      baseUrl: "https://relay",
      api: "openai-completions",
    });
    expect(denied.ok).toBe(false);
    expect(denied.status).toBe(401);
    expect(denied.error).toMatch(/401/);
    vi.unstubAllGlobals();

    vi.stubGlobal("location", { search: "?providertest=timeout" });
    bridge = new MockBridge();
    const slow = await bridge.request<{ ok: boolean; error?: string }>("manage.providerTest", {
      baseUrl: "https://relay",
      api: "anthropic-messages",
    });
    expect(slow.ok).toBe(false);
    expect(slow.error).toMatch(/timed out/);
    vi.unstubAllGlobals();
  });
});

describe("MockBridge compact (031)", () => {
  it("answers compact with locale-independent before/after token figures", async () => {
    const bridge = new MockBridge();
    const res = await rpc<{ tokensBefore?: number; estimatedTokensAfter?: number }>(bridge, {
      type: "compact",
    });
    expect(res.tokensBefore).toBe(12000);
    expect(res.estimatedTokensAfter).toBe(3400);
  });

  it("?failcmd=compact fails the first call so the failure notice is reachable in e2e", async () => {
    vi.stubGlobal("location", { search: "?failcmd=compact" });
    const bridge = new MockBridge();
    const res = await bridge.request<{ success?: boolean; error?: string }>("rpc.request", {
      command: { type: "compact" },
    });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/mock refusal/);
    vi.unstubAllGlobals();
  });
});

describe("MockBridge 050 CSV fixtures", () => {
  it("the ?md=csv fixture ships the delimited-text samples the e2e asserts on", async () => {
    vi.stubGlobal("location", { search: "?md=csv" });
    try {
      const bridge = new MockBridge();
      const replies = collectAssistantReplies(bridge);
      const settled = waitForSettle(bridge);
      await rpc(bridge, { type: "prompt", message: "show me the data" });
      await settled;
      const text = replies.join("\n");
      // The e2e asserts on these samples — they have to survive verbatim.
      expect(text).toContain("```csv");
      expect(text).toContain("```tsv");
      expect(text).toContain('Alice,dev,"likes, commas"');
      expect(text).toContain('Bob,ops,"says ""hi"""');
      expect(text).toContain("name\tage");
      expect(text).toContain("just one line of prose");
      expect(text).toContain("only,one,row");
    } finally {
      vi.unstubAllGlobals();
    }
  }, 30_000);
});

describe("MockBridge prompt templates (spec 20261204-013800)", () => {
  it("seeds two user templates and one project template with their dirs", async () => {
    const bridge = new MockBridge();
    const res = await bridge.request<{
      ok: boolean;
      userDir: string;
      projectDir?: string;
      homeDir: string;
      templates: Array<{
        name: string;
        scope: string;
        path: string;
        displayPath: string;
        description: string;
        argumentHint?: string;
      }>;
    }>("manage.promptsList");

    expect(res.ok).toBe(true);
    expect(res.userDir).toBe("/tmp/mock-home/.pi/agent/prompts");
    expect(res.projectDir).toBe("/tmp/mock-project/.pi/prompts");
    expect(res.homeDir).toBe("/tmp/mock-home");
    expect(res.templates.filter((row) => row.scope === "user").map((row) => row.name)).toEqual([
      "review",
      "commit-msg",
    ]);
    expect(res.templates.filter((row) => row.scope === "project").map((row) => row.name)).toEqual([
      "release-notes",
    ]);

    const review = res.templates.find((row) => row.name === "review");
    expect(review?.scope).toBe("user");
    expect(review?.displayPath).toBe("~/.pi/agent/prompts/review.md");
    expect(review?.description).toBe("Review the diff against the spec.");
    expect(review?.argumentHint).toBe("<files>");
  });

  it("round-trips a template through save, read, list and delete", async () => {
    const bridge = new MockBridge();
    const saved = await bridge.request<{ ok: boolean; path: string }>("manage.promptSave", {
      name: "draft-note",
      scope: "user",
      text: "# Draft a note\n",
    });
    expect(saved.ok).toBe(true);
    expect(saved.path).toBe("/tmp/mock-home/.pi/agent/prompts/draft-note.md");

    const read = await bridge.request<{ ok: boolean; text: string }>("manage.promptRead", {
      name: "draft-note",
      scope: "user",
    });
    expect(read.ok).toBe(true);
    expect(read.text).toBe("# Draft a note\n");

    const list = await bridge.request<{ templates: Array<{ name: string; scope: string }> }>(
      "manage.promptsList",
    );
    expect(list.templates.some((row) => row.name === "draft-note" && row.scope === "user")).toBe(true);

    const deleted = await bridge.request<{ ok: boolean }>("manage.promptDelete", {
      name: "draft-note",
      scope: "user",
    });
    expect(deleted.ok).toBe(true);
    const after = await bridge.request<{ templates: Array<{ name: string }> }>("manage.promptsList");
    expect(after.templates.some((row) => row.name === "draft-note")).toBe(false);
  });

  it("refuses a traversal name without the unsupported-method fallback", async () => {
    const bridge = new MockBridge();
    const res = await bridge.request<{ ok: boolean; error?: string }>("manage.promptSave", {
      name: "../evil",
      scope: "user",
      text: "# nope\n",
    });
    expect(res.ok).toBe(false);
    // A bare ok:false would also come from the default branch — pin the reason.
    expect(res.error).not.toMatch(/unsupported method/);

    const list = await bridge.request<{ templates: Array<{ name: string }> }>("manage.promptsList");
    expect(list.templates.some((row) => row.name === "evil")).toBe(false);
  });

  it("refuses an unclosed front-matter body", async () => {
    const bridge = new MockBridge();
    const res = await bridge.request<{ ok: boolean; error?: string }>("manage.promptSave", {
      name: "broken-fm",
      scope: "user",
      text: "---\ndescription: broken\n",
    });
    expect(res.ok).toBe(false);
    expect(res.error).not.toMatch(/unsupported method/);

    const list = await bridge.request<{ templates: Array<{ name: string }> }>("manage.promptsList");
    expect(list.templates.some((row) => row.name === "broken-fm")).toBe(false);
  });

  it("gates project-scope writes on trust", async () => {
    const bridge = new MockBridge();
    await bridge.request("trust.revoke", { confirmed: true });

    const refused = await bridge.request<{ ok: boolean; code?: string; error?: string }>(
      "manage.promptSave",
      { name: "proj-note", scope: "project", text: "# project\n" },
    );
    expect(refused.ok).toBe(false);
    expect(refused.code).toBe("untrusted");
    expect(refused.error).not.toMatch(/unsupported method/);

    const list = await bridge.request<{ templates: Array<{ name: string }> }>("manage.promptsList");
    expect(list.templates.some((row) => row.name === "proj-note")).toBe(false);

    await bridge.request("trust.grant", { confirmed: true });
    const allowed = await bridge.request<{ ok: boolean }>("manage.promptSave", {
      name: "proj-note",
      scope: "project",
      text: "# project\n",
    });
    expect(allowed.ok).toBe(true);
  });
});

