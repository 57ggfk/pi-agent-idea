import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SkillInfo } from "../manage";

/**
 * The skill list behind the composer's "+" menu.
 *
 * The list comes from the already existing `manage.skillsList` bridge method,
 * so no new bridge call is involved — what these tests pin down is the *state*
 * the menu renders from: a load that worked, a load that failed (the reason has
 * to reach the screen), and the fact that nothing is asked for before the menu
 * actually opens.
 */

type Call = { method: string; params: Record<string, unknown>; at: number };

const h = vi.hoisted(() => {
  const state = {
    calls: [] as Call[],
    rpc: new Map<string, (cmd: Record<string, unknown>) => unknown>(),
    methods: new Map<string, (params: unknown) => unknown>(),
  };
  const bridge = {
    kind: "mock" as const,
    request<T>(method: string, params?: unknown): Promise<T> {
      state.calls.push({ method, params: (params ?? {}) as Record<string, unknown>, at: Date.now() });
      if (method === "rpc.request") {
        const cmd = ((params as { command?: Record<string, unknown> })?.command ?? {}) as Record<
          string,
          unknown
        >;
        const type = String(cmd["type"]);
        const handler = state.rpc.get(type);
        if (!handler) return Promise.resolve({ success: true, data: {} } as T);
        try {
          return Promise.resolve({ success: true, data: handler(cmd) } as T);
        } catch (e) {
          return Promise.resolve({ success: false, error: (e as Error).message } as T);
        }
      }
      const handler = state.methods.get(method);
      return Promise.resolve((handler ? handler(params) : {}) as T);
    },
    onEvent() {},
  };
  return { state, bridge };
});

vi.mock("../bridge", () => ({ getBridge: () => Promise.resolve(h.bridge) }));

import { usePiStore } from "./store";

const skill = (name: string): SkillInfo => ({
  name,
  description: `${name} description`,
  path: `/tmp/mock-home/.pi/agent/skills/${name}`,
  scope: "user",
  source: "user-pi",
  disableModelInvocation: false,
  enabled: true,
  duplicate: false,
});

describe("skill list (the plus menu's skill section)", () => {
  beforeEach(async () => {
    h.state.calls.length = 0;
    h.state.rpc.clear();
    h.state.methods.clear();
    await usePiStore.getState().init();
    h.state.calls.length = 0;
    usePiStore.setState({ skills: [], skillsStatus: "idle", skillsError: undefined });
  });

  it("asks the bridge for exactly manage.skillsList", async () => {
    h.state.methods.set("manage.skillsList", () => ({ ok: true, skills: [] }));

    await usePiStore.getState().loadSkills();

    expect(h.state.calls.map((c) => c.method)).toEqual(["manage.skillsList"]);
  });

  it("a successful load fills the list and marks it ready", async () => {
    h.state.methods.set("manage.skillsList", () => ({
      ok: true,
      skills: [skill("pdf-tools"), skill("wiki")],
    }));

    await usePiStore.getState().loadSkills();

    const state = usePiStore.getState();
    expect(state.skillsStatus).toBe("ready");
    expect(state.skills.map((s) => s.name)).toEqual(["pdf-tools", "wiki"]);
    expect(state.skillsError).toBeUndefined();
  });

  it("a refused load is recorded, not swallowed", async () => {
    h.state.methods.set("manage.skillsList", () => ({ ok: false, error: "pi exploded" }));

    await usePiStore.getState().loadSkills();

    const state = usePiStore.getState();
    expect(state.skillsStatus).toBe("failed");
    expect(state.skillsError).toContain("pi exploded");
  });

  it("a thrown load is recorded, not swallowed", async () => {
    h.state.methods.set("manage.skillsList", () => {
      throw new Error("bridge is gone");
    });

    await usePiStore.getState().loadSkills();

    const state = usePiStore.getState();
    expect(state.skillsStatus).toBe("failed");
    expect(state.skillsError).toContain("bridge is gone");
  });

  it("a refusal without a reason still says something", async () => {
    // errorText() stringifies what it does not recognise, so a missing reason
    // arrives as the literal "undefined" — that must not reach the menu.
    h.state.methods.set("manage.skillsList", () => ({ ok: false }));

    await usePiStore.getState().loadSkills();

    const state = usePiStore.getState();
    expect(state.skillsStatus).toBe("failed");
    expect(state.skillsError).not.toBe("undefined");
    expect(state.skillsError).not.toBe("");
    expect(state.skillsError).toContain("skill list");
  });

  it("a later success clears the earlier failure", async () => {
    h.state.methods.set("manage.skillsList", () => ({ ok: false, error: "pi exploded" }));
    await usePiStore.getState().loadSkills();
    expect(usePiStore.getState().skillsStatus).toBe("failed");

    h.state.methods.set("manage.skillsList", () => ({ ok: true, skills: [skill("wiki")] }));
    await usePiStore.getState().loadSkills();

    const state = usePiStore.getState();
    expect(state.skillsStatus).toBe("ready");
    expect(state.skillsError).toBeUndefined();
  });

  it("the skill list is never asked for before the menu opens", async () => {
    // The startup read has to be watched where it really happens. init() is a
    // one-shot (the store's initStarted guard), so the beforeEach call is a
    // no-op for every test but the first — asserting on the log it left
    // behind would prove nothing. A fresh module instance performs a real
    // startup read, and the bridge log below is then what init() asked for.
    vi.resetModules();
    const { usePiStore: fresh } = await import("./store");
    h.state.calls.length = 0;

    await fresh.getState().init();

    // The list must not be part of the startup read: a project can carry
    // hundreds of skills, and preloading them would slow every boot down for
    // a menu nobody opened yet.
    expect(h.state.calls.map((c) => c.method)).not.toContain("manage.skillsList");
  });

  it("without a bridge the list stays idle — a failure nobody can retry is never shown", async () => {
    // A store that never ran init() has no bridge at all.
    vi.resetModules();
    const { usePiStore: fresh } = await import("./store");

    await expect(fresh.getState().loadSkills()).resolves.toBeUndefined();

    expect(fresh.getState().skillsStatus).toBe("idle");
    expect(fresh.getState().skillsError).toBeUndefined();
  });
});
