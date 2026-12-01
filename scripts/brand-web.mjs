#!/usr/bin/env node
// Put FasTex's mark and name on the demo page. The page itself stays the
// upstream demo; only the masthead branding is replaced.
//
//   node scripts/brand-web.mjs --web web

import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, "..");
const i = process.argv.indexOf("--web");
const WEB = path.resolve(project, i >= 0 ? process.argv[i + 1] : "web");

await fs.copyFile(
  path.join(project, "desktop/fastex-logo.png"),
  path.join(WEB, "fastex-logo.png"),
);
await fs.copyFile(
  path.join(project, "desktop/fastex-icon.png"),
  path.join(WEB, "fastex-icon.png"),
);

const index = path.join(WEB, "index.html");
let html = await fs.readFile(index, "utf8");
html = html
  .replace(/<title>Try PhiTeX in Your Browser<\/title>/, "<title>FasTex</title>")
  .replace(
    /<meta name="description" content="[^"]*">/,
    '<meta name="description" content="FasTex: edit a LaTeX document and the PDF follows every keystroke. Runs locally; projects are saved in your Documents folder.">',
  )
  .replace(/PhiTeX running in your browser/g, "FasTex running on your desktop")
  .replace(/PhiTeX can't run here/g, "FasTex can't run here")
  .replace(/aria-label="PhiTeX home"/g, 'aria-label="FasTex home"')
  .replace(
    /<link rel="icon" type="image\/svg\+xml" href="favicon\.svg">/,
    '<link rel="icon" type="image/png" href="fastex-icon.png">',
  )
  .replace(
    /<img class="lt" width="25" height="24" src="phitex-mark\.svg" alt="">/,
    '<img class="lt" width="31" height="20" src="fastex-logo.png" alt="">',
  )
  .replace(
    /<img class="dk" width="25" height="24" src="phitex-mark-dark\.svg" alt="">/,
    '<img class="dk" width="31" height="20" src="fastex-logo.png" alt="">',
  )
  .replace(
    /<span class="note" title="[^"]*">Runs in your browser<\/span>/,
    '<span class="note" title="The real PhiTeX engine, built to WebAssembly, running locally. The first build downloads the engine and packages; they stay cached.">Runs on your desktop</span>',
  )
  .replace(/<b>PhiTeX<\/b>/g, "<b>FasTex</b>");

// The desktop shell already has a native menu bar; hide the web page's
// duplicate header and let the app fill the window. The theme toggle stays
// in the DOM so the page script keeps working.
const noHeader = "/* (desktop: no second header below the native menu bar) */";
if (!html.includes(noHeader)) {
  html = html.replace(
    /<\/style>/,
    `  ${noHeader}\n  .top { display: none !important; }\n  #app { inset: 0 !important; }\n</style>`,
  );
}

// The tabs: the editor stays mounted at its usual place, the MathLive formula
// editor is an overlay the native menu opens. The bar takes the top strip, so
// the app starts below it.
const tabsCss = "/* (desktop: editor / MathLive tabs) */";
if (!html.includes(tabsCss)) {
  const css = `  ${tabsCss}
  #app { inset: 34px 0 0 0 !important; }
  #fxtabs { position: fixed; inset: 0 0 auto 0; height: 34px; display: flex; align-items: stretch; gap: 2px; padding: 0 8px; box-sizing: border-box; border-bottom: 1px solid var(--line); background: var(--bg); z-index: 60; }
  #fxtabs [data-tab] { all: unset; display: inline-flex; align-items: center; padding: 0 12px; font-size: 12px; color: var(--muted); cursor: pointer; border-bottom: 2px solid transparent; }
  #fxtabs [data-tab]:hover { color: var(--fg); }
  #fxtabs [data-tab][aria-selected="true"] { color: var(--fg); border-bottom-color: var(--fg); font-weight: 600; }
  #fxtabs [data-tab]:focus-visible { outline: 2px solid var(--muted); outline-offset: -2px; }
  #fx-mathlive { position: fixed; inset: 34px 0 0 0; z-index: 55; overflow: auto; background: var(--bg); }
  #fx-mathlive[hidden] { display: none; }
  .fx-wrap { max-width: 760px; margin: 0 auto; padding: 28px 24px 40px; display: flex; flex-direction: column; gap: 16px; }
  .fx-title { margin: 0; font-size: 15px; font-weight: 600; }
  .fx-sub { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
  .fx-card { border: 1px solid var(--line); border-radius: 10px; padding: 18px; background: var(--bg); }
  .fx-field { display: block; width: 100%; min-height: 74px; font-size: 26px; border-radius: 8px; }
  .fx-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .fx-btn { all: unset; padding: 7px 14px; border: 1px solid var(--line); border-radius: 7px; font-size: 12px; color: var(--fg); cursor: pointer; }
  .fx-btn:hover { border-color: var(--muted); }
  .fx-btn:focus-visible { outline: 2px solid var(--muted); outline-offset: 1px; }
  .fx-btn.go { background: var(--fg); border-color: var(--fg); }
  .fx-btn.go span { color: var(--bg); }
  .fx-out { margin: 0; padding: 12px 14px; min-height: 46px; border: 1px solid var(--line); border-radius: 8px; background: rgba(127,127,127,.06); font: 12px/1.6 ui-monospace, SFMono-Regular, Consolas, monospace; color: var(--fg); white-space: pre-wrap; word-break: break-all; }
  .fx-note { color: var(--faint); font-size: 11px; }
  #fx-toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 70; padding: 7px 14px; border-radius: 999px; background: var(--fg); color: var(--bg); font-size: 12px; }
  #fx-toast.bad { background: #b3261e; color: #fff; }
  #fx-toast[hidden] { display: none; }
</style>`;
  html = html.replace(/\n<\/style>/, `\n${css}`);
}

const tabsHtml = "<!-- (desktop: editor / MathLive tabs) -->";
if (!html.includes(tabsHtml)) {
  const markup = `${tabsHtml}
<nav id="fxtabs" role="tablist" aria-label="FasTex tabs">
  <button type="button" role="tab" data-tab="editor" aria-selected="true" aria-controls="app">编辑器</button>
  <button type="button" role="tab" data-tab="mathlive" aria-selected="false" aria-controls="fx-mathlive" tabindex="-1">MathLive 公式</button>
</nav>
<div id="fx-mathlive" role="tabpanel" aria-label="MathLive 公式编辑器" hidden>
  <div class="fx-wrap">
    <h1 class="fx-title">MathLive 公式编辑器</h1>
    <p class="fx-sub">WYSIWYG 数学输入，输出 LaTeX、MathML、MathJSON。<br>由 <a href="https://mathlive.io/" target="_blank" rel="noreferrer">MathLive</a>（MIT）离线提供，断网也能用。</p>
    <div class="fx-card">
      <div id="fx-mf-host"></div>
    </div>
    <div class="fx-row">
      <button type="button" class="fx-btn go" id="fx-insert"><span>插入到光标处</span></button>
      <button type="button" class="fx-btn" id="fx-copy">复制 LaTeX</button>
      <span class="fx-note">Ctrl+Enter 也可以插入</span>
    </div>
    <div class="fx-card">
      <p class="fx-note" style="margin:0 0 8px">LaTeX</p>
      <pre class="fx-out" id="fx-latex"></pre>
    </div>
  </div>
</div>
<div id="fx-toast" role="status" aria-live="polite" hidden></div>`;
  html = html.replace('<div id="app"></div>', `<div id="app"></div>\n${markup}`);
}

if (!html.includes('src="mathlive-tab.js"')) {
  html = html.replace(
    "</body>",
    '<script type="module" src="mathlive-tab.js"></script>\n</body>',
  );
}

await fs.copyFile(
  path.join(project, "desktop/mathlive-tab.js"),
  path.join(WEB, "mathlive-tab.js"),
);

await fs.writeFile(index, html);
console.log("branded web/index.html as FasTex (with editor / MathLive tabs)");
