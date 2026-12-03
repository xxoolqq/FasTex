// End-to-end check of the running FasTex window through WebView2's CDP.
//
//   set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9334
//   start the app, then: node scripts/check/verify-app.mjs 9334
//   node scripts/check/verify-app.mjs 9334 --typeset
//
// The default run is read-only: it checks the shell (menus, tabs, the token
// the API requires), the table designer's own modules, and the reference
// page, then leaves the document alone. `--typeset` adds the slower check
// that a keystroke in the editor reaches the PDF, which edits the open
// document (it inserts a marker line and leaves it).
const port = process.argv[2] ?? "9334";
const typeset = process.argv.includes("--typeset");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const p = list.find((x) => x.type === "page" && x.url.startsWith("http://127.0.0.1:17817"));
      if (p) return p;
    } catch {}
    await sleep(1000);
  }
  throw new Error("no FasTex page");
}

const page = await pageTarget();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const waiting = new Map();
const exceptions = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && waiting.has(d.id)) {
    waiting.get(d.id)(d);
    waiting.delete(d.id);
    return;
  }
  if (d.method === "Runtime.exceptionThrown") {
    exceptions.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
  }
};
const send = (method, params = {}) =>
  new Promise((ok) => {
    const n = ++id;
    waiting.set(n, ok);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
/** Evaluate in the page; a thrown error comes back as `{ error }`. */
const ev = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description ?? "threw" };
  return r.result?.result?.value;
};

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail)}`}`);
};

await send("Runtime.enable");
await send("Page.bringToFront");

// The page and its shell (the shell is what brand-web.mjs injects).
let booted = false;
for (let i = 0; i < 40 && !booted; i++) {
  booted = await ev(`!!document.querySelector(".fx-menu-btn") && !!document.querySelector(".cm-editor")`);
  if (!booted) await sleep(500);
}
check("page: title bar and editor mounted", booted);

// Menus: exactly what desktop/menus.json defines, in its order.
const { promises: fs } = await import("node:fs");
const path = await import("node:path");
const { fileURLToPath } = await import("node:url");
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const spec = JSON.parse(await fs.readFile(path.join(project, "desktop/chrome/menus.json"), "utf8"));
const labels = spec.menus.map((menu) => menu.label);
const drawn = await ev(`JSON.stringify([...document.querySelectorAll(".fx-menu-btn")].map((b) => b.textContent))`);
check("menus: drawn as menus.json", drawn === JSON.stringify(labels), { drawn: JSON.parse(drawn ?? "[]"), want: labels });

// Each menu's items, opened and closed in turn.
for (const menu of spec.menus) {
  const want = menu.items.filter((item) => item !== "-").map((item) => item.label);
  const got = await ev(`(async () => {
    const button = [...document.querySelectorAll(".fx-menu-btn")].find((b) => b.textContent === ${JSON.stringify(menu.label)});
    button.click();
    await new Promise((r) => setTimeout(r, 120));
    const items = [...document.querySelectorAll(".fx-pop .fx-pop-label")].map((l) => l.textContent);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    return JSON.stringify(items);
  })()`);
  const parsed = got?.error ? [] : JSON.parse(got ?? "[]");
  check(`menu “${menu.label}”: items`, JSON.stringify(parsed) === JSON.stringify(want), { got: parsed, want });
}

// Every page registered its tab, in load order (the panels load after the
// bar, and MathLive's bundle is large, so this waits).
let tabs = "[]";
for (let i = 0; i < 60 && JSON.parse(tabs).length < 4; i++) {
  tabs = await ev(`JSON.stringify([...document.querySelectorAll(".fx-tab-label")].map((l) => l.textContent))`);
  if (JSON.parse(tabs ?? "[]").length >= 4) break;
  await sleep(500);
}
check(
  "tabs: the editor and every page register themselves",
  tabs === JSON.stringify(["编辑器", "表格", "MathLive 公式", "参考资源"]),
  JSON.parse(tabs ?? "[]"),
);

// The API answers the page itself, and refuses another site's page: the
// request below carries the Origin a browser would put on a cross-site POST.
const served = await ev(`fetch("/api/desktop/menu-state").then((r) => r.status)`);
const foreign = await fetch(`http://127.0.0.1:17817/api/desktop/menu-state`, {
  headers: { Origin: "https://evil.example" },
}).then((r) => r.status);
check("api: the page's own request is served", served === 200, served);
check("api: another site's request is refused", foreign === 403, foreign);

// The preferences sheet: 帮助 → 偏好设置… opens a modal with a category column
// on the left and the selected category's settings on the right. The engine
// choice is saved through /api/desktop/prefs and published for new documents.
const prefs = await ev(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const before = await (await fetch("/api/desktop/prefs")).json();

  const help = [...document.querySelectorAll(".fx-menu-btn")].find((b) => b.textContent === "帮助");
  help.click();
  await wait(200);
  const item = [...document.querySelectorAll(".fx-pop-item")].find((b) => b.textContent.includes("偏好设置"));
  if (!item) return { error: "no preferences item" };
  item.click();
  await wait(700);

  const back = document.querySelector(".fx-modal-back");
  const sheet = document.querySelector(".fx-prefs");
  const nav = sheet?.querySelector(".fx-prefs-nav")?.getBoundingClientRect();
  const pane = sheet?.querySelector(".fx-prefs-pane")?.getBoundingClientRect();
  const opened = {
    visible: Boolean(back) && !back.hidden,
    title: sheet?.querySelector("h2")?.textContent,
    categories: [...(sheet?.querySelectorAll(".fx-prefs-tab") ?? [])].map((b) => b.textContent),
    selected: sheet?.querySelector(".fx-prefs-tab")?.getAttribute("aria-selected"),
    engines: [...(sheet?.querySelectorAll("#fx-pref-engine option") ?? [])].map((o) => o.value),
    engine: sheet?.querySelector("#fx-pref-engine")?.value,
    // Left column beside the right pane, not stacked.
    columns: Boolean(nav && pane) && pane.left >= nav.right - 1,
  };

  // Choose another engine, then put the old one back.
  const select = sheet.querySelector("#fx-pref-engine");
  const other = before.defaultEngine === "xelatex" ? "pdflatex" : "xelatex";
  select.value = other;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(600);
  const saved = await (await fetch("/api/desktop/prefs")).json();
  const published = window.fastexPrefs?.defaultEngine;

  select.value = before.defaultEngine;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(600);
  const restored = await (await fetch("/api/desktop/prefs")).json();

  // Escape closes it.
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(200);
  const closed = document.querySelector(".fx-modal-back")?.hidden === true;

  return { ...opened, other, savedEngine: saved.defaultEngine, published, restoredEngine: restored.defaultEngine, closed };
})()`);
check(
  "preferences: 帮助 → 偏好设置 opens a two-column sheet",
  prefs?.visible === true &&
    prefs?.title === "偏好设置" &&
    JSON.stringify(prefs?.categories) === JSON.stringify(["通用"]) &&
    prefs?.selected === "true" &&
    prefs?.columns === true,
  prefs,
);
// The project location row exists and its picker is POST-only: a GET must not
// open the native folder dialog (which no automated run could close).
const location = await ev(`(async () => {
  window.fastexPrefs.open();
  await new Promise((r) => setTimeout(r, 400));
  const sheet = document.querySelector(".fx-prefs");
  const row = sheet?.querySelector(".fx-prefs-row");
  const button = [...(row?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "更改…");
  const path = row?.querySelector(".fx-prefs-path")?.textContent ?? "";
  const get = await fetch("/api/desktop/prefs/relocate");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await new Promise((r) => setTimeout(r, 200));
  return {
    hasButton: Boolean(button) && button.disabled === false,
    path,
    getStatus: get.status,
    closed: document.querySelector(".fx-modal-back")?.hidden === true,
  };
})()`);
check(
  "preferences: the project location can be changed (POST-only picker)",
  location?.hasButton === true && /[\\/]projects$/.test(location?.path ?? "") && location?.getStatus === 405 && location?.closed === true,
  location,
);

check(
  "preferences: the engine choice is saved and published",
  JSON.stringify(prefs?.engines) === JSON.stringify(["auto", "pdflatex", "xelatex"]) &&
    prefs?.savedEngine === prefs?.other &&
    prefs?.published === prefs?.other &&
    prefs?.restoredEngine === prefs?.engine &&
    prefs?.closed === true,
  prefs,
);

// The table designer's split modules, exercised through the page.
const modules = await ev(`(async () => {
  const parse = await import("/panels/tables/parse.js");
  const num = await import("/panels/tables/number-format.js");
  const hl = await import("/panels/tables/highlight.js");
  const latex = "\\\\begin{tabular}{|l|c|}\\\\hline a & b \\\\\\\\ c & d \\\\\\\\ \\\\hline \\\\end{tabular}";
  const parsed = parse.parseLatexTable(latex);
  return {
    csv: JSON.stringify(parse.parseCsv('a,b\\n"1,2",3')),
    rows: parsed.rows.map((r) => r.map((c) => c.text)),
    bars: parsed.bars,
    aligns: parsed.aligns,
    formats: num.NUMBER_FORMATS.length,
    german: num.formatNumberText("1234.5678", num.NUMBER_FORMATS[3]),
    exponential: num.formatNumberText("1234.5", num.NUMBER_FORMATS[4]),
    html: hl.highlight("\\\\begin{table}"),
  };
})()`);
check("tables: CSV with a quoted comma", modules?.csv === JSON.stringify([["a", "b"], ["1,2", "3"]]), modules?.csv);
check(
  "tables: LaTeX parsed back into rows",
  JSON.stringify(modules?.rows) === JSON.stringify([["a", "b"], ["c", "d"]]),
  modules?.rows,
);
check("tables: column spec (bars, letters)", JSON.stringify(modules?.bars) === "[0,1,2]" && JSON.stringify(modules?.aligns) === '["l","c"]', {
  bars: modules?.bars,
  aligns: modules?.aligns,
});
check("tables: number formats", modules?.formats === 5 && modules?.german === "1.234,57" && modules?.exponential === "1.234500e+3", {
  formats: modules?.formats,
  german: modules?.german,
  exponential: modules?.exponential,
});
check("tables: code highlighting", String(modules?.html).includes('class="tk-cmd"'), modules?.html);

// The table menu bar: the drawn menus must match the structure in
// panels/tables/menus.js item for item, and every name it refers to must have
// a handler (the panel audits that itself at startup).
const tableMenus = await ev(`(async () => {
  const { MENUS } = await import("/panels/tables/menus.js");
  const toggles = [...document.querySelectorAll(".tg-menu-toggle")];
  const drawn = [];
  for (const toggle of toggles) {
    toggle.click();
    await new Promise((r) => setTimeout(r, 120));
    drawn.push({
      label: toggle.textContent.trim(),
      items: [...document.querySelectorAll(".tg-menu-pop .tg-mi-label")].map((l) => l.textContent),
    });
    document.body.click();
    await new Promise((r) => setTimeout(r, 80));
  }
  return {
    audit: window.fastexTableMenus ?? null,
    drawn,
    want: MENUS.map((menu) => ({
      label: menu.label,
      items: menu.items.filter((entry) => entry !== "-").map((entry) => entry.label),
    })),
  };
})()`);
check(
  "tables menus: drawn items match menus.js",
  JSON.stringify(tableMenus?.drawn) === JSON.stringify(tableMenus?.want),
  { drawn: tableMenus?.drawn, want: tableMenus?.want },
);
check(
  "tables menus: every name resolves, nothing unused",
  Array.isArray(tableMenus?.audit?.missing) &&
    tableMenus.audit.missing.length === 0 &&
    tableMenus.audit.unused.length === 0,
  tableMenus?.audit,
);

// The designer tab: a 3×3 grid at its default size, the options panel and the
// guide. The table is rebuilt through File / New table first, so a rerun does
// not depend on what an earlier run (or a manual session) left behind.
const designer = await ev(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.fastexTabs.show("tables");
  for (let i = 0; i < 40 && !document.querySelector(".tg-table"); i++) await wait(100);
  const toggle = (label) => [...document.querySelectorAll(".tg-menu-toggle")].find((b) => b.textContent.trim() === label);
  const pick = async (menu, item) => {
    // A second click on the open menu's button would close it, so dismiss first.
    document.body.click();
    await wait(120);
    toggle(menu).click();
    await wait(150);
    const entry = [...document.querySelectorAll(".tg-menu-item")].find((x) => x.textContent.includes(item));
    if (!entry) return false;
    entry.click();
    await wait(350);
    return true;
  };
  await pick("File", "New table");
  const dialog = document.querySelector(".tg-modal");
  if (dialog) {
    const inputs = dialog.querySelectorAll("input");
    inputs[0].value = "3";
    inputs[1].value = "3";
    [...dialog.querySelectorAll("button")].find((b) => /Create/.test(b.textContent))?.click();
    await wait(400);
  }
  const out = {
    cells: document.querySelectorAll("td.tg-cell").length,
    guide: document.querySelectorAll(".tg-guide-body h2").length,
    options: document.querySelectorAll("#fx-tables .tg-output").length,
    // The code pane may open with a required-packages comment; only the
    // environment matters here.
    hasTableEnv: /\\\\begin\\{table\\}/.test(document.querySelector(".tg-code-src")?.textContent ?? ""),
    code: document.querySelector(".tg-code-src")?.textContent.slice(0, 40),
    collapsed: document.querySelector(".tg-guide")?.classList.contains("collapsed"),
  };
  window.fastexTabs.show("editor");
  return out;
})()`);
check(
  "tables tab: 3×3 grid, options panel and the guide",
  designer?.cells === 9 && designer?.guide === 8 && designer?.options === 1 && designer?.hasTableEnv === true,
  designer,
);

// Cell borders are one pixel, like the site's: a solid line must not be a 2px
// stroke, and the grid's dotted border must be hidden under it (otherwise the
// seam reads as a grey line plus a black one, i.e. 2px again).
const border = await ev(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.fastexTabs.show("tables");
  await wait(200);
  const toggle = (label) => [...document.querySelectorAll(".tg-menu-toggle")].find((b) => b.textContent.trim() === label);
  const pick = async (menu, item) => {
    document.body.click();
    await wait(120);
    toggle(menu).click();
    await wait(150);
    const entry = [...document.querySelectorAll(".tg-menu-item")].find((x) => x.textContent.includes(item));
    if (!entry) return false;
    entry.click();
    await wait(350);
    return true;
  };
  await pick("File", "New table");
  const dialog = document.querySelector(".tg-modal");
  if (dialog) {
    const inputs = dialog.querySelectorAll("input");
    inputs[0].value = "3";
    inputs[1].value = "3";
    [...dialog.querySelectorAll("button")].find((b) => /Create/.test(b.textContent))?.click();
    await wait(400);
  }
  await pick("Table", "Add all borders");
  const td = document.querySelector("td.tg-cell");
  const cs = getComputedStyle(td);
  const shadow = cs.boxShadow;
  const widths = [...shadow.matchAll(/(-?[\\d.]+)px/g)].map((m) => Math.abs(Number(m[1])));
  const sides = [cs.borderTopColor, cs.borderLeftColor, cs.borderBottomColor, cs.borderRightColor];
  const out = {
    shadow,
    widest: widths.length ? Math.max(...widths) : 0,
    sides,
    dottedHidden: sides.every((c) => c === "rgba(0, 0, 0, 0)"),
  };
  // Leave a plain 3×3 behind for the checks that follow.
  await pick("File", "New table");
  const again = document.querySelector(".tg-modal");
  if (again) {
    const inputs = again.querySelectorAll("input");
    inputs[0].value = "3";
    inputs[1].value = "3";
    [...again.querySelectorAll("button")].find((b) => /Create/.test(b.textContent))?.click();
    await wait(400);
  }
  window.fastexTabs.show("editor");
  return out;
})()`);
check(
  "tables borders: a solid line is 1px and hides the dotted grid",
  border?.widest === 1 && border?.dottedHidden === true,
  border,
);

// The options panel's own module: picking Booktabs rewrites the rules, and
// the header folds the panel and, folded, lists what is not at its default.
const opts = await ev(`(async () => {
  const pick = (value) => document.querySelector('.tg-output input[name="tg-opt-style"][value="' + value + '"]');
  if (!pick("booktabs") || !pick("standard")) return { error: "no style choice" };
  // Whatever an earlier run left behind, start from Standard (and expanded).
  const panel = document.querySelector(".tg-output");
  if (panel?.classList.contains("collapsed")) document.querySelector(".tg-output .tg-output-toggle")?.click();
  pick("standard").click();
  await new Promise((r) => setTimeout(r, 200));
  pick("booktabs").click();
  await new Promise((r) => setTimeout(r, 120));
  const code = document.querySelector(".tg-code-src")?.textContent ?? "";
  document.querySelector(".tg-output .tg-output-toggle")?.click();
  await new Promise((r) => setTimeout(r, 120));
  const pane = document.querySelector(".tg-output");
  const folded = { collapsed: pane?.classList.contains("collapsed") === true, summary: pane?.querySelector(".tg-output-summary")?.textContent ?? "" };
  document.querySelector(".tg-output .tg-output-toggle")?.click();
  // Back to the default so the designer is left as it was found.
  pick("standard")?.click();
  await new Promise((r) => setTimeout(r, 120));
  return { toprule: code.includes("\\\\toprule"), ...folded };
})()`);
check("tables options: Booktabs rewrites the rules", opts?.toprule === true, opts);
check(
  "tables options: the header folds and summarises",
  opts?.collapsed === true && /booktabs/.test(opts?.summary ?? ""),
  opts,
);

// The dialogs (dialogs.js) open and cancel without touching the table, and
// find and replace (find.js) opens and reports a miss without editing a cell.
const modals = await ev(`(async () => {
  const menu = (label) => [...document.querySelectorAll(".tg-menu-toggle")].find((b) => b.textContent.trim() === label);
  const pick = async (label, item) => {
    menu(label).click();
    await new Promise((r) => setTimeout(r, 150));
    const entry = [...document.querySelectorAll(".tg-menu-item")].find((x) => x.textContent.includes(item));
    if (!entry) return null;
    entry.click();
    await new Promise((r) => setTimeout(r, 300));
    return document.querySelector(".tg-modal");
  };
  const cancel = (dialog) => {
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Cancel" || b.textContent === "Close")?.click();
  };
  const out = {};
  const fresh = await pick("File", "New table");
  out.newTable = fresh ? { title: fresh.querySelector("h2")?.textContent, inputs: fresh.querySelectorAll("input").length } : null;
  if (fresh) cancel(fresh);
  await new Promise((r) => setTimeout(r, 200));
  out.afterNew = document.querySelectorAll(".tg-modal").length;

  const paste = await pick("File", "Paste table data");
  out.paste = paste ? { title: paste.querySelector("h2")?.textContent, box: !!paste.querySelector("textarea, [contenteditable]") } : null;
  if (paste) cancel(paste);
  await new Promise((r) => setTimeout(r, 200));

  const find = await pick("Edit", "Find and replace");
  const panel = document.querySelector(".tg-fr");
  out.find = { opened: !!panel && !panel.hidden, inputs: panel?.querySelectorAll("input[type=text]").length ?? 0 };
  if (panel && !panel.hidden) {
    const search = panel.querySelector("input[type=text]");
    search.value = "zz-not-in-this-table";
    [...panel.querySelectorAll("button")].find((b) => b.textContent === "Find")?.click();
    await new Promise((r) => setTimeout(r, 250));
    [...panel.querySelectorAll("button")].find((b) => b.textContent === "Close")?.click();
    out.findClosed = panel.hidden;
  }
  out.modalsLeft = document.querySelectorAll(".tg-modal").length;
  return out;
})()`);
check(
  "tables dialogs: New table and Paste open, and cancel cleanly",
  modals?.newTable?.title === "New table" &&
    modals?.newTable?.inputs === 2 &&
    modals?.paste?.box === true &&
    modals?.afterNew === 0 &&
    modals?.modalsLeft === 0,
  modals,
);
check(
  "tables find-and-replace: opens, searches, closes",
  modals?.find?.opened === true && modals?.find?.inputs === 2 && modals?.findClosed === true,
  modals?.find,
);

// Restoring a recent table goes through files.js -> state.js -> the grid.
// A synthetic entry is seeded into the recent list, restored from File /
// Recent tables, and the grid must take its size, text and options (the
// seeded entry asks for Booktabs, which shows up as \\toprule). The list is
// put back afterwards.
const recent = await ev(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const KEY = "fastex.tables.recent";
  const before = localStorage.getItem(KEY);
  const seeded = {
    t: Date.now() - 600000,
    rows: 2,
    cols: 3,
    cells: [
      [{ text: "SEEDED" }, { text: "" }, { text: "" }],
      [{ text: "" }, { text: "second row" }, { text: "" }],
    ],
    aligns: ["l", "l", "l"],
    opts: { style: "booktabs" },
  };
  localStorage.setItem(KEY, JSON.stringify([seeded, ...JSON.parse(before || "[]")]));

  const toggle = (label) => [...document.querySelectorAll(".tg-menu-toggle")].find((b) => b.textContent.trim() === label);
  toggle("File").click();
  await wait(150);
  [...document.querySelectorAll(".tg-menu-item")]
    .find((x) => x.textContent.includes("Recent tables"))
    ?.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
  await wait(350);
  const pops = [...document.querySelectorAll(".tg-menu-pop")];
  const rows = [...(pops[pops.length - 1]?.querySelectorAll(".tg-menu-item") ?? [])];
  const target = rows.find((row) => row.textContent.includes("3 × 2"));
  if (target) target.click();
  await wait(700);

  const cells = [...document.querySelectorAll("td.tg-cell")].map((td) => td.textContent.trim());
  const code = document.querySelector(".tg-code-src")?.textContent ?? "";
  const listAfter = JSON.parse(localStorage.getItem(KEY) || "[]").length;
  const out = {
    listed: Boolean(target),
    cells: cells.length,
    first: cells[0],
    second: cells[4],
    toprule: code.includes("\\\\toprule"),
    savedAfter: listAfter,
  };

  // Leave the recent list as it was found.
  if (before === null) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, before);
  return out;
})()`);
check(
  "tables files: a seeded recent table restores size, text and options",
  recent?.listed === true &&
    recent?.cells === 6 &&
    recent?.first === "SEEDED" &&
    recent?.second === "second row" &&
    recent?.toprule === true,
  recent,
);

const refs = await ev(`(async () => {
  window.fastexTabs.show("refs");
  let frame = null;
  for (let i = 0; i < 60 && !frame; i++) {
    frame = document.querySelector("#fx-refs iframe");
    if (!frame) await new Promise((r) => setTimeout(r, 100));
  }
  if (!frame) return { src: null, cards: 0, groups: 0 };
  for (let i = 0; i < 60 && !frame.contentDocument?.querySelector(".card"); i++) await new Promise((r) => setTimeout(r, 100));
  const doc = frame.contentDocument;
  const mol = [...(doc?.querySelectorAll(".card a[href]") ?? [])].find((a) => a.href.includes("moldraw.com"));
  const out = {
    src: frame.getAttribute("src"),
    cards: doc?.querySelectorAll(".card").length ?? 0,
    groups: doc?.querySelectorAll(".group-title").length ?? 0,
    moldraw: mol?.getAttribute("href") ?? null,
  };
  window.fastexTabs.show("editor");
  return out;
})()`);
check(
  "reference tab: the bundled page loads",
  refs?.src === "panels/refs/useful.html" &&
    refs?.cards === 28 &&
    refs?.groups === 7 &&
    refs?.moldraw === "https://www.moldraw.com/zh/",
  refs,
);

// The source/PDF divider (desktop/chrome/split.js): it sits between the two
// columns, its arrow keys resize them, and a double-click restores 45%.
const split = await ev(`(async () => {
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  let body = document.querySelector(".phx-body");
  let handle = body?.querySelector(":scope > .fx-split");
  for (let i = 0; i < 40 && !handle; i++) {
    await new Promise((r) => setTimeout(r, 100));
    body = document.querySelector(".phx-body");
    handle = body?.querySelector(":scope > .fx-split");
  }
  const ed = body?.querySelector(":scope > .phx-ed");
  const pages = body?.querySelector(":scope > .phx-pages");
  if (!body || !ed || !pages || !handle) return { found: false };
  const saved = localStorage.getItem("fastex.split");
  const width = (el) => el.getBoundingClientRect().width;
  const before = { ed: width(ed), pages: width(pages) };
  handle.focus();
  handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await frame();
  const wider = width(ed) > before.ed + 1 && width(pages) < before.pages - 1;
  handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await frame();
  const tree = body.querySelector(":scope > .phx-tree");
  const treeWidth = tree && getComputedStyle(tree).display !== "none" ? width(tree) : 0;
  const room = body.clientWidth - treeWidth - width(handle);
  const back = Math.abs(width(ed) - room * 0.45) <= 2;
  if (saved === null) localStorage.removeItem("fastex.split");
  else localStorage.setItem("fastex.split", saved);
  return {
    found: true,
    between: ed.nextElementSibling === handle && handle.nextElementSibling === pages,
    role: handle.getAttribute("role"),
    wider,
    back,
    before: Math.round(before.ed),
  };
})()`);
check(
  "editor/PDF divider: sits between them, arrows resize, double-click restores 45%",
  split?.found === true &&
    split?.between === true &&
    split?.role === "separator" &&
    split?.wider === true &&
    split?.back === true,
  split,
);

// Optional: a keystroke reaches the PDF. Edits the open document.
if (typeset) {
  const token = "ZZPHITEXVERIFYZZ";
  const edit = await ev(`(() => {
    const v = document.querySelector(".cm-content")?.cmView?.view;
    if (!v) return { error: "no editor" };
    const t = v.state.doc.toString();
    const opener = "\\\\begin{document}";
    const b = t.indexOf(opener);
    if (b < 0) return { error: "no document body" };
    const i = b + opener.length;
    v.dispatch({ changes: { from: i, to: i, insert: "\\n" + ${JSON.stringify(token)} + "\\n" } });
    return { at: i };
  })()`);
  let seen = false;
  for (let i = 0; i < 45 && !seen; i++) {
    await sleep(1000);
    seen = await ev(`(async () => {
      const s = window.__phitexSession;
      if (!s) return false;
      const r = await s.core.request({ op: "frame", page: 0, scale: 1 });
      const text = (r.json?.text ?? []).map((l) => l.text).join(" ");
      return text.includes(${JSON.stringify(token)});
    })()`);
  }
  check("typeset: a keystroke reaches the PDF", seen, edit);
}

check("no uncaught exceptions", exceptions.length === 0, exceptions.slice(0, 3));

ws.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length ? `VERIFY FAILED (${failed.length}/${results.length})` : `VERIFY OK (${results.length} checks)`}`);
process.exit(failed.length ? 1 : 0);
