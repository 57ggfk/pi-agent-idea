import { expect, test, type Page } from "@playwright/test";
import { attachFiles, setClipboardFiles } from "./helpers/attach";

/**
 * The composer's "+" menu (spec 20261130-122608-composer-plus-menu).
 *
 * One popover collects what can be added to a message: an image, a project
 * file, a skill, a command. The file is the new entry point — the paperclip
 * button is gone — and it has to behave exactly like the typed paths do.
 *
 * The geometry assertions are the strict ones: the menu is measured
 * against the tool window (`.app`), never against the viewport, and it
 * must not lie on top of the input (FR-9).
 */

declare global {
  interface Window {
    /** Registered by the MockBridge constructor for e2e ide-event injection. */
    __piMockIde?: (data: unknown) => void;
  }
}

const MENU = "plus-menu";
const BTN = "plus-menu-btn";

/** 1x1 transparent PNG. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function openMenu(page: Page) {
  await page.getByTestId(BTN).click();
  await expect(page.getByTestId(MENU)).toBeVisible();
}

/** The rects the geometry rules are about. */
async function rects(page: Page) {
  return page.evaluate(() => {
    const app = document.querySelector(".app")!.getBoundingClientRect();
    const menu = document.querySelector('[data-testid="plus-menu"]')!.getBoundingClientRect();
    const input = document.querySelector('[data-testid="composer-input"]')!.getBoundingClientRect();
    return {
      app: { l: app.left, t: app.top, r: app.right, b: app.bottom },
      menu: { l: menu.left, t: menu.top, r: menu.right, b: menu.bottom },
      input: { t: input.top, b: input.bottom },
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
  // The paperclip is gone — the button no longer promises "images only".
  await expect(page.locator('[data-testid="composer-controls"] .icon-btn')).toHaveCount(1);
  await btn.click();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
});

test("the menu groups its entries and every entry is reachable", async ({ page }) => {
  await openMenu(page);
  const items = page.getByTestId("plus-menu-item");
  expect(await items.count()).toBeGreaterThanOrEqual(4);
  // Every entry carries its kind, its id and an accessible name.
  const kinds = await items.evaluateAll((els) =>
    els.map((el) => ({
      kind: el.getAttribute("data-kind"),
      id: el.getAttribute("data-id"),
      label: el.querySelector(".plus-menu-item-label")?.textContent ?? "",
    })),
  );
  for (const entry of kinds) {
    expect(entry.kind).toBeTruthy();
    expect(entry.id).toBeTruthy();
    expect(entry.label.length).toBeGreaterThan(0);
  }
  // The merged entry: one door for files AND images (031).
  expect(kinds.map((k) => k.kind)).toContain("attach");
  expect(kinds.map((k) => k.kind)).toContain("file-ref");
  expect(kinds.map((k) => k.kind)).toContain("command");
  // The group headings are there, and the empty skill group is not.
  const sections = page.getByTestId("plus-menu-section-title");
  expect(await sections.count()).toBeGreaterThanOrEqual(2);
  await expect(sections.first()).toHaveText("Add");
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
  // Escape closes the menu, the draft stays as it was.
  await input.press("Escape");
  await expect(page.getByTestId(MENU)).toHaveCount(0);
  expect(await input.inputValue()).toBe("");
});

test("Enter with the menu open runs the entry and does not send the message", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  // A real draft: with an empty one a double fire would send nothing and
  // the assertion could not tell the difference.
  await input.type("hello");
  await openMenu(page);
  await input.press("Enter");
  // The menu is gone and the transcript is still empty: one Enter, one
  // action — the double fire (run the entry AND send) is the bug this
  // guards (FR-8).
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
  // The @ menu takes over — no second list of files is needed.
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const fromMenu = await page.getByTestId("file-menu").locator(".file-item").first().textContent();
  await page.getByTestId("file-menu").locator(".file-item").first().click();
  const menuToken = await input.inputValue();
  expect(menuToken.endsWith("  ")).toBe(true);

  // The typed path, on a fresh page: the same file picked by typing "@" must
  // produce the very same token (FR-5a: two spaces).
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

test("a skill is inserted as the text pi parses", async ({ page }) => {
  await page.goto("/?skills=rich");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  const skill = page.getByTestId("plus-menu-item").filter({ hasText: "manual-skill" });
  await expect(skill).toHaveCount(1);
  await skill.click();
  // Exactly one trailing space, so pi parses an empty argument list.
  expect(await input.inputValue()).toBe("/skill:manual-skill ");
});

test("a command runs on the plugin's own surface, a pi command is inserted", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  await page.getByTestId("plus-menu-item").filter({ hasText: "fix-tests" }).click();
  expect(await input.inputValue()).toBe("/fix-tests ");
  await input.fill("");
  await openMenu(page);
  await page.getByTestId("plus-menu-item").filter({ hasText: "model" }).first().click();
  // A built-in runs locally: the picker opens and nothing is sent.
  await expect(page.getByTestId("model-popover")).toBeVisible();
  expect(await input.inputValue()).toBe("");
});

test("a file that is not an image becomes a reference — from the picker and from the paste", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  // The picker: a .txt comes back with its path, and it lands as an @path
  // reference (031 FR-4) — it is NOT a refused attachment.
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

  // The paste path: the browser knows only the name, the IDE side finds
  // the path on the system clipboard (031 FR-4/FR-15).
  await input.fill("");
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
  // Nothing on the clipboard that carries the name — the plugin cannot
  // point at the file, and a file that vanishes without a word reads as a
  // broken plugin (031 FR-4/FR-15).
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["hello"], "pasted.txt", { type: "text/plain" }));
    document.querySelector('[data-testid="composer-input"]')!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
  const hint = page.getByTestId("plus-unsupported-type");
  await expect(hint).toBeVisible();
  // The notice names the FILE, not the MIME type — the user has to know
  // which one could not be placed.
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

test("every command is listed — the menu does not cut the tail at 8", async ({ page }) => {
  await page.goto("/?commands=12");
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  const commands = page.locator('[data-testid="plus-menu-item"][data-kind="command"]');
  // 12 pi commands + the 7 built-ins; the 9th pi command is still there.
  expect(await commands.count()).toBeGreaterThanOrEqual(19);
  await expect(page.locator('[data-id="extra-command-12"]')).toHaveCount(1);
});

test("the menu does not swallow the tool window", async ({ page }) => {
  await page.getByTestId("composer-input").click();
  await openMenu(page);
  await page.waitForTimeout(300);
  const ratio = await page.evaluate(() => {
    const app = document.querySelector(".app")!.getBoundingClientRect();
    const menu = document.querySelector('[data-testid="plus-menu"]')!.getBoundingClientRect();
    return menu.height / app.height;
  });
  // A dropdown that fills the window is not a dropdown: the transcript behind
  // it disappears and the menu reads as a page.
  expect(ratio).toBeLessThanOrEqual(0.62);
});

test("the group heading stays visible while the list scrolls", async ({ page }) => {
  // A long list: without a sticky heading the group title is carried out of
  // the box together with its entries.
  await page.goto("/?commands=40");
  await page.getByTestId("composer-input").click();
  await openMenu(page);
  await page.waitForTimeout(500);
  const heading = page.getByTestId("plus-menu-section-title").last();
  const before = await heading.boundingBox();
  await page.evaluate(() => {
    const menu = document.querySelector('[data-testid="plus-menu"]')!;
    menu.scrollTop = menu.scrollHeight;
  });
  await page.waitForTimeout(300);
  const after = await heading.boundingBox();
  const menu = await page.getByTestId("plus-menu").boundingBox();
  // The heading travels with the reader: it is still on screen at the top of
  // the menu instead of having been scrolled away with its entries.
  expect(after).not.toBeNull();
  expect(after!.y).toBeGreaterThanOrEqual(menu!.y - 2);
  expect(after!.y).toBeLessThanOrEqual(menu!.y + 40);
  // and it did not simply travel with the content
  expect(after!.y).toBeLessThan(before!.y);
});

test("the menu stays inside the tool window", async ({ page }) => {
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

test("a narrow window clamps the menu instead of overflowing", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByTestId("composer-input").click();
  await openMenu(page);
  await page.waitForTimeout(200);
  let g = await rects(page);
  expect(g.menu.l).toBeGreaterThanOrEqual(g.app.l);
  expect(g.menu.r).toBeLessThanOrEqual(g.app.r);
  expect(g.menu.b).toBeLessThanOrEqual(g.app.b);

  await page.setViewportSize({ width: 200, height: 720 });
  await page.waitForTimeout(300);
  g = await rects(page);
  expect(g.menu.l).toBeGreaterThanOrEqual(g.app.l);
  expect(g.menu.r).toBeLessThanOrEqual(g.app.r);
  expect(g.menu.b).toBeLessThanOrEqual(g.app.b);

  // Below the width a menu floor would take over, the floor itself is the
  // bug: 160px of menu in a 150px window does not fit (the popover next
  // door still has that floor, and that is why it overflows).
  await page.setViewportSize({ width: 150, height: 720 });
  await page.waitForTimeout(300);
  g = await rects(page);
  expect(g.menu.l).toBeGreaterThanOrEqual(g.app.l);
  expect(g.menu.r).toBeLessThanOrEqual(g.app.r);
  expect(g.menu.b).toBeLessThanOrEqual(g.app.b);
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
  // OptionsPopover open -> the plus button replaces it.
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
  // The + menu takes over, and the typed query is still the filter.
  await page.getByTestId("plus-menu-btn").click();
  await expect(page.getByTestId(MENU)).toBeVisible();
  await page.getByTestId("plus-menu-item").filter({ hasText: "Reference project file" }).click();
  await expect(page.getByTestId("file-menu")).toBeVisible();
  // No second "@" — the draft is untouched, so nothing stray goes to the model.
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
  // The + menu must be able to bring it back — the click does something.
  await page.getByTestId("plus-menu-btn").click();
  await expect(page.getByTestId(MENU)).toBeVisible();
  await page.getByTestId("plus-menu-item").filter({ hasText: "Reference project file" }).click();
  await expect(page.getByTestId("file-menu")).toBeVisible();
});

test("a pasted project file stays a reference, not a failed attachment", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  // A file:// uri — what copying a file in the project tree puts on the
  // clipboard (015 / 016 / 018). It names a real path, so it is a reference.
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["x"], "notes.txt", { type: "text/plain" }));
    dt.setData("text/uri-list", "file:///tmp/project/notes.txt");
    document.querySelector('[data-testid="composer-input"]')!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
  // The reference channel answers — the draft carries an @ token. The
  // path is resolved over the bridge, so wait for it instead of guessing.
  await expect(input).toHaveValue(/@/, { timeout: 10_000 });
  // and there is no "not supported" notice: a reference is not a failure.
  await expect(page.getByTestId("plus-unsupported-type")).toHaveCount(0);
});


test("a click outside closes the menu", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  // A click on the transcript — outside the menu and outside the trigger.
  await page.getByTestId("empty-state").click({ force: true });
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
  // And the focus is still in the textarea — the highlight is announced
  // from there, not by moving the focus (FR-8).
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("composer-input");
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
  // The thinking picker too.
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
  // The IDE hands the composer a new draft ("Explain with Pi") — no click,
  // so nothing else could close the menu. The menu belongs to the draft it
  // was opened for and must go with it.
  await page.evaluate(() => window.__piMockIde?.({ kind: "prompt", text: "explain this" }));
  await expect(page.getByTestId(MENU)).toHaveCount(0);
  // The injected text carries the unified trailing (045).
  await expect(input).toHaveValue("explain this  ");
});

test("a good pick clears the complaint of the previous one", async ({ page }) => {
  await page.getByTestId("composer-input").click();
  // An image that is too big to be carried along is told about...
  await attachFiles(page, [{ name: "huge.png", mimeType: "image/png", image: true }]);
  const hint = page.getByTestId("plus-image-too-large");
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("huge.png");
  // A good pick afterwards replaces the complaint.
  await attachFiles(page, [{ name: "tiny.png", mimeType: "image/png", data: PNG }]);
  await expect(page.getByTestId("image-chips")).toBeVisible();
  await expect(hint).toHaveCount(0);
});

test("the popup is a listbox whose options the textarea points at", async ({ page }) => {
  const input = page.getByTestId("composer-input");
  await input.click();
  await openMenu(page);
  // The focus stays in the textarea, so the popup is a listbox the
  // textarea points at — not a menu that expects the focus inside it.
  await expect(page.getByTestId(MENU)).toHaveAttribute("role", "listbox");
  const active = await input.getAttribute("aria-activedescendant");
  expect(active).toBeTruthy();
  const option = page.locator("#" + active);
  await expect(option).toHaveAttribute("role", "option");
  await expect(option).toHaveAttribute("aria-selected", "true");
  // aria-owns makes the reference valid: the popup is a logical child of
  // the textarea, so the active descendant is reachable.
  await expect(input).toHaveAttribute("aria-owns", "plus-menu");
  await expect(input).toHaveAttribute("aria-expanded", "true");
});
