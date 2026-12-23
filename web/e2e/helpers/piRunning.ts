import { expect, type Page } from "@playwright/test";

/**
 * The "pi is running" fixture (2026-12-20).
 *
 * Why it exists: the store refuses to send while pi is not running
 * (`web/src/store/store.ts` — the guard that stops a message from going to a
 * process that is gone). The mock bridge only REPORTS a running pi when the
 * page URL carries `?pistate=1`; without it the mock stays silent and the
 * panel sits at "not started" forever, so the send is refused and the spec
 * fails for a reason that has nothing to do with what it asserts.
 *
 * So a spec that sends a message has to say so: navigate with the fixture
 * and wait for the running state before clicking send. This is the same
 * shape the specs that were written after the guard already use — it only
 * fills in the fixture for the ones that predate it.
 *
 * Two rules keep this a FIXTURE and not a behaviour change:
 *   - it never changes what a spec asserts; it only makes the precondition
 *     ("pi is up") true;
 *   - it never fabricates a running pi for a spec that deliberately looks at
 *     a NOT-running pi (`?pistate=exited`, `?pistate=notice`, the
 *     auto-recovery and failure fixtures) — those specs keep their own URL.
 */

/**
 * Navigates to `url` with the running-pi fixture in place.
 *
 * The `pistate=1` parameter is ADDED only when the URL carries no
 * `pistate` of its own: a spec that asks for `exited`/`notice` keeps it.
 */
export async function gotoWithRunningPi(page: Page, url: string): Promise<void> {
  await page.goto(withPistate(url));
  await waitForPiRunning(page);
}

/**
 * Waits until the panel reports a running pi.
 *
 * The status dot is the visible proof of the state the store holds, so the
 * wait is on what the user can see rather than on a fixed delay.
 */
export async function waitForPiRunning(page: Page): Promise<void> {
  await expect(page.getByTestId("status-dot")).toHaveClass(/running/, { timeout: 15_000 });
}

/**
 * The URL with the running-pi fixture added, unless the URL already asks
 * for a specific pi state.
 */
export function withPistate(url: string): string {
  if (/[?&]pistate=/.test(url)) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}pistate=1`;
}
