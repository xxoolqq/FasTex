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

await fs.writeFile(index, html);
console.log("branded web/index.html as FasTex");
