import { describe, expect, it } from "vitest";
import type { ModelInfo } from "./types";
import { buildStatusSnapshot } from "./statusSnapshot";

describe("status snapshot contract", () => {
  it("keeps only the whitelisted model fields and option values", () => {
    const model = {
      id: "deepseek-chat",
      name: "DeepSeek Chat",
      provider: "deepseek",
      contextWindow: 128_000,
      reasoning: true,
      apiKey: "sk-secret",
      token: "token-secret",
    } as unknown as ModelInfo;

    const snapshot = buildStatusSnapshot({
      piStatus: "running",
      model,
      autoCompaction: true,
      autoRetry: false,
      approvalMode: "ask",
    });

    expect(snapshot).toEqual({
      model: { id: "deepseek-chat", name: "DeepSeek Chat", provider: "deepseek" },
      autoCompaction: true,
      autoRetry: false,
      approvalMode: "ask",
    });
    expect(JSON.stringify(snapshot)).not.toContain("secret");
    expect(JSON.stringify(snapshot)).not.toContain("apiKey");
  });

  it("clears model and auto-compaction outside Running but keeps retry and approval", () => {
    for (const piStatus of ["notStarted", "starting", "exited"] as const) {
      expect(
        buildStatusSnapshot({
          piStatus,
          model: { id: "m", name: "Model", provider: "p" },
          autoCompaction: true,
          autoRetry: false,
          approvalMode: "yolo",
        }),
      ).toEqual({
        model: null,
        autoCompaction: null,
        autoRetry: false,
        approvalMode: "yolo",
      });
    }
  });

  it("maps missing or incomplete models to null", () => {
    expect(
      buildStatusSnapshot({
        piStatus: "running",
        model: null,
        autoCompaction: null,
        autoRetry: null,
        approvalMode: "yolo",
      }).model,
    ).toBeNull();
    expect(
      buildStatusSnapshot({
        piStatus: "running",
        model: { id: "", provider: "p" },
        autoCompaction: null,
        autoRetry: null,
        approvalMode: "yolo",
      }).model,
    ).toBeNull();
  });
});
