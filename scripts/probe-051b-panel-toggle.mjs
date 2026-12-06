// Check panel state; click the toggle only if it is closed, then verify.
const CDP_HTTP = "http://127.0.0.1:9222";
const targets = await (await fetch(`${CDP_HTTP}/json/list`)).json();
const page = targets.filter((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1")).at(-1);
if (!page) { console.error("no Pi Agent page target"); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0; const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  }
};
const send = (method, params = {}) => {
  const id = ++seq; ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej }));
};
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval failed");
  return r.result?.value;
};
const state = () => evaluate(`(() => {
  const p = document.querySelector('[data-testid="status-panel"]');
  const btn = document.querySelector('[data-testid="status-panel-btn"]');
  return { open: !!p, btnRect: btn ? JSON.stringify(btn.getBoundingClientRect()) : null };
})()`);

let s = await state();
console.log("before:", s);
if (!s.open && s.btnRect) {
  const b = JSON.parse(s.btnRect);
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await new Promise((r) => setTimeout(r, 1000));
  s = await state();
}
console.log("after:", s);
if (s.open) {
  const info = await evaluate(`(() => {
    const p = document.querySelector('[data-testid="status-panel"]');
    return JSON.stringify([...p.querySelectorAll('.panel-section')].map((el) => ({
      t: el.getAttribute('data-testid'),
      expanded: el.querySelector('.panel-section-head')?.getAttribute('aria-expanded'),
    })));
  })()`);
  console.log("sections:", info);
}
process.exit(s.open ? 0 : 1);
