import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PromptNameHint, PromptsList, PromptsReloadBar } from "./PromptsPanel";
import { i18n, initI18n } from "../../i18n";

/**
 * The prompts tab's list and reload bar (spec 20261204-013800, D6).
 *
 * Rendered to static HTML the way MenuNotice.test.tsx does it: the
 * repository has no DOM test environment, and these two are plain element
 * trees. The CRUD interactions sit behind the bridge, so they are covered by
 * mock.test.ts instead of here.
 */

const t = i18n.t.bind(i18n);

beforeAll(async () => {
  await initI18n("en", "en");
});

const USER_TEMPLATE = {
  name: "review",
  scope: "user" as const,
  path: "/tmp/mock-home/.pi/agent/prompts/review.md",
  displayPath: "~/.pi/agent/prompts/review.md",
  description: "Review the diff against the spec.",
  argumentHint: "<files>",
};

const PROJECT_TEMPLATE = {
  name: "release-notes",
  scope: "project" as const,
  path: "/p/.pi/prompts/release-notes.md",
  displayPath: "/p/.pi/prompts/release-notes.md",
  description: "Draft release notes from the commit range.",
};

describe("prompts tab label", () => {
  it("is translated", () => {
    expect(i18n.t("manage.tab.prompts")).toBe("Prompts");
  });
});

describe("PromptsList", () => {
  it("renders the loading state under its own test id", () => {
    const html = renderToStaticMarkup(<PromptsList phase="loading" t={t} />);
    expect(html).toContain('data-testid="prompts-loading"');
    expect(html).toContain("Loading prompts…");
    expect(html).not.toContain("prompts-failed");
    expect(html).not.toContain("prompts-row");
  });

  it("renders the failure with the reason and a retry", () => {
    const html = renderToStaticMarkup(
      <PromptsList phase="failed" error="pi is not running" t={t} onRetry={() => {}} />,
    );
    expect(html).toContain('data-testid="prompts-failed"');
    expect(html).toContain("pi is not running");
    expect(html).toContain('data-testid="prompts-retry"');
    expect(html).toContain("Failed to load prompts");
    expect(html).toContain("Retry");
    expect(html).not.toContain("prompts-row");
  });

  it("renders the empty state when no template exists yet", () => {
    const html = renderToStaticMarkup(<PromptsList phase="ready" templates={[]} t={t} />);
    expect(html).toContain('data-testid="prompts-empty"');
    expect(html).toContain("No prompt templates yet");
    expect(html).not.toContain("prompts-row");
  });

  it("groups templates by scope and shortens the dirs in the titles", () => {
    const html = renderToStaticMarkup(
      <PromptsList
        phase="ready"
        templates={[USER_TEMPLATE, PROJECT_TEMPLATE]}
        userDir="/tmp/mock-home/.pi/agent/prompts"
        projectDir="/p/.pi/prompts"
        homeDir="/tmp/mock-home"
        t={t}
      />,
    );
    expect(html).toContain('data-testid="prompts-group-user"');
    expect(html).toContain("User · ~/.pi/agent/prompts");
    expect(html).toContain('data-testid="prompts-group-project"');
    expect(html).toContain("Project · /p/.pi/prompts");

    expect(html).toContain('data-testid="prompts-row"');
    expect(html).toContain('data-name="review"');
    expect(html).toContain('data-scope="user"');
    // The inline command name renders as its own element, exactly "/review".
    expect(html).toContain(">/review<");
    expect(html).toContain('data-name="release-notes"');
    expect(html).toContain('data-scope="project"');
  });

  it("omits the project group when there is no project dir", () => {
    const html = renderToStaticMarkup(
      <PromptsList
        phase="ready"
        templates={[USER_TEMPLATE]}
        userDir="/tmp/mock-home/.pi/agent/prompts"
        homeDir="/tmp/mock-home"
        t={t}
      />,
    );
    expect(html).toContain('data-testid="prompts-group-user"');
    expect(html).not.toContain("prompts-group-project");
    expect(html).not.toContain('data-scope="project"');
  });
});

describe("PromptsReloadBar", () => {
  it("shows the reload hint and its button while templates are dirty", () => {
    const html = renderToStaticMarkup(
      <PromptsReloadBar dirty={true} busy={false} t={t} onReload={() => {}} />,
    );
    expect(html).toContain('data-testid="prompts-reload-bar"');
    expect(html).toContain('data-testid="prompts-reload-btn"');
    expect(html).toContain("Changes apply after the pi process reloads.");
    expect(html).toContain("Reload now");
  });

  it("renders nothing while nothing changed", () => {
    const html = renderToStaticMarkup(
      <PromptsReloadBar dirty={false} busy={false} t={t} onReload={() => {}} />,
    );
    expect(html).toBe("");
  });

  it("disables the button while the reload is on the wire", () => {
    const html = renderToStaticMarkup(
      <PromptsReloadBar dirty={true} busy={true} t={t} onReload={() => {}} />,
    );
    expect(html).toContain('data-testid="prompts-reload-btn"');
    expect(html).toContain("disabled");
  });
});

describe("PromptNameHint", () => {
  it("explains an illegal name instead of silently disabling the button", () => {
    const html = renderToStaticMarkup(<PromptNameHint error="illegal" t={t} />);
    expect(html).toContain('data-testid="prompts-name-error"');
    expect(html).toContain("lowercase letters, digits and hyphens");
  });

  it("explains an empty name", () => {
    const html = renderToStaticMarkup(<PromptNameHint error="empty" t={t} />);
    expect(html).toContain('data-testid="prompts-name-error"');
    expect(html).toContain("Give the command a name");
  });

  it("explains a name that is too long", () => {
    const html = renderToStaticMarkup(<PromptNameHint error="tooLong" t={t} />);
    expect(html).toContain('data-testid="prompts-name-error"');
    expect(html).toContain("64 characters");
  });

  it("renders nothing when the name is fine", () => {
    const html = renderToStaticMarkup(<PromptNameHint error={null} t={t} />);
    expect(html).toBe("");
  });
});
