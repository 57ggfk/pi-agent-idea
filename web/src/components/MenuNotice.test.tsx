import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import MenuNotice, { composerNoticeCopy, plusNoCommandsCopy, plusNoticeCopy } from "./MenuNotice";
import { i18n, initI18n } from "../i18n";

/**
 * The shared three-state menu notice.
 *
 * The composer had this notice as a module-private function with the wording
 * hardwired to "files" or "commands". It became a shared component because
 * the "+" menu's skill and command sections need the same three states, so
 * two things have to hold at once:
 *
 * - the composer keeps its exact wording and its exact test ids (the e2e
 *   suite asserts them), and
 * - a new caller can bring its own wording, including an empty line that
 *   reads per call site.
 *
 * The markup is rendered to static HTML (react-dom/server) — the repository
 * has no DOM test environment, and the notice needs none: it is a plain
 * element tree.
 */

const t = i18n.t.bind(i18n);

beforeAll(async () => {
  await initI18n("en", "en");
});

describe("composerNoticeCopy", () => {
  it("keeps the file menu's wording exactly as it was", () => {
    const copy = composerNoticeCopy(t, "files");
    expect(copy.loading).toBe("Loading files…");
    expect(copy.failed).toBe("Failed to load files");
    expect(copy.empty).toBe("No matching files");
    expect(copy.retry).toBe("Retry");
    expect(copy.retrying).toBe("Retrying…");
  });

  it("keeps the slash menu's wording exactly as it was", () => {
    const copy = composerNoticeCopy(t, "commands");
    expect(copy.loading).toBe("Loading commands…");
    expect(copy.failed).toBe("Failed to load commands");
    expect(copy.empty).toBe("No matching commands");
  });
});

describe("plusNoticeCopy", () => {
  it("uses the plus menu's own wording", () => {
    const copy = plusNoticeCopy(t, "No commands available yet");
    expect(copy.loading).toBe("Loading…");
    expect(copy.failed).toBe("Failed to load");
    expect(copy.retry).toBe("Retry");
    expect(copy.empty).toBe("No commands available yet");
  });

  it("leaves the empty line to the call site", () => {
    expect(plusNoticeCopy(t, "skills are missing").empty).toBe("skills are missing");
  });

  it("offers the command section its own empty wording", () => {
    expect(plusNoCommandsCopy(t).empty).toBe("No commands available yet");
  });
});

describe("MenuNotice markup", () => {
  const copy = composerNoticeCopy(t, "files");

  it("renders the loading state under its own test id", () => {
    const html = renderToStaticMarkup(
      <MenuNotice state="loading" testId="file-menu" copy={copy} onRetry={() => {}} />,
    );
    expect(html).toContain('data-testid="file-menu-loading"');
    expect(html).toContain('data-state="loading"');
    expect(html).toContain("Loading files…");
    expect(html).not.toContain("file-menu-failed");
  });

  it("renders the failure with the reason and a retry", () => {
    const html = renderToStaticMarkup(
      <MenuNotice
        state="failed"
        testId="file-menu"
        copy={copy}
        error="pi is not running"
        onRetry={() => {}}
      />,
    );
    expect(html).toContain('data-testid="file-menu-failed"');
    expect(html).toContain('data-state="failed"');
    expect(html).toContain('data-testid="file-menu-failed-detail"');
    expect(html).toContain("pi is not running");
    expect(html).toContain('data-testid="file-menu-retry"');
    expect(html).toContain("Retry");
  });

  it("disables the retry while a retry is on the wire", () => {
    const html = renderToStaticMarkup(
      <MenuNotice state="failed" testId="file-menu" copy={copy} busy onRetry={() => {}} />,
    );
    expect(html).toContain('data-testid="file-menu-retry"');
    expect(html).toContain("disabled");
    expect(html).toContain("Retrying…");
  });

  it("renders the empty state under its own test id", () => {
    const html = renderToStaticMarkup(
      <MenuNotice state="empty" testId="file-menu" copy={copy} onRetry={() => {}} />,
    );
    expect(html).toContain('data-testid="file-menu-empty"');
    expect(html).toContain('data-state="empty"');
    expect(html).toContain("No matching files");
    expect(html).not.toContain("file-menu-retry");
  });
});
