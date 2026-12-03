// Path arithmetic for the project's flat key-per-path model: every key is a
// relative path with "/" between its segments, and "" is the project root.
// Everything that slices a path lives here, so no caller re-implements it.

/** A path the project may hold: relative, no "..", no empty parts. */
export function validPath(p: string): boolean {
  const parts = p.split("/");
  return !!p && !p.startsWith("/") && parts.every((s) => s && s !== "." && s !== "..");
}

/** The last segment of `path`; "" for the project root. */
export function nameOf(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}

/** Everything above the last segment, without a trailing "/"; "" at the root. */
export function parentOf(p: string): string {
  const cut = p.lastIndexOf("/");
  return cut < 0 ? "" : p.slice(0, cut);
}

/** `name` under `dir` (the project root when `dir` is ""). */
export function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

/** `key` is `dir` itself or sits somewhere under it. */
export function isUnder(key: string, dir: string): boolean {
  return key === dir || key.startsWith(`${dir}/`);
}

/** Where `key` goes after `from` became `to`; keys outside `from` are unchanged. */
export function replacePrefix(key: string, from: string, to: string): string {
  return isUnder(key, from) ? to + key.slice(from.length) : key;
}

/** `wanted`, or "stem (2).ext", "stem (3).ext"… while `taken` holds it. */
export function uniqueName(wanted: string, taken: (key: string) => boolean): string {
  if (!taken(wanted)) return wanted;
  const name = nameOf(wanted);
  const dir = parentOf(wanted);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; ; n++) {
    const next = joinPath(dir, `${stem} (${n})${ext}`);
    if (!taken(next)) return next;
  }
}

/** Text that is safe between tags and inside a quoted attribute. */
export function esc(text: string): string {
  return text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}
