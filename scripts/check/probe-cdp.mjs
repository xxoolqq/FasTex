// A small CDP probe for the running app. Not part of the build.
//   node scripts/check/probe-cdp.mjs [port]
const port = process.argv[2] ?? "9333";
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find((p) => p.type === "page" && p.url.startsWith("http://127.0.0.1:17817"));
if (!page) throw new Error("PhiTeX page not found");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const waiting = new Map();
const logs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && waiting.has(d.id)) {
    waiting.get(d.id)(d);
    waiting.delete(d.id);
  } else if (d.method === "Runtime.consoleAPICalled" || d.method === "Runtime.exceptionThrown" || d.method === "Log.entryAdded") {
    logs.push(d);
  }
};
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) =>
  new Promise((ok) => {
    const n = ++id;
    waiting.set(n, ok);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
const ev = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.text ?? r.error?.message ?? null;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(3000);
const state = await ev(`(() => ({
  href: location.href,
  title: document.title,
  coi: crossOriginIsolated,
  sab: typeof SharedArrayBuffer,
  appChildren: document.querySelector("#app")?.children.length ?? -1,
  bodyText: document.body.innerText.slice(0, 800),
  canvases: document.querySelectorAll("canvas").length,
  first: window.phitexFirst ?? null,
  last: window.phitexLast ?? null,
  phitex: typeof window.phitex,
}))()`);
console.log(JSON.stringify(state, null, 2));
console.log("LOGS", JSON.stringify(logs.slice(-8), null, 2));
ws.close();
