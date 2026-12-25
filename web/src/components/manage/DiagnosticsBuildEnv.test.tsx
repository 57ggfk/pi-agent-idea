// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";

/**
 * Issue #41 phase 1: the diagnostics environment card shows Maven / Gradle
 * facts from `manage.env.buildTools` — full, degraded, and absent.
 */
const h = vi.hoisted(() => ({
  bridge: {
    kind: "mock" as const,
    request: () => Promise.resolve({}),
    onEvent() {},
  },
}));

vi.mock("../../bridge", () => ({ getBridge: () => Promise.resolve(h.bridge) }));

import DiagnosticsPanel from "./DiagnosticsPanel";
import { initI18n } from "../../i18n";
import type { Bridge } from "../../bridge/types";
import type { BuildToolStatus, manageApi } from "../../manage";

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await initI18n("en", "en");
});

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

afterEach(() => {
  for (const m of mounted) {
    act(() => m.root.unmount());
    m.container.remove();
  }
  mounted.length = 0;
});

function tool(overrides: Partial<BuildToolStatus>): BuildToolStatus {
  return {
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
    degraded: false,
    note: "",
    probing: false,
    ...overrides,
  };
}

function apiWith(buildTools?: BuildToolStatus[]) {
  return {
    environment: () =>
      Promise.resolve({
        ok: true,
        found: true,
        path: "/usr/local/bin/pi",
        version: "1.4.0-mock",
        agentDir: "/tmp/mock-home/.pi/agent",
        homeDir: "/tmp/mock-home",
        pluginVersion: "0.5.12-mock",
        buildTime: "2026-12-25 21:00",
        commitId: "abc1234",
        node: { found: true, path: "/tmp/mock-home/tools/node", version: "v22.19.0" },
        npm: { found: true, path: "/tmp/mock-home/tools/npm", version: "v22.19.0" },
        buildTools,
      }),
    envUpdate: () => Promise.resolve({ ok: false }),
  } as unknown as ReturnType<typeof manageApi>;
}

async function mount(buildTools?: BuildToolStatus[]): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const api = apiWith(buildTools);
  const bridge = h.bridge as unknown as Bridge;
  await act(async () => {
    root.render(<DiagnosticsPanel api={api} bridge={bridge} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  mounted.push({ root, container });
  return container;
}

function text(container: HTMLElement, testid: string): string {
  const el = container.querySelector(`[data-testid="${testid}"]`);
  expect(el, `missing ${testid}`).not.toBeNull();
  return el!.textContent ?? "";
}

describe("diagnostics build environment rows (041)", () => {
  it("renders Maven and Gradle facts from buildTools", async () => {
    const el = await mount([
      tool({
        id: "maven",
        name: "Maven",
        wrapper: true,
        wrapperPath: "mvnw",
        wrapperVersion: "3.9.9",
        home: "/tmp/mock-home/tools/apache-maven-3.9.9",
        homeSource: "IDE Maven settings",
        version: "3.9.9",
        versionSource: "wrapper properties",
        jdk: "Oracle JDK 21 (21.0.1)",
        jdkHome: "/tmp/mock-home/tools/jdk-21",
        jdkSource: "Maven runner JRE → project SDK",
        localRepo: "/tmp/mock-home/.m2/repository",
        projectCount: 3,
        rootProject: "com.example:demo:1.0.0",
        modelSource: "IDE Maven model",
      }),
      tool({
        id: "gradle",
        name: "Gradle",
        wrapper: true,
        wrapperPath: "gradlew",
        wrapperVersion: "8.14.4",
        home: "/tmp/mock-home/tools/gradle-8.14.4",
        homeSource: "IDE Gradle settings",
        version: "8.14.4",
        versionSource: "IDE Gradle model",
        jdk: "Oracle JDK 21 (21.0.1)",
        jdkHome: "/tmp/mock-home/tools/jdk-21",
        jdkSource: "Gradle JVM → project SDK",
        gradleUserHome: "/tmp/mock-home/.gradle",
        projectCount: 2,
        rootProject: "demo",
        modelSource: "IDE Gradle model",
      }),
    ]);

    expect(text(el, "env-maven-version")).toBe("3.9.9");
    expect(text(el, "env-maven-home-full")).toContain("/tmp/mock-home/tools/apache-maven-3.9.9");
    expect(text(el, "env-maven-jdk")).toContain("Oracle JDK 21 (21.0.1)");
    expect(text(el, "env-maven-jdk-home-full")).toContain("/tmp/mock-home/tools/jdk-21");
    expect(text(el, "env-maven-local-repo-full")).toContain("/tmp/mock-home/.m2/repository");
    expect(text(el, "env-maven-wrapper")).toContain("mvnw (3.9.9)");
    expect(text(el, "env-maven-model")).toContain("3 projects");
    expect(text(el, "env-maven-model")).toContain("com.example:demo:1.0.0");

    expect(text(el, "env-gradle-version")).toBe("8.14.4");
    expect(text(el, "env-gradle-home-full")).toContain("/tmp/mock-home/tools/gradle-8.14.4");
    expect(text(el, "env-gradle-user-home-full")).toContain("/tmp/mock-home/.gradle");
    expect(text(el, "env-gradle-wrapper")).toContain("gradlew (8.14.4)");
    expect(text(el, "env-gradle-model")).toContain("2 projects");
  });

  it("shows explicit degraded copy instead of blanks", async () => {
    const el = await mount([
      tool({
        degraded: true,
        note: "Maven plugin unavailable — facts from project files and environment only",
      }),
    ]);
    expect(text(el, "env-maven-version")).toBe("unknown");
    expect(text(el, "env-maven-home")).toBe("not found");
    expect(text(el, "env-maven-wrapper")).toBe("no wrapper");
    expect(text(el, "env-maven-jdk")).toBe("not resolved");
    expect(text(el, "env-maven-local-repo")).toBe("unknown");
    expect(text(el, "env-maven-note")).toContain("plugin unavailable");
    expect(el.querySelector('[data-testid="env-gradle"]')).toBeNull();
  });

  it("adds no build rows when buildTools is empty (existing card stays 7 rows)", async () => {
    const el = await mount([]);
    expect(el.querySelector('[data-testid="manage-env"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="env-maven"]')).toBeNull();
    expect(el.querySelector('[data-testid="env-gradle"]')).toBeNull();
    expect(el.querySelectorAll(".diag-env-row")).toHaveLength(7);
  });

  it("says probing instead of unknown while an async version probe runs", async () => {
    const el = await mount([tool({ probing: true })]);
    expect(text(el, "env-maven-version")).toBe("probing…");
  });

  it("renders the Python environment row with interpreter, environment, manager and tools (041 phase 2)", async () => {
    const el = await mount([
      tool({
        id: "python",
        name: "Python",
        wrapper: true,
        wrapperPath: "venv",
        version: "3.12.3",
        versionSource: "pyvenv.cfg",
        home: "/tmp/mock-home/proj/.venv/bin/python",
        homeSource: "project .venv",
        gradleUserHome: "/tmp/mock-home/proj/.venv",
        gradleUserHomeSource: "project .venv",
        jdk: "uv 0.11.3",
        jdkHome: "/tmp/mock-home/.local/bin/uv",
        jdkSource: "PATH",
        localRepo: "pip 24.0 · uv 0.11.3",
        localRepoSource: "probed",
        modelSource: "IDE Python model",
      }),
    ]);
    expect(text(el, "env-python-version")).toBe("3.12.3");
    expect(text(el, "env-python-wrapper")).toContain("venv");
    expect(text(el, "env-python-home-full")).toContain("/tmp/mock-home/proj/.venv/bin/python");
    expect(text(el, "env-python-env-path-full")).toContain("/tmp/mock-home/proj/.venv");
    expect(text(el, "env-python-manager")).toContain("uv 0.11.3");
    expect(text(el, "env-python-tools")).toContain("pip 24.0");
    expect(text(el, "env-python-model")).toContain("detected");
  });

  it("shows explicit degraded copy for Python without blank fields", async () => {
    const el = await mount([
      tool({
        id: "python",
        name: "Python",
        degraded: true,
        modelSource: "project files",
        note: "Python plugin unavailable — facts from project files and environment only",
      }),
    ]);
    expect(text(el, "env-python-version")).toBe("unknown");
    expect(text(el, "env-python-home")).toBe("not found");
    expect(text(el, "env-python-wrapper")).toBe("no virtual environment");
    expect(text(el, "env-python-env-path")).toBe("unknown");
    expect(text(el, "env-python-manager")).toBe("not resolved");
    expect(text(el, "env-python-tools")).toBe("unknown");
    expect(text(el, "env-python-model")).toBe("not imported in the IDE");
    expect(text(el, "env-python-note")).toContain("plugin unavailable");
  });

  it("renders the WebStorm row with package manager, TypeScript and build tools (041 phase 3)", async () => {
    const el = await mount([
      tool({
        id: "webstorm",
        name: "WebStorm",
        wrapper: true,
        wrapperPath: "pnpm",
        wrapperVersion: "pnpm-lock.yaml",
        home: "/tmp/mock-home/proj/node_modules/.bin/pnpm",
        homeSource: "IDE JS/TS model",
        version: "10.4.0",
        versionSource: "IDE JS/TS model",
        jdk: "typescript 5.7.3",
        jdkHome: "/tmp/mock-home/proj/node_modules/.bin/tsc",
        jdkSource: "node_modules/typescript/package.json",
        localRepo: "vite 6.0.5 · next 15.1.2",
        localRepoSource: "node_modules",
        gradleUserHome: "tsconfig.json, vite.config.ts, next.config.mjs",
        gradleUserHomeSource: "project configs",
        modelSource: "IDE JS/TS model",
      }),
    ]);
    expect(text(el, "env-webstorm-version")).toBe("10.4.0");
    expect(text(el, "env-webstorm-wrapper")).toContain("pnpm");
    expect(text(el, "env-webstorm-home-full")).toContain("/tmp/mock-home/proj/node_modules/.bin/pnpm");
    expect(text(el, "env-webstorm-typescript")).toContain("typescript 5.7.3");
    expect(text(el, "env-webstorm-build-tools")).toContain("vite 6.0.5");
    expect(text(el, "env-webstorm-build-tools")).toContain("next 15.1.2");
    expect(text(el, "env-webstorm-configs")).toContain("tsconfig.json");
    expect(text(el, "env-webstorm-model")).toContain("detected");
  });

  it("shows explicit degraded copy for WebStorm without blank fields (041 phase 3)", async () => {
    const el = await mount([
      tool({
        id: "webstorm",
        name: "WebStorm",
        wrapper: true,
        wrapperPath: "npm",
        wrapperVersion: "package.json",
        degraded: true,
        modelSource: "project files",
        note: "JS/TS plugin unavailable — facts from project files and environment only",
      }),
    ]);
    expect(text(el, "env-webstorm-version")).toBe("unknown");
    expect(text(el, "env-webstorm-wrapper")).toContain("npm");
    expect(text(el, "env-webstorm-home")).toBe("not found");
    expect(text(el, "env-webstorm-typescript")).toBe("not resolved");
    expect(text(el, "env-webstorm-build-tools")).toBe("unknown");
    expect(text(el, "env-webstorm-configs")).toBe("none");
    expect(text(el, "env-webstorm-model")).toBe("not imported in the IDE");
    expect(text(el, "env-webstorm-note")).toContain("plugin unavailable");
  });
});
