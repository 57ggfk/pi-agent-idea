import { expect, test, type Page } from "@playwright/test";

/**
 * Issue #41 phase 1 — Maven / Gradle rows in the diagnostics environment card.
 *
 * `?buildenv=1` renders a full Maven + Gradle fixture; `?buildenv=missing`
 * renders the degraded Maven-only shape; the default mock has no build rows.
 */

async function openDiagnostics(page: Page, query = "") {
  await page.goto(query ? `/?${query}` : "/");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await page.getByTestId("tab-manage").click();
  await page.getByTestId("manage-tab-diagnostics").click();
  await expect(page.getByTestId("manage-env")).toBeVisible();
}

test("the card shows Maven and Gradle facts when build projects are detected (041 US1/US2)", async ({ page }) => {
  await openDiagnostics(page, "buildenv=1");

  await expect(page.getByTestId("env-maven-version")).toHaveText("3.9.9");
  await expect(page.getByTestId("env-maven-home-full")).toContainText("/tmp/mock-home/tools/apache-maven-3.9.9");
  await expect(page.getByTestId("env-maven-jdk")).toContainText("Oracle JDK 21 (21.0.1)");
  await expect(page.getByTestId("env-maven-jdk-home-full")).toContainText("/tmp/mock-home/tools/jdk-21");
  await expect(page.getByTestId("env-maven-local-repo-full")).toContainText("/tmp/mock-home/.m2/repository");
  await expect(page.getByTestId("env-maven-wrapper")).toContainText("mvnw (3.9.9)");
  await expect(page.getByTestId("env-maven-model")).toContainText("3 projects");
  await expect(page.getByTestId("env-maven-model")).toContainText("com.example:demo:1.0.0");

  await expect(page.getByTestId("env-gradle-version")).toHaveText("8.14.4");
  await expect(page.getByTestId("env-gradle-home-full")).toContainText("/tmp/mock-home/tools/gradle-8.14.4");
  await expect(page.getByTestId("env-gradle-user-home-full")).toContainText("/tmp/mock-home/.gradle");
  await expect(page.getByTestId("env-gradle-wrapper")).toContainText("gradlew (8.14.4)");
  await expect(page.getByTestId("env-gradle-model")).toContainText("2 projects");
});

test("missing plugin facts degrade visibly, never blank (041 US3)", async ({ page }) => {
  await openDiagnostics(page, "buildenv=missing");

  await expect(page.getByTestId("env-maven-version")).toHaveText("unknown");
  await expect(page.getByTestId("env-maven-home")).toHaveText("not found");
  await expect(page.getByTestId("env-maven-wrapper")).toHaveText("no wrapper");
  await expect(page.getByTestId("env-maven-jdk")).toHaveText("not resolved");
  await expect(page.getByTestId("env-maven-local-repo")).toHaveText("unknown");
  await expect(page.getByTestId("env-maven-note")).toContainText("plugin unavailable");
  await expect(page.getByTestId("env-gradle")).toHaveCount(0);
});

test("no build rows appear for projects without Maven or Gradle (041 US5)", async ({ page }) => {
  await openDiagnostics(page);
  await expect(page.getByTestId("env-maven")).toHaveCount(0);
  await expect(page.getByTestId("env-gradle")).toHaveCount(0);
  await expect(page.getByTestId("manage-env").locator(".diag-env-row")).toHaveCount(7);
});

test("build rows shorten home-prefixed paths on narrow panels (041 FR-007)", async ({ page }) => {
  await openDiagnostics(page, "buildenv=1");
  const full = page.getByTestId("env-maven-home-full");
  const short = page.getByTestId("env-maven-home-short");
  await expect(full).toBeVisible();
  await expect(short).toBeHidden();

  await page.setViewportSize({ width: 500, height: 800 });
  await expect(short).toBeVisible();
  await expect(short).toHaveText("~/tools/apache-maven-3.9.9");
  await expect(full).toBeHidden();
});

test("the card survives a 360px panel without overflowing (041 FR-007)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openDiagnostics(page, "buildenv=1");

  const r = await page.evaluate(() => {
    const de = document.documentElement;
    const card = document.querySelector('[data-testid="manage-env"]')!.getBoundingClientRect();
    const rows = Array.from(document.querySelectorAll(".diag-env-row")).map((el) => {
      const b = el.getBoundingClientRect();
      return { left: b.left, right: b.right, height: b.height };
    });
    return {
      overflow: de.scrollWidth - de.clientWidth,
      cardLeft: card.left,
      cardRight: card.right,
      rows,
    };
  });

  expect(r.overflow, "the document overflows horizontally").toBeLessThanOrEqual(0);
  for (const row of r.rows) {
    expect(row.left).toBeGreaterThanOrEqual(r.cardLeft - 0.5);
    expect(row.right).toBeLessThanOrEqual(r.cardRight + 0.5);
    expect(row.height).toBeGreaterThan(8);
  }
});

test("the card shows Python interpreter, uv environment and tools (041 phase 2)", async ({ page }) => {
  await openDiagnostics(page, "buildenv=python");

  await expect(page.getByTestId("env-python-version")).toHaveText("3.12.3");
  await expect(page.getByTestId("env-python-wrapper")).toContainText("uv");
  await expect(page.getByTestId("env-python-home-full")).toContainText("/tmp/mock-home/proj/.venv/bin/python");
  await expect(page.getByTestId("env-python-env-path-full")).toContainText("/tmp/mock-home/proj/.venv");
  await expect(page.getByTestId("env-python-manager")).toContainText("uv 0.11.3");
  await expect(page.getByTestId("env-python-tools")).toContainText("pip 24.0");
  await expect(page.getByTestId("env-python-tools")).toContainText("uv 0.11.3");
  await expect(page.getByTestId("env-python-model")).toContainText("detected");
});

test("missing Python plugin facts degrade visibly, never blank (041 phase 2)", async ({ page }) => {
  await openDiagnostics(page, "buildenv=python-missing");

  await expect(page.getByTestId("env-python-version")).toHaveText("unknown");
  await expect(page.getByTestId("env-python-wrapper")).toHaveText("no virtual environment");
  await expect(page.getByTestId("env-python-home")).toHaveText("not found");
  await expect(page.getByTestId("env-python-env-path")).toHaveText("unknown");
  await expect(page.getByTestId("env-python-manager")).toHaveText("not resolved");
  await expect(page.getByTestId("env-python-tools")).toHaveText("unknown");
  await expect(page.getByTestId("env-python-model")).toHaveText("not imported in the IDE");
  await expect(page.getByTestId("env-python-note")).toContainText("plugin unavailable");
});

test("the Python row survives a 360px panel without overflowing (041 phase 2)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openDiagnostics(page, "buildenv=python");

  const r = await page.evaluate(() => {
    const de = document.documentElement;
    const card = document.querySelector('[data-testid="manage-env"]')!.getBoundingClientRect();
    const row = document.querySelector('[data-testid="env-python"]')!.getBoundingClientRect();
    return {
      overflow: de.scrollWidth - de.clientWidth,
      cardLeft: card.left,
      cardRight: card.right,
      rowLeft: row.left,
      rowRight: row.right,
      rowHeight: row.height,
    };
  });

  expect(r.overflow, "the document overflows horizontally").toBeLessThanOrEqual(0);
  expect(r.rowLeft).toBeGreaterThanOrEqual(r.cardLeft - 0.5);
  expect(r.rowRight).toBeLessThanOrEqual(r.cardRight + 0.5);
  expect(r.rowHeight).toBeGreaterThan(8);
});

test("the card shows WebStorm package manager, TypeScript and build tools (041 phase 3)", async ({ page }) => {
  await openDiagnostics(page, "buildenv=webstorm");

  await expect(page.getByTestId("env-webstorm-version")).toHaveText("10.4.0");
  await expect(page.getByTestId("env-webstorm-wrapper")).toContainText("pnpm");
  await expect(page.getByTestId("env-webstorm-home-full")).toContainText("/tmp/mock-home/proj/node_modules/.bin/pnpm");
  await expect(page.getByTestId("env-webstorm-typescript")).toContainText("typescript 5.7.3");
  await expect(page.getByTestId("env-webstorm-build-tools")).toContainText("vite 6.0.5");
  await expect(page.getByTestId("env-webstorm-build-tools")).toContainText("next 15.1.2");
  await expect(page.getByTestId("env-webstorm-configs")).toContainText("tsconfig.json");
  await expect(page.getByTestId("env-webstorm-model")).toContainText("detected");
});

test("missing WebStorm plugin facts degrade visibly, never blank (041 phase 3)", async ({ page }) => {
  await openDiagnostics(page, "buildenv=webstorm-missing");

  await expect(page.getByTestId("env-webstorm-version")).toHaveText("unknown");
  await expect(page.getByTestId("env-webstorm-wrapper")).toContainText("npm");
  await expect(page.getByTestId("env-webstorm-home")).toHaveText("not found");
  await expect(page.getByTestId("env-webstorm-typescript")).toHaveText("not resolved");
  await expect(page.getByTestId("env-webstorm-build-tools")).toHaveText("unknown");
  await expect(page.getByTestId("env-webstorm-configs")).toHaveText("none");
  await expect(page.getByTestId("env-webstorm-model")).toHaveText("not imported in the IDE");
  await expect(page.getByTestId("env-webstorm-note")).toContainText("plugin unavailable");
});

test("the WebStorm row survives a 360px panel without overflowing (041 phase 3)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openDiagnostics(page, "buildenv=webstorm");

  const r = await page.evaluate(() => {
    const de = document.documentElement;
    const card = document.querySelector('[data-testid="manage-env"]')!.getBoundingClientRect();
    const row = document.querySelector('[data-testid="env-webstorm"]')!.getBoundingClientRect();
    return {
      overflow: de.scrollWidth - de.clientWidth,
      cardLeft: card.left,
      cardRight: card.right,
      rowLeft: row.left,
      rowRight: row.right,
      rowHeight: row.height,
    };
  });

  expect(r.overflow, "the document overflows horizontally").toBeLessThanOrEqual(0);
  expect(r.rowLeft).toBeGreaterThanOrEqual(r.cardLeft - 0.5);
  expect(r.rowRight).toBeLessThanOrEqual(r.cardRight + 0.5);
  expect(r.rowHeight).toBeGreaterThan(8);
});
