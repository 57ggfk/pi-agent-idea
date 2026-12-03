/**
 * Display form of a file path for a hover title (status panel "产出" rows).
 *
 * - Path inside the workspace (project base) → relative to that base, with
 *   forward slashes (e.g. `src/lib/util.ts`).
 * - Path outside the workspace → the original absolute path, unchanged.
 * - No base known → the original path, unchanged.
 *
 * Cross-platform (win/mac/linux): both `\` and `/` are treated as
 * separators and the prefix match is case-insensitive, mirroring the existing
 * `shortPath` semantics (036 FR-007). Display-only — nothing that flows back
 * to the backend may use this form.
 */
export function displayPath(path: string, projectBase?: string): string {
  if (!projectBase) return path;
  const normalize = (p: string) => p.replace(/\\/g, "/");
  const base = normalize(projectBase).replace(/\/+$/, "");
  if (!base) return path;
  const target = normalize(path);
  const baseLower = base.toLowerCase();
  const targetLower = target.toLowerCase();
  if (targetLower === baseLower) return "";
  if (targetLower.startsWith(baseLower + "/")) {
    return target.slice(base.length + 1);
  }
  return path;
}
