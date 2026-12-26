import { expect, test, type Page } from "@playwright/test";
import { gotoWithRunningPi } from "./helpers/piRunning";

/**
 * Issue #8 — the steer (插话) lives in two places: the queue mirror and the
 * transcript. The transcript copy has to say whether it is still queued or
 * already injected, and taking it back has to take the transcript copy with
 * it — otherwise the same text shows up twice and the user cannot tell
 * whether the steer took effect.
 */

async function open(page: Page, query = "") {
  // The fixture rides along: the store refuses to send while pi is not
  // running, and the mock only reports a running pi with ?pistate=1.
  const url = query ? `/?${query}` : "/";
  await gotoWithRunningPi(page, url + (url.includes("?") ? "&" : "?") + "pistate=1");
  await expect(page.getByTestId("empty-state")).toBeVisible();
}

async function waitStreaming(page: Page) {
  await expect(page.getByTestId("status-dot")).toHaveClass(/busy/, { timeout: 20_000 });
}

/** Sends `text` in the given mode while a run is streaming. */
async function sendQueued(page: Page, mode: "steer" | "followUp", text: string) {
  await page.getByTestId("send-mode-caret").click();
  await page.getByTestId(`send-mode-${mode}`).click();
  await page.getByTestId("composer-input").fill(text);
  await page.getByTestId("send-btn").click();
}

/** Starts a run, so the composer can queue. */
async function startRun(page: Page) {
  await open(page);
  await page.getByTestId("composer-input").fill("long running task");
  await page.getByTestId("send-btn").click();
  await waitStreaming(page);
}

test("a fired steer is marked as queued while pi has not taken it (FR-003)", async ({ page }) => {
  await startRun(page);

  await sendQueued(page, "steer", "wait — check the tests first");

  const tag = page.getByTestId("steer-tag");
  await expect(tag).toBeVisible();
  await expect(tag).toHaveAttribute("data-state", "queued");
  await expect(tag).toContainText("Steering (queued)");
  // The queue holds it too — the same text, in both places.
  await expect(page.getByTestId("queue-row").first()).toContainText("wait — check the tests first");
});

test("taking a queued steer back removes the transcript copy (FR-001)", async ({ page }) => {
  await startRun(page);
  await sendQueued(page, "steer", "take me back and edit me");

  const tag = page.getByTestId("steer-tag");
  await expect(tag).toBeVisible();
  await expect(page.getByTestId("queue-row")).toHaveCount(1);

  await page.getByTestId("queue-edit-0").click();

  // The transcript copy is gone…
  await expect(page.getByTestId("steer-tag")).toHaveCount(0);
  // …and the text is back in the composer.
  await expect(page.getByTestId("composer-input")).toHaveValue(/take me back and edit me/);
});

test("taking a steer back and sending it leaves ONE copy in the transcript (FR-002)", async ({ page }) => {
  await startRun(page);
  await sendQueued(page, "steer", "edit me");

  await page.getByTestId("queue-edit-0").click();
  await expect(page.getByTestId("steer-tag")).toHaveCount(0);
  // Type immediately after take-back. Waiting for the restored value here
  // would hide the race where a delayed restore lands on top of new input.
  await page.getByTestId("composer-input").fill("edited version");
  await expect(page.getByTestId("composer-input")).toHaveValue("edited version");
  await page.getByTestId("send-btn").click();

  // The transcript holds the edited message once — the withdrawn copy is not
  // there any more.
  await expect(page.getByTestId("item-user")).toHaveCount(2, { timeout: 20_000 });
  const users = page.getByTestId("item-user");
  await expect(users.last()).toContainText("edited version");
  const body = await page.locator(".message-list").innerText();
  expect(body).not.toContain("edit me");
});

test("taking a steer back never appends the old draft to immediate edits", async ({ page }) => {
  await startRun(page);
  await sendQueued(page, "steer", "edit me");

  await page.getByTestId("queue-edit-0").click();
  await page.getByTestId("composer-input").fill("edited version");
  await expect(page.getByTestId("composer-input")).toHaveValue("edited version");
});

test("the late caret placement never overrides a selection the user already took", async ({ page }) => {
  await startRun(page);
  await sendQueued(page, "steer", "edit me");

  // Deterministic version of the race: the take-back and the user's select-all
  // happen in one turn, while the caret placement is deferred to the next
  // animation frame. If that frame moves the caret to the end, the following
  // keystrokes are APPENDED to the restored draft instead of replacing it —
  // the same `edit meedited version` the issue is about.
  await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="queue-edit-0"]') as HTMLButtonElement;
    btn.click();
    const ta = document.querySelector('[data-testid="composer-input"]') as HTMLTextAreaElement;
    ta.focus();
    ta.setSelectionRange(0, ta.value.length);
  });

  await page.getByTestId("composer-input").fill("edited version");
  await expect(page.getByTestId("composer-input")).toHaveValue("edited version");
});

test("deleting a queued steer removes the transcript copy too", async ({ page }) => {
  await startRun(page);
  await sendQueued(page, "steer", "delete me from the queue");

  await expect(page.getByTestId("steer-tag")).toBeVisible();
  await page.getByTestId("queue-del-0").click();
  await page.getByTestId("queue-confirm-del-0").click();

  // "Not in the queue but still in the transcript" is the same ambiguity the
  // take-back had — the copy goes with the entry.
  await expect(page.getByTestId("steer-tag")).toHaveCount(0);
  await expect(page.getByTestId("queue-bar")).toHaveCount(0);
});

test("a steer pi took is marked as injected, not as queued (FR-003)", async ({ page }) => {
  await startRun(page);
  await sendQueued(page, "steer", "pi takes this one");

  // pi injects the steering message at the turn boundary → the queue empties
  // and the transcript copy flips to "injected".
  await expect(page.getByTestId("queue-bar")).toHaveCount(0, { timeout: 40_000 });
  const tag = page.getByTestId("steer-tag");
  await expect(tag).toHaveAttribute("data-state", "injected", { timeout: 20_000 });
  await expect(tag).toContainText("Steering (injected)");
});

test("an old transcript without a steer state still shows the plain badge", async ({ page }) => {
  await startRun(page);
  await sendQueued(page, "steer", "no state here");

  // Simulate an item from before the state existed: the badge must not be
  // blank, and must not claim a state it does not know.
  await page.evaluate(() => {
    const tag = document.querySelector('[data-testid="steer-tag"]');
    if (tag) tag.setAttribute("data-state", "unknown");
  });
  await expect(page.getByTestId("steer-tag")).toBeVisible();
  await expect(page.getByTestId("steer-tag")).toContainText("Steer");
});
