#!/usr/bin/env node
// Put FasTex's mark and name on the demo page, and add the desktop shell: a
// tab bar with the MathLive formula editor, the LaTeX table designer and the
// reference links page.
//
// The page itself stays the upstream demo; only the shell is added. The
// injected blocks are delimited by markers so a rebuild replaces them instead
// of appending a second copy.
//
//   node scripts/build/brand-web.mjs --web web

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, "..", "..");
const i = process.argv.indexOf("--web");
const WEB = path.resolve(project, i >= 0 ? process.argv[i + 1] : "web");

await fs.mkdir(WEB, { recursive: true });

// Files of the shell's older layouts (one flat desktop/ directory, then a
// single resources/ page). A rebuilt web/ would otherwise serve both copies.
for (const stale of [
  "app-tabs.js",
  "mathlive-tab.js",
  "shell.css",
  "shell.html",
  "menus.json",
  "latex_tables",
  "resources",
]) {
  await fs.rm(path.join(WEB, stale), { recursive: true, force: true });
}

// The shell's own files: what `include_dir!` embeds, so they must be in
// place even when the page itself has not been mirrored yet. Each part of the
// shell keeps its source layout under web/ (chrome/, panels/, shared/), so a
// module's relative imports and asset paths hold in both.
await fs.copyFile(
  path.join(project, "desktop/brand/fastex-logo.png"),
  path.join(WEB, "fastex-logo.png"),
);
await fs.copyFile(
  path.join(project, "desktop/brand/fastex-icon.png"),
  path.join(WEB, "fastex-icon.png"),
);
for (const dir of ["chrome", "panels", "shared"]) {
  const from = path.join(project, "desktop", dir);
  const to = path.join(WEB, dir);
  await fs.rm(to, { recursive: true, force: true });
  await fs.cp(from, to, { recursive: true });
}

// The table designer's icon font and sprites are copied with its panel; only
// the class names that map each icon to its glyph are generated here.
const assets = path.join(project, "desktop/panels/tables/assets");
const glyphs = JSON.parse(await fs.readFile(path.join(assets, "icon-glyphs.json"), "utf8"));
const iconCss = [
  "@font-face{font-family:FA;src:url('assets/fonts/fontawesome-webfont.woff') format('woff');font-weight:400;font-style:normal}",
  ".fa{display:inline-block;font-family:FA;font-style:normal;font-weight:400;line-height:1;-webkit-font-smoothing:antialiased}",
  ...Object.entries(glyphs).map(
    ([name, code]) => `.fa-${name}:before{content:"\\${code}"}`,
  ),
].join("\n");
await fs.writeFile(path.join(WEB, "panels/tables/icons.css"), `${iconCss}\n`);

const index = path.join(WEB, "index.html");
if (!(await fs.access(index).then(() => true, () => false))) {
  console.log(
    "brand-web: no web/index.html yet (run npm run mirror); shell files copied",
  );
  process.exit(0);
}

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

// Older runs of this script appended their shell without markers. Drop those
// blocks first so the marked ones below are the only copy.
html = html
  .replace(
    /\n  \/\* \(desktop: editor \/ MathLive tabs\) \*\/[\s\S]*?(?=\n<\/style>)/,
    "",
  )
  .replace(
    /\n<!-- \(desktop: editor \/ MathLive tabs\) -->[\s\S]*?<div id="fx-toast"[^>]*><\/div>/,
    "",
  )
  .replace(/\n<script type="module" src="mathlive-tab\.js"><\/script>/, "");

const marker = (name) => `fastex:${name}`;

/** Replaces a marked block, or inserts it before `anchor` the first time. */
function block(name, inner, anchor) {
  const begin = `<!-- BEGIN ${marker(name)} -->`;
  const end = `<!-- END ${marker(name)} -->`;
  const body = `${begin}\n${inner}\n${end}`;
  const quote = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const existing = new RegExp(`${quote(begin)}[\\s\\S]*?${quote(end)}`);
  if (existing.test(html)) return html.replace(existing, body);
  return html.replace(anchor, `${body}\n${anchor}`);
}

// The window has no native chrome: the page draws the title bar (menus, page
// tabs, window buttons) in the top strip, and the app starts below it. The
// panels are overlays: the editor stays mounted underneath and keeps its PDF
// canvas. Each part of the shell brings its own stylesheet and markup
// (desktop/chrome/, desktop/panels/, desktop/shared/), copied into web/ above.
const head = `<link rel="stylesheet" href="chrome/chrome.css">
<link rel="stylesheet" href="shared/ui.css">
<link rel="stylesheet" href="panels/tables/icons.css">
<link rel="stylesheet" href="panels/tables/latex-tables.css">
<link rel="stylesheet" href="panels/mathlive/mathlive.css">
<link rel="stylesheet" href="panels/refs/refs.css">`;
html = block("head", head, "</head>");

const shell = await fs.readFile(path.join(project, "desktop/chrome/chrome.html"), "utf8");
html = block("shell", shell.trim(), "</body>");

// The title bar first (it defines window.fastexTabs), then each page, which
// registers itself with it.
const scripts = `<script type="module" src="chrome/tabs.js"></script>
<script type="module" src="chrome/prefs.js"></script>
<script type="module" src="chrome/split.js"></script>
<script type="module" src="panels/tables/latex-tables.js"></script>
<script type="module" src="panels/mathlive/mathlive.js"></script>
<script type="module" src="panels/refs/refs.js"></script>`;
html = block("scripts", scripts, "</body>");

await fs.writeFile(index, html);

console.log("branded web/index.html as FasTex (editor / tables / MathLive)");
