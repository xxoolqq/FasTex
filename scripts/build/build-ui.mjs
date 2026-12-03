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

  // The files panel, drawn as a tree: the flat key-per-path model is unchanged,
  // only the folder grouping (and folder rename/remove) is added. It is a
  // small module set now — tree.ts beside ./tree/ — so every file of it is
  // copied, and a module dropped from the list is removed from the checkout.
  {
    const from = path.join(project, "desktop/patches");
    const into = path.join(FRONTENDS, "apps/web/src");
    const modules = [
      "tree.ts",
      "tree/path.ts",
      "tree/layout.ts",
      "tree/menu.ts",
      "tree/name-field.ts",
      "tree/clipboard.ts",
    ];
    await fs.mkdir(path.join(into, "tree"), { recursive: true });
    for (const file of modules) await fs.copyFile(path.join(from, file), path.join(into, file));
    for (const file of await fs.readdir(path.join(into, "tree"))) {
      if (file.endsWith(".ts") && !modules.includes(`tree/${file}`)) {
        await fs.rm(path.join(into, "tree", file), { force: true });
      }
    }
  }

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

  // The paste itself stays in main.ts (it owns the project and the engine), but
  // the decision — what a paste copies, with " (2)" on a taken name — is the
  // tree's own module, so the two cannot drift apart.
  if (!text.includes("planPaste")) {
    const before = `import { Tree, validPath } from "./tree.ts";`;
    if (!text.includes(before)) throw new Error("main.ts: tree import not found for planPaste");
    text = text.replace(before, `import { Tree, validPath, planPaste } from "./tree.ts";`);
  }

  // Closing the window must not drop the edits the 800 ms save pause still
  // holds. The shell holds the first close request and asks for this, then
  // closes once it settles (main.rs: CloseRequested).
  if (!text.includes("desktop: flush before the window closes")) {
    const anchor = "  const versionTimer = setInterval(() => {";
    if (!text.includes(anchor)) {
      throw new Error("main.ts: dirty() tail not found for the close flush");
    }
    text = text.replace(
      anchor,
      `  // desktop: flush before the window closes\n` +
        `  (globalThis as { __fastexFlush?: () => Promise<void> }).__fastexFlush = async () => {\n` +
        `    clearTimeout(saveTimer);\n` +
        `    if (proj) await saveProject(proj).catch(() => undefined);\n` +
        `  };\n\n${anchor}`,
    );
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

  // The files tree keeps its folded folders per project, so opening another
  // project does not inherit the last one's folds.
  if (!text.includes("tree.project(p.id);")) {
    const anchor = "    lsp.project(p.id);";
    if (!text.includes(anchor)) {
      throw new Error("main.ts: openProject tail not found for the files tree");
    }
    text = text.replace(anchor, `${anchor}\n    tree.project(p.id);`);
  }

  // Saving is debounced; switching projects within that pause used to drop the
  // change (an upload landed only in memory). Save the project being left.
  if (!text.includes("desktop: save the project being left")) {
    const anchor = `  async function openProject(p: Project): Promise<void> {\n    if (controls.active) controls.stop();`;
    if (!text.includes(anchor)) {
      throw new Error("main.ts: openProject head not found for the save-on-switch");
    }
    text = text.replace(
      anchor,
      `  async function openProject(p: Project): Promise<void> {\n    // desktop: save the project being left, so a quick switch keeps its edits\n    if (proj && proj.id !== p.id) await saveProject(proj).catch(() => undefined);\n    if (controls.active) controls.stop();`,
    );
  }

  // The desktop title bar owns project creation (File → New project); the
  // upstream page's "New ▾" menu duplicates it. Remove both its trigger and
  // its handler so no stale Blank/ZIP path remains.
  const newTrigger =
    `<div class="phx-menu"><button type="button" data-menu="new" aria-haspopup="menu" aria-expanded="false">New ▾</button>` +
    `<div class="phx-pop" data-pop="new" role="menu" hidden></div></div>\n`;
  if (text.includes(newTrigger)) text = text.replace(newTrigger, "");
  if (text.includes("    new(pop) {")) {
    const block = /\n    new\(pop\) \{[\s\S]*?\n    \},\n    project\(pop\) \{/;
    if (!block.test(text)) throw new Error("main.ts: New menu handler not found where marked");
    text = text.replace(block, "\n    project(pop) {");
  }

  // The files tree's own handlers (folders, reveal, copy). The block is
  // marked and replaced on every build, so editing tree-bridge.txt takes
  // effect even when an older build left its handlers in main.ts.
  {
    const bridge = (await fs.readFile(path.join(project, "desktop/patches/tree-bridge.txt"), "utf8")).trimEnd();
    const block = /\n    upload: \(fs\) => void upload\(fs\),[\s\S]*?\n  \}\);/;
    if (!block.test(text)) throw new Error("main.ts: tree constructor not found for its handlers");
    text = text.replace(block, () => `\n    upload: (fs) => void upload(fs),\n\n${bridge}\n  });`);
  }

  // The tree draws the project's folders too (a folder with no file in it
  // exists only in that list).
  if (!text.includes("(pr as Project & { folders?: string[] }).folders ?? []")) {
    const anchor = `    tree.show(Object.keys(pr.files), Object.keys(pr.binaries), editor.file, pr.main);`;
    if (!text.includes(anchor)) {
      throw new Error("main.ts: showTree() not found for the folders");
    }
    text = text.replace(
      anchor,
      `    tree.show(\n      Object.keys(pr.files),\n      Object.keys(pr.binaries),\n      editor.file,\n      pr.main,\n      (pr as Project & { folders?: string[] }).folders ?? [],\n    );`,
    );
  }

  // Uploads go to the project root. An earlier patch put a "子目录" field in
  // the Files header; undo that injection on every build so a checkout that
  // already carries it cannot keep drawing the field.
  if (text.includes("desktop: upload into a chosen subfolder")) {
    const start = text.indexOf("  // desktop: upload into a chosen subfolder");
    const loop = text.indexOf("    for (const f of fs) {", start);
    if (start < 0 || loop < 0) {
      throw new Error("main.ts: old subfolder upload patch not found where marked");
    }
    text =
      text.slice(0, start) +
      `  async function upload(fs: File[]): Promise<void> {\n    const pr = P();\n    let fresh = false;\n` +
      text.slice(loop);
  }
  text = text.replace(
    "      const name = prefix ? `${prefix}/${f.name}` : f.name;",
    "      const name = f.name;",
  );
  text = text.replace(/\n\n  \/\/ desktop: subfolder field shown early\n  uploadDirInput\(\);/, "");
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
