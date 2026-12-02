#!/usr/bin/env node
// Copy MathLive's browser bundle and its assets into `web/vendor/mathlive/`.
//
// The page is served from an embedded directory (see src-tauri/src/server.rs),
// so everything MathLive needs offline has to live under `web/` before the
// Tauri build embeds it.
//
//   node scripts/build/vendor-mathlive.mjs
//   node scripts/build/vendor-mathlive.mjs --web web
//   node scripts/build/vendor-mathlive.mjs --src node_modules/mathlive

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, "..", "..");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const WEB = path.resolve(project, arg("--web", "web"));
const SRC = path.resolve(project, arg("--src", "node_modules/mathlive"));
const DEST = path.join(WEB, "vendor/mathlive");

const exists = (p) =>
  fs.access(p).then(
    () => true,
    () => false,
  );

async function copyDir(from, to) {
  await fs.mkdir(to, { recursive: true });
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    const a = path.join(from, entry.name);
    const b = path.join(to, entry.name);
    if (entry.isDirectory()) await copyDir(a, b);
    else await fs.copyFile(a, b);
  }
}

async function size(dir) {
  let total = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? await size(p) : (await fs.stat(p)).size;
  }
  return total;
}

async function main() {
  if (!(await exists(SRC))) {
    throw new Error(
      `mathlive: no package at ${path.relative(project, SRC)} (run npm install)`,
    );
  }

  const bundle = path.join(SRC, "mathlive.min.mjs");
  if (!(await exists(bundle))) {
    throw new Error("mathlive: the package has no mathlive.min.mjs");
  }

  await fs.rm(DEST, { recursive: true, force: true });
  await fs.mkdir(DEST, { recursive: true });

  await fs.copyFile(bundle, path.join(DEST, "mathlive.min.mjs"));

  // The bundle resolves fonts and sounds next to the document by default,
  // which would collide with the app's own `fonts/`; the tab points
  // MathfieldElement at these directories explicitly.
  for (const dir of ["fonts", "sounds"]) {
    const from = path.join(SRC, dir);
    if (await exists(from)) await copyDir(from, path.join(DEST, dir));
  }

  for (const file of ["LICENSE.txt"]) {
    const from = path.join(SRC, file);
    if (await exists(from)) await fs.copyFile(from, path.join(DEST, file));
  }

  const version = JSON.parse(
    await fs.readFile(path.join(SRC, "package.json"), "utf8"),
  ).version;
  const mb = (await size(DEST)) / 1e6;
  console.log(
    `mathlive: ${path.relative(project, DEST)} (${version}, ${mb.toFixed(1)} MB)`,
  );
}

main().catch((e) => {
  console.error(`vendor-mathlive failed: ${e.stack ?? e}`);
  process.exit(1);
});
