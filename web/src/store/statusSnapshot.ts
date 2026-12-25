import type { ModelInfo } from "./types";

export type PiApprovalStatus = "ask" | "yolo";

export interface PiStatusSnapshotModel {
  id: string;
  name?: string;
  provider: string;
}

export interface PiStatusSnapshot {
  model: PiStatusSnapshotModel | null;
  autoCompaction: boolean | null;
  autoRetry: boolean | null;
  approvalMode: PiApprovalStatus | null;
}

export interface StatusSnapshotInput {
  piStatus: "notStarted" | "starting" | "running" | "exited";
  model: ModelInfo | null | undefined;
  autoCompaction: boolean | null | undefined;
  autoRetry: boolean | null | undefined;
  approvalMode: string | null | undefined;
}

function nonEmpty(value: string | undefined | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function modelSnapshot(model: ModelInfo | null | undefined): PiStatusSnapshotModel | null {
  if (!model) return null;
  const id = nonEmpty(model.id);
  const provider = nonEmpty(model.provider);
  if (!id || !provider) return null;
  const name = nonEmpty(model.name);
  return name ? { id, name, provider } : { id, provider };
}

function approvalSnapshot(value: string | null | undefined): PiApprovalStatus | null {
  return value === "ask" || value === "yolo" ? value : null;
}

/**
 * Builds the whitelisted status snapshot published to Kotlin for Issue #36.
 *
 * Only the fields the status popup renders leave the webview. Model and
 * auto-compaction belong to a live RPC connection, so leaving Running clears
 * them; auto-retry and approval stay because they are not tied to that
 * connection.
 */
export function buildStatusSnapshot(state: StatusSnapshotInput): PiStatusSnapshot {
  const running = state.piStatus === "running";
  return {
    model: running ? modelSnapshot(state.model) : null,
    autoCompaction: running && typeof state.autoCompaction === "boolean" ? state.autoCompaction : null,
    autoRetry: typeof state.autoRetry === "boolean" ? state.autoRetry : null,
    approvalMode: approvalSnapshot(state.approvalMode),
  };
}
