/**
 * How the status bar shows the pi version (issue #6).
 *
 * Two facts, both true: the version of the pi process the plugin is running,
 * and the version installed on the machine. They are equal until the user
 * upgrades pi outside the IDE — then the disk moves and the running process
 * does not, and the status bar has to say so instead of showing a number that
 * is no longer true.
 *
 * "They differ" is not enough to word that notice: restarting pi picks up the
 * disk version, which is an upgrade when the disk is newer and a *downgrade*
 * when it is older. Telling a user to restart "to use the new version" while
 * the disk holds the older one sends them the wrong way, so the direction is
 * computed here and the two places that render the notice (diagnostics panel,
 * status bar) pick their wording from the same helper.
 *
 * The decision is a pure function so it can be tested without rendering the
 * component (the web tests drive logic, not the DOM).
 */

/** Which way the disk moved relative to the running process. */
export type PiVersionDirection = "upgrade" | "downgrade" | "same" | "unknown";

/** What the status bar shows about the pi version. */
export type PiVersionDisplay = {
  /** The version of the running pi process ("" when unknown). */
  running: string;
  /** The version installed on disk ("" when unknown). */
  disk: string;
  /**
   * True when the disk holds a different version than the running process —
   * the user upgraded pi outside the IDE and the process still runs the old
   * code until it restarts.
   */
  differs: boolean;
  /**
   * Which way the disk moved. "unknown" when either version is missing or is
   * not a plain dotted version — the notice then keeps its neutral wording
   * instead of claiming an upgrade or a downgrade nobody verified.
   */
  direction: PiVersionDirection;
};

/** The i18n keys the disk-version notice can use. */
export type PiVersionNoteKey =
  | "status.diskVersionTitle"
  | "status.diskVersionUpgrade"
  | "status.diskVersionDowngrade";

/** A plain `x.y.z` version, optionally `v`-prefixed; nothing else parses. */
const PLAIN_VERSION = /^v?\d+(\.\d+){0,2}$/;

/**
 * Parses a plain dotted version into its numeric segments.
 *
 * Deliberately strict: prerelease and build suffixes (`1.6.0-beta`,
 * `1.4.0-mock`) carry their own ordering rules, and a git hash or a channel
 * name is not a version at all. None of them parse, so the caller answers
 * "unknown" rather than guessing.
 */
function parseVersion(raw: string): number[] | null {
  const trimmed = (raw ?? "").trim();
  if (!PLAIN_VERSION.test(trimmed)) return null;
  return trimmed.replace(/^v/, "").split(".").map(Number);
}

/**
 * Compares the disk version with the running one and says which way a
 * restart would move the process.
 *
 * @param running the version of the running pi process.
 * @param disk the version installed on disk.
 */
export function comparePiVersions(running: string, disk: string): PiVersionDirection {
  const r = parseVersion(running);
  const d = parseVersion(disk);
  if (!r || !d) return "unknown";
  const len = Math.max(r.length, d.length);
  for (let i = 0; i < len; i++) {
    // A missing trailing segment is zero: "1.7" and "1.7.0" are the same
    // version, not an upgrade of one over the other.
    const diff = (d[i] ?? 0) - (r[i] ?? 0);
    if (diff > 0) return "upgrade";
    if (diff < 0) return "downgrade";
  }
  return "same";
}

/**
 * The version facts as the status bar renders them.
 *
 * An unknown disk version is not a difference: it means the plugin does not
 * know yet, not that the two disagree. Treating "unknown" as "different"
 * would show a restart warning on every machine where the probe failed.
 */
export function piVersionDisplay(running: string, disk: string): PiVersionDisplay {
  const r = running ?? "";
  const d = disk ?? "";
  return {
    running: r,
    disk: d,
    differs: Boolean(r && d && r !== d),
    direction: comparePiVersions(r, d),
  };
}

/**
 * The i18n key for the "the disk holds another version" notice.
 *
 * One helper for both call sites, so the diagnostics panel and the status bar
 * cannot word the same fact differently.
 */
export function piVersionNoteKey(version: PiVersionDisplay): PiVersionNoteKey {
  if (version.direction === "upgrade") return "status.diskVersionUpgrade";
  if (version.direction === "downgrade") return "status.diskVersionDowngrade";
  return "status.diskVersionTitle";
}
