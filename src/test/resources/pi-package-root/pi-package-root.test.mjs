// node --test tests for the shared pi package-root resolver.
// Run: node --test src/main/resources/pi-package-root/pi-package-root.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { resolvePiPackageRoot, PiPackageRootError, PI_PACKAGE_NAME } from "../../../main/resources/pi-package-root/pi-package-root.mjs";

/** Build an in-memory fs stub from a map of normalized paths -> contents. */
function stubFs(files, realpaths = {}) {
  return {
    readFileSync(p) {
      const key = String(p).replace(/\\/g, "/");
      if (!(key in files)) throw new Error("ENOENT " + key);
      return files[key];
    },
    statSync(p) {
      const key = String(p).replace(/\\/g, "/");
      if (key in files || Object.keys(files).some((f) => f.startsWith(key + "/"))) return { isDirectory: () => false };
      throw new Error("ENOENT " + key);
    },
    realpathSync(p) {
      const key = String(p).replace(/\\/g, "/");
      if (key in realpaths) return realpaths[key];
      return p;
    },
  };
}
const ctxFor = (fs, env = {}, execFileSync = () => { throw new Error("npm unavailable"); }) => ({ fs, env, execFileSync, path });

test("npm-global layout: shim resolves to package under lib/node_modules", () => {
  const files = {
    "C:/npm/lib/node_modules/@earendil-works/pi-coding-agent/package.json": JSON.stringify({ name: PI_PACKAGE_NAME }),
  };
  const fs = stubFs(files, {
    "C:/npm/bin/pi": "C:/npm/lib/node_modules/@earendil-works/pi-coding-agent/bin/pi.js",
  });
  const root = resolvePiPackageRoot("C:/npm/bin/pi", ctxFor(fs));
  assert.equal(root.replace(/\\/g, "/"), "C:/npm/lib/node_modules/@earendil-works/pi-coding-agent");
});

test("nonstandard ~/.pi/agent/bin layout: shim points to an npm prefix install", () => {
  const files = {
    "C:/Users/kaiyu/.pi/agent/node_modules/@earendil-works/pi-coding-agent/package.json": JSON.stringify({ name: PI_PACKAGE_NAME }),
  };
  const fs = stubFs(files, {
    "C:/Users/kaiyu/.pi/agent/bin/pi.cmd": "C:/Users/kaiyu/.pi/agent/node_modules/@earendil-works/pi-coding-agent/bin/pi.js",
  });
  const root = resolvePiPackageRoot("C:/Users/kaiyu/.pi/agent/bin/pi.cmd", ctxFor(fs));
  assert.equal(root.replace(/\\/g, "/"), "C:/Users/kaiyu/.pi/agent/node_modules/@earendil-works/pi-coding-agent");
});

test("fallback: npm root -g resolves a custom prefix the walk cannot see", () => {
  const files = {
    "D:/custom/lib/node_modules/@earendil-works/pi-coding-agent/package.json": JSON.stringify({ name: PI_PACKAGE_NAME }),
  };
  const fs = stubFs(files);
  const root = resolvePiPackageRoot("D:/custom/bin/pi.cmd", ctxFor(fs, {}, () => "D:/custom/lib/node_modules\n"));
  assert.equal(root.replace(/\\/g, "/"), "D:/custom/lib/node_modules/@earendil-works/pi-coding-agent");
});

test("explicit PI_AGENT_PACKAGE_ROOT override wins", () => {
  const files = {
    "E:/pi/package.json": JSON.stringify({ name: PI_PACKAGE_NAME }),
  };
  const fs = stubFs(files);
  const root = resolvePiPackageRoot("anything", ctxFor(fs, { PI_AGENT_PACKAGE_ROOT: "E:/pi" }));
  assert.equal(root.replace(/\\/g, "/"), "E:/pi");
});

test("unsupported layout throws a classified, friendly error", () => {
  const fs = stubFs({});
  assert.throws(
    () => resolvePiPackageRoot("C:/odd/pi.cmd", ctxFor(fs)),
    (err) => err instanceof PiPackageRootError && err.kind === "unsupported-layout" && /npm/i.test(err.message),
  );
});
