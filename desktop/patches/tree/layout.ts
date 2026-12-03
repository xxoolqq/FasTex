// The project's flat paths turned into the rows of the files tree: folders
// first (alphabetical), then files, each folded folder hiding what is under
// it. Pure string building — nothing here reads the DOM or mutates state.

import { esc, nameOf, validPath } from "./path.ts";

export interface Entry {
  path: string;
  text: boolean;
}

export interface Dir {
  name: string;
  path: string;
  dirs: Dir[];
  files: Entry[];
}

/** The flat paths folded into folders; `""` is the project's own level. */
export function build(entries: Entry[], folders: string[]): Dir {
  const root: Dir = { name: "", path: "", dirs: [], files: [] };
  const seen = new Map<string, Dir>();
  const ensure = (path: string): Dir => {
    const parts = path.split("/").filter(Boolean);
    let node = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts.slice(0, i + 1).join("/");
      let next = seen.get(part);
      if (!next) {
        next = { name: parts[i], path: part, dirs: [], files: [] };
        seen.set(part, next);
        node.dirs.push(next);
      }
      node = next;
    }
    return node;
  };
  for (const folder of folders) if (validPath(folder)) ensure(folder);
  for (const entry of entries) {
    const parts = entry.path.split("/");
    parts.pop();
    const node = parts.length ? ensure(parts.join("/")) : root;
    node.files.push(entry);
  }
  return root;
}

/** What the rows need besides their own paths. */
export interface RowState {
  /** Folded folders, by path; anything else is drawn open. */
  folded: ReadonlySet<string>;
  /** The file in the editor. */
  open: string;
  /** The file typeset. */
  main: string;
}

/**
 * The list's rows as HTML. `level` 0 is the project's own level; the depth
 * rides on `--fx-tree-depth` so the indent stays in the stylesheet.
 */
export function rows(dir: Dir, level: number, state: RowState): string {
  let html = "";
  for (const child of [...dir.dirs].sort((a, b) => a.name.localeCompare(b.name))) {
    const closed = state.folded.has(child.path);
    html +=
      `<li role="treeitem" aria-level="${level + 1}" aria-expanded="${!closed}" data-dir="1" data-path="${esc(child.path)}" class="dir" style="--fx-tree-depth:${level}">` +
      `<span class="chev" aria-hidden="true"></span>` +
      `<span class="name" title="${esc(child.path)}">${esc(child.name)}</span></li>`;
    if (!closed) html += rows(child, level + 1, state);
  }
  for (const file of [...dir.files].sort((a, b) => a.path.localeCompare(b.path))) {
    html += row(file, level, state);
  }
  return html;
}

function row(file: Entry, level: number, state: RowState): string {
  const p = file.path;
  const on = p === state.open;
  const classes = `${on ? "on" : ""}${file.text ? "" : " bin"}`;
  return (
    `<li role="treeitem" aria-level="${level + 1}" data-path="${esc(p)}"${file.text ? ' data-text="1"' : ""} class="${classes}" style="--fx-tree-depth:${level}" aria-selected="${on}">` +
    `<span class="name" title="${esc(p)}">${p === state.main ? "★ " : ""}${esc(nameOf(p))}</span></li>`
  );
}
