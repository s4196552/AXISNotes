// Vault paths: relative, forward slashes, no leading or trailing slash ("" is the vault root).

export function normalize(path: string): string {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((p) => p !== "" && p !== ".")
    .join("/");
}

export function join(...parts: string[]): string {
  return normalize(parts.filter(Boolean).join("/"));
}

export function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** A name without `.md`. */
export function stem(path: string): string {
  const base = basename(path);
  return /\.md$/i.test(base) ? base.slice(0, -3) : base;
}

export function isNote(path: string): boolean {
  return /\.md$/i.test(path);
}

/** Folders and files the app keeps for itself, hidden from the browser and the index. */
export function isHidden(path: string): boolean {
  return path.split("/").some((p) => p.startsWith("."));
}

/** Characters no file system on any platform we ship to accepts in a name. */
const BAD_NAME = /[\\/:*?"<>|#^[\]]/g;

/**
 * A safe file or folder name from what the user typed: trimmed, without characters that
 * break paths or wikilinks. Returns "" when nothing usable is left.
 */
export function safeName(input: string): string {
  return input
    .replace(BAD_NAME, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+/, "")
    .trim();
}

/** `path` if free, otherwise `name 2.md`, `name 3.md`… in the same folder. */
export function freePath(path: string, taken: (p: string) => boolean): string {
  if (!taken(path)) return path;
  const dir = dirname(path);
  const base = basename(path);
  const dot = base.toLowerCase().endsWith(".md") ? base.length - 3 : base.length;
  const name = base.slice(0, dot);
  const ext = base.slice(dot);
  for (let n = 2; ; n++) {
    const candidate = join(dir, `${name} ${n}${ext}`);
    if (!taken(candidate)) return candidate;
  }
}
