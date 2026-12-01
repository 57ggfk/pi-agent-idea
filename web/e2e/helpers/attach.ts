import { expect, type Page } from "@playwright/test";

/**
 * Attaching files the way a user does (spec 031).
 *
 * The "+" menu's 「添加文件/图片」entry asks the IDE's own file chooser —
 * the browser's file input cannot serve it, because Chromium hides the path
 * of every picked file and a reference needs that path. So the test stands
 * in for the chooser: it puts the files on `window.__piMockPickedFiles`,
 * which the mock bridge answers `ide.pickFiles` with.
 *
 * An image comes back with its bytes and lands as an attachment; anything
 * else comes back with a path and lands as an `@path` reference.
 */

/** One file the fake chooser hands back. */
export interface MockPickedFile {
  /** The file name (what the chip shows). */
  name: string;
  /** The MIME type the OS reported. */
  mimeType: string;
  /** Base64 content (no `data:` prefix). Only for images. */
  data?: string;
  /** The absolute path on disk. Defaults to one inside the mock project. */
  path?: string;
  /** Whether the OS calls it an image. Defaults to the MIME type's word. */
  image?: boolean;
}

/** Puts the files on the clipboard the mock bridge reads. */
export async function pickFiles(page: Page, files: MockPickedFile[]): Promise<void> {
  await page.evaluate((list) => {
    (window as unknown as { __piMockPickedFiles?: unknown }).__piMockPickedFiles = list;
  }, files.map((f) => ({
    path: f.path ?? `/tmp/mock-project/${f.name}`,
    name: f.name,
    mimeType: f.mimeType,
    size: Math.round(((f.data ?? "").length * 3) / 4),
    image: f.image ?? f.mimeType.startsWith("image/"),
    ...(f.data ? { data: f.data } : {}),
  })));
}

/**
 * Runs the "+" menu's 「添加文件/图片」entry with the given files.
 *
 * The whole user gesture is here on purpose: the entry has to open the
 * chooser, and the files have to arrive the way the IDE reports them.
 */
export async function attachFiles(page: Page, files: MockPickedFile[]): Promise<void> {
  await pickFiles(page, files);
  await page.getByTestId("plus-menu-btn").click();
  await expect(page.getByTestId("plus-menu")).toBeVisible();
  await page.locator('[data-testid="plus-menu-item"][data-kind="attach"]').click();
}

/**
 * Puts files on the fake system clipboard, the way copying them in the
 * file manager would.
 */
export async function setClipboardFiles(
  page: Page,
  files: Array<{ name: string; path: string }>,
): Promise<void> {
  await page.evaluate((list) => {
    (window as unknown as { __piMockClipboard?: unknown }).__piMockClipboard = list;
  }, files.map((f) => ({ name: f.name, path: f.path })));
}
