// The project's files beside the editor, drawn as a tree: a path like
// `figures/logo.png` sits under a `figures` folder that folds. The model
// stays upstream's (one key per path) plus a list of folders, which is what
// lets an empty folder exist at all.
//
// Rows carry no buttons: a right-click opens the menu VS Code's explorer has
// (new file, new folder, copy, paste, rename, delete, reveal, copy path),
// while a left click opens a text file or folds a folder.
//
// The pieces it composes live under ./tree/: path arithmetic, the drawn
// rows, the popup menu, the inline name field, and what a paste copies.
// This file is only the state they share and the events they raise.

import { build, rows, type Entry } from "./tree/layout.ts";
import { SEPARATOR, PopupMenu, type MenuItem } from "./tree/menu.ts";
import { NameField, type NameRequest } from "./tree/name-field.ts";
import { isUnder, joinPath, nameOf, parentOf, validPath } from "./tree/path.ts";

export { validPath } from "./tree/path.ts";
export { planPaste } from "./tree/clipboard.ts";
export type { PasteDecision, PastePlan, ProjectNames } from "./tree/clipboard.ts";

export interface TreeEvents {
  /** A text file was opened. */
  open(path: string): void;
  /** A file became the one typeset. */
  main(path: string): void;
  /** An empty file was named. */
  add(path: string): void;
  /** A file's name changed. */
  rename(from: string, to: string): void;
  /** A file left the project. */
  remove(path: string): void;
  upload(files: File[]): void;
  /** A folder's name changed; without it its files are renamed one by one. */
  renameDir?(from: string, to: string): void;
  /** A folder and everything under it; without it its files go one by one. */
  removeDir?(path: string): void;
  /** A folder with nothing in it yet. */
  addFolder?(path: string): void;
  /** Show `path` ("" for the project) in the system's file manager. */
  reveal?(path: string): void;
  /** Put `path` on the clipboard, absolute or project-relative. */
  copy?(path: string, absolute: boolean): void;
  /** `path` is now the paste source (the tree keeps the path itself). */
  copyItem?(path: string): void;
  /** Paste the remembered item into `dir` ("" for the project root). */
  pasteItem?(from: string, dir: string): void;
}

/** What a right-click landed on; `root` is the list's empty space. */
type Target = { kind: "root" } | { kind: "folder"; path: string } | { kind: "file"; path: string };

export class Tree {
  private el: HTMLElement;
  private ev: TreeEvents;
  private open = "";
  private main = "";
  private projectId = "";
  private lastOpen = "";
  /** Folded folders, by path; anything else starts open. */
  private folded = new Set<string>();
  private texts: string[] = [];
  private binaries: string[] = [];
  private folders: string[] = [];
  /** A project-relative path remembered by “复制”, for “粘贴”. */
  private clipboard = "";
  private readonly menu = new PopupMenu();
  private readonly name = new NameField();

  constructor(el: HTMLElement, ev: TreeEvents) {
    this.el = el;
    this.ev = ev;
    el.innerHTML =
      `<div class="phx-tree-head"><span>Files</span><span class="grow"></span>` +
      `<button type="button" data-act="new" title="New file">＋</button>` +
      `<label class="up" title="Upload files (figures, .bib, .tex…)">⇪<input type="file" multiple hidden></label></div>` +
      `<ul class="phx-tree-list" role="tree" aria-label="Project files"></ul>`;
    const upload = el.querySelector<HTMLInputElement>("input[type=file]")!;
    upload.onchange = () => {
      if (upload.files?.length) this.ev.upload([...upload.files]);
      upload.value = "";
    };
    el.querySelector<HTMLButtonElement>("[data-act=new]")!.onclick = () =>
      void this.create({ kind: "root" }, "file");
    const list = this.list();
    list.onclick = (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>("li[data-path]");
      if (!row) return;
      const path = row.dataset.path!;
      if (row.dataset.dir) {
        // (the arrow or the name: fold or unfold the folder)
        if (this.folded.has(path)) this.folded.delete(path);
        else this.folded.add(path);
        this.paint();
        return;
      }
      if (row.dataset.text) this.ev.open(path);
    };
    list.oncontextmenu = (e) => {
      e.preventDefault();
      this.menu.open(e.clientX, e.clientY, this.items(this.targetAt(e.target as HTMLElement)));
    };
  }

  /** Another project opened: its folders start open, not as the last one left them. */
  project(id: string): void {
    if (id === this.projectId) return;
    this.projectId = id;
    this.folded.clear();
    this.lastOpen = "";
    this.clipboard = "";
    this.name.close();
    // (the list may already hold the new project's files: draw them unfolded)
    this.paint();
  }

  /** The list: text files and binaries, `open` the one in the editor, `main` the one typeset. */
  show(texts: string[], binaries: string[], open: string, main: string, folders: string[] = []): void {
    this.texts = [...texts];
    this.binaries = [...binaries];
    this.open = open;
    this.main = main;
    this.folders = [...folders];
    this.paint();
  }

  // ------------------------------------------------------------- the state

  private list(): HTMLElement {
    return this.el.querySelector<HTMLElement>(".phx-tree-list")!;
  }

  private paint(): void {
    const entries: Entry[] = [
      ...this.texts.map((path) => ({ path, text: true })),
      ...this.binaries.map((path) => ({ path, text: false })),
    ];
    // (the folder holding the file in the editor opens when that file is
    // shown — not on every repaint, or it could never be folded)
    if (this.open !== this.lastOpen) {
      this.lastOpen = this.open;
      for (let at = parentOf(this.open); at; at = parentOf(at)) this.folded.delete(at);
    }
    const list = this.list();
    list.innerHTML = rows(build(entries, this.folders), 0, {
      folded: this.folded,
      open: this.open,
      main: this.main,
    });
    this.name.place(list);
  }

  /** Every file (text or binary) under `dir`, the folder's own entry aside. */
  private filesUnder(dir: string): string[] {
    return [...this.texts, ...this.binaries].filter((p) => p !== dir && isUnder(p, dir));
  }

  private targetAt(hit: HTMLElement): Target {
    const row = hit.closest<HTMLElement>("li[data-path]");
    if (!row) return { kind: "root" };
    const path = row.dataset.path!;
    return row.dataset.dir ? { kind: "folder", path } : { kind: "file", path };
  }

  /**
   * The folder a command acts in: a folder itself, the folder holding a file,
   * or the project root for the empty space. “新建” and “粘贴” both use it, so
   * the two never disagree about where a file goes.
   */
  private dirOf(target: Target): string {
    if (target.kind === "folder") return target.path;
    if (target.kind === "file") return parentOf(target.path);
    return "";
  }

  // -------------------------------------------------------------- the menu

  private items(target: Target): MenuItem[] {
    const path = target.kind === "root" ? "" : target.path;
    // (paste goes into a folder, or beside a file; the empty space is the root)
    const dir = this.dirOf(target);
    const root = target.kind === "root";
    const items: MenuItem[] = [];
    if (target.kind === "file" && target.path.endsWith(".tex") && target.path !== this.main) {
      items.push({ label: "设为主文件", run: () => this.ev.main(target.path) });
      items.push({ label: SEPARATOR });
    }
    items.push(
      { label: "新建文件…", run: () => void this.create(target, "file") },
      { label: "新建文件夹…", run: () => void this.create(target, "folder") },
      { label: SEPARATOR },
      {
        label: "复制",
        disabled: root || !this.ev.copyItem,
        run: () => {
          this.clipboard = path;
          this.ev.copyItem?.(path);
        },
      },
      {
        label: "粘贴",
        disabled: !this.clipboard || !this.ev.pasteItem,
        run: () => this.ev.pasteItem?.(this.clipboard, dir),
      },
      { label: SEPARATOR },
      { label: "重命名…", disabled: root, run: () => void this.renamed(target) },
      { label: "删除", disabled: root, run: () => this.remove(target) },
      { label: SEPARATOR },
      {
        label: "在文件资源管理器中显示",
        disabled: !this.ev.reveal,
        run: () => this.ev.reveal?.(path),
      },
      { label: "复制路径", disabled: !this.ev.copy, run: () => this.ev.copy?.(path, true) },
      { label: "复制相对路径", disabled: !this.ev.copy, run: () => this.ev.copy?.(path, false) },
    );
    return items;
  }

  // ------------------------------------------------------------ the files

  /** “新建文件…”/“新建文件夹…”: a name asked for in the target's folder. */
  private async create(target: Target, kind: "file" | "folder"): Promise<void> {
    const into = this.dirOf(target);
    const name = await this.askName({ start: "", anchor: into, replace: false });
    if (!name) return;
    const path = joinPath(into, name);
    if (!validPath(path)) return;
    if (kind === "file") return this.ev.add(path);
    if (this.ev.addFolder) this.ev.addFolder(path);
    else this.ev.add(`${path}/.keep`);
  }

  /** “重命名…”: the field sits over the row and names that row alone. */
  private async renamed(target: Target): Promise<void> {
    if (target.kind === "root") return;
    const path = target.path;
    this.forgetClipboard(path);
    const name = nameOf(path);
    const next = await this.askName({ start: name, anchor: path, replace: true });
    if (!next || next === name) return;
    const to = joinPath(parentOf(path), next);
    if (to === path) return;
    if (target.kind === "file") return this.ev.rename(path, to);
    if (this.ev.renameDir) return this.ev.renameDir(path, to);
    for (const file of this.filesUnder(path)) this.ev.rename(file, joinPath(to, file.slice(path.length + 1)));
  }

  private remove(target: Target): void {
    if (target.kind === "root") return;
    this.forgetClipboard(target.path);
    if (target.kind === "file") return this.ev.remove(target.path);
    if (this.ev.removeDir) return this.ev.removeDir(target.path);
    for (const file of this.filesUnder(target.path)) this.ev.remove(file);
  }

  /** A copy of something renamed or removed has nothing left to paste. */
  private forgetClipboard(path: string): void {
    if (isUnder(this.clipboard, path)) this.clipboard = "";
  }

  private askName(request: NameRequest): Promise<string | null> {
    // (a folded folder opens first: its new child's row can only sit under a visible one)
    if (request.anchor && !request.replace) this.folded.delete(request.anchor);
    return this.name.ask(request, () => this.paint());
  }
}
