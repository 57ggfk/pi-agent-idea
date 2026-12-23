import { expect, test, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * Status panel (specs/20261128-092912-status-panel) — FR-001 entry/geometry/
 * exclusivity, FR-002 run status, FR-004 pending, FR-006/007 output, FR-009
 * i18n, FR-010 narrow-viewport geometry, FR-011 background jobs, FR-012
 * checklist. Constitution II: every assertion that claims visibility or
 * layout carries geometry or behavior, not just toBeVisible.
 */

async function sendAndWait(page: Page, text: string) {
  await page.getByTestId("composer-input").fill(text);
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/, { timeout: 20_000 });
  await expect(page.getByTestId("status-dot")).not.toHaveClass(/busy/, { timeout: 30_000 });
}

async function openPanel(page: Page) {
  await page.getByTestId("status-panel-btn").click();
  await expect(page.getByTestId("status-panel")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await gotoWithRunningPi(page, "/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
});

test("the status button exists on chat, carries no badge, and toggles the panel (FR-001)", async ({ page }) => {
  const btn = page.getByTestId("status-panel-btn");
  // Always there, even in an empty session (unlike the outline entry).
  await expect(btn).toBeVisible();
  // No badge (D-1 拍板): the button face is icon + short label only — no digits.
  const label = await btn.innerText();
  expect(label).not.toMatch(/\d/);

  await btn.click();
  const panel = page.getByTestId("status-panel");
  await expect(panel).toBeVisible();
  // Behavior, not just visibility: the button toggles — a second click closes.
  await btn.click();
  await expect(panel).toHaveCount(0);
});

test("default scene: run status and output sections show; jobs/todo/pending hide (US3-3/US4-4/US5-3)", async ({ page }) => {
  // This test asserts the NOT-started state, so it navigates without the
  // running-pi fixture (the original behaviour).
  await page.goto("/");
  await openPanel(page);
  const panel = page.getByTestId("status-panel");

  // Run status is always present; an un-started mock bridge reports 未启动/Not started.
  await expect(panel.getByTestId("panel-run-state")).toHaveText(/Not started|未启动/);
  // A session with no write calls shows the explicit empty state, not a blank.
  await expect(panel.getByTestId("panel-output-empty")).toBeVisible();
  // pi-subagents never registered (no setWidget frame) → whole section hidden.
  await expect(panel.getByTestId("panel-jobs")).toHaveCount(0);
  // No todo toolcall in the transcript → whole section hidden (FR-012).
  await expect(panel.getByTestId("panel-todo")).toHaveCount(0);
  // No pending approvals → whole section hidden.
  await expect(panel.getByTestId("panel-pending")).toHaveCount(0);
});

test("the popover sits at the outline anchor: top 40px, right 8px, width ≤ 320px (FR-001)", async ({ page }) => {
  await openPanel(page);
  const panel = page.getByTestId("status-panel");
  const pr = await panel.boundingBox();
  const ar = await page.locator(".app").boundingBox();
  expect(pr).not.toBeNull();
  expect(ar).not.toBeNull();
  // top: 40px below the app's top edge.
  expect(Math.abs(pr!.y - (ar!.y + 40))).toBeLessThanOrEqual(1);
  // right: 8px gap to the app's right edge.
  expect(Math.abs(ar!.x + ar!.width - (pr!.x + pr!.width) - 8)).toBeLessThanOrEqual(1);
  // width: min(320px, 100cqw - 24px) — capped at 320 on the default viewport.
  expect(pr!.width).toBeLessThanOrEqual(320.5);
  // The right edge never leaves the tool window.
  expect(pr!.x + pr!.width).toBeLessThanOrEqual(ar!.x + ar!.width + 0.5);
});

test("US1-1: idle run shows Idle + model + context + cost, same store fields as the status bar", async ({ page }) => {
  await page.goto("/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  // pi reports running ~300ms after boot; wait for it like the status bar does.
  await expect(page.getByTestId("status-dot")).toHaveClass(/running/, { timeout: 10_000 });
  await openPanel(page);
  await expect(page.getByTestId("panel-run-state")).toHaveText("Idle");
  // Same-source data (FR-002): the model the status bar would show.
  await expect(page.getByTestId("panel-run-model")).toContainText("Mock Model Pro");
  // Context row carries the percentage (mock reports 9%) — the value itself,
  // not just a label.
  await expect(page.getByTestId("panel-run-ctx")).toContainText(/9\s*%/);
  await expect(page.getByTestId("panel-run-ctx")).toContainText(/18[.,]?/); // 18080 tokens ≈ 18.1k
  // The row already says "Context"/"上下文" — the value must not repeat the
  // word (real-machine finding 2026-11-28: it rendered "上下文  上下文 0% · 0").
  const ctxText = await page.getByTestId("panel-run-ctx").innerText();
  expect(ctxText.toLowerCase().match(/context|上下文/g)?.length ?? 0).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("panel-run-cost")).toContainText("$");
});

test("US1-2: the run state flips to Generating within 2s of streaming (FR-002)", async ({ page }) => {
  await page.goto("/?pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("composer-input").fill("streaming probe");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/, { timeout: 20_000 });
  await openPanel(page);
  // The mock's first chunk lands ~150ms after agent_start; the panel must show
  // the synthesized streaming state while the dot is still busy.
  await expect(page.getByTestId("panel-run-state")).toHaveText("Generating", { timeout: 2_000 });
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/);
});

test("US1-3: exited pi shows Exited + the status-bar hint and no restart button (FR-002/FR-008)", async ({ page }) => {
  await page.goto("/?pistate=exited");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await openPanel(page);
  await expect(page.getByTestId("panel-run-state")).toHaveText(/Exited|已退出/, { timeout: 10_000 });
  await expect(page.getByTestId("panel-run-exit-hint")).toBeVisible();
  // FR-008: the panel only points at the status bar — the restart action
  // stays there (the restart button exists on the status bar, never in the panel).
  await expect(page.getByTestId("status-panel").getByTestId("restart-btn")).toHaveCount(0);
  await expect(page.getByTestId("restart-btn")).toHaveCount(1);
});

test("US1-4: a setStatus entry appears while set and disappears when cleared (FR-003)", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=1&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("composer-input").fill("status entry probe");
  await page.getByTestId("send-btn").click();
  await openPanel(page);

  const entry = page.getByTestId("panel-ext-status");
  await expect(entry).toContainText("mock-indexer");
  await expect(entry).toContainText("Indexing project files…");
  // The extension clears the same statusKey later in the run — the entry goes.
  await expect(entry).toHaveCount(0, { timeout: 20_000 });
});

test("US2: pending count, title summary, confirm badge, click jumps to the card, answering zeroes it (FR-004)", async ({ page }) => {
  await gotoWithRunningPi(page, "/?approval=1&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("composer-input").fill("pending probe");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("approval-card")).toBeVisible();

  await openPanel(page);
  await expect(page.getByTestId("panel-pending-count")).toHaveText(/1/);
  const entry = page.getByTestId("panel-pending-item").first();
  await expect(entry).toContainText("Allow bash?");
  await expect(entry.getByTestId("panel-pending-method")).toHaveText("confirm");

  // Behavior: click → back to the chat tab, the queue-head card flashed and
  // inside the viewport (geometry, constitution II).
  const viewport = page.viewportSize()!;
  await entry.click();
  await expect(page.getByTestId("tab-chat")).toHaveAttribute("aria-selected", "true");
  const card = page.getByTestId("approval-card");
  await expect(card).toHaveClass(/flash-target/);
  const box = await card.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);

  // Answer the head card; the mirror empties and the section hides (US2-3).
  await page.getByTestId("approval-allow").click();
  await expect(page.getByTestId("panel-pending")).toHaveCount(0, { timeout: 30_000 });
});

test("US2-4: dialog kinds are distinguishable — a select shows the select badge", async ({ page }) => {
  await gotoWithRunningPi(page, "/?dialog=select&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("composer-input").fill("dialog kind probe");
  await page.getByTestId("send-btn").click();
  await expect(page.getByTestId("approval-card")).toBeVisible();

  await openPanel(page);
  await expect(page.getByTestId("panel-pending-count")).toHaveText(/1/);
  await expect(page.getByTestId("panel-pending-item").first().getByTestId("panel-pending-method")).toHaveText("select");
});

test("US3: checklist renders the Cursor tri-state with active first and highlighted (FR-012)", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=todo&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "checklist probe");
  await openPanel(page);

  const items = page.getByTestId("panel-todo-item");
  await expect(items).toHaveCount(8); // 2 ✓ 1 ◌ 5 ○
  // Active item is pinned to the top, dashed-circle glyph, highlighted.
  const first = items.nth(0);
  await expect(first).toHaveClass(/todo-active/);
  await expect(first).toContainText("Wire the telemetry hook");
  await expect(first.locator(".panel-todo-glyph")).toHaveText("◌");
  // The snapshot order holds behind the pinned active item: the two done
  // first, then the pending ones (2✓ 5○).
  await expect(items.nth(1).locator(".panel-todo-glyph")).toHaveText("✓");
  await expect(items.nth(1)).toContainText("Ship the login flow");
  await expect(items.nth(2).locator(".panel-todo-glyph")).toHaveText("✓");
  await expect(items.nth(3).locator(".panel-todo-glyph")).toHaveText("○");
  await expect(items.nth(4).locator(".panel-todo-glyph")).toHaveText("○");
  // Class-driven tri-state is countable: exactly 2 done, 5 pending, 1 active.
  await expect(page.locator('[data-testid="panel-todo-item"].todo-done')).toHaveCount(2);
  await expect(page.locator('[data-testid="panel-todo-item"].todo-pending')).toHaveCount(5);
});

test("US4: output dedupes 3 paths (one edited twice), badges kinds, click opens the IDE diff (FR-006)", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=1&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "output probe");
  await openPanel(page);

  const items = page.getByTestId("panel-output-item");
  await expect(items).toHaveCount(3);
  // First-appearance order: the scripted default edit lands first.
  // Display shows the file name only; the full path rides on the row's
  // title= for hover (panel-output-item carries title={o.path}).
  await expect(items.nth(0).getByTestId("panel-output-path")).toHaveText("main.tsx");
  await expect(items.nth(1).getByTestId("panel-output-path")).toHaveText("feature.ts");
  await expect(items.nth(2).getByTestId("panel-output-path")).toHaveText("util.ts");
  await expect(items.nth(2)).toHaveAttribute("data-tip", "src/lib/util.ts");
  // The hover bubble must paint ABOVE the panel, not be occluded by it:
  // the tooltip's z-index (57) exceeds the status panel's (55). Assert the
  // stacking order directly — a real hover also fires a scroll that hides the
  // bubble again, which would make a visibility check flaky.
  const stack = await page.evaluate(() => {
    const t = document.querySelector(".tooltip") as HTMLElement;
    const p = document.querySelector(".status-panel") as HTMLElement;
    return { tip: Number(getComputedStyle(t).zIndex), panel: Number(getComputedStyle(p).zIndex) };
  });
  expect(stack.tip).toBeGreaterThan(stack.panel);
  // Change kinds: write → New/rewrite; edit → Edited; the twice-edited file
  // shows the ×2 counter.
  await expect(items.nth(0).getByTestId("panel-output-kind")).toHaveText("Edited");
  await expect(items.nth(1).getByTestId("panel-output-kind")).toHaveText("New/rewrite");
  await expect(items.nth(2).getByTestId("panel-output-kind")).toHaveText("Edited");
  await expect(items.nth(2).getByTestId("panel-output-times")).toHaveText(/×\s*2/);

  // Behavior: the click hands the exact path to the IDE diff bridge.
  await items.nth(2).click();
  const diffed = await page.evaluate(() => sessionStorage.getItem("pi-mock-show-file-diff"));
  expect(diffed).toBe("src/lib/util.ts");
  const opened = await page.evaluate(() => sessionStorage.getItem("pi-mock-open-file"));
  expect(opened).toBeNull();
});

test("US4: a refused diff falls back to opening the file (FR-006 fallback)", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=1&showFileDiff=fail&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "diff fallback probe");
  await openPanel(page);
  const items = page.getByTestId("panel-output-item");
  await expect(items).toHaveCount(3);
  await items.nth(2).click();
  const opened = await page.evaluate(() => sessionStorage.getItem("pi-mock-open-file"));
  expect(opened).toBe("src/lib/util.ts");
  const diffed = await page.evaluate(() => sessionStorage.getItem("pi-mock-show-file-diff"));
  expect(diffed).toBeNull();
});

test("US4-3/FR-007: a new session recomputes the output section from zero", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=1&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "session isolation probe");
  await openPanel(page);
  await expect(page.getByTestId("panel-output-item")).toHaveCount(3);

  await page.getByTestId("new-session").click();
  await page.getByTestId("confirm-ok").click();
  await expect(page.getByTestId("empty-state")).toBeVisible();
  // Same panel, still open (U2: session switches do not close it), now empty.
  await expect(page.getByTestId("status-panel")).toBeVisible();
  await expect(page.getByTestId("panel-output-empty")).toBeVisible();
  await expect(page.getByTestId("panel-output-item")).toHaveCount(0);
});
// -- FR-014 / FR-015: skills + MCP sections ---------------------------------

test("default scene: no skill or MCP traces → both sections stay hidden (FR-014/FR-015)", async ({ page }) => {
  await openPanel(page);
  const panel = page.getByTestId("status-panel");
  await expect(panel.getByTestId("panel-skills")).toHaveCount(0);
  await expect(panel.getByTestId("panel-mcp")).toHaveCount(0);
});

test("FR-014: the skills section lists the skills this session used, with their source", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=skills&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "skills probe");
  await openPanel(page);

  const section = page.getByTestId("panel-skills");
  await expect(section).toBeVisible();
  const rows = page.getByTestId("panel-skill");
  await expect(rows).toHaveCount(2);

  // The /skill: reference → source "referenced"; the SKILL.md read → "loaded".
  await expect(rows.nth(0).getByTestId("panel-skill-name")).toHaveText("release-notes");
  await expect(rows.nth(0).getByTestId("panel-skill-source-slash")).toBeVisible();
  await expect(rows.nth(0).getByTestId("panel-skill-source-file")).toHaveCount(0);
  await expect(rows.nth(1).getByTestId("panel-skill-name")).toHaveText("pdf-tools");
  await expect(rows.nth(1).getByTestId("panel-skill-source-file")).toBeVisible();
  await expect(rows.nth(1).getByTestId("panel-skill-source-slash")).toHaveCount(0);

  // Geometry: the section stays inside the panel column, no horizontal overflow.
  const pr = await page.getByTestId("status-panel").boundingBox();
  const sr = await section.boundingBox();
  expect(pr).not.toBeNull();
  expect(sr).not.toBeNull();
  expect(sr!.x + sr!.width).toBeLessThanOrEqual(pr!.x + pr!.width + 0.5);
});

test("FR-015: the MCP section groups calls by server and leaves extension tools out", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=skills&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "mcp probe");
  await openPanel(page);

  const section = page.getByTestId("panel-mcp");
  await expect(section).toBeVisible();
  const rows = page.getByTestId("panel-mcp-item");
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0).getByTestId("panel-mcp-server")).toHaveText("docs");
  await expect(rows.nth(0).getByTestId("panel-mcp-tools")).toHaveText("search");

  // The extension tool (bare name, no mcp__ prefix) must NOT show up here —
  // and must not leak into the skills section either.
  await expect(page.getByTestId("status-panel")).not.toContainText("pi_browser");
  await expect(page.getByTestId("panel-skills")).not.toContainText("pi_browser");
});

test("FR-014/FR-015: the sections hide again in a fresh session (per-session isolation)", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=skills&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "isolation probe");
  await openPanel(page);
  await expect(page.getByTestId("panel-skill")).toHaveCount(2);
  await expect(page.getByTestId("panel-mcp-item")).toHaveCount(1);

  await page.getByTestId("new-session").click();
  await page.getByTestId("confirm-ok").click();
  await expect(page.getByTestId("empty-state")).toBeVisible();
  // The panel stays open (U2), but both sections are gone with the transcript.
  await expect(page.getByTestId("status-panel")).toBeVisible();
  await expect(page.getByTestId("panel-skills")).toHaveCount(0);
  await expect(page.getByTestId("panel-mcp")).toHaveCount(0);
});


test("FR-014: a long skill list is capped so later section headers stay reachable", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=skills-many&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "long skills probe");
  await openPanel(page);

  const section = page.getByTestId("panel-skills");
  await expect(section).toBeVisible();
  // The cap: only the first N rows render, and the rest hang off a "more" line.
  const rows = page.getByTestId("panel-skill");
  const shown = await rows.count();
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(8);

  const more = page.getByTestId("panel-skills-more");
  await expect(more).toBeVisible();
  await expect(more).toContainText(/3|三/);

  // Geometry: the section that comes AFTER the long one must still have its
  // header inside the panel's visible body — otherwise the user cannot even
  // reach it (measured: at 432x560 with 8 uncapped skills the Output header
  // sat 186px below the fold).
  const bodyBox = await page.getByTestId("status-panel-body").boundingBox();
  const outputHead = await page.getByTestId("panel-output-head").boundingBox();
  expect(bodyBox).not.toBeNull();
  expect(outputHead).not.toBeNull();
  expect(outputHead!.y + outputHead!.height).toBeLessThanOrEqual(bodyBox!.y + bodyBox!.height + 1);

  // Clicking "more" reveals the rest of the list.
  await more.click();
  await expect(rows).toHaveCount(8);
  await expect(page.getByTestId("panel-skills-more")).toHaveCount(0);
});

test("FR-009: the new section titles are translated", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=skills&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "i18n probe");
  await openPanel(page);
  await expect(page.getByTestId("panel-skills-head")).toContainText("Skills");
  await expect(page.getByTestId("panel-mcp-head")).toContainText("MCP");

  await gotoWithRunningPi(page, "/?panel=skills&locale=zh&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await sendAndWait(page, "i18n probe zh");
  await openPanel(page);
  await expect(page.getByTestId("panel-skills-head")).toContainText("技能");
  await expect(page.getByTestId("panel-mcp-head")).toContainText("MCP");
});


test("FR-011: jobs section registers, shows the running chain 2/3, then the completed job; a session switch resets the snapshot", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=1&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await openPanel(page);
  const jobs = page.getByTestId("panel-jobs");
  // Before any frame the section is hidden — the extension has not registered.
  await expect(jobs).toHaveCount(0);

  await page.getByTestId("composer-input").fill("jobs probe");
  await page.getByTestId("send-btn").click();

  // Frame 1 — the empty registration frame: installed but no jobs.
  await expect(jobs).toBeVisible();
  await expect(page.getByTestId("panel-jobs-empty")).toBeVisible();

  // Frame 2 — one chain job running at step 2/3: name, badge, progress, flow.
  await expect(page.getByTestId("panel-job")).toHaveCount(1, { timeout: 10_000 });
  const chainJob = page.getByTestId("panel-job").first();
  await expect(chainJob).toContainText("refactor-auth");
  await expect(chainJob.getByTestId("panel-job-badge")).toHaveText("Running");
  await expect(chainJob.getByTestId("panel-job-progress")).toHaveText(/2\s*\/\s*3/);
  await expect(chainJob.getByTestId("panel-job-chain")).toContainText("✓ scout");
  await expect(chainJob.getByTestId("panel-job-chain")).toContainText("● worker");
  await expect(chainJob.getByTestId("panel-job-chain")).toContainText("○ reviewer");

  // Frame 3 — a completed job joins; the chain keeps running 2/3.
  await expect(page.getByTestId("panel-job")).toHaveCount(2, { timeout: 10_000 });
  const doneJob = page.getByTestId("panel-job").filter({ hasText: "docs-sync" });
  await expect(doneJob.getByTestId("panel-job-badge")).toHaveText("Completed");
  await expect(page.getByTestId("panel-job").filter({ hasText: "refactor-auth" }).getByTestId("panel-job-badge")).toHaveText("Running");

  // Session switch: the panel stays open (U2) but the old snapshot must not
  // leak — the section falls back to the installed-but-empty state (D2 reset).
  await page.getByTestId("new-session").click();
  await page.getByTestId("confirm-ok").click();
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("status-panel")).toBeVisible();
  await expect(page.getByTestId("panel-jobs")).toBeVisible();
  await expect(page.getByTestId("panel-jobs-empty")).toBeVisible();
  await expect(page.getByTestId("panel-job")).toHaveCount(0);
});

test("FR-011 channel D: sub-agents recovered from the transcript get their own section", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=1&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await openPanel(page);

  // Before the run there are no sub-agent records at all.
  await expect(page.getByTestId("panel-subagents")).toHaveCount(0);

  // The run produces two background runs and one foreground run — pi
  // delivers them as events (mock fixture in bridge/mock.ts, pi-subagents'
  // own shapes).
  await page.getByTestId("composer-input").fill("subagent probe");
  await page.getByTestId("send-btn").click();

  const subagents = page.getByTestId("panel-subagents");
  await expect(subagents).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("panel-subagent")).toHaveCount(3);

  // Each row names its agent and carries a state badge.
  await expect(page.getByTestId("panel-subagent").filter({ hasText: "worker" })).toBeVisible();
  await expect(page.getByTestId("panel-subagent").filter({ hasText: "scout" })).toBeVisible();
  await expect(page.getByTestId("panel-subagent").filter({ hasText: "reviewer" })).toBeVisible();
  await expect(
    page.getByTestId("panel-subagent").filter({ hasText: "worker" }).getByTestId("panel-subagent-badge"),
  ).toHaveText("Completed");
  await expect(
    page.getByTestId("panel-subagent").filter({ hasText: "scout" }).getByTestId("panel-subagent-badge"),
  ).toHaveText("Failed");

  // The sub-agent section is its own category — it must not be folded into
  // the background-jobs rows (the user's ask on the real machine).
  await expect(subagents).toContainText("Sub-agents");
});

test("FR-001: the three popovers are mutually exclusive with the status panel", async ({ page }) => {
  await sendAndWait(page, "exclusivity probe");
  const panel = page.getByTestId("status-panel");

  await openPanel(page);
  await page.getByTestId("outline-btn").click();
  await expect(page.getByTestId("session-outline")).toBeVisible();
  await expect(panel).toHaveCount(0);

  await openPanel(page);
  await expect(page.getByTestId("session-outline")).toHaveCount(0);
  await page.getByTestId("search-btn").click();
  await expect(page.getByTestId("search-bar")).toBeVisible();
  await expect(panel).toHaveCount(0);

  await openPanel(page);
  await expect(page.getByTestId("search-bar")).toHaveCount(0);
});

test("FR-010: at 360px the panel never causes horizontal overflow and stays inside the app", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=todo&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 760 });
  await sendAndWait(page, "narrow geometry probe");
  await openPanel(page);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
  const panel = page.getByTestId("status-panel");
  const pr = await panel.boundingBox();
  const ar = await page.locator(".app").boundingBox();
  expect(pr).not.toBeNull();
  expect(ar).not.toBeNull();
  // 100cqw - 24px = 336px at 360 → width caps at min(320, 336) = 320.
  expect(pr!.width).toBeLessThanOrEqual(320.5);
  expect(Math.abs(ar!.x + ar!.width - (pr!.x + pr!.width) - 8)).toBeLessThanOrEqual(1);
  expect(pr!.x).toBeGreaterThanOrEqual(ar!.x - 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
});

test("FR-010/plan U6: in a short viewport the panel caps at max-height and scrolls inside (not the window)", async ({ page }) => {
  await gotoWithRunningPi(page, "/?panel=todo&pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.setViewportSize({ width: 480, height: 600 });
  await sendAndWait(page, "short viewport probe");
  await openPanel(page);

  const panel = page.getByTestId("status-panel");
  const pr = await panel.boundingBox();
  const ar = await page.locator(".app").boundingBox();
  expect(pr).not.toBeNull();
  expect(ar).not.toBeNull();
  // The panel is capped so it cannot grow past the viewport: assert the
  // property (capped + inside the app), not the exact pixel value — the cap
  // is a style knob and a hard-coded number here broke on every retune.
  const cap = await panel.evaluate((el) => getComputedStyle(el).maxHeight);
  expect(cap).not.toBe("none");
  expect(pr!.height).toBeLessThanOrEqual(ar!.height + 0.5);
  expect(pr!.y + pr!.height).toBeLessThanOrEqual(ar!.y + ar!.height + 0.5);
  const body = page.getByTestId("status-panel-body");
  const overflow = await body.evaluate((el) => ({
    scroll: el.scrollHeight,
    client: el.clientHeight,
  }));
  // The checklist is long enough to overflow the capped panel, so the body
  // scrolls INSIDE the panel — the window itself never grows a scrollbar.
  expect(overflow.scroll).toBeGreaterThan(overflow.client); // internal scroll engaged
  // The window itself gains no scrollbars from the panel.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
});

test("FR-009: the panel chrome translates — switching to Chinese relabels sections live", async ({ page }) => {
  await sendAndWait(page, "i18n probe");
  await openPanel(page);
  const panel = page.getByTestId("status-panel");
  await expect(panel).toContainText("Run status");
  await expect(panel).toContainText("Output");

  await page.getByTestId("options-btn").click();
  await page.getByTestId("opt-language-zh").click();
  await expect(page.getByTestId("tab-chat")).toHaveText("聊天");
  await expect(page.getByTestId("status-panel")).toBeVisible();
  await expect(page.getByTestId("status-panel")).toContainText("运行状态");
  await expect(page.getByTestId("status-panel")).toContainText("产出");
  const cjk = await page.getByTestId("status-panel").evaluate((el) => /[\u4e00-\u9fa5]/.test(el.textContent ?? ""));
  expect(cjk).toBe(true);
});

test("the sections are accordions: open by default, and the header toggles them", async ({ page }) => {
  await sendAndWait(page, "accordion probe");
  await openPanel(page);

  // Open by default — the panel answers "what is happening" at a glance.
  const outputHead = page.getByTestId("panel-output-head");
  await expect(outputHead).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("panel-output-content")).toBeVisible();

  // The header is the toggle: clicking it collapses the body.
  await outputHead.click();
  await expect(outputHead).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("panel-output-content")).toHaveCount(0);

  // And clicking again brings it back.
  await outputHead.click();
  await expect(outputHead).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("panel-output-content")).toBeVisible();
});

test("the status button sits next to the outline button (both are session views)", async ({ page }) => {
  await sendAndWait(page, "button order probe");
  await expect(page.getByTestId("status-panel-btn")).toBeVisible();

  // The status button belongs to the outline group — it comes right after the
  // outline button, before the search button.
  const order = await page.evaluate(() => {
    const tools = document.querySelector(".tab-tools");
    if (!tools) return null;
    return [...tools.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid"));
  });
  expect(order).not.toBeNull();
  const o = order as string[];
  expect(o.indexOf("status-panel-btn")).toBe(o.indexOf("outline-btn") + 1);
  expect(o.indexOf("search-btn")).toBeGreaterThan(o.indexOf("status-panel-btn"));
});
