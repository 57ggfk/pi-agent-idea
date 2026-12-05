/*
 * Real-machine probe (IDEA): the composer's "+" menu inside a real IDE.
 *
 * The Playwright suite runs in Chromium; this runs in the IDE's own JCEF,
 * where the scrollbar width and the tool window differ — the case the
 * geometry rules exist for (FR-9).
 *
 * Usage: node scripts/probe-plus-menu-real.mjs
 */

const targets = await (await fetch("http://127.0.0.1:9222/json/list")).json();
const page = targets.find((t) => t.type === "page" && t.url.includes("127.0.0.1"));
if (!page) {
  console.error("PROBE FAIL: the Pi Agent page is not among the CDP targets");
  process.exit(1);
}
console.log("attached:", page.url.slice(0, 60));

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error("ws")); });
let seq = 0;
const pend = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
};
const ev = async (expression) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
  const res = await new Promise((r) => pend.set(id, r));
  if (res.exceptionDetails) return "EXC: " + String(res.exceptionDetails.exception?.description).slice(0, 160);
  return res.result?.value;
};
const wait = async (expr, ms = 30_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) if (await ev(`Boolean(${expr})`)) return true;
  return false;
};

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
};

await wait(`!!document.querySelector('[data-testid="composer-input"]')`, 60_000);

// 1. the "+" button opens the menu.
await ev(`document.querySelector('[data-testid="plus-menu-btn"]').click()`);
const opened = await wait(`!!document.querySelector('[data-testid="plus-menu"]')`, 10_000);
check("the plus menu opens", opened);

// 2. the geometry — the menu must stay inside the tool window and must
//    not lie on top of the input.
const geo = await ev(`(() => {
  const app = document.querySelector(".app").getBoundingClientRect();
  const menu = document.querySelector('[data-testid="plus-menu"]').getBoundingClientRect();
  const input = document.querySelector('[data-testid="composer-input"]').getBoundingClientRect();
  return JSON.stringify({
    app: { l: app.left, t: app.top, r: app.right, b: app.bottom },
    menu: { l: menu.left, t: menu.top, r: menu.right, b: menu.bottom },
    input: { t: input.top, b: input.bottom },
  });
})()`);
console.log("  geometry:", geo);
const g = JSON.parse(geo);
check("the menu stays inside the tool window",
  g.menu.l >= g.app.l && g.menu.r <= g.app.r && g.menu.t >= g.app.t && g.menu.b <= g.app.b,
  "menu " + JSON.stringify(g.menu) + " vs app " + JSON.stringify(g.app));
check("the menu does not cover the input", g.menu.b <= g.input.t + 1,
  "menu bottom " + g.menu.b + " vs input top " + g.input.t);

// 3. the entries.
const kinds = await ev(`JSON.stringify([...document.querySelectorAll('[data-testid="plus-menu-item"]')]
  .map((el) => el.getAttribute("data-kind") + ":" + el.getAttribute("data-id")))`);
console.log("  entries:", kinds);
// The panel's own numbers: a dropdown that fills the tool window is not a
// dropdown, and a list that scrolls away from its group heading loses the
// reader. Both are measured on the real IDE, not guessed.
console.log("  panel:", await ev(`JSON.stringify((() => {
  const app = document.querySelector(".app").getBoundingClientRect();
  const menu = document.querySelector('[data-testid="plus-menu"]');
  const box = menu.getBoundingClientRect();
  return {
    app: { w: Math.round(app.width), h: Math.round(app.height) },
    panel: { w: Math.round(box.width), h: Math.round(box.height) },
    heightShare: Math.round((box.height / app.height) * 1000) / 10,
    innerScroll: menu.scrollHeight > menu.clientHeight,
    contentHeight: menu.scrollHeight,
    visibleHeight: menu.clientHeight,
    entries: menu.querySelectorAll('[data-testid="plus-menu-item"]').length,
  };
})())`));
const list = JSON.parse(kinds);
check("the menu lists the actions and the commands",
  list.some((k) => k.startsWith("attach")) &&
  list.some((k) => k.startsWith("file-ref")) &&
  list.some((k) => k.startsWith("command")),
  list.length + " entries");

const sections = await ev(`JSON.stringify([...document.querySelectorAll('[data-testid="plus-menu-section-title"]')]
  .map((el) => el.textContent))`);
console.log("  sections:", sections);

// 4. the keyboard: Escape closes the menu.
await ev(`document.querySelector('[data-testid="composer-input"]').focus()`);
await ev(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
await ev(`document.querySelector('[data-testid="composer-input"]')
  .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
const closed = await ev(`document.querySelectorAll('[data-testid="plus-menu"]').length`);
check("Escape closes the menu", closed === 0, closed + " menus left");

// 5. the real skill list — the mock pi ships none, so the group is
//    absent; what matters is that the menu did not break on it.
await ev(`document.querySelector('[data-testid="plus-menu-btn"]').click()`);
await wait(`!!document.querySelector('[data-testid="plus-menu"]')`, 5_000);
const skillNotice = await ev(`document.querySelector('[data-testid^="plus-menu-plus.section.skill"]')?.textContent ?? ""`);
console.log("  skill notice:", JSON.stringify(skillNotice));

const failed = results.filter((r) => !r.ok);
console.log("RESULT:", failed.length === 0 ? "PASS" : "FAIL — " + failed.map((f) => f.name).join(", "));
ws.close();
process.exit(failed.length === 0 ? 0 : 1);
