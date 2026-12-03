// What a paste copies, decided without touching the DOM or the project: the
// tree says which path to copy and where to put it, this works out the new
// keys (with " (2)" when a name is taken) and the caller applies them.

import { isUnder, joinPath, nameOf, replacePrefix, uniqueName } from "./path.ts";

/** The project's current keys, as the paste sees them. */
export interface ProjectNames {
  files: string[];
  binaries: string[];
  folders: string[];
}

/** The keys a paste adds: `[from, to]` pairs, and the new folder entries. */
export interface PastePlan {
  /** The copied item's new top-level path. */
  target: string;
  files: [string, string][];
  binaries: [string, string][];
  folders: string[];
}

export interface PasteDecision {
  plan?: PastePlan;
  /** Why nothing can be pasted, when `plan` is absent. */
  error?: string;
}

/** Where `from` goes when pasted into `into`, or why it cannot go there. */
export function planPaste(from: string, into: string, names: ProjectNames): PasteDecision {
  if (!from) return { error: "先复制一个文件或文件夹。" };
  // (a folder cannot be pasted into itself: the copy would contain itself)
  if (isUnder(into, from)) return { error: "不能把文件夹粘贴到它自己里面。" };
  const known = new Set([...names.files, ...names.binaries, ...names.folders]);
  if (!known.has(from)) return { error: "复制的内容已不存在，请重新复制。" };

  const below = (key: string) => isUnder(key, from) && key !== from;
  const folder =
    names.folders.includes(from) ||
    names.files.some(below) ||
    names.binaries.some(below);
  const target = uniqueName(joinPath(into, nameOf(from)), (key) => known.has(key));
  const moved = (key: string) => replacePrefix(key, from, target);

  if (!folder) {
    const asFile = names.files.includes(from);
    return {
      plan: {
        target,
        files: asFile ? [[from, target]] : [],
        binaries: asFile ? [] : [[from, target]],
        folders: [],
      },
    };
  }
  return {
    plan: {
      target,
      files: names.files.filter(below).map((key) => [key, moved(key)]),
      binaries: names.binaries.filter(below).map((key) => [key, moved(key)]),
      folders: [
        target,
        ...names.folders.filter(below).map(moved),
      ],
    },
  };
}
