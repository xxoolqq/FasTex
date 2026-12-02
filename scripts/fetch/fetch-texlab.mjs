#!/usr/bin/env node
// Fetch the pinned texlab release and place it where Tauri's `externalBin`
// expects it: src-tauri/binaries/texlab-<target-triple>.exe.
//
// The download is cached in .cache/texlab/ and its SHA256 is checked. If the
// target binary already exists, this is a no-op (useful offline).
//
//   node scripts/fetch/fetch-texlab.mjs
//   node scripts/fetch/fetch-texlab.mjs --force
//   FASTEX_TEXLAB=path/to/texlab.exe node scripts/fetch/fetch-texlab.mjs

import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "5.26.0";
const ASSET = "texlab-x86_64-windows.zip";
const URL = `https://github.com/latex-lsp/texlab/releases/download/v${VERSION}/${ASSET}`;
const SHA256 = "cb028d44c3d2b85d36a2ed52d41a0ff43a341b1f04c500c56c4524c4eb72b316";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, "..", "..");
const force = process.argv.includes("--force");
const cache = path.join(project, ".cache", "texlab");
const zipPath = path.join(cache, ASSET);
const binaries = path.join(project, "src-tauri", "binaries");
const output = path.join(binaries, `texlab-${targetTriple()}.exe`);

async function main() {
  if (!force && (await exists(output))) {
    console.log(`texlab: ${path.relative(project, output)} already present`);
    return;
  }
  const local = process.env.FASTEX_TEXLAB;
  if (local && (await exists(local))) {
    await fs.mkdir(binaries, { recursive: true });
    await fs.copyFile(local, output);
    console.log(`texlab: copied ${local} -> ${path.relative(project, output)}`);
    return;
  }

  await fs.mkdir(cache, { recursive: true });
  if (!(await valid(zipPath))) {
    await fs.rm(zipPath, { force: true });
    console.log(`texlab: downloading v${VERSION}`);
    await download(URL, zipPath);
    if (!(await valid(zipPath))) {
      await fs.rm(zipPath, { force: true });
      throw new Error(`texlab: SHA256 mismatch for ${ASSET}`);
    }
  }

  const unpack = path.join(cache, "unpack");
  await fs.rm(unpack, { recursive: true, force: true });
  await fs.mkdir(unpack, { recursive: true });
  if (process.platform === "win32") {
    execFileSync("powershell", [
      "-NoProfile",
      "-Command",
      `Expand-Archive -LiteralPath '${zipPath.replaceAll("'", "''")}' -DestinationPath '${unpack.replaceAll("'", "''")}' -Force`,
    ]);
  } else {
    execFileSync("unzip", ["-o", zipPath, "-d", unpack]);
  }
  const extracted = path.join(unpack, "texlab.exe");
  await fs.mkdir(binaries, { recursive: true });
  await fs.copyFile(extracted, output);
  const size = (await fs.stat(output)).size;
  console.log(`texlab: ${path.relative(project, output)} (${(size / 1e6).toFixed(1)} MB)`);
}

async function download(url, to) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`texlab: download ${response.status} ${response.statusText}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await fs.writeFile(to, bytes);
}

async function valid(file) {
  try {
    const bytes = await fs.readFile(file);
    const { createHash } = await import("node:crypto");
    return createHash("sha256").update(bytes).digest("hex") === SHA256;
  } catch {
    return false;
  }
}

function targetTriple() {
  try {
    return execFileSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" }).trim();
  } catch {
    const info = execFileSync("rustc", ["-Vv"], { encoding: "utf8" });
    const host = /host:\s*(\S+)/.exec(info)?.[1];
    if (!host) throw new Error("texlab: cannot determine the Rust target triple");
    return host;
  }
}

const exists = (file) =>
  fs.access(file).then(
    () => true,
    () => false,
  );

main().catch((error) => {
  console.error(`${error.message}\nSet FASTEX_TEXLAB to a local texlab.exe to build offline.`);
  process.exit(1);
});
