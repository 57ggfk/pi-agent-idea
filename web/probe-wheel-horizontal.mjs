// Real-machine horizontal wheel probe for Issue #33.
//
// Playwright/CDP injects pixel-precise deltas and cannot reproduce the
// inverted `deltaX` sign Windows JCEF gives WM_MOUSEHWHEEL / Shift+wheel.
// This probe sends genuine horizontal wheel and Shift+wheel input through
// win_wheel.py and reads the event shape and scrollLeft through CDP.
//
// It is deliberately non-destructive: no reload, no navigation. The manage
// tab bar is temporarily constrained to force overflow and its inline style
// (plus the active top-level tab) is restored before the probe exits.
//
// Preconditions: IDE started with -Dide.browser.jcef.debug.port=9222, the Pi
// Agent tool window open and visible.
//
// Usage: node probe-wheel-horizontal.mjs [port]
//        PYTHON=C:\path\to\python.exe node probe-wheel-horizontal.mjs
// Writes build/probe-wheel-horizontal.json
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = process.argv[2] || process.env.JCEF_PORT || "9222";
const PY = process.env.PYTHON || "python";
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const OUTDIR = join(ROOT, "build");
mkdirSync(OUTDIR, { recursive: true });
const OUT = join(OUTDIR, "probe-wheel-horizontal.json");

const result = {
  port: PORT,
  at: new Date().toISOString(),
  page: null,
  platform: null,
  env: null,
  calib: null,
  gestures: [],
  checks: [],
  error: null,
};
const log = (...args) => console.log(...args);
function note(name, ok, detail) {
  result.checks.push({ name, ok, detail });
  log(`${ok === true ? "PASS" : ok === false ? "FAIL" : "INFO"}  ${name} :: ${JSON.stringify(detail)}`);
}
const py = (...args) =>
  JSON.parse(
    execFileSync(PY, [join(HERE, "win_wheel.py"), ...args.map(String)], { encoding: "utf8" })
      .trim()
      .split("\n")
      .pop(),
  );
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const GESTURES = [
  { name: "hwheel-right", args: ["hwheel", "+120"], expected: "right" },
  { name: "hwheel-left", args: ["hwheel", "-120"], expected: "left" },
  { name: "shift+wheel-up", args: ["shiftwheel", "+120"], expected: "left" },
  { name: "shift+wheel-down", args: ["shiftwheel", "-120"], expected: "right" },
  { name: "wheel-down", args: ["wheel", "-120"], expected: "right" },
  { name: "wheel-up", args: ["wheel", "+120"], expected: "left" },
];

let browser;
let page = null;
let saved = null;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { noDefaults: true });
  for (const candidate of browser.contexts()[0].pages()) {
    const hit = await candidate
      .evaluate(() => !!document.querySelector('[data-testid="tab-manage"]'))
      .catch(() => false);
    if (hit) page = candidate;
  }
  if (!page) throw new Error("no pi webview among CDP pages");
  result.page = page.url().replace(/([?&]token=)[^&#]*/gi, "$1<redacted>");

  saved = await page.evaluate(() => {
    const strip = document.querySelector(".manage-tabs");
    return {
      activeTab: document.querySelector(".tab-active")?.getAttribute("data-testid") ?? null,
      stripStyle: strip instanceof HTMLElement ? strip.style.cssText : null,
    };
  });

  if ((await page.locator(".manage-tabs").count()) === 0) {
    await page.getByTestId("tab-manage").click();
    await page.waitForSelector(".manage-tabs", { timeout: 10_000 });
  }

  result.platform = await page.evaluate(() => navigator.platform);
  result.env = await page.evaluate(() => {
    const strip = document.querySelector(".manage-tabs");
    const before = strip ? getComputedStyle(strip).overflowX : null;
    if (strip instanceof HTMLElement) {
      strip.style.width = "240px";
      strip.style.maxWidth = "240px";
    }
    return {
      innerWidth,
      innerHeight,
      overflowX: before,
      scrollWidth: strip?.scrollWidth ?? 0,
      clientWidth: strip?.clientWidth ?? 0,
    };
  });
  await page.waitForTimeout(150);
  const metrics = await page.evaluate(() => {
    const strip = document.querySelector(".manage-tabs");
    return {
      scrollWidth: strip?.scrollWidth ?? 0,
      clientWidth: strip?.clientWidth ?? 0,
      max: Math.max(0, (strip?.scrollWidth ?? 0) - (strip?.clientWidth ?? 0)),
    };
  });
  result.env = { ...result.env, ...metrics };
  note("manage tabs overflow is forced", metrics.max > 120, metrics);

  // ---- calibrate: locate the JCEF page on the real desktop ------------------
  const seed = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const frames = py("windows").frames;
  const frame =
    frames.find((f) => /pi-agent|webstorm/i.test(`${f.title}`) && !/workbuddy|orca|zcode/i.test(f.title)) ??
    frames.find((f) => f.class === "SunAwtFrame");
  if (!frame) throw new Error(`no IDE frame among ${frames.map((f) => f.class).join(",")}`);
  const focused = py("focus", frame.hwnd);
  note("ide focused", focused.matched, focused);

  await page.evaluate(() => {
    if (window.__hprobeCleanup) window.__hprobeCleanup();
    const state = { t: 0, x: 0, y: 0 };
    const onMove = (event) => {
      state.t = Date.now();
      state.x = event.clientX;
      state.y = event.clientY;
    };
    window.__hprobeMove = state;
    window.addEventListener("mousemove", onMove, true);
    window.__hprobeCleanup = () => window.removeEventListener("mousemove", onMove, true);
  });

  const hits = [];
  for (let x = frame.rect.r - 340; x <= frame.rect.r - 20 && hits.length < 2; x += 32) {
    for (let y = frame.rect.t + 40; y <= frame.rect.t + 520 && hits.length < 2; y += 32) {
      const before = await page.evaluate(() => window.__hprobeMove.t);
      py("move", x, y);
      await sleep(55);
      const state = await page.evaluate(() => ({ ...window.__hprobeMove }));
      if (state.t > before) {
        hits.push({ screen: { x, y }, client: { x: state.x, y: state.y }, off: { x: x - state.x, y: y - state.y } });
      }
    }
  }
  if (hits.length < 2) throw new Error(`page not located on screen (hits=${hits.length})`);
  const off = hits[0].off;
  result.calib = {
    off,
    stable: hits[0].off.x === hits[1].off.x && hits[0].off.y === hits[1].off.y,
    hits,
    seed,
  };
  note("page located on screen", result.calib.stable, result.calib);

  const box = await page.evaluate(() => {
    const strip = document.querySelector(".manage-tabs");
    if (!strip) return null;
    const rect = strip.getBoundingClientRect();
    return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
  });
  if (!box) throw new Error("manage tabs not mounted");
  const point = {
    x: Math.round(off.x + box.x + box.w / 2),
    y: Math.round(off.y + box.y + box.h / 2),
  };
  const aim = await page.evaluate(
    ([x, y]) => {
      const el = document.elementFromPoint(x, y);
      const strip = document.querySelector(".manage-tabs");
      return {
        inside: !!el && !!strip && strip.contains(el),
        tag: el?.tagName ?? null,
        cls: el?.className ?? null,
      };
    },
    [box.x + box.w / 2, box.y + box.h / 2],
  );
  note("aim point inside manage tabs", aim.inside, { point, box, aim });
  if (!aim.inside) throw new Error("aim point is not inside .manage-tabs");

  // ---- event recorder (bubble phase, after the app's capture takeover) ------
  await page.evaluate(() => {
    window.__hprobeWheel?.cleanup?.();
    const state = { events: [] };
    const record = (event) => {
      state.events.push({
        dx: event.deltaX,
        dy: event.deltaY,
        shift: event.shiftKey,
        prevented: event.defaultPrevented,
        trusted: event.isTrusted,
      });
    };
    window.addEventListener("wheel", record);
    window.__hprobeWheel = {
      state,
      reset: () => {
        state.events = [];
      },
      cleanup: () => window.removeEventListener("wheel", record),
    };
  });

  const readLeft = () =>
    page.evaluate(() => Math.round(document.querySelector(".manage-tabs")?.scrollLeft ?? 0));
  const park = async () => {
    const at = Math.min(100, Math.floor(metrics.max / 2));
    await page.evaluate((value) => {
      const strip = document.querySelector(".manage-tabs");
      if (strip instanceof HTMLElement) strip.scrollLeft = value;
    }, at);
    await sleep(80);
    return at;
  };

  py("move", point.x, point.y);
  await sleep(80);
  for (const gesture of GESTURES) {
    const before = await park();
    await page.evaluate(() => window.__hprobeWheel.reset());
    const sent = py(...gesture.args.slice(0, 1), point.x, point.y, gesture.args[1], 1, 0);
    await sleep(420);
    const after = await readLeft();
    const events = await page.evaluate(() => window.__hprobeWheel.state.events);
    const moved = after - before;
    const directionOk = gesture.expected === "right" ? moved > 0 : moved < 0;
    const entry = {
      name: gesture.name,
      expected: gesture.expected,
      before,
      after,
      moved,
      directionOk,
      sent,
      events,
    };
    result.gestures.push(entry);
    note(`${gesture.name} moves ${gesture.expected}`, directionOk, entry);
  }
} catch (err) {
  result.error = String(err?.stack ?? err);
  log("ERROR", result.error);
} finally {
  if (page && saved) {
    await page
      .evaluate((previous) => {
        const strip = document.querySelector(".manage-tabs");
        if (strip instanceof HTMLElement) strip.style.cssText = previous.stripStyle ?? "";
        window.__hprobeWheel?.cleanup?.();
        if (window.__hprobeCleanup) window.__hprobeCleanup();
        const active = document.querySelector(".tab-active")?.getAttribute("data-testid");
        if (previous.activeTab && active !== previous.activeTab) {
          document.querySelector(`[data-testid="${previous.activeTab}"]`)?.click();
        }
      }, saved)
      .catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
  writeFileSync(OUT, JSON.stringify(result, null, 2), "utf8");
  const failed = result.checks.filter((check) => check.ok === false).length;
  log(`\nwritten ${OUT}`);
  log(`SUMMARY: ${result.checks.length - failed} ok, ${failed} failed`);
  process.exitCode = result.error || failed ? 1 : 0;
}
