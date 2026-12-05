import { describe, expect, it } from "vitest";
import { MockBridge } from "./mock";
import type { PathCapabilities, ProbeResult, RevealResult } from "./types";

/**
 * spec 20261204-221808 §7.6：mock 必须能触发四种探测结果与 reveal 的失败分支，
 * 否则 e2e 无法覆盖「能力不足显式降级」与「失败可见」。
 *
 * knob 用 `MockBridge.setPathKnobs` 注入（vitest 下 `location` 不存在，
 * `query()` 返回 null，所以不能只靠 query 参数）。
 */
describe("MockBridge path methods (20261204-221808)", () => {
  it("probes files, directories and missing paths", async () => {
    const bridge = new MockBridge();
    bridge.setPathKnobs({ probe: { "src/App.tsx": "file", "src/components": "dir" } });
    const res = await bridge.request<{ results: ProbeResult[] }>("ide.probePaths", {
      paths: ["src/App.tsx", "src/components", "src/Gone.tsx"],
    });
    expect(res.results.map((r) => r.kind)).toEqual(["file", "dir", "none"]);
    expect(res.results[0].exists).toBe(true);
    expect(res.results[2].exists).toBe(false);
  });

  it("reports an absolute path for existing entries", async () => {
    const bridge = new MockBridge();
    bridge.setPathKnobs({ probe: { "src/App.tsx": "file" } });
    const res = await bridge.request<{ results: ProbeResult[] }>("ide.probePaths", {
      paths: ["src/App.tsx"],
    });
    expect(res.results[0].absPath).toBeTruthy();
  });

  it("dedupes and caps a probe batch", async () => {
    const bridge = new MockBridge();
    const many = Array.from({ length: 100 }, (_, i) => `p${i}`);
    const res = await bridge.request<{ results: ProbeResult[] }>("ide.probePaths", {
      paths: [...many, ...many],
    });
    // 去重后 100 条，再被 64 的上限截断。
    expect(res.results.length).toBe(64);
  });

  it("reports the two capabilities separately", async () => {
    const bridge = new MockBridge();
    bridge.setPathKnobs({ capabilities: { canRevealFile: false, canOpenDirectory: true } });
    const caps = await bridge.request<PathCapabilities>("ide.pathCapabilities");
    expect(caps.canRevealFile).toBe(false);
    expect(caps.canOpenDirectory).toBe(true);
  });

  it("reveals a file and echoes the path for e2e assertions", async () => {
    const bridge = new MockBridge();
    bridge.setPathKnobs({ probe: { "src/App.tsx": "file" } });
    const res = await bridge.request<RevealResult>("ide.revealPath", {
      path: "src/App.tsx",
      kind: "file",
    });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("select");
    expect(bridge.lastRevealPath).toBe("src/App.tsx");
  });

  it("opens a directory", async () => {
    const bridge = new MockBridge();
    bridge.setPathKnobs({ probe: { "src/components": "dir" } });
    const res = await bridge.request<RevealResult>("ide.revealPath", {
      path: "src/components",
      kind: "dir",
    });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("open");
  });

  it("refuses a missing path before claiming success", async () => {
    const bridge = new MockBridge();
    const res = await bridge.request<RevealResult>("ide.revealPath", {
      path: "src/Gone.tsx",
      kind: "file",
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("not-found");
  });

  it("refuses when the capability is missing", async () => {
    const bridge = new MockBridge();
    bridge.setPathKnobs({
      probe: { "src/App.tsx": "file" },
      capabilities: { canRevealFile: false, canOpenDirectory: true },
    });
    const res = await bridge.request<RevealResult>("ide.revealPath", {
      path: "src/App.tsx",
      kind: "file",
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("select-unsupported");
  });

  it("refuses a kind mismatch", async () => {
    const bridge = new MockBridge();
    bridge.setPathKnobs({ probe: { "src/components": "dir" } });
    const res = await bridge.request<RevealResult>("ide.revealPath", {
      path: "src/components",
      kind: "file",
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("kind-mismatch");
  });

  it("reports a remote backend instead of pretending to succeed", async () => {
    const bridge = new MockBridge();
    bridge.setPathKnobs({ probe: { "src/App.tsx": "file" }, remote: true });
    const res = await bridge.request<RevealResult>("ide.revealPath", {
      path: "src/App.tsx",
      kind: "file",
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("remote");
  });
});
