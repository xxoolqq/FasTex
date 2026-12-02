#!/usr/bin/env node
// Apply the desktop-only web patch (disk projects instead of IndexedDB) and
// rebuild web/dist/web.js from a PhiTeX-frontends checkout.
//
// The upstream web sources are not forked. This script adds one file
// (apps/web/src/platform.ts), changes one import in main.ts, and rebuilds the
// bundle. The engine, worker, viewer and demo UI stay upstream.
//
// Usage:
//   node scripts/build/build-ui.mjs
//   node scripts/build/build-ui.mjs --frontends upstream/PhiTeX-frontends --web web
//   node scripts/build/build-ui.mjs --engine upstream/PhiTeX-frontends/phitex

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

const FRONTENDS = path.resolve(project, arg("--frontends", "upstream/PhiTeX-frontends"));
const WEB = path.resolve(project, arg("--web", "web"));
const ENGINE = path.resolve(
  project,
  arg(
    "--engine",
    (await fs
      .access(path.join(FRONTENDS, "phitex/Cargo.toml"))
      .then(() => "upstream/PhiTeX-frontends/phitex")
      .catch(() => "upstream/PhiTeX")),
  ),
);

const npx = "npx";
const npm = "npm";
const run = (cmd, args, cwd = FRONTENDS) =>
  execFileSync(cmd, args, {
    cwd,
    stdio: "inherit",
    // Windows' npx/npm are .cmd shims; execFileSync needs a shell for them.
    shell: process.platform === "win32" && (cmd === npx || cmd === npm),
  });

const exists = (p) =>
  fs.access(p).then(
    () => true,
    () => false,
  );

async function replaceWithLink(link, target) {
  const st = await fs.lstat(link).catch(() => null);
  if (st?.isSymbolicLink()) return;
  // A Windows junction is a real directory to lstat; never rm() through it.
  const real = await fs.realpath(link).catch(() => null);
  if (real && path.resolve(real) === path.resolve(target)) return;
  if (st) await fs.rm(link, { recursive: true, force: true });
  await fs.mkdir(path.dirname(link), { recursive: true });
  if (process.platform === "win32") {
    // A junction needs no administrator rights and keeps one module
    // identity for common/src (a copy would give esbuild two copies of
    // platform.ts, and `setPlatform` would set the other one).
    try {
      await fs.symlink(target, link, "junction");
      return;
    } catch {
      run("cmd.exe", ["/c", "mklink", "/J", link, target], project);
      return;
    }
  }
  await fs.symlink(target, link, "dir");
}

async function main() {
  if (!(await exists(path.join(FRONTENDS, "node_modules/esbuild/package.json")))) {
    console.log("frontends: npm ci");
    run(npm, ["ci"]);
  }

  const viewer = path.join(FRONTENDS, "common/src/viewer");
  const engineViewer = path.join(ENGINE, "viewer/src");
  if (!(await exists(path.join(engineViewer, "panel.ts")))) {
    throw new Error(`no viewer sources at ${engineViewer}`);
  }
  const vst = await fs.lstat(viewer).catch(() => null);
  if (!vst || vst.isFile() || (vst.isDirectory() && (await fs.readdir(viewer)).length === 0)) {
    await fs.rm(viewer, { recursive: true, force: true });
    await fs.cp(engineViewer, viewer, { recursive: true });
  }

  // apps/overleaf/src/common is a symlink upstream; the zip snapshot turns
  // it into a text file, and a copy breaks module identity.
  const commonLink = path.join(FRONTENDS, "apps/overleaf/src/common");
  await replaceWithLink(commonLink, path.join(FRONTENDS, "common/src"));

  // The one desktop patch: a platform that keeps caches in IndexedDB but
  // puts projects on disk through the Tauri /api/store endpoints.
  const platform = path.join(project, "desktop/patches/web-platform.ts");
  await fs.copyFile(platform, path.join(FRONTENDS, "apps/web/src/platform.ts"));

  const mainTs = path.join(FRONTENDS, "apps/web/src/main.ts");
  let text = await fs.readFile(mainTs, "utf8");
  if (!text.includes('import "./platform.ts";')) {
    const before = text;
    text = text.replace(
      'import "../../overleaf/src/platform.ts";',
      'import "./platform.ts";',
    );
    if (text === before) throw new Error("main.ts: platform import not found");
    await fs.writeFile(mainTs, text);
  }

  // The native menu bar's page-side bridge. It is inserted rather than
  // replacing main.ts, so upstream changes to the demo survive.
  {
    const anchor = `    dblclick: (file, pos) => void session?.toPage(file, pos),\n  });`;
    if (!text.includes(anchor)) {
      throw new Error("main.ts: editor block not found for the desktop bridge");
    }
    const bridge = (await fs.readFile(path.join(project, "desktop/patches/main-bridge.txt"), "utf8")).trimEnd();
    // A bridge left by an earlier build is replaced, so editing the bridge
    // file always takes effect. Builds before the markers existed are matched
    // by their header comment instead.
    const marked = /\/\/ @desktop-bridge[\s\S]*?\/\/ @end-desktop-bridge/;
    const legacy =
      /  \/\/ The native menu bar calls these[^\n]*\n  \(globalThis[\s\S]*?\n  \};\n/;
    if (marked.test(text)) text = text.replace(marked, bridge);
    else if (legacy.test(text)) text = text.replace(legacy, `${bridge}\n`);
    else if (!text.includes("phitexDesktop")) text = text.replace(anchor, `${anchor}\n\n${bridge}`);
    await fs.writeFile(mainTs, text);
  }

  // Save As needs to know the current project; persist it when the page
  // opens one (not only after the first edit).
  if (!text.includes("desktop: remember the current project")) {
    const anchor = `    if (main) void s.setMain(main);\n    else panel.error("no main .tex file found");\n    await listProjects();`;
    if (!text.includes(anchor)) {
      throw new Error("main.ts: openProject tail not found for Save As");
    }
    text = text.replace(
      anchor,
      `    if (main) void s.setMain(main);\n    else panel.error("no main .tex file found");\n    // (desktop: remember the current project for the native Save As; also\n    // writes files opened from disk as they are, which is harmless)\n    await saveProject(p).catch(() => undefined);\n    await listProjects();`,
    );
    await fs.writeFile(mainTs, text);
  }

  // The language service follows the project and the file the editor shows.
  if (!text.includes("attachLsp")) {
    const anchor = 'import { Editor } from "./editor.ts";';
    if (!text.includes(anchor)) {
      throw new Error("main.ts: editor import not found for the language service");
    }
    text = text.replace(anchor, `${anchor}\nimport { attachLsp } from "./lsp.ts";`);
  }
  if (!text.includes("attachLsp(editor)")) {
    const anchor = `    dblclick: (file, pos) => void session?.toPage(file, pos),\n  });`;
    if (!text.includes(anchor)) {
      throw new Error("main.ts: editor block not found for the language service");
    }
    text = text.replace(anchor, `${anchor}\n\n  const lsp = attachLsp(editor);`);
  }
  if (!text.includes("lsp.file(file);")) {
    const anchor = "    showTree();\n    return true;";
    if (!text.includes(anchor)) {
      throw new Error("main.ts: openFile tail not found for the language service");
    }
    text = text.replace(anchor, `    lsp.file(file);\n${anchor}`);
  }
  if (!text.includes("lsp.project(p.id);")) {
    const anchor = `    // writes files opened from disk as they are, which is harmless)
    await saveProject(p).catch(() => undefined);
    await listProjects();`;
    if (!text.includes(anchor)) {
      throw new Error("main.ts: openProject tail not found for the language service");
    }
    text = text.replace(anchor, `${anchor}\n    lsp.project(p.id);`);
  }
  await fs.writeFile(mainTs, text);

  const editorTs = path.join(FRONTENDS, "apps/web/src/editor.ts");
  let editorText = await fs.readFile(editorTs, "utf8");
  if (!editorText.includes("insert(text: string")) {
    const anchor = "  /** `file` shown with `text` (no edit told). */";
    if (!editorText.includes(anchor)) {
      throw new Error("editor.ts: show() anchor not found for editor.insert");
    }
    const insert = (await fs.readFile(path.join(project, "desktop/patches/editor-insert.txt"), "utf8")).trimEnd();
    editorText = editorText.replace(anchor, `${insert}\n\n${anchor}`);
    await fs.writeFile(editorTs, editorText);
  }

  // The desktop language service (texlab). Its CodeMirror extensions live
  // in `desktop/patches/lsp.ts`; the editor only gains a compartment + `setLsp`.
  await fs.copyFile(
    path.join(project, "desktop/patches/lsp.ts"),
    path.join(FRONTENDS, "apps/web/src/lsp.ts"),
  );
  if (!(await exists(path.join(FRONTENDS, "node_modules/@codemirror/lsp-client/package.json")))) {
    console.log("frontends: install @codemirror/lsp-client");
    run(npm, ["install", "--no-save", "--no-package-lock", "@codemirror/lsp-client@6.3.1"]);
  }
  if (!editorText.includes("setLsp(")) {
    const anchor = "  /** `file` shown with `text` (no edit told). */";
    if (!editorText.includes(anchor)) {
      throw new Error("editor.ts: show() anchor not found for editor.setLsp");
    }
    const patch = (await fs.readFile(path.join(project, "desktop/patches/editor-lsp.txt"), "utf8")).trimEnd();
    editorText = editorText.replace(anchor, `${patch}\n\n${anchor}`);
  }
  if (!editorText.includes("this.lsp.of(")) {
    const anchor = '      this.look.of(looks[this.isDark ? "dark" : "light"]),';
    if (!editorText.includes(anchor)) {
      throw new Error("editor.ts: look compartment not found for editor.lsp");
    }
    editorText = editorText.replace(anchor, `${anchor}\n      this.lsp.of(this.lspExt ?? []),`);
  }
  await fs.writeFile(editorTs, editorText);

  const build = path.join(FRONTENDS, "apps/web/build");
  await fs.mkdir(build, { recursive: true });
  await fs.copyFile(
    path.join(FRONTENDS, "tools/mock/editor/tokens.mjs"),
    path.join(build, "tokens.mjs"),
  );
  run(npx, [
    "lezer-generator",
    "tools/mock/editor/latex.grammar",
    "-o",
    "apps/web/build/latex.mjs",
  ]);
  await fs.writeFile(
    path.join(build, "latex.d.mts"),
    'export declare const parser: import("@lezer/lr").LRParser;\n',
  );

  // Type-check, as build-web.sh does. esbuild emits the bundle below.
  run(npx, ["tsc", "-p", "apps/web"]);

  await fs.mkdir(path.join(WEB, "dist"), { recursive: true });
  run(npx, [
    "esbuild",
    "apps/web/src/main.ts",
    "--bundle",
    "--minify",
    "--log-level=warning",
    "--platform=browser",
    "--format=esm",
    "--target=es2022",
    "--loader:.tex=text",
    "--loader:.bib=text",
    "--loader:.pdf=binary",
    `--outfile=${path.join(WEB, "dist/web.js")}`,
  ]);

  // FasTex masthead/name on the page. Kept in the build, not in upstream.
  execFileSync(process.execPath, [
    path.join(project, "scripts/build/vendor-mathlive.mjs"),
    "--web",
    WEB,
  ], { stdio: "inherit" });
  execFileSync(process.execPath, [
    path.join(project, "scripts/build/brand-web.mjs"),
    "--web",
    WEB,
  ], { stdio: "inherit" });

  const size = (await fs.stat(path.join(WEB, "dist/web.js"))).size;
  console.log(`web/dist/web.js (${(size / 1e6).toFixed(2)} MB) with disk projects`);
}

main().catch((e) => {
  console.error(`build-ui failed: ${e.stack ?? e}`);
  process.exit(1);
});
