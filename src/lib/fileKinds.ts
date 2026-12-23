// Which view opens a vault file, decided by extension.

export type DocKind =
  "markdown" | "grid" | "canvas" | "board" | "base" | "pdf" | "image" | "media" | "web" | "other";

export const GRID_EXT = ".axgrid";
export const CANVAS_EXT = ".axcanvas";
/** Freeforms: endless invisible square cells with text, buttons, images and tables (T-345).
 *  They were called boards until T-354; the extension and the "board" kind stay. */
export const BOARD_EXT = ".axboard";
/** Obsidian Bases: a database view of the vault's notes (T-321). */
export const BASE_EXT = ".base";

const KINDS: [ext: string, kind: DocKind][] = [
  [".md", "markdown"],
  [".txt", "markdown"],
  [GRID_EXT, "grid"],
  [CANVAS_EXT, "canvas"],
  [BOARD_EXT, "board"],
  [BASE_EXT, "base"],
];

const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
/** Video and audio, played in the app. */
const MEDIA_RE = /\.(mp4|webm|mov|m4v|ogv|mp3|wav|ogg|oga|m4a|flac|opus)$/i;
/** Binary or unknown files that must not be opened as text. */
const OTHER_RE = /\.(zip|docx?|xlsx?|pptx?|exe|dll|bin)$/i;

export function docKind(path: string): DocKind | null {
  const lower = path.toLowerCase();
  const kind = KINDS.find(([ext]) => lower.endsWith(ext))?.[1];
  if (kind) return kind;
  if (lower.endsWith(".pdf")) return "pdf";
  if (/\.html?$/.test(lower)) return "web";
  if (IMAGE_RE.test(lower)) return "image";
  if (MEDIA_RE.test(lower)) return "media";
  if (OTHER_RE.test(lower)) return "other";
  return null;
}

/** Drag type the file tree sets with an entry's path (e.g. to drop notes onto a canvas). */
export const PATH_MIME = "application/x-axis-path";
/** Every path of a drag of several rows, as JSON (PATH_MIME has the first). */
export const PATHS_MIME = "application/x-axis-paths";

/** Extensions hidden in the file tree and kept on rename. */
export const HIDDEN_EXTS = [".md", GRID_EXT, CANVAS_EXT, BOARD_EXT, BASE_EXT];

/** The hidden extension `name` ends with (in its original case), or "". */
export function hiddenExt(name: string): string {
  const lower = name.toLowerCase();
  const ext = HIDDEN_EXTS.find((e) => lower.endsWith(e) && lower.length > e.length);
  return ext ? name.slice(name.length - ext.length) : "";
}
