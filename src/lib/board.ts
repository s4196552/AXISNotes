// The `.axboard` file format (T-345): an endless sheet of square cells with no visible
// lines. Any cell holds Markdown text, like a spreadsheet cell; buttons, images and tables
// sit on top, snapped to the cells. Cells and items use whole-cell coordinates that may be
// negative: the board goes on in every direction.

/** The newest `.axboard` version this build can edit. */
export const BOARD_VERSION = 1;
/** One cell's side, in pixels at 100% zoom. Cells are square. */
export const CELL = 32;

export interface Pos {
  c: number;
  r: number;
}

export type ButtonAction =
  | { type: "none" }
  /** Open a vault file (a path, or a note name as in a [[link]]). */
  | { type: "open"; target: string }
  | { type: "url"; url: string }
  /** Run a command from the command palette, by id. */
  | { type: "command"; id: string };

/** Cells a button needs to show `label` (3 to 12). */
export const buttonWidth = (label: string) =>
  Math.max(3, Math.min(12, Math.ceil((label.length * 8 + 28) / CELL)));

export const BUTTON_COLORS = [
  "accent",
  "gray",
  "red",
  "orange",
  "green",
  "blue",
  "purple",
] as const;
export type ButtonColor = (typeof BUTTON_COLORS)[number];

interface ItemBase {
  id: string;
  /** Top-left cell. */
  c: number;
  r: number;
  /** Size in cells (at least 1). */
  w: number;
  h: number;
}

export interface ButtonItem extends ItemBase {
  kind: "button";
  label: string;
  action: ButtonAction;
  color: ButtonColor;
}

export interface ImageItem extends ItemBase {
  kind: "image";
  /** Vault path, or an http(s) URL. */
  src: string;
  alt: string;
}

export interface TableItem extends ItemBase {
  kind: "table";
  /** Each column's width in cells; a row is one cell high. `w` is their sum, `h` the rows. */
  widths: number[];
  /** Markdown text, `cells[row][col]`. */
  cells: string[][];
  /** Draw the table's lines (the board's own lines are never drawn). */
  lines: boolean;
  /** The first row is a header. */
  header: boolean;
}

export type BoardItem = ButtonItem | ImageItem | TableItem;

export interface Board {
  /** Cell text by key `"c,r"`; empty cells are absent. */
  cells: Record<string, string>;
  /** Drawn in order: later items are on top. */
  items: BoardItem[];
}

export class NewerBoardError extends Error {
  constructor(version: number) {
    super(`saved as version ${version}; this build reads up to ${BOARD_VERSION}`);
    this.name = "NewerBoardError";
  }
}

export const emptyBoard = (): Board => ({ cells: {}, items: [] });

export const key = (c: number, r: number) => `${c},${r}`;

export function parseKey(k: string): Pos | null {
  const m = /^(-?\d+),(-?\d+)$/.exec(k);
  return m ? { c: Number(m[1]), r: Number(m[2]) } : null;
}

/** A1-style name of a cell, counting from the board's origin (A1 is 0,0); cells left of
 *  or above it are written with a minus, e.g. `-B3` or `C-2`. */
export function cellName({ c, r }: Pos): string {
  let col = "";
  let n = c < 0 ? -c : c + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    col = String.fromCharCode(65 + m) + col;
    n = Math.floor((n - 1) / 26);
  }
  const row = r >= 0 ? String(r + 1) : String(r);
  return (c < 0 ? "-" : "") + col + row;
}

const int = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.round(v) : fallback;
const size = (v: unknown) => Math.max(1, Math.min(500, int(v, 1)));
const str = (v: unknown) => (typeof v === "string" ? v : "");

function parseAction(v: unknown): ButtonAction {
  const a = (v ?? {}) as Record<string, unknown>;
  if (a.type === "open" && typeof a.target === "string") return { type: "open", target: a.target };
  if (a.type === "url" && typeof a.url === "string") return { type: "url", url: a.url };
  if (a.type === "command" && typeof a.id === "string") return { type: "command", id: a.id };
  return { type: "none" };
}

let seq = 0;
/** A new item id, unique within the session and very likely across boards. */
export function newId(): string {
  seq = (seq + 1) % 1e6;
  return `${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function parseItem(v: unknown, seen: Set<string>): BoardItem | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  let id = str(o.id) || newId();
  if (seen.has(id)) id = newId();
  seen.add(id);
  const base = { id, c: int(o.c, 0), r: int(o.r, 0), w: size(o.w), h: size(o.h) };
  switch (o.kind) {
    case "button":
      return {
        ...base,
        kind: "button",
        label: str(o.label),
        action: parseAction(o.action),
        color: BUTTON_COLORS.includes(o.color as ButtonColor) ? (o.color as ButtonColor) : "accent",
      };
    case "image":
      return { ...base, kind: "image", src: str(o.src), alt: str(o.alt) };
    case "table": {
      const raw = Array.isArray(o.cells) ? o.cells : [];
      const rows = Math.max(1, Math.min(500, raw.length || 1));
      let widths = Array.isArray(o.widths) ? o.widths.map(size) : [];
      const cols = Math.max(
        1,
        widths.length,
        ...raw.map((row) => (Array.isArray(row) ? row.length : 0)),
      );
      widths = Array.from({ length: Math.min(cols, 200) }, (_, i) => widths[i] ?? 4);
      const cells = Array.from({ length: rows }, (_, r) => {
        const row: unknown[] = Array.isArray(raw[r]) ? (raw[r] as unknown[]) : [];
        return widths.map((_, c) => str(row[c]));
      });
      return {
        ...base,
        kind: "table",
        widths,
        cells,
        lines: o.lines !== false,
        header: o.header === true,
        ...tableSize(widths, cells),
      };
    }
    default:
      return null;
  }
}

/** A table's size in cells. */
export const tableSize = (widths: number[], cells: string[][]) => ({
  w: widths.reduce((a, b) => a + b, 0),
  h: cells.length,
});

/** Read an `.axboard` file leniently: bad items are dropped and bad values defaulted. */
export function parseBoard(text: string): Board {
  if (!text.trim()) return emptyBoard();
  const json: unknown = JSON.parse(text);
  if (!json || typeof json !== "object" || Array.isArray(json))
    throw new Error("not a board (expected a JSON object)");
  const o = json as Record<string, unknown>;
  const version = int(o.version, 1);
  if (version > BOARD_VERSION) throw new NewerBoardError(version);
  const cells: Record<string, string> = {};
  if (o.cells && typeof o.cells === "object")
    for (const [k, v] of Object.entries(o.cells as Record<string, unknown>)) {
      const p = parseKey(k);
      if (p && typeof v === "string" && v !== "") cells[key(p.c, p.r)] = v;
    }
  const seen = new Set<string>();
  const items = (Array.isArray(o.items) ? o.items : [])
    .map((i) => parseItem(i, seen))
    .filter((i): i is BoardItem => i !== null);
  return { cells, items };
}

/** The file text: stable key order (cells by row, then column), so diffs stay small. */
export function serializeBoard(board: Board): string {
  const keys = Object.keys(board.cells)
    .map((k) => [k, parseKey(k)!] as const)
    .filter(([k, p]) => p && board.cells[k] !== "")
    .sort(([, a], [, b]) => a.r - b.r || a.c - b.c)
    .map(([k]) => k);
  const cells: Record<string, string> = {};
  for (const k of keys) cells[k] = board.cells[k]!;
  const items = board.items.map(ordered);
  return JSON.stringify({ type: "axboard", version: BOARD_VERSION, cells, items }, null, 2) + "\n";
}

/** An item's keys in one fixed order, however it was built. */
function ordered(i: BoardItem): Record<string, unknown> {
  const base = { id: i.id, kind: i.kind, c: i.c, r: i.r, w: i.w, h: i.h };
  switch (i.kind) {
    case "button":
      return { ...base, label: i.label, color: i.color, action: i.action };
    case "image":
      return { ...base, src: i.src, alt: i.alt };
    case "table":
      return { ...base, lines: i.lines, header: i.header, widths: i.widths, cells: i.cells };
  }
}

// ---- Edits (each returns a new board, or the same one when nothing changed) ----

export function setCell(board: Board, p: Pos, text: string): Board {
  const k = key(p.c, p.r);
  if ((board.cells[k] ?? "") === text) return board;
  const cells = { ...board.cells };
  if (text === "") delete cells[k];
  else cells[k] = text;
  return { ...board, cells };
}

export interface Rect {
  c0: number;
  r0: number;
  c1: number;
  r1: number;
}

export const rectOf = (a: Pos, b: Pos): Rect => ({
  c0: Math.min(a.c, b.c),
  r0: Math.min(a.r, b.r),
  c1: Math.max(a.c, b.c),
  r1: Math.max(a.r, b.r),
});

export const inRect = (p: Pos, x: Rect) => p.c >= x.c0 && p.c <= x.c1 && p.r >= x.r0 && p.r <= x.r1;

export function clearRect(board: Board, x: Rect): Board {
  let changed = false;
  const cells: Record<string, string> = {};
  for (const [k, v] of Object.entries(board.cells)) {
    const p = parseKey(k)!;
    if (inRect(p, x)) changed = true;
    else cells[k] = v;
  }
  return changed ? { ...board, cells } : board;
}

/** The cells in `x` as tab-separated text (for the clipboard). */
export function rectToTsv(board: Board, x: Rect): string {
  const lines: string[] = [];
  for (let r = x.r0; r <= x.r1; r++) {
    const row: string[] = [];
    for (let c = x.c0; c <= x.c1; c++) row.push(quoteTsv(board.cells[key(c, r)] ?? ""));
    lines.push(row.join("\t"));
  }
  return lines.join("\n");
}

const quoteTsv = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Tab-separated text as rows of cells (quoted cells may hold tabs and line breaks). */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let i = 0;
  const t = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  while (i < t.length) {
    const ch = t[i]!;
    if (ch === '"' && cell === "") {
      let j = i + 1;
      let out = "";
      for (; j < t.length; j++) {
        if (t[j] === '"') {
          if (t[j + 1] === '"') {
            out += '"';
            j++;
          } else break;
        } else out += t[j];
      }
      if (j < t.length && (j + 1 === t.length || t[j + 1] === "\t" || t[j + 1] === "\n")) {
        cell = out;
        i = j + 1;
        continue;
      }
    }
    if (ch === "\t") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
    i++;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

/** Paste rows of text with their top-left at `at`. */
export function pasteRows(board: Board, at: Pos, rows: string[][]): Board {
  const cells = { ...board.cells };
  rows.forEach((row, dr) =>
    row.forEach((text, dc) => {
      const k = key(at.c + dc, at.r + dr);
      if (text === "") delete cells[k];
      else cells[k] = text;
    }),
  );
  return { ...board, cells };
}

export function addItem(board: Board, item: BoardItem): Board {
  return { ...board, items: [...board.items, item] };
}

export function updateItem(board: Board, id: string, patch: Partial<BoardItem>): Board {
  let changed = false;
  const items = board.items.map((i) => {
    if (i.id !== id) return i;
    const next = { ...i, ...patch } as BoardItem;
    if (JSON.stringify(next) === JSON.stringify(i)) return i;
    changed = true;
    return next;
  });
  return changed ? { ...board, items } : board;
}

export function removeItem(board: Board, id: string): Board {
  const items = board.items.filter((i) => i.id !== id);
  return items.length === board.items.length ? board : { ...board, items };
}

/** Move an item to the top (`front`) or bottom of the drawing order. */
export function reorderItem(board: Board, id: string, front: boolean): Board {
  const item = board.items.find((i) => i.id === id);
  if (!item) return board;
  const rest = board.items.filter((i) => i.id !== id);
  return { ...board, items: front ? [...rest, item] : [item, ...rest] };
}

/** The item covering cell `p`, topmost first. */
export function itemAt(board: Board, p: Pos): BoardItem | undefined {
  for (let i = board.items.length - 1; i >= 0; i--) {
    const it = board.items[i]!;
    if (p.c >= it.c && p.c < it.c + it.w && p.r >= it.r && p.r < it.r + it.h) return it;
  }
  return undefined;
}

// ---- Tables ----

export function newTable(at: Pos, cols = 3, rows = 3): TableItem {
  const widths = Array.from({ length: cols }, () => 4);
  const cells = Array.from({ length: rows }, () => widths.map(() => ""));
  return {
    id: newId(),
    kind: "table",
    c: at.c,
    r: at.r,
    widths,
    cells,
    lines: true,
    header: true,
    ...tableSize(widths, cells),
  };
}

/** A table with its shape changed; its size follows. */
function reshaped(t: TableItem, widths: number[], cells: string[][]): TableItem {
  return { ...t, widths, cells, ...tableSize(widths, cells) };
}

export function setTableCell(t: TableItem, row: number, col: number, text: string): TableItem {
  if (t.cells[row]?.[col] === undefined || t.cells[row][col] === text) return t;
  const cells = t.cells.map((r, i) => (i === row ? r.map((v, j) => (j === col ? text : v)) : r));
  return { ...t, cells };
}

export function insertTableRow(t: TableItem, at: number): TableItem {
  if (t.cells.length >= 500) return t;
  const cells = [...t.cells];
  cells.splice(
    at,
    0,
    t.widths.map(() => ""),
  );
  return reshaped(t, t.widths, cells);
}

export function removeTableRow(t: TableItem, at: number): TableItem {
  if (t.cells.length <= 1) return t;
  return reshaped(
    t,
    t.widths,
    t.cells.filter((_, i) => i !== at),
  );
}

export function insertTableCol(t: TableItem, at: number): TableItem {
  if (t.widths.length >= 200) return t;
  const widths = [...t.widths];
  widths.splice(at, 0, 4);
  const cells = t.cells.map((row) => {
    const next = [...row];
    next.splice(at, 0, "");
    return next;
  });
  return reshaped(t, widths, cells);
}

export function removeTableCol(t: TableItem, at: number): TableItem {
  if (t.widths.length <= 1) return t;
  return reshaped(
    t,
    t.widths.filter((_, i) => i !== at),
    t.cells.map((row) => row.filter((_, i) => i !== at)),
  );
}

export function setTableColWidth(t: TableItem, col: number, width: number): TableItem {
  const w = Math.max(1, Math.min(500, Math.round(width)));
  if (t.widths[col] === undefined || t.widths[col] === w) return t;
  return reshaped(
    t,
    t.widths.map((v, i) => (i === col ? w : v)),
    t.cells,
  );
}

/** The column whose cells cover board column offset `dc` from the table's left edge. */
export function tableColAt(t: TableItem, dc: number): number {
  let x = 0;
  for (let i = 0; i < t.widths.length; i++) {
    x += t.widths[i]!;
    if (dc < x) return i;
  }
  return t.widths.length - 1;
}

/** Board column offset of a table column's left edge. */
export const tableColLeft = (t: TableItem, col: number) =>
  t.widths.slice(0, col).reduce((a, b) => a + b, 0);

/** All the text on a board (cells, button labels, table cells), one piece per line. */
export function boardText(board: Board): string {
  const out = Object.values(board.cells);
  for (const it of board.items) {
    if (it.kind === "button" && it.label) out.push(it.label);
    if (it.kind === "image" && it.alt) out.push(it.alt);
    if (it.kind === "table") for (const row of it.cells) out.push(...row.filter(Boolean));
  }
  return out.join("\n");
}
