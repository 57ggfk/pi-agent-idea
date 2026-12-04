/**
 * 真机走查（PyCharm 2026.3）：管理页「提示词」tab（spec 20261204-013800-prompt-templates）。
 *
 * 前置：PyCharm 2026.3 已装本分支构建（解包进 %APPDATA%\JetBrains\PyCharm2026.3\plugins\
 *       pi-agent-idea\），user vmoptions 带 -Dide.browser.jcef.debug.port=9223 与
 *       -Dpi.agent.autoOpen=true。
 *
 * 用法：node scripts/probe-055-pychar-prompts.mjs [--cdp http://127.0.0.1:9223]
 *
 * 走查：
 *   ① 新 bundle 生效：manage-tab-prompts 存在（防「测到旧代码」陷阱）；
 *   ② 提示词 tab 打开，用户分组列出真实 pi 模板（~/.pi/agent/prompts 下的 5 个）；
 *   ③ 新建：文件真的落到 ~/.pi/agent/prompts/，列表刷新，重载条出现；
 *   ④ 编辑：覆盖写产生 .md.bak，旧内容进 .bak、新内容进 .md；
 *   ⑤ 删除：确认后文件消失、列表刷新；
 *   ⑥ 结束后清理本次造的测试文件。
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const cdpArg = process.argv.indexOf("--cdp");
const CDP = cdpArg > -1 ? process.argv[cdpArg + 1] : "http://127.0.0.1:9223";
const SHOT_DIR = join(process.cwd(), "build", "verify-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });
const PROMPTS_DIR = join(homedir(), ".pi", "agent", "prompts");
const TEST_NAME = "probe-055-check";
const BODY_V1 = "---\ndescription: Probe 055 template\nargument-hint: <args>\n---\n# Probe body\n";
const BODY_V2 = BODY_V1 + "second line\n";

const log = (...a) => console.log(...a);
function fail(message) {
  console.error("PROBE-055 FAIL: " + message);
  try { cleanup(); } catch { /* ignore */ }
  process.exit(1);
}

const targets = await (await fetch(CDP + "/json/list")).json();
const page = targets.find((t) => t.type === "page" && t.url.includes("127.0.0.1"));
if (!page) fail("no Pi Agent page on " + CDP + " — targets: " + targets.map((t) => t.url).join(", "));
log("attached: " + page.url.slice(0, 90));

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = () => reject(new Error("ws connect failed"));
});
let seq = 0;
const pend = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pend.has(msg.id)) {
    pend.get(msg.id)(msg.result);
    pend.delete(msg.id);
  }
};
const send = (method, params) =>
  new Promise((resolve) => {
    const id = ++seq;
    pend.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
const ev = async (expression) => {
  const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) {
    return "EXC: " + String(res.exceptionDetails.exception && res.exceptionDetails.exception.description).slice(0, 300);
  }
  return res.result && res.result.value;
};
const wait = async (expression, ms = 25_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ev("Boolean(" + expression + ")")) return true;
    await sleep(250);
  }
  return false;
};
const q = (sel) => "document.querySelector(" + JSON.stringify(sel) + ")";
const click = async (sel, ms = 15_000) => {
  if (!(await wait("!!" + q(sel), ms))) fail("never appeared: " + sel);
  await ev(q(sel) + ".click()");
  await sleep(150);
};
const setField = async (sel, value) => {
  const out = await ev(
    "(() => { const el = " + q(sel) +
      "; if (!el) return 'no-el';" +
      " const tag = el.tagName;" +
      " const proto = tag === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype" +
      "   : tag === 'SELECT' ? window.HTMLSelectElement.prototype" +
      "   : window.HTMLInputElement.prototype;" +
      " Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, " + JSON.stringify(value) + ");" +
      " el.dispatchEvent(new Event('input', { bubbles: true }));" +
      " el.dispatchEvent(new Event('change', { bubbles: true }));" +
      " return 'ok:' + tag; })()",
  );
  if (!String(out).startsWith("ok")) fail("setField " + sel + " -> " + out);
  await sleep(120);
};
const clickRowButton = async (name, index) => {
  const out = await ev(
    "(() => { const row = " + q('[data-testid="prompts-row"][data-name="' + name + '"]') +
      "; if (!row) return 'no-row';" +
      " const btns = [...row.querySelectorAll('button')];" +
      " const labels = btns.map(b => b.textContent.trim()).join('|');" +
      " if (!btns[" + index + "]) return 'no-btn:' + labels;" +
      " btns[" + index + "].click(); return 'ok:' + labels; })()",
  );
  if (!String(out).startsWith("ok")) fail("clickRowButton " + name + "[" + index + "] -> " + out);
  log("  row buttons: " + String(out).slice(3));
};
const shot = async (name) => {
  const res = await send("Page.captureScreenshot", { format: "png" });
  if (!res || !res.data) return;
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(SHOT_DIR, name), Buffer.from(res.data, "base64"));
  log("  shot -> " + name);
};
function cleanup() {
  for (const suffix of [".md", ".md.bak"]) {
    const p = join(PROMPTS_DIR, TEST_NAME + suffix);
    if (existsSync(p)) {
      rmSync(p, { force: true });
      log("cleaned " + p);
    }
  }
}

try {
  // ① UI 起来了 + 新 bundle 生效
  if (!(await wait(q('[data-testid="composer-input"]'), 40_000))) fail("composer input never appeared");
  log("OK UI booted");
  await click('[data-testid="tab-manage"]');
  if (!(await wait(q('[data-testid="manage-view"]'), 15_000))) fail("manage view did not open");
  if (!(await wait(q('[data-testid="manage-tab-prompts"]'), 10_000))) {
    fail("manage-tab-prompts missing — the IDE is running an OLD bundle");
  }
  log("OK new bundle live (manage-tab-prompts exists)");

  // ② 进提示词 tab
  await click('[data-testid="manage-tab-prompts"]');
  if (!(await wait(q('[data-testid="prompts-panel"]'), 15_000))) fail("prompts panel did not open");
  log("OK prompts tab opened");
  const settled = await wait(
    q('[data-testid="prompts-row"]') + " || " + q('[data-testid="prompts-empty"]'),
    25_000,
  );
  if (!settled) {
    const diag = await ev(
      "JSON.stringify({ html: " + q('[data-testid="prompts-panel"]') + ".innerText.slice(0, 400)," +
      " err: " + q('[data-testid="prompts-failed"]') + " ? " + q('[data-testid="prompts-failed"]') + ".innerText : null })",
    );
    fail("prompts list never settled: " + diag);
  }
  const groups = await ev(
    `JSON.stringify([...document.querySelectorAll('[data-testid^="prompts-group-"]')].map(e => e.textContent.trim()))`,
  );
  const rows = await ev(
    `JSON.stringify([...document.querySelectorAll('[data-testid="prompts-row"]')].map(e => ({ name: e.getAttribute('data-name'), scope: e.getAttribute('data-scope'), text: e.textContent.trim().replace(/\\s+/g, ' ') })))`,
  );
  log("groups: " + groups);
  log("rows: " + rows);
  const parsedRows = JSON.parse(rows);
  const expected = ["commit", "explain", "rename", "review", "tests"];
  for (const name of expected) {
    if (!parsedRows.some((r) => r.name === name)) fail("real pi template missing from the list: " + name);
  }
  if (!parsedRows.every((r) => r.scope === "user")) fail("expected every template in the user scope");
  log("OK 5 real pi templates listed (" + parsedRows.map((r) => r.name).join(", ") + ")");
  await shot("55-pychar-prompts-list.png");

  // ③ 新建
  await click('[data-testid="prompts-new"]');
  if (!(await wait(q('[data-testid="prompts-create"]'), 10_000))) fail("create form did not open");
  await setField('[data-testid="prompts-name"]', TEST_NAME);
  await setField('[data-testid="prompts-scope"]', "user");
  await setField('[data-testid="prompts-draft"]', BODY_V1);
  await click('[data-testid="prompts-create-confirm"]');
  if (!(await wait(q('[data-testid="prompts-row"][data-name="' + TEST_NAME + '"]'), 20_000))) {
    fail("new template row never appeared");
  }
  log("OK new template row rendered");
  const created = join(PROMPTS_DIR, TEST_NAME + ".md");
  if (!existsSync(created)) fail("file did not land on disk: " + created);
  if (readFileSync(created, "utf8") !== BODY_V1) fail("file content differs from what was typed");
  log("OK file on disk: " + created);
  if (!(await wait(q('[data-testid="prompts-reload-bar"]'), 10_000))) fail("reload bar never appeared after save");
  const reloadText = await ev(q('[data-testid="prompts-reload-bar"]') + ".innerText.replace(/\\s+/g, ' ')");
  log("reload bar: " + reloadText);
  await shot("55-pychar-prompts-created.png");

  // ④ 编辑（覆盖 → .bak）
  await clickRowButton(TEST_NAME, 0);
  if (!(await wait(q('[data-testid="prompts-editor-text"]'), 10_000))) fail("editor did not open");
  const loaded = await ev(q('[data-testid="prompts-editor-text"]') + ".value");
  if (loaded !== BODY_V1) fail("editor content differs from the file: " + JSON.stringify(loaded));
  await setField('[data-testid="prompts-editor-text"]', BODY_V2);
  await click('[data-testid="prompts-editor-save"]');
  if (!(await wait("!" + q('[data-testid="prompts-editor-text"]'), 15_000))) fail("editor stayed open after save");
  const bak = join(PROMPTS_DIR, TEST_NAME + ".md.bak");
  if (!existsSync(bak)) fail("no .bak backup after overwrite: " + bak);
  if (readFileSync(bak, "utf8") !== BODY_V1) fail("backup does not hold the previous content");
  if (readFileSync(created, "utf8") !== BODY_V2) fail("file did not take the new content");
  log("OK overwrite produced .md.bak with the old content");
  await shot("55-pychar-prompts-edited.png");

  // ⑤ 删除
  await clickRowButton(TEST_NAME, 1);
  if (!(await wait(q('[data-testid="prompts-confirm"]'), 10_000))) fail("delete confirmation never appeared");
  await click('[data-testid="prompts-delete-confirm"]');
  if (!(await wait("!" + q('[data-testid="prompts-row"][data-name="' + TEST_NAME + '"]'), 15_000))) {
    fail("row stayed after delete");
  }
  if (existsSync(created)) fail("file still on disk after delete: " + created);
  log("OK delete removed the row and the file");
  await shot("55-pychar-prompts-deleted.png");

  cleanup();
  console.log("PROBE-055 PASS: 提示词 tab 真机走查全通过");
  await send("Browser.close").catch(() => {});
  ws.close();
  process.exit(0);
} catch (e) {
  console.error("PROBE-055 ERROR: " + (e && e.stack ? e.stack : String(e)));
  try { cleanup(); } catch { /* ignore */ }
  process.exit(1);
}
