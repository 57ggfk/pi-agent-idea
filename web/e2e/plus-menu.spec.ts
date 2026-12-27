import { expect, test, type Page } from "@playwright/test";
import { attachFiles, setClipboardFiles } from "./helpers/attach";

/**
 * The composer "+" menu — the two-layer version (spec 20261205-205819).
 *
 * The top level is four entries: add a file or image, reference a project
 * file, and the two submenu triggers. Each submenu is its own popover with
 * a search field (space-separated AND keywords over name and path) and a
 * hover card carrying the full name, path (project-relative / ~ / full) and
 * basic info.
 *
 * The geometry assertions are the strict ones: every popover is measured
 * against the tool window (`.app`), never the viewport.
 */

declare global {
  interface Window {
    /** Registered by the MockBridge constructor for e2e ide-event injection. */
    __piMockIde?: (data: unknown) => void;
  }
}

const MENU = "plus-menu";
const BTN = "plus-menu-btn";
const SUBMENU = "plus-submenu";

/** 1x1 transparent PNG. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function openMenu(page: Page) {
  await page.getByTestId(BTN).click();
  await expect(page.getByTestId(MENU)).toBeVisible();
}

/** Opens the skill submenu from the open top-level menu. */
async function openSkillSubmenu(page: Page) {
  await openMenu(page);
  await page.locator('[data-submenu="skill-submenu"]').click();
  await expect(page.getByTestId(SUBMENU)).toBeVisible();
}

/** Opens the command submenu from the open top-level menu. */
async function openCommandSubmenu(page: Page) {
  await openMenu(page);
  await page.locator('[data-submenu="command-submenu"]').click();
  await expect(page.getByTestId(SUBMENU)).toBeVisible();
}

/** The rects the geometry rules are about. */
async function rects(page: Page) {
  return page.evaluate(() => {
    const app = document.querySelector(".app")!.getBoundingClientRect();
    const menu = document.querySelector('[data-testid="plus-menu"]')!.getBoundingClientRect();
    const input = document.querySelector('[data-testid="composer-input"]')!.getBoundingClientRect();
    const submenu = document.querySelector('[data-testid="plus-submenu"]')?.getBoundingClientRect();
    const card = document.querySelector('[data-testid="hover-info-card"]')?.getBoundingClientRect();
    return {
      app: { l: app.left, t: app.top, r: app.right, b: app.bottom },
      menu: { l: menu.left, t: menu.top, r: menu.right, b: menu.bottom },
      input: { t: input.top, b: input.bottom },
      submenu: submenu ? { l: submenu.left, t: submenu.top, r: submenu.right, b: submenu.bottom } : null,
      card: card ? { l: card.left, t: card.top, r: card.right, b: card.bottom } : null,
    };
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("composer-input")).toBeVisible();
});

test("the button is a plus button, and it says what it opens", async ({ page }) => {
  const btn = page.getByTestId(BTN);
  await expect(btn).toBeVisible();
  await expect(btn).toHaveAttribute("aria-expanded", "false");
  await expect(btn).toHaveAttribute("aria-haspopup", "listbox");
  await btn.click();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
});

test("the top level is exactly the four entries in order", async ({ page }) => {
  await openMenu(page);
  const items = page.getByTestId("plus-menu-item");
  expect(await items.count()).toBe(4);
  const kinds = await items.evaluateAll((els) => els.map((el) => el.getAttribute("data-kind")));
  expect(kinds).toEqual(["attach", "file-ref", "skill-submenu", "command-submenu"]);
  // Every entry carries an accessible name.
  for (const entry of await items.evaluateAll((els) => els.map((el) => el.textContent ?? ""))) {
    expect(entry.length).toBeGreaterThan(0);
  }
});

test("the keyboard moves the highlight, Enter runs the entry, Escape closes", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  const highlighted = page.locator('[data-highlighted="true"]');
  await expect(highlighted).toHaveCount(1);
  await input.press("ArrowDown");
  const second = await highlighted.getAttribute("data-id");
  await input.press("ArrowUp");
  expect(await highlighted.getAttribute("data-id")).not.toBe(second);
  // The focus never leaves the input while the menu is open (FR-8).
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("composer-input");
  await input.press("Escape");
  await expect(page.getByTestId(MENU)).toHaveCount(0);
  expect(await input.inputValue()).toBe("");
});

test("Enter with the menu open runs the entry and does not send the message", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.type("hello");
  await openMenu(page);
  await input.press("Enter");
  await expect(page.getByTestId(MENU)).toHaveCount(0);
  await expect(page.getByTestId("message-item")).toHaveCount(0);
  expect(await input.inputValue()).toBe("hello");
});

test("typing closes the menu and the character lands in the input", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  await input.type("Z");
  await expect(page.getByTestId(MENU)).toHaveCount(0);
  expect(await input.inputValue()).toBe("Z");
});

test("referencing a project file opens the @ menu and yields the same token as typing", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  await page.getByTestId("plus-menu-item").filter({ hasText: "Reference project file" }).click();
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const fromMenu = await page.getByTestId("file-menu").locator(".file-item").first().textContent();
  await page.getByTestId("file-menu").locator(".file-item").first().click();
  const menuToken = await input.inputValue();
  expect(menuToken.endsWith("  ")).toBe(true);

  await page.reload();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await page.getByTestId("composer-input").click();
  await page.getByTestId("composer-input").type("@");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const typedName = await page.getByTestId("file-menu").locator(".file-item").first().textContent();
  expect(typedName).toBe(fromMenu);
  await page.getByTestId("file-menu").locator(".file-item").first().click();
  expect(await page.getByTestId("composer-input").inputValue()).toBe(menuToken);
});

test("a skill is listed in its submenu and inserted as the text pi parses", async ({ page }) => {
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  const skill = page.getByTestId("plus-submenu-item").filter({ hasText: "manual-skill" });
  await expect(skill).toHaveCount(1);
  await skill.click();
  // Exactly one trailing space, so pi parses an empty argument list.
  expect(await input.inputValue()).toBe("/skill:manual-skill ");
});

test("the keyboard walks the skill submenu: arrows, Enter, Escape", async ({ page }) => {
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  // The search field owns the caret.
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("plus-submenu-search");
  // The highlight starts at the first entry; one ArrowDown lands on the
  // second; Enter inserts it and closes the whole menu (one action, one
  // Enter — the same contract as the top level, FR-8).
  await page.keyboard.press("ArrowDown");
  const first = page.locator('[data-testid="plus-submenu-item"][data-highlighted="true"]');
  await expect(first).toHaveCount(1);
  await page.keyboard.press("Enter");
  expect(await input.inputValue()).toBe("/skill:manual-skill ");
  await expect(page.getByTestId(MENU)).toHaveCount(0);
});

test("Escape in the submenu closes the submenu, not the whole menu", async ({ page }) => {
  await openSkillSubmenu(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(SUBMENU)).toHaveCount(0);
  await expect(page.getByTestId(MENU)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(MENU)).toHaveCount(0);
});

test("the two submenus exclude each other", async ({ page }) => {
  await openSkillSubmenu(page);
  await page.locator('[data-submenu="command-submenu"]').click();
  await expect(page.getByTestId(SUBMENU)).toBeVisible();
  await expect(page.getByTestId(SUBMENU)).toHaveAttribute("data-kind", "command");
  await expect(page.locator('[data-kind="skill"]')).toHaveCount(0);
});

test("a command runs on the plugin surface, a pi command is inserted", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openCommandSubmenu(page);
  await page.getByTestId("plus-submenu-item").filter({ hasText: "fix-tests" }).click();
  expect(await input.inputValue()).toBe("/fix-tests ");
  await input.fill("");
  await openCommandSubmenu(page);
  await page.getByTestId("plus-submenu-item").filter({ hasText: "model" }).first().click();
  // A built-in runs locally: the picker opens and nothing is sent.
  await expect(page.getByTestId("model-popover")).toBeVisible();
  expect(await input.inputValue()).toBe("");
});

test("every command is listed in the submenu — no eight-row cap", async ({ page }) => {
  await page.goto("/?commands=12");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openCommandSubmenu(page);
  const commands = page.locator('[data-testid="plus-submenu-item"][data-kind="command"]');
  // 12 pi commands + the 7 built-ins; the 9th pi command is still there.
  expect(await commands.count()).toBeGreaterThanOrEqual(19);
  await expect(page.locator('[data-id="extra-command-12"]')).toHaveCount(1);
});

test("search: space-separated AND keywords over name and path", async ({ page }) => {
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  const search = page.getByTestId("plus-submenu-search");
  // "manual agents" hits manual-skill by name AND by path, alone.
  await search.fill("manual agents");
  await expect(page.getByTestId("plus-submenu-item").filter({ hasText: "manual-skill" })).toHaveCount(1);
  await expect(page.getByTestId("plus-submenu-item").filter({ hasText: "pdf-tools" })).toHaveCount(0);
  // A query whose keywords cannot all hit shows the no-match line,
  // which is a different answer than an empty list.
  await search.fill("zzz zzz");
  await expect(page.getByTestId("plus-submenu-no-match")).toBeVisible();
  // Clearing the query restores the whole list.
  await search.fill("");
  await expect(page.getByTestId("plus-submenu-item").filter({ hasText: "manual-skill" })).toHaveCount(1);
  await expect(page.getByTestId("plus-submenu-item").filter({ hasText: "pdf-tools" })).toHaveCount(1);
  // A path keyword finds the project skill — search reaches the path.
  await search.fill("conventions");
  await expect(page.getByTestId("plus-submenu-item").filter({ hasText: "project-conventions" })).toHaveCount(1);
});

test("search ignores the description — name and path only", async ({ page }) => {
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  // "extract" lives only in the pdf-tools description — it must not hit.
  await page.getByTestId("plus-submenu-search").fill("extract");
  await expect(page.getByTestId("plus-submenu-item")).toHaveCount(0);
  await expect(page.getByTestId("plus-submenu-no-match")).toBeVisible();
});

test("the hover card shows the full name, the path and the source", async ({ page }) => {
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  await page.waitForTimeout(500); // the card follows its 350ms delay
  // A user skill with a server-shortened path shows the ~ form (FR-5).
  await page.getByTestId("plus-submenu-item").filter({ hasText: "manual-skill" }).hover();
  const card = page.getByTestId("hover-info-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("manual-skill");
  await expect(card).toContainText("~/.agents/skills/manual-skill");
  await expect(card).toContainText("user-agents");
  // Moving to the project skill switches the card to the relative form.
  await page.getByTestId("plus-submenu-item").filter({ hasText: "project-conventions" }).hover();
  await expect(card).toContainText(".pi/skills/project-conventions");
  // A user skill without a shortened path shows the full path.
  await page.getByTestId("plus-submenu-item").filter({ hasText: "pdf-tools" }).hover();
  await expect(card).toContainText("/tmp/mock-home/.pi/agent/skills/pdf-tools");

  // A built-in command card keeps its description — the lookup used to
  // hand the card an entry with an empty description (the pi list has no
  // built-ins).
  await page.locator('[data-submenu="command-submenu"]').click();
  await page.getByTestId("plus-submenu-item").filter({ hasText: "model" }).first().hover();
  await expect(card).toContainText("Select a model (opens the model picker)");
});

test("the card follows the keyboard highlight, and leaves on Escape", async ({ page }) => {
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  // The highlight starts at the first entry; one ArrowDown lands on the second.
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(500);
  const card = page.getByTestId("hover-info-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("manual-skill");
  await page.keyboard.press("ArrowDown");
  await expect(card).toContainText("pkg-skill");
  // Escape hides the card (the submenu stays open).
  await input.press("Escape");
  await expect(card).toHaveCount(0);
});

test("a file that is not an image becomes a reference — from the picker and from the paste", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await attachFiles(page, [
    {
      name: "notes.txt",
      mimeType: "text/plain",
      image: false,
      path: "/tmp/mock-project/notes.txt",
    },
  ]);
  await expect(input).toHaveValue("@notes.txt  ");
  await expect(page.getByTestId("image-chips")).toHaveCount(0);
  await expect(page.getByTestId("plus-unsupported-type")).toHaveCount(0);

  await input.fill("");
  await expect(input).toHaveValue("");
  await setClipboardFiles(page, [
    { name: "pasted.txt", path: "/tmp/mock-project/docs/pasted.txt" },
  ]);
  await input.click();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["hello"], "pasted.txt", { type: "text/plain" }));
    document.querySelector('[data-testid="composer-input"]')!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
  await expect(input).toHaveValue("@docs/pasted.txt  ");
  await expect(page.getByTestId("plus-unsupported-type")).toHaveCount(0);
});

test("a pasted file whose location is unknown is told to the user", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["hello"], "pasted.txt", { type: "text/plain" }));
    document.querySelector('[data-testid="composer-input"]')!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
  const hint = page.getByTestId("plus-unsupported-type");
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("pasted.txt");
  await expect(hint).not.toContainText("text/plain");
  await expect(page.getByTestId("image-chips")).toHaveCount(0);
});

test("a supported file shows the image chip and no failure notice", async ({ page }) => {
  await page.getByTestId("composer-input").click();
  await attachFiles(page, [{ name: "tiny.png", mimeType: "image/png", data: PNG }]);
  await expect(page.getByTestId("image-chips")).toBeVisible();
  await expect(page.getByTestId("plus-unsupported-type")).toHaveCount(0);
});

test("the top-level menu does not swallow the tool window", async ({ page }) => {
  await page.getByTestId("composer-input").click();
  await openMenu(page);
  await page.waitForTimeout(300);
  const ratio = await page.evaluate(() => {
    const app = document.querySelector(".app")!.getBoundingClientRect();
    const menu = document.querySelector('[data-testid="plus-menu"]')!.getBoundingClientRect();
    return menu.height / app.height;
  });
  expect(ratio).toBeLessThanOrEqual(0.62);
});

test("keyboard arrows keep the highlight inside the visible area", async ({ page }) => {
  await page.goto("/?commands=40");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openCommandSubmenu(page);
  // Walk far past the visible rows — without scroll-follow the highlight
  // leaves the viewport and the arrows appear dead.
  for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowDown");
  const geo = await page.evaluate(() => {
    const menu = document.querySelector('[data-testid="plus-submenu"]')!.getBoundingClientRect();
    const row = document.querySelector('[data-highlighted="true"][data-testid="plus-submenu-item"]')!;
    const r = row.getBoundingClientRect();
    return { rowTop: r.top, rowBottom: r.bottom, menuTop: menu.top, menuBottom: menu.bottom, id: row.getAttribute("data-id") };
  });
  expect(geo.id).toBeTruthy();
  expect(geo.rowTop).toBeGreaterThanOrEqual(geo.menuTop - 2);
  expect(geo.rowBottom).toBeLessThanOrEqual(geo.menuBottom + 2);
});
test("a long submenu scrolls and keeps every entry reachable", async ({ page }) => {
  await page.goto("/?commands=40");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openCommandSubmenu(page);
  await page.waitForTimeout(400);
  const last = page.getByTestId("plus-submenu-item").last();
  await expect(last).toBeAttached();
  await page.evaluate(() => {
    // The popover itself scrolls — its content is the list.
    const menu = document.querySelector('[data-testid="plus-submenu"]')!;
    menu.scrollTop = menu.scrollHeight;
    menu.dispatchEvent(new Event("scroll"));
  });
  await page.waitForTimeout(300);
  const box = await page.getByTestId(SUBMENU).boundingBox();
  const lastBox = await last.boundingBox();
  expect(lastBox).not.toBeNull();
  // The last entry is inside the popover, not clipped away.
  expect(lastBox!.y).toBeGreaterThanOrEqual(box!.y - 2);
  expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(box!.y + box!.height + 2);
});

test("the top-level menu stays inside the tool window", async ({ page }) => {
  await page.getByTestId("composer-input").click();
  await openMenu(page);
  const g = await rects(page);
  expect(g.menu.l).toBeGreaterThanOrEqual(g.app.l);
  expect(g.menu.r).toBeLessThanOrEqual(g.app.r);
  expect(g.menu.t).toBeGreaterThanOrEqual(g.app.t);
  expect(g.menu.b).toBeLessThanOrEqual(g.app.b);
  // And it must not lie on top of the input.
  expect(g.menu.b).toBeLessThanOrEqual(g.input.t + 1);
});

test("the submenu and its hover card stay inside the tool window", async ({ page }) => {
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  await page.waitForTimeout(300);
  let g = await rects(page);
  expect(g.submenu).not.toBeNull();
  expect(g.submenu!.l).toBeGreaterThanOrEqual(g.app.l);
  expect(g.submenu!.r).toBeLessThanOrEqual(g.app.r);
  expect(g.submenu!.t).toBeGreaterThanOrEqual(g.app.t);
  expect(g.submenu!.b).toBeLessThanOrEqual(g.app.b);
  // The card follows the pointer into the same window.
  await page.getByTestId("plus-submenu-item").first().hover();
  await page.waitForTimeout(500);
  g = await rects(page);
  expect(g.card).not.toBeNull();
  expect(g.card!.l).toBeGreaterThanOrEqual(g.app.l);
  expect(g.card!.r).toBeLessThanOrEqual(g.app.r);
  expect(g.card!.t).toBeGreaterThanOrEqual(g.app.t);
  expect(g.card!.b).toBeLessThanOrEqual(g.app.b);
});

test("a narrow window clamps the submenu instead of overflowing", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  await page.waitForTimeout(300);
  const g = await rects(page);
  expect(g.submenu).not.toBeNull();
  expect(g.submenu!.l).toBeGreaterThanOrEqual(g.app.l);
  expect(g.submenu!.r).toBeLessThanOrEqual(g.app.r);
  expect(g.submenu!.t).toBeGreaterThanOrEqual(g.app.t);
  expect(g.submenu!.b).toBeLessThanOrEqual(g.app.b);
});

test("only one menu is ever open", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();

  // The @ menu is open; the plus button replaces it.
  await input.type("@");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId(BTN).click();
  await expect(page.getByTestId("file-menu")).toHaveCount(0);
  await expect(page.getByTestId(MENU)).toBeVisible();

  // A draft that nominates two menus shows one of them (the @ menu wins).
  await input.fill("");
  await input.type("/@foo");
  await page.waitForTimeout(200);
  await expect(page.getByTestId("file-menu")).toHaveCount(1);
  await expect(page.getByTestId("slash-menu")).toHaveCount(0);
});

test("the other overlays and the plus menu exclude each other", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await page.getByTestId("options-btn").click();
  await expect(page.getByTestId("options-menu")).toBeVisible();
  await page.getByTestId(BTN).click();
  await expect(page.getByTestId("options-menu")).toHaveCount(0);
  await expect(page.getByTestId(MENU)).toBeVisible();
  // And the other way round.
  await page.getByTestId("options-btn").click();
  await expect(page.getByTestId("options-menu")).toBeVisible();
  await expect(page.getByTestId(MENU)).toHaveCount(0);
});

test("the file reference entry continues the query the user already typed", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.type("@sto");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const before = await page.getByTestId("file-menu").locator(".file-item").count();
  await page.getByTestId("plus-menu-btn").click();
  await expect(page.getByTestId(MENU)).toBeVisible();
  await page.getByTestId("plus-menu-item").filter({ hasText: "Reference project file" }).click();
  await expect(page.getByTestId("file-menu")).toBeVisible();
  expect(await input.inputValue()).toBe("@sto");
  expect(await page.getByTestId("file-menu").locator(".file-item").count()).toBe(before);
});

test("the file reference entry opens the @ menu even after Escape dismissed it", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.type("@");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await input.press("Escape");
  await expect(page.getByTestId("file-menu")).toHaveCount(0);
  await page.getByTestId("plus-menu-btn").click();
  await expect(page.getByTestId(MENU)).toBeVisible();
  await page.getByTestId("plus-menu-item").filter({ hasText: "Reference project file" }).click();
  await expect(page.getByTestId("file-menu")).toBeVisible();
});

test("a pasted project file stays a reference, not a failed attachment", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["x"], "notes.txt", { type: "text/plain" }));
    dt.setData("text/uri-list", "file:///tmp/project/notes.txt");
    document.querySelector('[data-testid="composer-input"]')!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
  await expect(input).toHaveValue(/@/, { timeout: 10_000 });
  await expect(page.getByTestId("plus-unsupported-type")).toHaveCount(0);
});

test("a click outside closes the menu and its submenu", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  await page.getByTestId("empty-state").click({ force: true });
  await expect(page.getByTestId(SUBMENU)).toHaveCount(0);
  await expect(page.getByTestId(MENU)).toHaveCount(0);
});

test("the textarea points at the highlighted entry (aria-activedescendant)", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  const active = await input.getAttribute("aria-activedescendant");
  expect(active).toBeTruthy();
  const row = page.locator("#" + active);
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute("role", "option");
  await expect(row).toHaveAttribute("data-highlighted", "true");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("composer-input");
});

test("the textarea points at the highlighted submenu entry too", async ({ page }) => {
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openSkillSubmenu(page);
  await page.keyboard.press("ArrowDown");
  const active = await input.getAttribute("aria-activedescendant");
  expect(active).toBeTruthy();
  const row = page.locator("#" + active);
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute("data-testid", "plus-submenu-item");
});

test("the model and thinking pickers exclude the plus menu", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  await page.getByTestId("model-chip").click();
  await expect(page.getByTestId("model-popover")).toBeVisible();
  await expect(page.getByTestId(MENU)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("model-popover")).toHaveCount(0);
  await openMenu(page);
  await page.getByTestId("thinking-select").click();
  await expect(page.getByTestId("thinking-menu")).toBeVisible();
  await expect(page.getByTestId(MENU)).toHaveCount(0);
});

test("the menu closes when the composer gets a new draft", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await input.type("hello");
  await openMenu(page);
  await expect(page.getByTestId(MENU)).toBeVisible();
  await page.evaluate(() => window.__piMockIde?.({ kind: "prompt", text: "explain this" }));
  await expect(page.getByTestId(MENU)).toHaveCount(0);
  await expect(input).toHaveValue("explain this  ");
});

test("a good pick clears the complaint of the previous one", async ({ page }) => {
  await page.getByTestId("composer-input").click();
  await attachFiles(page, [{ name: "huge.png", mimeType: "image/png", image: true }]);
  const hint = page.getByTestId("plus-image-too-large");
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("huge.png");
  await attachFiles(page, [{ name: "tiny.png", mimeType: "image/png", data: PNG }]);
  await expect(page.getByTestId("image-chips")).toBeVisible();
  await expect(hint).toHaveCount(0);
});

test("the arrow key opens a submenu and moves the focus into it", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  // The top level walks attach → file-ref → skill. Two downs put the
  // highlight on the skill trigger.
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await expect(page.locator('[data-highlighted="true"]')).toHaveAttribute("data-id", "skills");
  await input.press("ArrowRight");
  await expect(page.getByTestId(SUBMENU)).toBeVisible();
  // The focus is in the submenu's first operable element — the search field.
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("plus-submenu-search");
  // And the first entry of the list is highlighted.
  const firstId = (await page.locator('[data-testid="plus-submenu-item"]').first().getAttribute("data-id"))!;
  await expect(
    page.locator('[data-testid="plus-submenu-item"][data-highlighted="true"]'),
  ).toHaveAttribute("data-id", firstId);
});

test("Enter opens the submenu the same way", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await expect(page.locator('[data-highlighted="true"]')).toHaveAttribute("data-id", "skills");
  await input.press("Enter");
  await expect(page.getByTestId(SUBMENU)).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("plus-submenu-search");
});

test("ArrowLeft leaves the submenu and gives the focus back to the parent entry", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await input.press("ArrowRight");
  await expect(page.getByTestId(SUBMENU)).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId(SUBMENU)).toHaveCount(0);
  // The plus menu is still open — only the submenu closed.
  await expect(page.getByTestId(MENU)).toBeVisible();
  // The focus went back to the composer input, and the parent entry keeps
  // its highlight.
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("composer-input");
  await expect(page.locator('[data-highlighted="true"]')).toHaveAttribute("data-id", "skills");
});

test("Escape closes the submenu first, the plus menu one layer up (locked behavior)", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page.getByTestId(SUBMENU)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(SUBMENU)).toHaveCount(0);
  await expect(page.getByTestId(MENU)).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("composer-input");
  await expect(page.locator('[data-highlighted="true"]')).toHaveAttribute("data-id", "skills");
  // One more Escape closes the top layer only.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(MENU)).toHaveCount(0);
});

test("ArrowRight on a plain entry opens nothing", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  await expect(page.locator('[data-highlighted="true"]')).toHaveAttribute("data-id", "attach");
  await input.press("ArrowRight");
  await expect(page.getByTestId(SUBMENU)).toHaveCount(0);
  await expect(page.getByTestId(MENU)).toBeVisible();
});
test("the expand hint marks exactly the two submenu triggers", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  // Both triggers carry an arrow with a non-empty box — visible, not just
  // present in the DOM (constitution: geometry + behaviour).
  for (const kind of ["skill-submenu", "command-submenu"]) {
    const arrow = page.locator('[data-submenu="' + kind + '"]').locator('[data-testid="plus-menu-item-arrow"]');
    await expect(arrow).toBeVisible();
    const box = await arrow.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.height).toBeGreaterThan(0);
  }
  // Plain entries show no arrow at all.
  for (const id of ["attach", "file-ref"]) {
    await expect(
      page.locator('[data-id="' + id + '"]').locator('[data-testid="plus-menu-item-arrow"]'),
    ).toHaveCount(0);
  }
});
test("the popup is a listbox whose options the textarea points at", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  await expect(page.getByTestId(MENU)).toHaveAttribute("role", "listbox");
  const active = await input.getAttribute("aria-activedescendant");
  expect(active).toBeTruthy();
  const option = page.locator("#" + active);
  await expect(option).toHaveAttribute("role", "option");
  await expect(option).toHaveAttribute("aria-selected", "true");
  await expect(input).toHaveAttribute("aria-owns", "plus-menu");
  await expect(input).toHaveAttribute("aria-expanded", "true");
});
