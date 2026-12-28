import { test, expect } from "@playwright/test";

/**
 * Opens the MCP Servers sub-tab.
 *
 * The manage view now starts on Packages (20261210 feedback), so every MCP
 * test has to switch to the tab itself — the panel is not on screen by
 * default any more.
 */
async function openMcp(page: import("@playwright/test").Page) {
  await page.getByTestId("manage-tab-mcp").click();
  await expect(page.getByTestId("mcp-panel")).toBeVisible();
}

async function openManage(page: import("@playwright/test").Page, query: string) {
  await page.goto(query ? `/?${query}` : "/");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("tab-manage").click();
  await expect(page.getByTestId("manage-view")).toBeVisible();
}

async function openDiagnostics(page: import("@playwright/test").Page) {
  // The pi environment (version, paths, update) lives in the diagnostics tab.
  await page.getByTestId("manage-tab-diagnostics").click();
  await expect(page.getByTestId("diagnostics-panel")).toBeVisible();
  await expect(page.getByTestId("manage-env")).toContainText("1.4.0-mock");
}

test.describe("manage view (MockBridge)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("empty-state")).toBeVisible();
    await page.getByTestId("tab-manage").click();
    await expect(page.getByTestId("manage-view")).toBeVisible();
  });

  test("mcp panel lists servers and supports add/remove flow", async ({ page }) => {
    await openMcp(page);
    // Three from the config files plus the plugin's own session-level server
    // (spec 20261211-145322), which the panel shows read-only.
    await expect(page.getByTestId("mcp-server-row")).toHaveCount(4);
    await expect(page.getByTestId("mcp-server-row").first()).toContainText("filesystem");

    // Add form: pick the protocol first, then fill only its fields (US2)
    await page.getByTestId("mcp-add-toggle").click();
    await page.getByTestId("mcp-add-protocol").selectOption("stdio");
    await page.getByTestId("mcp-add-name").fill("tools");
    await page.getByTestId("mcp-add-command").fill("uvx");
    // url lives in the hidden protocol's field — not rendered
    await expect(page.getByTestId("mcp-add-url")).toHaveCount(0);
    await page.getByTestId("mcp-add-submit").click();
    await expect(page.getByTestId("outcome-banner")).toContainText("✓");

    // Remove keeps the panel consistent
    await page.getByTestId("mcp-remove-filesystem").click();
    await expect(page.getByTestId("outcome-banner")).toContainText("✓");
  });

  test("the add form refuses a name that already exists", async ({ page }) => {
    await openMcp(page);
    await page.getByTestId("mcp-add-toggle").click();
    await page.getByTestId("mcp-add-protocol").selectOption("stdio");
    // "docs" is already in the list, and `pi mcp add` replaces the whole entry:
    // its stored OAuth credentials and settings would go silently.
    await page.getByTestId("mcp-add-name").fill("docs");
    await page.getByTestId("mcp-add-command").fill("uvx");
    await page.getByTestId("mcp-add-submit").click();

    const banner = page.getByTestId("outcome-banner");
    await expect(banner).toContainText("already exists");
    await expect(banner).toContainText("Edit");
    // Nothing was written: the row is untouched and the form keeps its input.
    await expect(page.getByTestId("mcp-server-row")).toHaveCount(4);
    await expect(page.getByTestId("mcp-add-name")).toHaveValue("docs");
  });

  test("the plugin's session-level server has a manual switch but no file actions (Issue #49)", async ({ page }) => {
    await openMcp(page);
    // Manual enable/disable lives on the card and syncs with the master switch;
    // file-level actions (remove / edit / sign-in) stay absent.
    const row = page.locator('[data-testid="mcp-server-row"]', { hasText: "jetbrains" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("this IDE's session");
    await expect(page.getByTestId("mcp-remove-jetbrains")).toHaveCount(0);
    await expect(page.getByTestId("mcp-toggle-jetbrains")).toBeVisible();
    await expect(page.getByTestId("mcp-readonly-jetbrains")).toBeVisible();
    await expect(page.getByTestId("mcp-toggle-jetbrains")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("mcp-toggle-jetbrains").click();
    await expect(page.getByTestId("mcp-toggle-jetbrains")).toHaveAttribute("aria-checked", "false");
    await page.getByTestId("mcp-toggle-jetbrains").click();
    await expect(page.getByTestId("mcp-toggle-jetbrains")).toHaveAttribute("aria-checked", "true");
    // The read-only probes are still there.
    await expect(page.getByTestId("mcp-probe-jetbrains")).toBeVisible();
    await expect(page.getByTestId("mcp-tools-jetbrains")).toBeVisible();
  });

  test("the prompts panel explains why a command name is refused", async ({ page }) => {
    await page.getByTestId("manage-tab-prompts").click();
    await expect(page.getByTestId("prompts-row").first()).toBeVisible();

    await page.getByTestId("prompts-new").click();
    // An illegal name says so instead of just greying the create button.
    await page.getByTestId("prompts-name").fill("Code Review");
    await expect(page.getByTestId("prompts-name-error")).toBeVisible();
    await expect(page.getByTestId("prompts-create-confirm")).toBeDisabled();

    // A legal name clears the hint and the button comes back.
    await page.getByTestId("prompts-name").fill("code-review");
    await expect(page.getByTestId("prompts-name-error")).toHaveCount(0);
    await page.getByTestId("prompts-draft").fill("Review the diff.");
    await expect(page.getByTestId("prompts-create-confirm")).toBeEnabled();
  });

  test("packages panel shows install line and accepts sources", async ({ page }) => {
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-row")).toHaveCount(1);
    await page.locator(".packages-input").fill("npm:@example/pi-extra");
    await page.getByTestId("package-install").click();
    await expect(page.getByTestId("update-result")).toContainText("✓");
  });

  test("skills panel lists and creates skills", async ({ page }) => {
    await page.getByTestId("manage-tab-skills").click();
    // One user skill and one project-level skill: the panel must distinguish them.
    await expect(page.getByTestId("skill-row")).toHaveCount(2);
    await expect(page.getByTestId("skill-row").first()).toContainText("pdf-tools");

    await page.getByTestId("skills-new-toggle").click();
    await page.locator('[data-testid="skills-form"] input').first().fill("code-review");
    await page.getByTestId("skills-create").click();
    await expect(page.getByTestId("outcome-banner")).toContainText("✓");
  });

  test("auth panel checks provider credentials", async ({ page }) => {
    await page.getByTestId("manage-tab-auth").click();
    await expect(page.getByTestId("auth-provider-row")).toHaveCount(1);
    await page.getByTestId("auth-check-mock-provider").click();
    await expect(page.getByTestId("auth-provider-row")).toContainText("ready", { timeout: 15_000 });
  });

  test("settings panel loads and saves valid json", async ({ page }) => {
    await page.getByTestId("manage-tab-settings").click();
    const editor = page.getByTestId("settings-editor");
    await expect(editor).toHaveValue(/\\"theme\\"|"theme"/);
    await editor.fill('{\n  "theme": "dark",\n  "quietStartup": true\n}');
    await page.getByTestId("settings-save").click();
    await expect(page.getByTestId("outcome-banner")).toContainText("✓");
  });

  // -- 032 Q6-b: the read-only IDE environment snapshot viewer ---------------

  test("the environment snapshot viewer shows what would be injected (zh)", async ({ page }) => {
    await page.goto("/?locale=zh");
    await expect(page.getByTestId("empty-state")).toBeVisible();
    await page.getByTestId("tab-manage").click();
    await page.getByTestId("manage-tab-settings").click();
    await page.getByTestId("env-snapshot-btn").click();
    await expect(page.getByTestId("env-snapshot-text")).toContainText("# IDE environment snapshot");
    await expect(page.getByTestId("env-snapshot-text")).toContainText("Oracle JDK 21");
    await expect(page.getByTestId("env-snapshot-text")).toContainText("JAVA_HOME=/opt/jdk-21");
    await expect(page.getByTestId("env-snapshot-text")).not.toContainText("⟦");
    await expect(page.getByText("查看环境快照")).toBeVisible();
  });

  test("a disabled injection shows the off hint instead of a snapshot body", async ({ page }) => {
    await page.goto("/?envsnapshot=off");
    await expect(page.getByTestId("empty-state")).toBeVisible();
    await page.getByTestId("tab-manage").click();
    await page.getByTestId("manage-tab-settings").click();
    await page.getByTestId("env-snapshot-btn").click();
    await expect(page.getByTestId("env-snapshot-off")).toBeVisible();
    await expect(page.getByTestId("env-snapshot-text")).toHaveCount(0);
  });

  test("an empty snapshot (no message sent yet) shows the empty hint", async ({ page }) => {
    await page.goto("/?envsnapshot=empty");
    await expect(page.getByTestId("empty-state")).toBeVisible();
    await page.getByTestId("tab-manage").click();
    await page.getByTestId("manage-tab-settings").click();
    await page.getByTestId("env-snapshot-btn").click();
    await expect(page.getByTestId("env-snapshot-empty")).toBeVisible();
  });

  // -- MCP enable / disable (spec 001 US1) ---------------------------------

  test("disabling a server keeps its configuration and enables it again", async ({ page }) => {
    await openMcp(page);
    const row = page.locator('[data-testid="mcp-server-row"]', { hasText: "filesystem" });
    await expect(row).toHaveAttribute("data-enabled", "true");
    await expect(row.getByTestId("mcp-scope-filesystem")).toHaveText("user");

    await page.getByTestId("mcp-toggle-filesystem").click();

    const toggle = page.getByTestId("mcp-toggle-filesystem");
    await expect(row).toHaveAttribute("data-enabled", "false");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(toggle).toHaveText("Disabled");
    // The row stays behind and says the configuration survived: disabling is
    // not removing (FR-003), and nothing has to be retyped.
    await expect(row).toContainText("configuration kept");
    // It was connected, so this session keeps the connection (FR-004).
    await expect(page.getByTestId("mcp-notice")).toContainText("next session");

    await toggle.click();
    await expect(row).toHaveAttribute("data-enabled", "true");
    await expect(toggle).toHaveText("Enabled");
  });

  test("the scope badge tells a project server from a user-level one", async ({ page }) => {
    await openMcp(page);
    const project = page.locator('[data-testid="mcp-server-row"]', { hasText: "internal-tools" });
    await expect(project.getByTestId("mcp-scope-internal-tools")).toHaveText("project");
    // pi reports a disabled entry with `enabled: false` and state "disabled".
    await expect(project).toHaveAttribute("data-enabled", "false");
    // Signing in to a server that is switched off is a dead end.
    await expect(project.getByRole("button", { name: "Login" })).toBeDisabled();

    await page.getByTestId("mcp-toggle-internal-tools").click();
    await expect(project).toHaveAttribute("data-enabled", "true");
    await expect(project.getByRole("button", { name: "Login" })).toBeEnabled();
  });

  test("an override that still decides the value is reported, not glossed over", async ({ page }) => {
    await openManage(page, "mcpoverride=1");
    await openMcp(page);
    await page.getByTestId("mcp-toggle-filesystem").click();

    // The write landed …
    await expect(page.getByTestId("mcp-server-row").first()).toHaveAttribute("data-enabled", "false");
    // … but the project keeps it running, and the panel says so instead of
    // showing a switch that lies.
    await expect(page.getByTestId("mcp-notice")).toContainText("stays enabled");
  });

  test("a failed write leaves the switch alone and shows the reason", async ({ page }) => {
    await openManage(page, "fail=mcp");
    await openMcp(page);
    await page.getByTestId("mcp-toggle-filesystem").click();

    await expect(page.getByTestId("outcome-banner")).toContainText("not valid JSON");
    // Optimistically flipping the switch would have been a lie.
    await expect(page.getByTestId("mcp-server-row").first()).toHaveAttribute("data-enabled", "true");
  });

  // -- Package check + upgrade (spec 033 US2/US3; the old `pi update <source>`
  //    row button is gone — pi 1.5.0 rejects it, upgrades are pinned installs) --

  test("check reports up-to-date by default and the upgrade button stays disabled", async ({ page }) => {
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-version-0")).toContainText("1.0.0");

    await page.getByTestId("package-check-0").click();
    await expect(page.getByTestId("package-check-verdict-0")).toContainText("Up to date (1.0.0)");
    await expect(page.getByTestId("package-upgrade-0")).toBeDisabled();
  });

  test("check → upgrade moves the version in the list", async ({ page }) => {
    await openManage(page, "pkgold=1");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-version-0")).toContainText("1.0.0");

    await page.getByTestId("package-check-0").click();
    await expect(page.getByTestId("package-check-verdict-0")).toContainText("Upgrade available: 1.0.0 → 1.1.0");
    await expect(page.getByTestId("package-upgrade-0")).toBeEnabled();

    await page.getByTestId("package-upgrade-0").click();
    await expect(page.getByTestId("update-result")).toContainText("✓");
    await expect(page.getByTestId("package-version-0")).toContainText("1.1.0");
  });

  test("a failed upgrade shows a friendly headline and keeps the raw npm output in details", async ({ page }) => {
    await openManage(page, "pkgold=1&fail=update");
    await page.getByTestId("manage-tab-packages").click();

    await page.getByTestId("package-check-0").click();
    await expect(page.getByTestId("package-check-verdict-0")).toContainText("Upgrade available");
    await page.getByTestId("package-upgrade-0").click();

    const result = page.getByTestId("update-result");
    await expect(result).toContainText("✗");
    // FR-014: the npm error wall must not be the headline…
    await expect(page.getByTestId("update-result-headline")).not.toContainText("npm error");
    // …and the raw output stays reachable in the collapsed details.
    await page.getByTestId("cli-details").locator("summary").click();
    await expect(page.getByTestId("cli-details")).toContainText("npm error 404");
    // A failed upgrade must not silently bump the listed version.
    await expect(page.getByTestId("package-version-0")).toContainText("1.0.0");
  });

  // -- pi self-update (spec 001 US3) -----------------------------------------

  test("pi update from diagnostics refreshes the version without a confirm", async ({ page }) => {
    // Default mock reports no pi-state events: no process running, no gate.
    await openDiagnostics(page);
    await page.getByTestId("pi-update").click();
    await expect(page.getByTestId("env-update-confirm")).toHaveCount(0);
    await expect(page.getByTestId("env-update-result")).toContainText("updated to 1.5.0-mock", {
      timeout: 15_000,
    });
    await expect(page.getByTestId("pi-version")).toHaveText("1.5.0-mock");
  });

  test("updating pi while a session is running asks first, and cancel does nothing", async ({ page }) => {
    await openManage(page, "pistate=1");
    // pi reports running ~300ms after load (mock pi-state events).
    await expect(page.getByTestId("status-dot")).toHaveClass(/running/, { timeout: 5_000 });
    await openDiagnostics(page);

    await page.getByTestId("pi-update").click();
    const confirm = page.getByTestId("env-update-confirm");
    await expect(confirm).toBeVisible();

    await page.getByTestId("env-update-confirm-no").click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByTestId("pi-version")).toHaveText("1.4.0-mock");

    await page.getByTestId("pi-update").click();
    await expect(confirm).toBeVisible();
    await page.getByTestId("env-update-confirm-yes").click();
    await expect(page.getByTestId("pi-version")).toHaveText("1.5.0-mock", { timeout: 15_000 });
  });

  test("a failed pi update shows the raw error", async ({ page }) => {
    await openManage(page, "fail=update");
    await openDiagnostics(page);
    await page.getByTestId("pi-update").click();
    await expect(page.getByTestId("env-update-result")).toContainText("EACCES", { timeout: 15_000 });
  });

  // -- Provider details (spec 001 US4) ----------------------------------------

  test("provider details expand with configured flags and no secret values", async ({ page }) => {
    await page.getByTestId("manage-tab-auth").click();
    const toggle = page.getByTestId("provider-toggle-mock-provider");
    await toggle.click();

    const detail = page.getByTestId("provider-detail-mock-provider");
    await expect(detail).toBeVisible();
    await expect(detail).toContainText("openai_completions");
    await expect(detail).toContainText("https://api.mock.dev/v1");
    // Sensitive keys show a flag, never a value (FR-011).
    await expect(detail.getByTestId("provider-config-apiKey")).toContainText("configured");
    await expect(detail.getByTestId("provider-config-Authorization")).toContainText("not configured");
    await expect(detail).not.toContainText(/sk-|Bearer /);

    // 013 US4: arrays (models) render as formatted multi-line JSON in a
    // scrollable block, not a compact one-liner; the wrap toggle flips it.
    const models = detail.getByTestId("provider-config-json-models");
    await expect(models).toBeVisible();
    expect((await models.innerText()).split("\n").length).toBeGreaterThan(3);
    const wrap = page.getByTestId("provider-wrap-toggle");
    await expect(wrap).toHaveAttribute("aria-pressed", "false");
    await wrap.click();
    await expect(models).toHaveClass(/provider-config-json-wrap/);
    await expect(wrap).toHaveAttribute("aria-pressed", "true");

    // 013 US3: the toggle row is a real aria-expanded chevron button.
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    await page.getByTestId("provider-open-file-mock-provider").click();
    await expect(page.getByTestId("models-open-note")).toContainText("models.json");
  });

  test("a corrupt models.json is explained with the parse position", async ({ page }) => {
    await openManage(page, "models=broken");
    await page.getByTestId("manage-tab-auth").click();

    const state = page.getByTestId("models-state");
    await expect(state).toHaveAttribute("data-state", "corrupt");
    await expect(state).toContainText("not valid JSON");
    await expect(state).toContainText("line 3, column 8");
    // The panel must not go blank over it: the provider list still renders.
    await expect(page.getByTestId("auth-provider-row")).toHaveCount(1);
  });

  test("a missing models.json says nothing is configured yet", async ({ page }) => {
    await openManage(page, "models=missing");
    await page.getByTestId("manage-tab-auth").click();

    const state = page.getByTestId("models-state");
    await expect(state).toHaveAttribute("data-state", "missing");
    await expect(state).toContainText("not found");
    await expect(state).toContainText("no custom providers configured yet");
  });
});

test.describe("project trust (MockBridge)", () => {
  test("untrusted project explains which resources are inert and can be trusted", async ({ page }) => {
    await openManage(page, "trusted=0");

    const banner = page.getByTestId("trust-banner");
    await expect(banner).toHaveAttribute("data-state", "untrusted");
    await expect(banner.getByTestId("trust-grant")).toBeVisible();
    for (const type of ["skills", "mcp", "settings", "extensions"]) {
      await expect(banner.locator(`[data-resource="${type}"]`)).toBeVisible();
    }

    await page.getByTestId("trust-grant").click();
    const confirm = page.getByTestId("trust-confirm");
    await expect(confirm).toBeVisible();
    await expect(confirm.locator("li")).toHaveCount(4);
    await page.getByTestId("trust-confirm-yes").click();

    await expect(page.getByTestId("trust-banner")).toHaveCount(0);
    await expect(page.getByTestId("trust-status")).toHaveAttribute("data-state", "trusted");
  });

  test("trusted project shows a status line, and revoke brings the banner back", async ({ page }) => {
    await openManage(page, "");

    await expect(page.getByTestId("trust-status")).toHaveAttribute("data-state", "trusted");
    await expect(page.getByTestId("trust-banner")).toHaveCount(0);

    await page.getByTestId("trust-revoke").click();
    await expect(page.getByTestId("trust-confirm")).toHaveAttribute("data-action", "revoke");
    await page.getByTestId("trust-confirm-yes").click();

    await expect(page.getByTestId("trust-banner")).toHaveAttribute("data-state", "untrusted");
    await expect(page.getByTestId("trust-status")).toHaveCount(0);
  });

  test("an unreadable trust.json is surfaced and never reads as trusted", async ({ page }) => {
    await openManage(page, "trust=broken");

    const banner = page.getByTestId("trust-banner");
    await expect(banner).toHaveAttribute("data-state", "error");
    await expect(banner.getByTestId("trust-retry")).toBeVisible();
    // No grant button: writing over a store we cannot parse would drop other
    // projects' trust entries.
    await expect(page.getByTestId("trust-grant")).toHaveCount(0);
    await expect(page.getByTestId("trust-retry")).toBeVisible();
  });

  test("project-level skills are marked inert while the project is untrusted", async ({ page }) => {
    await openManage(page, "trusted=0");
    await page.getByTestId("manage-tab-skills").click();

    const projectRow = page.locator('[data-testid="skill-row"][data-scope="project"]');
    await expect(projectRow).toHaveCount(1);
    await expect(projectRow).toHaveAttribute("data-active", "false");
    await expect(projectRow.getByTestId("skill-scope")).toHaveAttribute("data-inert", "true");
    await expect(projectRow.getByTestId("skill-inert-reason")).toBeVisible();

    const userRow = page.locator('[data-testid="skill-row"][data-scope="user"]');
    await expect(userRow).toHaveAttribute("data-active", "true", { timeout: 5_000 });
    await expect(userRow.getByTestId("skill-scope")).toContainText("user");
  });

});

// -- 018 US6: update all + remove confirmation --------------------------------

test.describe("packages panel 018", () => {
  test("update all calls the bulk RPC and every row version moves", async ({ page }) => {
    await openManage(page, "pkgs=2");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-row")).toHaveCount(2);
    await expect(page.getByTestId("package-version-0")).toContainText("1.0.0");

    await page.getByTestId("packages-update-all").click();
    await expect(page.getByTestId("update-result")).toContainText("✓");
    // pi-style per-package lines stay verbatim — in the collapsed details now.
    await page.getByTestId("cli-details").locator("summary").click();
    await expect(page.getByTestId("cli-details")).toContainText("updated npm:@example/pi-tools@1.0.0 -> npm:@example/pi-tools@1.1.0");
    await expect(page.getByTestId("cli-details")).toContainText("updated git:github.com/example/pi-git-pkg@0.3.0 -> git:github.com/example/pi-git-pkg@0.4.0");
    // the list refreshed: both rows show the bumped versions
    await expect(page.getByTestId("package-version-0")).toContainText("1.1.0");
    await expect(page.getByTestId("package-version-1")).toContainText("0.4.0");
  });

  test("update all is disabled with nothing installed", async ({ page }) => {
    await openManage(page, "pkgs=0");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("packages-empty")).toBeVisible();
    await expect(page.getByTestId("packages-update-all")).toBeDisabled();
  });

  test("remove asks for confirmation and only removes on confirm", async ({ page }) => {
    await openManage(page, "");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-row")).toHaveCount(1);

    await page.getByTestId("package-remove-0").click();
    await expect(page.getByTestId("confirm-dialog")).toBeVisible();
    await expect(page.getByTestId("confirm-message")).toContainText("@example/pi-tools");
    // cancel keeps the row
    await page.getByTestId("confirm-cancel").click();
    await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
    await expect(page.getByTestId("package-row")).toHaveCount(1);

    // confirm removes it (the mock's remove is a no-op ok, but the flow ran)
    await page.getByTestId("package-remove-0").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
    await expect(page.getByTestId("update-result")).toContainText("✓");
  });
});

// -- 033: structured list, broken rows, offline fast-fail, registry, market ----

test.describe("packages panel 033", () => {
  test("rows show version, scope and a broken entry with reinstall", async ({ page }) => {
    await openManage(page, "pkgbroken=1");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-row")).toHaveCount(2);
    await expect(page.getByTestId("package-version-0")).toContainText("1.0.0");
    await expect(page.getByTestId("package-row").first()).toContainText("global");
    await expect(page.getByTestId("package-broken-1")).toContainText("not installed / files missing");
    await expect(page.getByTestId("package-reinstall-1")).toBeVisible();
    await expect(page.getByTestId("package-check-1")).toHaveCount(0);

    await page.getByTestId("package-reinstall-1").click();
    await expect(page.getByTestId("update-result")).toContainText("✓");
  });

  test("a version check degrades gracefully when the registry is unreachable", async ({ page }) => {
    await openManage(page, "check=offline");
    await page.getByTestId("manage-tab-packages").click();
    await page.getByTestId("package-check-0").click();
    await expect(page.getByTestId("package-check-verdict-0")).toContainText("Latest unknown: network unreachable");
    await expect(page.getByTestId("package-upgrade-0")).toBeDisabled();
  });

  test("an authenticated private registry degrades the check with a reason", async ({ page }) => {
    await openManage(page, "check=auth");
    await page.getByTestId("manage-tab-packages").click();
    await page.getByTestId("package-check-0").click();
    await expect(page.getByTestId("package-check-verdict-0")).toContainText("registry requires authentication");
  });

  test("market: cards render with fields, pager and the installed state", async ({ page }) => {
    await openManage(page, "");
    await page.getByTestId("manage-tab-packages").click();
    await page.getByTestId("packages-tab-market").click();

    await expect(page.getByTestId("market-open-pidev")).toHaveAttribute("href", "https://pi.dev/packages");
    await expect(page.getByTestId("market-card").first()).toContainText("billion-context");
    await expect(page.getByTestId("market-card").first()).toContainText("v0.1.213");
    await expect(page.getByTestId("market-downloads").first()).toContainText("3,257,276");
    // 137 fixtures / 50 per page = 3 pages
    await expect(page.getByTestId("market-pageinfo")).toHaveText("1 / 3");
    // raw repository values are git schemes; the card must show a browsable https link
    await expect(page.locator('[data-testid="market-card"] a[href^="git"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="market-card"] a[href="https://github.com/ranxianglei/billion-context"]')).toHaveCount(1);

    // P21 type filter: server-side keyword refinement via the chips row.
    await page.getByTestId("market-type-extension").click();
    await expect(page.getByTestId("market-card").first()).toContainText("pi-web-access");
    const badges = await page.locator('[data-testid="market-card"] .pkg-badge').allInnerTexts();
    await expect(page.getByTestId("market-card")).toHaveCount(badges.length);
    for (const badge of badges) await expect(badge === "extension").toBe(true);
    await page.getByTestId("market-type-all").click();
    await expect(page.getByTestId("market-pageinfo")).toHaveText("1 / 3");

    await page.getByTestId("market-next").click();
    await expect(page.getByTestId("market-pageinfo")).toHaveText("2 / 3");
    await expect(page.getByTestId("market-card").first()).toContainText("pi-sample-051");

    // The pre-installed mock package disables its market card (no such card in
    // the fixture, so install openwiki and watch the badge appear instead).
    await page.getByTestId("market-search").fill("openwiki");
    await page.getByTestId("market-search-btn").click();
    await expect(page.getByTestId("market-card")).toHaveCount(1);
    await page.getByTestId("market-install-openwiki").click();
    await expect(page.getByTestId("confirm-dialog")).toBeVisible();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("market-installed")).toContainText("Installed");
    await expect(page.getByTestId("market-install-openwiki")).toHaveCount(0);
  });

  test("market fails fast and friendly when offline", async ({ page }) => {
    await openManage(page, "market=offline");
    await page.getByTestId("manage-tab-packages").click();
    await page.getByTestId("packages-tab-market").click();

    await expect(page.getByTestId("market-error")).toContainText("Network unreachable");
    await expect(page.getByTestId("market-card")).toHaveCount(0);
  });

  test("market explains a registry without a search endpoint", async ({ page }) => {
    await openManage(page, "market=unavailable");
    await page.getByTestId("manage-tab-packages").click();
    await page.getByTestId("packages-tab-market").click();

    await expect(page.getByTestId("market-error")).toContainText("does not support search");
  });

  test("market explains an authenticated registry", async ({ page }) => {
    await openManage(page, "market=auth");
    await page.getByTestId("manage-tab-packages").click();
    await page.getByTestId("packages-tab-market").click();

    await expect(page.getByTestId("market-error")).toContainText("authentication");
  });

  test("market shows the fuzzy-match hint on degraded registries and the empty state", async ({ page }) => {
    await openManage(page, "market=degraded");
    await page.getByTestId("manage-tab-packages").click();
    await page.getByTestId("packages-tab-market").click();
    await expect(page.getByTestId("market-degraded")).toBeVisible();

    await openManage(page, "market=empty");
    await page.getByTestId("manage-tab-packages").click();
    await page.getByTestId("packages-tab-market").click();
    await expect(page.getByTestId("market-empty")).toBeVisible();
  });

  test("the registry choice persists across a reload", async ({ page }) => {
    await openManage(page, "");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-registry-follow")).toBeChecked();

    await page.getByTestId("package-registry-china").click();
    await expect(page.getByTestId("package-registry-china")).toBeChecked();

    await page.reload();
    await expect(page.getByTestId("empty-state")).toBeVisible();
    await page.getByTestId("tab-manage").click();
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-registry-china")).toBeChecked();
  });

  test("the row in flight shows its own progress while other rows just wait", async ({ page }) => {
    await openManage(page, "pkgs=2&pkgspeed=slow");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-row")).toHaveCount(2);

    await page.getByTestId("package-remove-1").click();
    await page.getByTestId("confirm-ok").click();

    // FR-020: the row being removed is highlighted and carries its own bar…
    const activeRow = page.getByTestId("package-row").nth(1);
    await expect(activeRow).toHaveClass(/pkg-row-active/);
    await expect(page.getByTestId("package-progress-1")).toContainText("Removing");
    // …while the other row stays clickable: clicking would just enqueue (035).
    await expect(page.getByTestId("package-remove-0")).toBeEnabled();
    await expect(page.getByTestId("package-progress-0")).toHaveCount(0);

    await expect(page.getByTestId("package-progress-1")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId("update-result")).toContainText("✓");
  });

  test("toolbar install and update-all show the toolbar-level progress", async ({ page }) => {
    await openManage(page, "pkgspeed=slow");
    await page.getByTestId("manage-tab-packages").click();

    await page.locator(".packages-input").fill("npm:@example/pi-extra");
    await page.getByTestId("package-install").click();
    await expect(page.getByTestId("package-progress-toolbar")).toContainText("Installing");
    await expect(page.getByTestId("package-progress-toolbar")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId("update-result")).toContainText("✓");

    await page.getByTestId("packages-update-all").click();
    await expect(page.getByTestId("packages-progress-all")).toContainText("Updating all");
    await expect(page.getByTestId("packages-progress-all")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId("update-result")).toContainText("✓");
  });

  test("an invalid custom registry is refused with an inline reason", async ({ page }) => {
    await openManage(page, "");
    await page.getByTestId("manage-tab-packages").click();
    await page.getByTestId("package-registry-custom-input").fill("not a registry");
    await page.getByTestId("package-registry-custom").click();
    await expect(page.getByTestId("package-registry-invalid")).toBeVisible();
    // follow mode untouched
    await expect(page.getByTestId("package-registry-follow")).toBeChecked();
  });
});

// -- 037: loading vs empty vs error must not cross over -----------------------

test.describe("packages panel 037", () => {
  test("first load shows the loading state, never the fake empty copy", async ({ page }) => {
    // `?pkgload` holds every packagesList answer back (037 mock knob).
    await openManage(page, "pkgload=900");
    await page.getByTestId("manage-tab-packages").click();

    // While the first list is in flight: loading, and definitively not
    // "No packages installed."
    await expect(page.getByTestId("packages-loading")).toBeVisible();
    await expect(page.getByTestId("packages-empty")).toHaveCount(0);

    // The real answer lands and takes over.
    await expect(page.getByTestId("packages-loading")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId("package-row")).toHaveCount(1);
    await expect(page.getByTestId("packages-empty")).toHaveCount(0);
  });

  test("explicit refresh returns to the loading state, then the list", async ({ page }) => {
    await openManage(page, "pkgload=900");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-row")).toHaveCount(1);

    await page.getByTestId("packages-refresh").click();
    await expect(page.getByTestId("packages-loading")).toBeVisible();
    await expect(page.getByTestId("packages-empty")).toHaveCount(0);
    await expect(page.getByTestId("package-row")).toHaveCount(1, { timeout: 10_000 });
  });

  test("a genuinely empty list still shows the empty copy after load", async ({ page }) => {
    await openManage(page, "pkgs=0&pkgload=900");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("packages-loading")).toBeVisible();
    // Empty result — not loading, not an error.
    await expect(page.getByTestId("packages-empty")).toBeVisible();
    await expect(page.getByTestId("packages-loading")).toHaveCount(0);
    await expect(page.getByTestId("packages-error")).toHaveCount(0);
  });
});

// -- 034: skills management ---------------------------------------------------

test.describe("skills panel 034", () => {
  test("groups by source and flags duplicates, manual-only and disabled rows", async ({ page }) => {
    await openManage(page, "skills=rich");
    await page.getByTestId("manage-tab-skills").click();

    await expect(page.getByTestId("skill-source-user-pi")).toBeVisible();
    await expect(page.getByTestId("skill-source-user-agents")).toBeVisible();
    await expect(page.getByTestId("skill-source-package")).toBeVisible();

    // The hard switch: an excluded row shows the disabled badge and dims.
    const betaRow = page.locator('[data-testid="skill-row"]').filter({ hasText: "beta-skill" });
    await expect(betaRow).toHaveClass(/skill-row-off/);
    await expect(page.getByTestId("skill-disabled-1")).toContainText("Disabled");

    // The soft switch state shows as a badge, not a state change.
    await expect(page.getByTestId("skill-manual-2")).toContainText("Manual only");

    // Duplicate names are flagged beyond the first discovery.
    await expect(page.getByTestId("skill-dup-3")).toContainText("Duplicate");
  });

  test("names pi's real skill dirs and says where pi loads them from", async ({ page }) => {
    await openManage(page, "skills=rich");
    await page.getByTestId("manage-tab-skills").click();

    // The user-level pi group must name the agent dir pi actually reads.
    const userPi = page.getByTestId("skill-source-user-pi");
    await expect(userPi).toContainText("~/.pi/agent/skills");
    await expect(userPi).not.toContainText("~/.pi/skills");

    // …and the panel states the four dirs pi loads from, plus the trap.
    const hint = page.getByTestId("skills-dir-hint");
    await expect(hint).toBeVisible();
    await expect(hint).toContainText("~/.pi/agent/skills");
    await expect(hint).toContainText("~/.agents/skills");
    await expect(hint).toContainText(".pi/skills");
    await expect(hint).toContainText(".agents/skills");
  });

  test("the hard switch disables a skill and offers the reload bar", async ({ page }) => {
    await openManage(page, "");
    await page.getByTestId("manage-tab-skills").click();
    await expect(page.getByTestId("skills-reload-bar")).toHaveCount(0);

    await page.getByTestId("skill-enable-0").click();
    await expect(page.getByTestId("skill-disabled-0")).toContainText("Disabled");
    await expect(page.getByTestId("skills-reload-bar")).toContainText("reload");

    await page.getByTestId("skills-reload-btn").click();
    await expect(page.getByTestId("skills-reload-bar")).toHaveCount(0);
  });

  test("the soft switch toggles manual-only without touching the hard state", async ({ page }) => {
    await openManage(page, "");
    await page.getByTestId("manage-tab-skills").click();

    await page.getByTestId("skill-soft-0").click();
    await expect(page.getByTestId("skill-manual-0")).toContainText("Manual only");
    await expect(page.getByTestId("skill-disabled-0")).toHaveCount(0);
  });

  test("external sources wire Claude-style dirs with presets and custom input", async ({ page }) => {
    await openManage(page, "");
    await page.getByTestId("manage-tab-skills").click();

    await expect(page.getByTestId("skill-external-claude")).toContainText(".claude");
    // T1509-followup: the preset label renders the ~-shortened form.
    await expect(page.getByTestId("skill-external-claude")).toContainText("~/.claude/skills");
    await expect(page.getByTestId("skill-external-claude").locator(".mono")).not.toContainText("/tmp/mock-home");
    await page.getByTestId("skill-external-claude").click();

    // The mock mirrors what the reload discovers in the wired dir.
    await expect(page.getByTestId("skill-source-external")).toBeVisible();
    await expect(page.getByTestId("skill-row").filter({ hasText: "claude-skill" })).toHaveCount(1);

    await page.getByTestId("skill-external-input").fill("/tmp/mock-home/.codex/skills");
    await page.getByTestId("skill-external-add").click();
    await expect(page.getByTestId("skill-external-codex")).toContainText("Disable");
  });
});

// -- 034 T1507: skills layout rework --------------------------------------------

test.describe("skills layout rework", () => {
  test("groups collapse, remember the state and show short/long paths responsively", async ({ page }) => {
    await openManage(page, "skills=rich");
    await page.getByTestId("manage-tab-skills").click();

    // Collapse the user-agents group: its rows disappear…
    const agentsHeader = page.getByTestId("skill-source-user-agents");
    await agentsHeader.click();
    await expect(page.getByTestId("skill-row").filter({ hasText: "beta-skill" })).toHaveCount(0);
    // …and the choice survives a reload.
    await page.reload();
    await expect(page.getByTestId("empty-state")).toBeVisible();
    await page.getByTestId("tab-manage").click();
    await page.getByTestId("manage-tab-skills").click();
    await expect(page.getByTestId("skill-row").filter({ hasText: "beta-skill" })).toHaveCount(0);

    // Wide viewport shows the full path; the short ~ form exists in the DOM.
    const pdfRow = page.getByTestId("skill-row").filter({ hasText: "pdf-tools" }).first();
    await expect(pdfRow.locator(".skill-path-full")).toBeVisible();
    await expect(pdfRow.locator(".skill-path-short")).toBeHidden();

    // Narrow panel: the shortened ~ form takes over.
    await page.setViewportSize({ width: 480, height: 800 });
    await expect(pdfRow.locator(".skill-path-short")).toBeVisible();
    await expect(pdfRow.locator(".skill-path-full")).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 720 });

    // Expand again for the next tests.
    await agentsHeader.click();
    await expect(page.getByTestId("skill-row").filter({ hasText: "beta-skill" })).toHaveCount(1);
  });

  test("the edit button opens SKILL.md in the IDE editor", async ({ page }) => {
    await openManage(page, "");
    await page.getByTestId("manage-tab-skills").click();
    await page.getByTestId("skill-edit-0").click();
    // The mock handles ide.openFile; no failure banner may appear.
    await expect(page.getByTestId("outcome-banner")).toHaveCount(0);
    await expect(page.getByTestId("skills-panel")).toBeVisible();
  });
});

// -- 035: serial management queue ------------------------------------------------

test.describe("management queue 035", () => {
  test("two ops enqueue and run in FIFO order with visible queue states", async ({ page }) => {
    await openManage(page, "pkgs=2&pkgspeed=slow");
    await page.getByTestId("manage-tab-packages").click();
    await expect(page.getByTestId("package-row")).toHaveCount(2);

    // Two quick clicks: the second op must enqueue, not be blocked.
    await page.getByTestId("package-remove-1").click();
    await page.getByTestId("confirm-ok").click();
    await page.getByTestId("package-remove-0").click();
    await page.getByTestId("confirm-ok").click();

    // The first op runs (active), the second waits with its queue position.
    await expect(page.getByTestId("package-progress-1")).toBeVisible();
    await expect(page.getByTestId("package-queued-0")).toContainText("Queued");

    // FIFO drain: both finish, no leftover queue badges.
    await expect(page.getByTestId("package-progress-1")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("package-queued-0")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("update-result")).toContainText("✓");
  });

  test("skills ops share the same queue across panels (US3)", async ({ page }) => {
    await openManage(page, "pkgspeed=slow&skills=rich");
    await page.getByTestId("manage-tab-skills").click();

    await page.getByTestId("skill-enable-0").click();
    await expect(page.getByTestId("skills-reload-bar")).toBeVisible();
    // Q4-a: the bar clears only after an explicit reload click.
    await page.getByTestId("skills-reload-btn").click();
    await expect(page.getByTestId("skills-reload-bar")).toHaveCount(0, { timeout: 15_000 });
  });
});
