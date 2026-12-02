#!/usr/bin/env node
// Mirror the deployed demo.phitex.org build into ./web.
//
// The demo is a static site (HTML + JS + WASM + TeX resources). This script
// downloads the built artifacts (core wasm, formats, Pyodide, minted wheels)
// and copies the TeX tree, fonts and XeTeX shims from a PhiTeX-frontends
// source snapshot. It is the fast, Windows-only way to get a runnable
// snapshot; the GitHub Actions workflow builds the same tree from source.
//
// Downloads use curl.exe: Cloudflare occasionally stalls Node's fetch on the
// larger files, and curl's retry/large-file handling is more reliable here.
//
// Usage:
//   node scripts/fetch/mirror-demo.mjs
//   node scripts/fetch/mirror-demo.mjs --frontends path\to\PhiTeX-frontends
//   node scripts/fetch/mirror-demo.mjs --base https://demo.phitex.org
//   node scripts/fetch/mirror-demo.mjs --fresh      # delete web/ first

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
const flag = (name) => process.argv.includes(name);

const BASE = arg("--base", "https://demo.phitex.org").replace(/\/+$/, "");
const FRONTENDS = path.resolve(
  project,
  arg("--frontends", process.env.PHITEX_FRONTENDS ?? "upstream/PhiTeX-frontends"),
);
const WEB = path.resolve(project, arg("--out", "web"));

const ROOT_FILES = [
  "index.html",
  "web.js",
  "favicon.svg",
  "phitex-mark.svg",
  "phitex-mark-dark.svg",
  "LICENSE.txt",
  "NOTICE.txt",
  "shelf-index.tsv.gzdata",
  "shelf-packs.tsv.gzdata",
  "shelf-release.json",
  "packs/list.txt",
  "packs/ahead.txt",
];

const DIST_FILES = [
  "dist/web.js",
  "dist/worker.js",
  "dist/thread.js",
  "dist/core.wasm",
  "dist/diff.wasm",
  "dist/minted/runner.mjs",
];

const PYODIDE_FILES = [
  "dist/pyodide/pyodide.mjs",
  "dist/pyodide/pyodide.asm.mjs",
  "dist/pyodide/pyodide.asm.wasm",
  "dist/pyodide/pyodide-lock.json",
  "dist/pyodide/package.json",
  "dist/pyodide/python_stdlib.data",
];

async function ensureDir(file) {
  await fs.mkdir(path.dirname(file), { recursive: true });
}

async function size(file) {
  try {
    return (await fs.stat(file)).size;
  } catch {
    return 0;
  }
}

async function download(rel, dest = rel) {
  const url = `${BASE}/${rel}`;
  const out = path.join(WEB, dest);
  await ensureDir(out);
  await fs.mkdir(path.dirname(out), { recursive: true });
  const before = await size(out);
  if (before > 0) return before;

  // Write to .part and rename on success: a killed or timed-out transfer
  // must never be mistaken for a complete asset.
  const part = `${out}.part`;
  const args = [
    "-fsSL",
    "--retry", "20",
    "--retry-delay", "1",
    "--retry-all-errors",
    "--connect-timeout", "20",
    "--max-time", "240",
    "--speed-limit", "8192",
    "--speed-time", "30",
    "-o", part,
    url,
  ];
  try {
    execFileSync("curl.exe", args, { stdio: ["ignore", "ignore", "inherit"] });
    await fs.rename(part, out);
  } catch (e) {
    await fs.rm(part, { force: true });
    throw new Error(`${rel}: curl failed (${e.status ?? e.message})`);
  }
  const n = await size(out);
  // packs/list.txt is deliberately empty (nothing is bundled), and a plain
  // format's .texmf.txt/.packs.txt can be empty too. Every other zero-byte
  // response is a failed download.
  const allowed =
    rel === "packs/list.txt" ||
    rel.endsWith(".texmf.txt") ||
    rel.endsWith(".packs.txt");
  if (!n && !allowed) throw new Error(`${rel}: empty download`);
  return n;
}

async function downloadText(rel) {
  const out = path.join(WEB, `.tmp-${rel.replace(/[\\/]/g, "-")}`);
  await download(rel, path.relative(WEB, out));
  const text = await fs.readFile(out, "utf8");
  await fs.rm(out, { force: true });
  return text;
}

async function pool(items, workers, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(workers, items.length) }, async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        await fn(items[i], i);
      }
    }),
  );
}

async function copyTree(from, to) {
  await fs.rm(to, { recursive: true, force: true });
  await fs.cp(from, to, { recursive: true });
}

async function dirSize(dir) {
  let total = 0;
  for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    total += ent.isDirectory() ? await dirSize(p) : (await fs.stat(p)).size;
  }
  return total;
}

async function main() {
  console.log(`mirror ${BASE}`);
  console.log(`  -> ${WEB}`);
  if (flag("--fresh")) await fs.rm(WEB, { recursive: true, force: true });
  await fs.mkdir(WEB, { recursive: true });

  for (const rel of ["shelf/texmf", "common/fonts", "common/shims"]) {
    const from = path.join(FRONTENDS, rel);
    try {
      await fs.access(from);
    } catch {
      throw new Error(
        `missing ${from}\n` +
          "Run `npm run sync` first, or pass --frontends <checkout>.",
      );
    }
  }

  let count = 0;
  let bytes = 0;
  const got = (n) => {
    count++;
    bytes += n;
  };

  // Root files. LICENSE/NOTICE exist today; tolerate a future deployment
  // that drops them.
  await pool(ROOT_FILES, 3, async (f) => {
    try {
      const n = await download(f);
      got(n);
      console.log(`  ${(n / 1e6).toFixed(2)} MB  ${f}`);
    } catch (e) {
      if (f === "LICENSE.txt" || f === "NOTICE.txt") {
        console.log(`  skip ${f} (${e.message})`);
      } else throw e;
    }
  });

  // Remove Cloudflare's analytics beacon from the deployed HTML: it is not
  // part of the app, and a desktop build should not phone home.
  const index = path.join(WEB, "index.html");
  let html = await fs.readFile(index, "utf8");
  const before = html.length;
  html = html.replace(
    /\s*<script[^>]+static\.cloudflareinsights\.com[\s\S]*?<\/script>/gi,
    "",
  );
  if (html.length !== before) {
    await fs.writeFile(index, html);
    console.log("  stripped Cloudflare beacon from index.html");
  }

  // Formats: list.txt names every format; each has .gzdata and the two
  // text sidecars the worker reads.
  const formatList = (await downloadText("formats/list.txt"))
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  await fs.mkdir(path.join(WEB, "formats"), { recursive: true });
  await fs.writeFile(path.join(WEB, "formats", "list.txt"), formatList.join("\n") + "\n");
  const formatFiles = formatList.flatMap((stem) =>
    [".gzdata", ".packs.txt", ".texmf.txt"].map((ext) => `formats/${stem}${ext}`),
  );
  await pool(formatFiles, 3, async (f) => {
    const n = await download(f);
    got(n);
    console.log(`  ${(n / 1e6).toFixed(2)} MB  ${f}`);
  });

  await pool(DIST_FILES, 2, async (f) => {
    const n = await download(f);
    got(n);
    console.log(`  ${(n / 1e6).toFixed(2)} MB  ${f}`);
  });

  await pool(PYODIDE_FILES, 3, async (f) => {
    const n = await download(f);
    got(n);
    console.log(`  ${(n / 1e6).toFixed(2)} MB  ${f}`);
  });

  // minted wheels: wheels.txt names the .whl; the deployment stores each
  // as <name>.data.
  const wheels = (await downloadText("minted/wheels.txt"))
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  await fs.mkdir(path.join(WEB, "minted"), { recursive: true });
  await fs.writeFile(path.join(WEB, "minted", "wheels.txt"), wheels.join("\n") + "\n");
  await pool(wheels, 3, async (w) => {
    const f = `minted/${w}.data`;
    const n = await download(f);
    got(n);
    console.log(`  ${(n / 1e6).toFixed(2)} MB  ${f}`);
  });

  // The TeX tree and rendering fonts from the source snapshot.
  await copyTree(path.join(FRONTENDS, "shelf/texmf"), path.join(WEB, "texmf"));
  await copyTree(path.join(FRONTENDS, "common/fonts"), path.join(WEB, "fonts"));
  await copyTree(path.join(FRONTENDS, "common/shims"), path.join(WEB, "shims"));

  const required = [
    "index.html",
    "web.js",
    "dist/web.js",
    "dist/worker.js",
    "dist/thread.js",
    "dist/core.wasm",
    "shelf-index.tsv.gzdata",
    "shelf-release.json",
    "formats/list.txt",
    "texmf/.tex",
    "fonts/lmroman10-regular.otf",
  ];
  for (const f of required) {
    const st = await fs.stat(path.join(WEB, f));
    if (!st.size) throw new Error(`empty required file: ${f}`);
  }

  const meta = {
    source: BASE,
    mirrored_at: new Date().toISOString(),
    frontends: FRONTENDS,
    formats: formatList.length,
    note:
      "Built demo snapshot. Engine and formats are from demo.phitex.org; " +
      "TeX tree/fonts/shims are from PhiTeX-frontends.",
  };
  await fs.writeFile(path.join(WEB, "MIRROR.json"), JSON.stringify(meta, null, 2) + "\n");

  console.log(`done: ${count} downloads (${(bytes / 1e6).toFixed(1)} MB), ${(await dirSize(WEB) / 1e6).toFixed(1)} MB in web/`);
}

main().catch((e) => {
  console.error(`mirror failed: ${e.stack ?? e}`);
  process.exit(1);
});
