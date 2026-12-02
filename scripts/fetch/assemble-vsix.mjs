#!/usr/bin/env node
// Assemble ./web from the VS Code extension package (the fastest source of
// the engine, formats, TeX tree, fonts, Pyodide and minted wheels) plus the
// small UI bundles from the deployed demo.
//
// The Marketplace CDN is usually much faster than demo.phitex.org for the
// 50 MB engine set. The extension is the same PhiTeX release family; the
// UI bundles come from demo.phitex.org so the page is the demo page.
//
// Usage:
//   node scripts/fetch/assemble-vsix.mjs
//   node scripts/fetch/assemble-vsix.mjs --vsix path\to\phitex.vsix
//   node scripts/fetch/assemble-vsix.mjs --frontends path\to\PhiTeX-frontends

import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, "..", "..");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const WEB = path.resolve(project, arg("--out", "web"));
const CACHE = path.join(project, ".cache");
const VSIX = path.resolve(project, arg("--vsix", ".cache/phitex.vsix"));
const DEMO = arg("--demo", "https://demo.phitex.org").replace(/\/+$/, "");
const MARKET =
  "https://marketplace.visualstudio.com/_apis/public/gallery/publishers/accl-kaust/vsextensions/phitex/latest/vspackage";

function run(cmd, args) {
  return execFileSync(cmd, args, { stdio: ["ignore", "ignore", "inherit"] });
}

async function size(p) {
  try {
    return (await fs.stat(p)).size;
  } catch {
    return 0;
  }
}

async function curl(url, out, { allowEmpty = false } = {}) {
  if ((await size(out)) > 0) return;
  await fs.mkdir(path.dirname(out), { recursive: true });
  const part = `${out}.part`;
  try {
    run("curl.exe", [
      "-fsSL",
      "--retry", "10",
      "--retry-delay", "2",
      "--retry-all-errors",
      "--connect-timeout", "20",
      "--max-time", "300",
      "--speed-limit", "4096",
      "--speed-time", "30",
      "-o", part,
      url,
    ]);
    await fs.rename(part, out);
  } catch (e) {
    await fs.rm(part, { force: true });
    throw new Error(`${url}: curl failed (${e.status ?? e.message})`);
  }
  if (!(await size(out)) && !allowEmpty) throw new Error(`${url}: empty`);
}

async function copy(from, to) {
  await fs.rm(to, { recursive: true, force: true });
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.cp(from, to, { recursive: true });
}

async function main() {
  await fs.mkdir(CACHE, { recursive: true });

  // The marketplace response is gzip-compressed, not a plain .vsix zip;
  // tar.exe (libarchive) reads gzip+zip in one pass on Windows 10+.
  if (!(await size(VSIX))) {
    console.log("download the PhiTeX VS Code package");
    await curl(MARKET, VSIX);
  }
  const extract = path.join(CACHE, "vsix");
  if (!(await size(path.join(extract, "extension", "package.json")))) {
    await fs.rm(extract, { recursive: true, force: true });
    await fs.mkdir(extract, { recursive: true });
    console.log("extract the extension");
    run("tar.exe", ["-xf", VSIX, "-C", extract]);
  }
  const ext = path.join(extract, "extension");
  const pkg = JSON.parse(await fs.readFile(path.join(ext, "package.json"), "utf8"));
  console.log(`engine package ${pkg.version}`);

  await fs.mkdir(WEB, { recursive: true });

  // Engine, formats and all resources. The extension's layout is almost
  // exactly the demo's: formats/, texmf/, fonts/, shims/, packs/, minted/,
  // dist/{core,diff}.wasm, dist/{pyodide,minted}/, shelf-*.gzdata.
  for (const rel of [
    "dist/core.wasm",
    "dist/diff.wasm",
    "dist/pyodide",
    "dist/minted",
    "texmf",
    "fonts",
    "shims",
    "packs",
    "minted",
    "shelf-index.tsv.gzdata",
    "shelf-packs.tsv.gzdata",
    "shelf-release.json",
    "LICENSE.txt",
    "NOTICE.txt",
  ]) {
    const from = path.join(ext, rel);
    if ((await size(from)) || (await fs.readdir(from).catch(() => null))) {
      await copy(from, path.join(WEB, rel));
    }
  }

  await copy(path.join(ext, "formats"), path.join(WEB, "formats"));
  await fs.rename(
    path.join(WEB, "formats", "names.txt"),
    path.join(WEB, "formats", "list.txt"),
  );
  const stems = (await fs.readFile(path.join(WEB, "formats", "list.txt"), "utf8"))
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  // The demo's worker prefetches the files a format's first build reads;
  // an empty list is valid and only skips that optimization.
  for (const stem of stems) {
    const f = path.join(WEB, "formats", `${stem}.texmf.txt`);
    if (!(await size(f))) await fs.writeFile(f, "");
  }

  // The demo page and its three UI bundles. These are small next to the
  // engine; they come from the live deployment so the page is the demo.
  await fs.mkdir(path.join(WEB, "dist"), { recursive: true });
  const ui = [
    "index.html",
    "web.js",
    "favicon.svg",
    "phitex-mark.svg",
    "phitex-mark-dark.svg",
    "dist/web.js",
    "dist/worker.js",
    "dist/thread.js",
  ];
  for (const rel of ui) {
    await curl(`${DEMO}/${rel}`, path.join(WEB, rel));
    console.log(`  ${rel}`);
  }

  // Analytics is not part of the app.
  const index = path.join(WEB, "index.html");
  let html = await fs.readFile(index, "utf8");
  const before = html.length;
  html = html.replace(
    /\s*<script[^>]+static\.cloudflareinsights\.com[\s\S]*?<\/script>/gi,
    "",
  );
  if (html.length !== before) await fs.writeFile(index, html);

  const required = [
    "index.html",
    "web.js",
    "dist/web.js",
    "dist/worker.js",
    "dist/thread.js",
    "dist/core.wasm",
    "formats/list.txt",
    "texmf/.tex",
    "fonts/lmroman10-regular.otf",
  ];
  for (const f of required) {
    if (!(await size(path.join(WEB, f)))) throw new Error(`missing ${f}`);
  }

  // If the upstream sources are present, replace the demo bundle with the
  // desktop one (projects on disk). This keeps `npm run assemble` from
  // silently reverting the project store to IndexedDB.
  const frontends = path.join(project, "upstream/PhiTeX-frontends");
  if (await size(path.join(frontends, "apps/web/src/main.ts"))) {
    run(process.execPath, [
      path.join(project, "scripts/build-ui.mjs"),
      "--frontends", frontends,
      "--web", WEB,
    ]);
  } else {
    console.warn(
      "upstream/PhiTeX-frontends missing: web/dist/web.js stays the demo bundle " +
        "(projects in IndexedDB). Run `npm run sync` and `npm run build:ui`.",
    );
  }

  await fs.writeFile(
    path.join(WEB, "MIRROR.json"),
    JSON.stringify(
      {
        extension_version: pkg.version,
        extension_package: MARKET,
        demo: DEMO,
        assembled_at: new Date().toISOString(),
        note:
          "Engine/formats/TeX tree from the PhiTeX VS Code package; " +
          "page and UI bundles from demo.phitex.org.",
      },
      null,
      2,
    ) + "\n",
  );
  console.log("web/ assembled");
}

main().catch((e) => {
  console.error(`assemble failed: ${e.stack ?? e}`);
  process.exit(1);
});
