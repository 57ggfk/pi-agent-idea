import { writeFileSync } from "node:fs";

const list = await (await fetch("http://127.0.0.1:9223/json/list")).json();
const page = list.find((t) => t.type === "page" && t.title === "Pi Agent");
if (!page) throw new Error("Pi Agent page not found");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
const call = (method, params = {}) => new Promise((resolve) => {
  const myId = ++id;
  pending.set(myId, resolve);
  ws.send(JSON.stringify({ id: myId, method, params }));
});
async function evaluate(expression) {
  const r = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.result.exceptionDetails) return "EXCEPTION";
  return r.result.result.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail: detail || "" });
  console.log((pass ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

const SEL = {
  plusBtn: '[data-testid="plus-menu-btn"]',
  plusMenu: '[data-testid="plus-menu"]',
  plusItem: '[data-testid="plus-menu-item"]',
  submenu: '[data-testid="plus-submenu"]',
  submenuItem: '[data-testid="plus-submenu-item"]',
  search: '[data-testid="plus-submenu-search"]',
  noMatch: '[data-testid="plus-submenu-no-match"]',
  card: '[data-testid="hover-info-card"]',
  input: '[data-testid="composer-input"]',
  skillTrigger: '[data-submenu="skill-submenu"]',
  cmdTrigger: '[data-submenu="command-submenu"]',
};

async function click(sel) {
  await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) { el.click(); return 1; } return 0; })()`);
  await sleep(350);
}
async function hover(sel) {
  await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 0; el.dispatchEvent(new MouseEvent('pointerover', {bubbles:true})); el.dispatchEvent(new MouseEvent('mouseover', {bubbles:true})); return 1; })()`);
  await sleep(500);
}
async function key(target, k) {
  await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(target)}) || document.activeElement; if (!el) return 0; el.dispatchEvent(new KeyboardEvent('keydown', {key:${JSON.stringify(k)}, bubbles:true, cancelable:true})); el.dispatchEvent(new KeyboardEvent('keyup', {key:${JSON.stringify(k)}, bubbles:true})); return 1; })()`);
  await sleep(250);
}
async function fill(sel, val) {
  await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 0; const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setter.call(el, ${JSON.stringify(val)}); el.dispatchEvent(new Event('input', {bubbles:true})); return 1; })()`);
  await sleep(300);
}
async function dump(sel) {
  return await evaluate(`(() => { const els = document.querySelectorAll(${JSON.stringify(sel)}); return JSON.stringify({count: els.length, items: Array.from(els).slice(0, 8).map((e) => (e.getAttribute('data-kind') || '') + ':' + (e.querySelector('.plus-menu-item-label') ? e.querySelector('.plus-menu-item-label').textContent : e.textContent.slice(0, 40)))}); })()`);
}
async function text(sel) {
  return await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent : ''; })()`);
}
async function rectInApp(sel) {
  return JSON.parse(await evaluate(`(() => { const a = document.querySelector('.app'); const e = document.querySelector(${JSON.stringify(sel)}); if (!a || !e) return null; const ar = a.getBoundingClientRect(); const r = e.getBoundingClientRect(); return JSON.stringify({inside: r.left >= ar.left - 1 && r.right <= ar.right + 1 && r.top >= ar.top - 1 && r.bottom <= ar.bottom + 1}); })()`));
}
async function shot(name) {
  const r = await call("Page.captureScreenshot", { format: "png" });
  if (r.result.data) { writeFileSync(name, Buffer.from(r.result.data, "base64")); console.log("saved " + name); }
}

console.log("=== F1 user flow: top level ===");
await click(SEL.plusBtn);
let top = JSON.parse(await dump(SEL.plusItem));
record("F1.1 plus menu has exactly 4 entries", top.count === 4, JSON.stringify(top.items));
const order = await evaluate(`(() => Array.from(document.querySelectorAll(${JSON.stringify(SEL.plusItem)})).map((e) => e.getAttribute('data-kind')))()`);
record("F1.2 order attach/file-ref/skill/command",
  JSON.stringify(order) === JSON.stringify(["attach", "file-ref", "skill-submenu", "command-submenu"]),
  JSON.stringify(order));
record("F1.3 plus menu inside .app", !!(await rectInApp(SEL.plusMenu)).inside === true, "");

console.log("=== F2 skill submenu ===");
await click(SEL.skillTrigger);
let sub = JSON.parse(await dump(SEL.submenuItem));
record("F2.1 skill submenu lists entries", sub.count > 0, JSON.stringify(sub.items.slice(0, 6)));
const hook = JSON.parse(await evaluate(`(() => { const active = document.activeElement; return JSON.stringify({sub: !!document.querySelector(${JSON.stringify(SEL.submenu)}), activeIsSearch: active ? active.getAttribute('data-testid') : null}); })()`));
record("F2.2 submenu mounted + search focused", hook.sub && hook.activeIsSearch === "plus-submenu-search", JSON.stringify(hook));
record("F2.3 submenu inside .app", (await rectInApp(SEL.submenu)).inside === true, "");

console.log("=== F3 search ===");
const firstName = await evaluate(`(() => { const ls = Array.from(document.querySelectorAll(${JSON.stringify(SEL.submenuItem)} .plus-menu-item-label')); return ls.length ? ls[0].textContent : ''; })()`);
const skillsAll = sub.count;
await fill(SEL.search, firstName.split(/[ _-]/)[0]);
let afterQuery = JSON.parse(await dump(SEL.submenuItem));
record("F3.1 keyword keeps matching entries", afterQuery.count >= 1, firstName + " -> " + JSON.stringify(afterQuery.items.slice(0, 5)));
await fill(SEL.search, "zzz zzz nothing matches this");
record("F3.2 no-match line", /No matching|没有匹配/.test(await text(SEL.noMatch)), await text(SEL.noMatch));
await fill(SEL.search, "");
let cleared = JSON.parse(await dump(SEL.submenuItem));
record("F3.3 clearing restores the list", cleared.count === skillsAll, cleared.count + " vs " + skillsAll);
await shot("realmachine-shot-f3.png");

console.log("=== F4 hover card ===");
const anyId = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(SEL.submenuItem)}); return e ? e.getAttribute('data-id') : ''; })()`);
await hover(SEL.submenuItem + '[data-id="' + anyId + '"]');
const cardText = await text(SEL.card);
record("F4.1 card visible with content", !!cardText && cardText.length > 5, JSON.stringify(cardText));
record("F4.2 card inside .app", (await rectInApp(SEL.card)).inside === true, "");
record("F4.3 skill card carries path+source+scope",
  /Path|路径/.test(cardText) && /Source|来源/.test(cardText) && /Scope|层级/.test(cardText),
  JSON.stringify(cardText));
const pathVal = await evaluate(`(() => { const e = document.querySelector('.hover-info-card-path'); return e ? e.textContent : ''; })()`);
record("F4.4 path form non-empty (relative/~/full by rule)", pathVal.length > 0, pathVal);
await shot("realmachine-shot-f4.png");

console.log("=== F5 keyboard ===");
await fill(SEL.search, "");
await key(SEL.search, "ArrowDown");
record("F5.1 ArrowDown moves highlight", !!(await text('[data-highlighted="true"][data-testid="plus-submenu-item"]')).length > 0, "");
await key(SEL.search, "Enter");
const draft = await evaluate(`(() => document.querySelector(${JSON.stringify(SEL.input)}).value)()`);
record("F5.2 Enter inserts /skill: token", draft.startsWith("/skill:"), JSON.stringify(draft));
record("F5.3 insert closes the whole menu", (await evaluate(`(() => !!document.querySelector(${JSON.stringify(SEL.plusMenu)}))()`)) === false, "");

console.log("=== N1 negative ===");
await click(SEL.plusBtn);
await click(SEL.cmdTrigger);
let cmds = JSON.parse(await dump(SEL.submenuItem));
record("N1.1 command submenu lists entries incl. built-ins", cmds.count >= 5, JSON.stringify(cmds.items.slice(0, 5)));
const builtinLine = cmds.items.find((i) => i.startsWith("command:"));
if (builtinLine) {
  const bName = builtinLine.split(":")[1];
  await hover(SEL.submenuItem + '[data-id="' + bName + '"]');
  const card2 = await text(SEL.card);
  record("N1.2 built-in card shows source+description", /builtin/i.test(card2) && card2.length > bName.length + 12, JSON.stringify(card2));
}
await click(SEL.skillTrigger);
const back = await evaluate(`(() => document.querySelector(${JSON.stringify(SEL.submenu)}) ? document.querySelector(${JSON.stringify(SEL.submenu)}).getAttribute('data-kind') : null)()`);
record("N1.3 trigger switches submenu to skills", back === "skill", back);
await key(SEL.search, "Escape");
record("N1.4 first Esc closes submenu only",
  (await evaluate(`(() => !!document.querySelector(${JSON.stringify(SEL.plusMenu)}))()`)) === true, "");
await key(SEL.input, "Escape");
record("N1.5 second Esc closes plus menu",
  (await evaluate(`(() => !!document.querySelector(${JSON.stringify(SEL.plusMenu)}))()`)) === false, "");
await click(SEL.plusBtn);
await click(SEL.cmdTrigger);
await evaluate(`(() => { const el = document.querySelector('[data-testid="empty-state"]'); if (el) el.click(); })()`);
await sleep(400);
record("N1.6 click outside closes everything",
  (await evaluate(`(() => document.querySelector(${JSON.stringify(SEL.plusMenu)}) || document.querySelector(${JSON.stringify(SEL.submenu)}) ? 1 : 0)()`)) === 0, "");

console.log("=== N2 abnormal ===");
await click(SEL.plusBtn);
await click(SEL.skillTrigger);
await fill(SEL.search, "(.+)*".repeat(30));
record("N2.1 regex-special long query: no crash",
  (await evaluate(`(() => !!document.querySelector(${JSON.stringify(SEL.submenu)}))()`)) === true, "submenu alive");
const descOnly = await evaluate(`(() => { const items = Array.from(document.querySelectorAll(${JSON.stringify(SEL.submenuItem)})); const words = {}; items.forEach((e) => { const d = (e.querySelector('.plus-menu-item-desc') || {textContent:''}).textContent; d.split(/\\s+/).forEach((w) => { if (w.length > 6) words[w] = (words[w]||0)+1; }); }); return JSON.stringify(Object.entries(words).filter(([w,c])=>c===1).slice(0,5)); })()`);
if (descOnly && descOnly !== "[]") {
  const probeWord = JSON.parse(descOnly)[0][0];
  await fill(SEL.search, probeWord);
  const probed = JSON.parse(await dump(SEL.submenuItem));
  record("N2.2 description-only word: no hits", probed.count === 0, probeWord + " -> " + JSON.stringify(probed.items));
} else {
  record("N2.2 description-only word: no hits", true, "no unique description word to probe");
}
await fill(SEL.search, "");
await key(SEL.search, "Enter");
const d2 = await evaluate(`(() => document.querySelector(${JSON.stringify(SEL.input)}).value)()`);
record("N2.3 Enter with restored list inserts", d2.length > 0, JSON.stringify(d2));
await click(SEL.plusBtn);
const t1 = await evaluate(`(() => !!document.querySelector(${JSON.stringify(SEL.plusMenu)}))()`);
await click(SEL.plusBtn);
const t2 = await evaluate(`(() => !!document.querySelector(${JSON.stringify(SEL.plusMenu)}))()`);
record("N2.4 plus button toggles", t1 === true && t2 === false, t1 + "/" + t2);

const failed = results.filter((r) => !r.pass);
console.log("=== SUMMARY: " + (results.length - failed.length) + "/" + results.length + " passed ===");
writeFileSync("realmachine-report.json", JSON.stringify(results, null, 2));
ws.close();