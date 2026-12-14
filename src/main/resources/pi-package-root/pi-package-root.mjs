// pi-package-root.mjs — shared, cross-platform resolution of pi's install root.
//
// Both pi-mcp-probe.mjs and pi-login.mjs need pi's own @earendil-works SDK
// without bundling it. The old helpers walked up from the pi binary assuming
// a single npm-global layout and looked ONLY at <dir>/node_modules/<pkg>;
// that misses npm installs with a custom prefix (<prefix>/lib/node_modules)
// and any layout where the bin is a shim pointing somewhere else. This module
// resolves the root through several independent strategies, and reports a
// classified "unsupported layout" instead of a raw stack when none works.
//
// Every I/O dependency is injectable through `ctx` so node's test runner can
// exercise all layouts with in-memory stubs (no real pi install required).

import fsDefault from "node:fs";
import pathDefault from "node:path";
import { execFileSync as execDefault } from "node:child_process";

export const PI_PACKAGE_NAME = "@earendil-works/pi-coding-agent";

export class PiPackageRootError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = "PiPackageRootError";
    this.kind = kind;
  }
}

/** Check one candidate package.json; return its directory when its name matches. */
function packageRootAt(pkgJsonPath, fs, ctx) {
  try {
    const raw = fs.readFileSync(pkgJsonPath, "utf8");
    const pkg = JSON.parse(raw);
    if (pkg && pkg.name === PI_PACKAGE_NAME) return ctx.path.dirname(pkgJsonPath);
  } catch {
    /* candidate absent or unreadable — try the next one */
  }
  return null;
}

/** The directory-shaped candidates checked at every level of the walk. */
function candidatesIn(dir, path) {
  return [
    path.join(dir, "package.json"),
    path.join(dir, "node_modules", PI_PACKAGE_NAME, "package.json"),
    // npm installs with a custom --prefix keep globals under <prefix>/lib.
    path.join(dir, "lib", "node_modules", PI_PACKAGE_NAME, "package.json"),
  ];
}

/** Walk up from a starting path looking for the package root. */
function walkUp(startFile, fs, ctx, maxLevels = 14) {
  let dir;
  try {
    const st = fs.statSync(startFile);
    dir = st.isDirectory() ? startFile : ctx.path.dirname(startFile);
  } catch {
    dir = ctx.path.dirname(startFile);
  }
  for (let i = 0; i < maxLevels; i++) {
    for (const candidate of candidatesIn(dir, ctx.path)) {
      const root = packageRootAt(candidate, fs, ctx);
      if (root) return root;
    }
    const parent = ctx.path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Resolve pi's package root.
 *
 * Strategies, in order:
 *  1. PI_AGENT_PACKAGE_ROOT override (explicit, user-configurable);
 *  2. realpath the pi binary — follows a shim to the real cli.js — then walk up;
 *  3. walk up from the pi path as given (works when realpath is unavailable);
 *  4. ask npm for its global root (handles custom npm prefixes).
 *
 * @param {string} piPath path to the pi executable (argv[2])
 * @param {object} [ctx] injectable dependencies for tests
 * @returns {string} absolute package root directory
 * @throws {PiPackageRootError} kind="unsupported-layout" with a friendly message
 */
export function resolvePiPackageRoot(piPath, ctx = {}) {
  const fs = ctx.fs || fsDefault;
  const path = ctx.path || pathDefault;
  const execFileSync = ctx.execFileSync || execDefault;
  const env = ctx.env || process.env;
  const merged = { fs, path, execFileSync, env };

  if (!piPath || typeof piPath !== "string") {
    throw new PiPackageRootError("unsupported-layout", "No pi executable path was provided.");
  }

  // 1. Explicit override.
  const override = env.PI_AGENT_PACKAGE_ROOT;
  if (override) {
    const root = packageRootAt(path.join(override, "package.json"), fs, merged);
    if (root) return root;
  }

  // 2. Follow shims via realpath.
  let real = piPath;
  try {
    real = fs.realpathSync(piPath);
  } catch {
    /* keep the original path */
  }
  let root = walkUp(real, fs, merged);
  if (root) return root;

  // 3. Walk from the original path.
  if (real !== piPath) {
    root = walkUp(piPath, fs, merged);
    if (root) return root;
  }

  // 4. Ask npm for the global module root.
  try {
    const npmRoot = String(execFileSync("npm", ["root", "-g"], { encoding: "utf8" })).trim();
    if (npmRoot) {
      const r = packageRootAt(path.join(npmRoot, PI_PACKAGE_NAME, "package.json"), fs, merged);
      if (r) return r;
    }
  } catch {
    /* npm missing or failed — not fatal, other strategies already tried */
  }

  throw new PiPackageRootError(
    "unsupported-layout",
    "pi is installed in a layout the connection test cannot read. Install pi with npm (npm i -g @earendil-works/pi-coding-agent), set the global pi path to an npm install, or set PI_AGENT_PACKAGE_ROOT to pi's package directory.",
  );
}
