/**
 * Returns the last segment of a path (the file name) for display.
 * Handles both `/` and `\` separators; trims trailing separators so a
 * directory path still yields its last segment. Display-only — nothing that
 * flows back to the backend may use this (mirrors shortPath's contract).
 */
export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const segments = trimmed.split(/[\\/]/);
  return segments[segments.length - 1] ?? path;
}
