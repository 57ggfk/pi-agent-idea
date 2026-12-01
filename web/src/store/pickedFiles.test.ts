/**
 * The two parsers behind the "+" menu's file channels (spec 031).
 *
 * Both talk to the IDE side over the bridge, so both have to survive a
 * malformed answer: an entry without a path cannot become a reference, and
 * one without bytes cannot become an image. Half-kept entries are the worst
 * outcome — the composer would insert a reference to nothing.
 */

import { describe, expect, it } from "vitest";
import { toClipboardMatches, toPickedFiles } from "./types";

describe("toPickedFiles", () => {
  it("keeps a well-formed file", () => {
    const files = toPickedFiles([
      {
        path: "C:\\work\\shot.png",
        name: "shot.png",
        mimeType: "image/png",
        size: 2048,
        image: true,
        data: "AAA",
      },
    ]);
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe("C:\\work\\shot.png");
    expect(files[0].name).toBe("shot.png");
    expect(files[0].mimeType).toBe("image/png");
    expect(files[0].size).toBe(2048);
    expect(files[0].image).toBe(true);
    expect(files[0].data).toBe("AAA");
  });

  it("drops a file without a path — a reference needs one", () => {
    const files = toPickedFiles([{ name: "shot.png", image: true, data: "AAA" }]);
    expect(files).toEqual([]);
  });

  it("takes the name from the path when the IDE side did not send one", () => {
    const files = toPickedFiles([{ path: "C:\\work\\docs\\notes.md" }]);
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe("notes.md");
  });

  it("keeps a non-image without bytes", () => {
    const files = toPickedFiles([
      { path: "/w/notes.md", name: "notes.md", mimeType: "text/markdown", size: 10, image: false },
    ]);
    expect(files).toHaveLength(1);
    expect(files[0].image).toBe(false);
    expect(files[0].data).toBeUndefined();
  });

  it("survives a malformed answer", () => {
    expect(toPickedFiles(null)).toEqual([]);
    expect(toPickedFiles("nope")).toEqual([]);
    expect(toPickedFiles([null, 3, {}])).toEqual([]);
  });
});

describe("toClipboardMatches", () => {
  it("keeps a well-formed match", () => {
    const matches = toClipboardMatches([{ name: "notes.txt", path: "C:\\w\\notes.txt" }]);
    expect(matches).toEqual([{ name: "notes.txt", path: "C:\\w\\notes.txt" }]);
  });

  it("drops a match without a path", () => {
    expect(toClipboardMatches([{ name: "notes.txt" }])).toEqual([]);
  });

  it("takes the name from the path when it is missing", () => {
    const matches = toClipboardMatches([{ path: "C:\\w\\notes.txt" }]);
    expect(matches).toHaveLength(1);
    expect(matches[0].name).toBe("notes.txt");
  });

  it("survives a malformed answer", () => {
    expect(toClipboardMatches(null)).toEqual([]);
    expect(toClipboardMatches([null, 7])).toEqual([]);
  });
});
