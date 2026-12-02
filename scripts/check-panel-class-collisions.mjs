// Scans the status panel's class names for CSS collisions: a class defined
// in more than one place leaks properties from the other component.
// Usage: node scripts/check-panel-class-collisions.mjs
//        npm --prefix web run check:panel-classes
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(join(ROOT, "web/src/styles.css"), "utf8");
const tsx = readFileSync(join(ROOT, "web/src/components/StatusPanel.tsx"), "utf8");

const classes = [
  ...new Set(
    [...tsx.matchAll(/className="([^"]+)"/g)]
      .flatMap((m) => m[1].split(/\s+/))
      .filter((c) => c && !c.includes("{") && !c.includes("$") && !c.includes("`")),
  ),
];

const collisions = [];
for (const c of classes) {
  const esc = c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("^\\." + esc + "\\s*[,{]", "gm");
  const hits = (css.match(re) || []).length;
  if (hits > 1) {
    const lines = [];
    const linesAll = css.split("\n");
    linesAll.forEach((l, i) => {
      if (new RegExp("^\\." + esc + "\\s*[,{]").test(l)) lines.push(i + 1);
    });
    collisions.push({ cls: c, count: hits, lines });
  }
}

if (collisions.length === 0) {
  console.log(`✓ no collisions across ${classes.length} status-panel classes`);
} else {
  console.log(`✗ ${collisions.length} colliding class name(s):`);
  for (const c of collisions) {
    console.log(`  .${c.cls} — ${c.count} definitions at lines ${c.lines.join(", ")}`);
  }
  process.exitCode = 1;
}
