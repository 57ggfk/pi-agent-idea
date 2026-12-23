import { describe, expect, it } from "vitest";
import { comparePiVersions, piVersionDisplay, piVersionNoteKey } from "./piVersion";

/**
 * The status bar shows two version facts (issue #6): the pi process the
 * plugin is running, and the pi installed on the machine. They differ when
 * the user upgraded pi outside the IDE.
 *
 * `differs` alone is not enough to word the hint: "restart pi to use it"
 * is true for an upgrade and misleading for a downgrade, where restarting
 * actually rolls the process back. The direction decides the key, so the two
 * places that render the hint (diagnostics panel, status bar) cannot drift.
 */
describe("piVersionDisplay", () => {
  it("shows a single version when both agree", () => {
    const v = piVersionDisplay("1.6.1", "1.6.1");
    expect(v.differs).toBe(false);
    expect(v.running).toBe("1.6.1");
    expect(v.disk).toBe("1.6.1");
  });

  it("marks the difference when the disk moved ahead of the process", () => {
    const v = piVersionDisplay("1.6.0", "1.6.1");
    expect(v.differs).toBe(true);
    expect(v.running).toBe("1.6.0");
    expect(v.disk).toBe("1.6.1");
  });

  it("an unknown disk version is not a difference", () => {
    expect(piVersionDisplay("1.6.1", "").differs).toBe(false);
    expect(piVersionDisplay("", "1.6.1").differs).toBe(false);
    expect(piVersionDisplay("", "").differs).toBe(false);
  });

  it("an unknown running version is not a difference either", () => {
    // pi is not running yet: there is nothing to compare against, and a
    // restart warning would be noise.
    const v = piVersionDisplay("", "1.6.1");
    expect(v.differs).toBe(false);
    expect(v.disk).toBe("1.6.1");
  });

  it("a downgraded disk version still counts as a difference", () => {
    // The user rolled pi back. The running process is not what is on disk,
    // and the status bar should say so just the same.
    expect(piVersionDisplay("1.6.1", "1.6.0").differs).toBe(true);
  });

  it("reports the direction the disk moved relative to the process", () => {
    expect(piVersionDisplay("1.6.0", "1.6.1").direction).toBe("upgrade");
    expect(piVersionDisplay("1.6.1", "1.6.0").direction).toBe("downgrade");
    expect(piVersionDisplay("1.6.1", "1.6.1").direction).toBe("same");
  });

  it("reports no direction when either version is unknown", () => {
    expect(piVersionDisplay("1.6.1", "").direction).toBe("unknown");
    expect(piVersionDisplay("", "1.6.1").direction).toBe("unknown");
  });

  it("does not call an incomparable pair an upgrade or a downgrade", () => {
    // The mock bridge ships "1.4.0-mock"; a real install may report a git
    // hash or a channel name. Guessing a direction there would be a false
    // claim, so the answer is "unknown" and the neutral wording is used.
    expect(piVersionDisplay("1.4.0-mock", "1.5.0-mock").direction).toBe("unknown");
    expect(piVersionDisplay("1.6.0", "nightly").direction).toBe("unknown");
    expect(piVersionDisplay("1.6.0", "1.6.0-beta").direction).toBe("unknown");
  });
});

describe("comparePiVersions", () => {
  it("orders the exact 1.8/1.10 combinations from the release check", () => {
    // 0.5.12 pre-release report: disk 1.10.0 vs running 1.8.0 must read as an
    // upgrade and the mirror image as a downgrade. These are the pairs a
    // string comparison gets backwards ('1.10.0' < '1.8.0' lexicographically).
    expect(comparePiVersions("1.8.0", "1.10.0")).toBe("upgrade");
    expect(comparePiVersions("1.10.0", "1.8.0")).toBe("downgrade");
    expect(comparePiVersions("1.8.0", "1.7.0")).toBe("downgrade");
    expect(comparePiVersions("1.8.0", "1.8.0")).toBe("same");
  });

  it("orders by numeric segment, not by string", () => {
    // Arguments are (running, disk): the disk is older than the process here,
    // and "1.10.0" < "1.9.0" as strings while as versions it is the newer one
    // — a string comparison would call this an upgrade.
    expect(comparePiVersions("1.10.0", "1.9.0")).toBe("downgrade");
    expect(comparePiVersions("1.9.0", "1.10.0")).toBe("upgrade");
    expect(comparePiVersions("2.0.0", "1.99.99")).toBe("downgrade");
  });

  it("compares a missing patch segment as zero", () => {
    expect(comparePiVersions("1.7", "1.7.0")).toBe("same");
    expect(comparePiVersions("1.7", "1.7.1")).toBe("upgrade");
  });

  it("accepts a leading v and surrounding whitespace", () => {
    expect(comparePiVersions("v1.6.0", " 1.6.1 ")).toBe("upgrade");
  });

  it("answers unknown for anything that is not a plain dotted version", () => {
    expect(comparePiVersions("", "1.6.0")).toBe("unknown");
    expect(comparePiVersions("1.6.0", "")).toBe("unknown");
    expect(comparePiVersions("latest", "1.6.0")).toBe("unknown");
    // A prerelease / build suffix has its own semver ordering rules; pi
    // versions in the field are plain x.y.z, so a suffix means "do not guess".
    expect(comparePiVersions("1.6.0", "1.6.0-beta")).toBe("unknown");
    expect(comparePiVersions("1.4.0-mock", "1.5.0-mock")).toBe("unknown");
    // Four segments are not a version this plugin knows how to order.
    expect(comparePiVersions("1.6.0.1", "1.6.0")).toBe("unknown");
  });
});

describe("piVersionNoteKey", () => {
  it("uses the upgrade wording when the disk is newer", () => {
    expect(piVersionNoteKey(piVersionDisplay("1.7.0", "1.8.0"))).toBe("status.diskVersionUpgrade");
  });

  it("uses the downgrade wording when the disk is older", () => {
    expect(piVersionNoteKey(piVersionDisplay("1.7.0", "1.6.0"))).toBe("status.diskVersionDowngrade");
  });

  it("keeps the neutral wording when the direction cannot be told", () => {
    expect(piVersionNoteKey(piVersionDisplay("1.4.0-mock", "1.5.0-mock"))).toBe(
      "status.diskVersionTitle",
    );
  });

  it("keeps the neutral wording when the two versions parse as the same", () => {
    // differs is true (the strings differ) but nothing moved: do not claim a
    // direction the user cannot act on.
    expect(piVersionNoteKey(piVersionDisplay("1.7", "1.7.0"))).toBe("status.diskVersionTitle");
  });

  it("the two directions never share a key", () => {
    expect(piVersionNoteKey(piVersionDisplay("1.7.0", "1.8.0"))).not.toBe(
      piVersionNoteKey(piVersionDisplay("1.7.0", "1.6.0")),
    );
  });
});
