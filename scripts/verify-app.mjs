// End-to-end check of the running PhiTeX window through WebView2's CDP.
//   set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9334
//   start the app, then: node scripts/verify-app.mjs 9334
const port = process.argv[2] ?? "9334";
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
  throw new Error("no PhiTeX page");
}

const page = await pageTarget();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const waiting = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && waiting.has(d.id)) {
    waiting.get(d.id)(d);
    waiting.delete(d.id);
  }
};
const send = (method, params = {}) =>
  new Promise((ok) => {
    const n = ++id;
    waiting.set(n, ok);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
const ev = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.text ?? r.error?.message;
};
const state = async () =>
  ev(`(() => {
    const s = window.__phitexSession;
    const c = document.querySelector("phitex-preview")?.shadowRoot?.querySelector("canvas");
    const g = c?.getContext("2d", { willReadFrequently: true });
    let nw = 0;
    if (g && c) { const d = g.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i] < 250 || d[i+1] < 250 || d[i+2] < 250) nw++; }
    return {
      first: window.phitexFirst ?? null,
      last: window.phitexLast ?? null,
      canvas: c ? { w: c.width, h: c.height, nonwhite: nw } : null,
      building: s?.building ?? null,
      pages: s?.pages ?? null,
      docStart: document.querySelector(".cm-content")?.textContent.slice(0, 40) ?? null,
    };
  })()`);

await send("Runtime.enable");
await send("Page.bringToFront");

let clean = null;
for (let i = 0; i < 90; i++) {
  clean = await state();
  if (clean.canvas && clean.canvas.nonwhite > 100 && clean.pages > 0 && !clean.building) break;
  await sleep(2000);
}
console.log("clean", JSON.stringify(clean, null, 2));

// A unique word inside the body (not before \documentclass), so the page
// text proves the edit was typeset rather than merely typed.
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
  return { at: i, around: t.slice(i - 30, i + 40) };
})()`);
console.log("edit", JSON.stringify(edit, null, 2));

let after = null;
let seen = false;
for (let i = 0; i < 45; i++) {
  await sleep(1000);
  after = await state();
  seen = await ev(`(async () => {
    const s = window.__phitexSession;
    if (!s) return false;
    const r = await s.core.request({ op: "frame", page: 0, scale: 1 });
    const text = (r.json?.text ?? []).map((l) => l.text).join(" ");
    return text.includes(${JSON.stringify(token)});
  })()`);
  if (seen) break;
}
console.log("after", JSON.stringify({ ...after, tokenInPage: seen }, null, 2));

const ok = clean?.canvas?.nonwhite > 100 && seen;
ws.close();
console.log(ok ? "VERIFY OK" : "VERIFY FAILED");
process.exit(ok ? 0 : 1);
