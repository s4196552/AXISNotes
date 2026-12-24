// The `.axboard` file format (T-345), shown as "Freeform" since T-354: an endless sheet of square cells with no visible
// lines. Any cell holds Markdown text, like a spreadsheet cell; buttons, images, tables,
// sticky notes, sections and controls sit on top, snapped to the cells. Cells and items use
// whole-cell coordinates that may be negative: the board goes on in every direction.

import {
  controlFields,
  type ControlItem,
  controlText,
  parseControl,
  rectOfItem,
} from "./boardControls";

/** The newest `.axboard` version this build can edit. Version 2 (T-359) has items and page
 *  patterns that version 1 would drop, so files are only marked 2 when they hold any. */
export const BOARD_VERSION = 2;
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
  "yellow",
] as const;
export type ButtonColor = (typeof BUTTON_COLORS)[number];

export interface ItemBase {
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

/** A coloured card of Markdown text that wraps. */
export interface StickyItem extends ItemBase {
  kind: "sticky";
  text: string;
  color: ButtonColor;
}

/** A titled frame drawn behind what is in it, which moves along with it. */
export interface SectionItem extends ItemBase {
  kind: "section";
  label: string;
  color: ButtonColor;
}

/** A line across (or down, when it is taller than wide). */
export interface LineItem extends ItemBase {
  kind: "line";
  color: ButtonColor;
  dashed: boolean;
}

export type BoardItem =
  ButtonItem | ImageItem | TableItem | StickyItem | SectionItem | LineItem | ControlItem;

/** What can be drawn over the background, like printed paper. */
export const PATTERNS = ["lines", "grid", "dots", "chalk"] as const;
export type Pattern = (typeof PATTERNS)[number];

export interface Board {
  /** Cell text by key `"c,r"`; empty cells are absent. */
  cells: Record<string, string>;
  /** Drawn in order: later items are on top. */
  items: BoardItem[];
  /** Its own background colour, `#rrggbb`; absent for the theme's (T-356). */
  background?: string;
  /** Lines, squares, dots or chalk dust on the background (T-359). */
  pattern?: Pattern;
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
  const color = BUTTON_COLORS.includes(o.color as ButtonColor)
    ? (o.color as ButtonColor)
    : "accent";
  switch (o.kind) {
    case "sticky":
      return { ...base, kind: "sticky", text: str(o.text), color };
    case "section":
      return { ...base, kind: "section", label: str(o.label), color };
    case "line":
      return { ...base, kind: "line", color, dashed: o.dashed === true };
    case "control":
      return parseControl(o, base, color);
    case "button":
      return {
        ...base,
        kind: "button",
        label: str(o.label),
        action: parseAction(o.action),
        color,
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
  const background = /^#[0-9a-f]{6}$/i.test(str(o.background)) ? str(o.background) : "";
  const pattern = PATTERNS.find((p) => p === o.pattern);
  return {
    cells,
    items,
    ...(background && { background: background.toLowerCase() }),
    ...(pattern && { pattern }),
  };
}

const V1_ITEMS = ["button", "image", "table"];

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
  const { background, pattern } = board;
  const old = !pattern && items.every((i) => V1_ITEMS.includes(i.kind as string));
  const file = {
    type: "axboard",
    version: old ? 1 : BOARD_VERSION,
    ...(background && { background }),
    ...(pattern && { pattern }),
  };
  return JSON.stringify({ ...file, cells, items }, null, 2) + "\n";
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
    case "sticky":
      return { ...base, color: i.color, text: i.text };
    case "section":
      return { ...base, label: i.label, color: i.color };
    case "line":
      return { ...base, color: i.color, dashed: i.dashed };
    case "control":
      return { ...base, ...controlFields(i) };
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

/** Give the freeform its own background colour, or the theme's again. */
export function setBackground(board: Board, background: string | undefined): Board {
  if (board.background === background) return board;
  const next = { ...board, background };
  if (!background) delete next.background;
  return next;
}

/** Draw a pattern over the background, or none. */
export function setPattern(board: Board, pattern: Pattern | undefined): Board {
  if (board.pattern === pattern) return board;
  const next = { ...board, pattern };
  if (!pattern) delete next.pattern;
  return next;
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

/** Rows of text as tab-separated text. */
export const rowsToTsv = (rows: string[][]) =>
  rows.map((row) => row.map(quoteTsv).join("\t")).join("\n");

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

/** The items lying wholly inside `x`. A single cell never picks up an item: it is a place to
 *  type, not a selection of things. */
export function itemsIn(board: Board, x: Rect): BoardItem[] {
  if (x.c0 === x.c1 && x.r0 === x.r1) return [];
  return board.items.filter((i) => isInside(i, x));
}

export const isInside = (i: BoardItem, x: Rect) =>
  i.c >= x.c0 && i.r >= x.r0 && i.c + i.w - 1 <= x.c1 && i.r + i.h - 1 <= x.r1;

/** Whether text and other items can't go where `i` is. A section is behind what is in it. */
const blocks = (i: BoardItem) => i.kind !== "section";

/** Move (or copy) the text and items in `x` by whole cells. Text already at the new place is
 *  replaced where text lands on it. */
export function moveRect(board: Board, x: Rect, dc: number, dr: number, copy = false): Board {
  if (!dc && !dr) return board;
  const moved: [string, string][] = [];
  const cells: Record<string, string> = {};
  for (const [k, v] of Object.entries(board.cells)) {
    const p = parseKey(k)!;
    const inside = inRect(p, x);
    if (inside) moved.push([key(p.c + dc, p.r + dr), v]);
    if (!inside || copy) cells[k] = v;
  }
  for (const [k, v] of moved) cells[k] = v;
  const picked = new Set(itemsIn(board, x));
  if (!moved.length && !picked.size) return board;
  const shift = (i: BoardItem): BoardItem => ({ ...i, c: i.c + dc, r: i.r + dr });
  const items = copy
    ? [...board.items, ...[...picked].map((i) => ({ ...shift(i), id: newId() }))]
    : board.items.map((i) => (picked.has(i) ? shift(i) : i));
  return { ...board, cells, items };
}

/** How far down to move the text and items in `x` by about (`dc`, `dr`) so that no text lands
 *  on other text or under an item: `dr` or a few rows more, or null when there's no room near. */
export function clearDrop(board: Board, x: Rect, dc: number, dr: number, copy = false) {
  const from = Object.keys(board.cells)
    .map((k) => parseKey(k)!)
    .filter((p) => inRect(p, x));
  const moved = copy ? [] : itemsIn(board, x);
  const items = board.items.filter((i) => blocks(i) && !moved.includes(i));
  const blocked = (c: number, r: number) =>
    (board.cells[key(c, r)] !== undefined && (copy || !inRect({ c, r }, x))) ||
    items.some((i) => c >= i.c && c < i.c + i.w && r >= i.r && r < i.r + i.h);
  for (let y = dr; y <= dr + 20; y++) if (!from.some((p) => blocked(p.c + dc, p.r + y))) return y;
  return null;
}

/** Clear the text in `x` and remove the items wholly inside it. */
export function deleteRect(board: Board, x: Rect): Board {
  const next = clearRect(board, x);
  const picked = new Set(itemsIn(board, x));
  return picked.size ? { ...next, items: next.items.filter((i) => !picked.has(i)) } : next;
}

/** About how many cells wide a text is drawn. */
const textWidth = (text: string) =>
  Math.max(1, Math.ceil((Math.max(...text.split("\n").map((l) => l.length)) * 7.5 + 12) / CELL));

/** Everything on the board, or null when it is empty. `drawn` counts text at about its drawn
 *  size, else as the one cell that holds it. */
export function contentBounds(
  board: Board,
  drawn = false,
  /** The cells a text takes when drawn, where that isn't plain from the text. */
  sizeOf?: (text: string) => { w: number; h: number } | null,
): Rect | null {
  let out: Rect | null = null;
  const add = (c: number, r: number, w: number, h: number) => {
    out = out
      ? {
          c0: Math.min(out.c0, c),
          r0: Math.min(out.r0, r),
          c1: Math.max(out.c1, c + w - 1),
          r1: Math.max(out.r1, r + h - 1),
        }
      : { c0: c, r0: r, c1: c + w - 1, r1: r + h - 1 };
  };
  for (const [k, text] of Object.entries(board.cells)) {
    const p = parseKey(k)!;
    const size = drawn && sizeOf?.(text);
    if (size) add(p.c, p.r, size.w, size.h);
    else if (drawn) add(p.c, p.r, Math.min(40, textWidth(text)), text.split("\n").length);
    else add(p.c, p.r, 1, 1);
  }
  for (const i of board.items) add(i.c, i.r, i.w, i.h);
  return out;
}

/** The nearest place at or below `at` where `w`×`h` cells hold nothing. */
export function freeSpot(board: Board, at: Pos, w: number, h: number): Pos {
  const items = board.items.filter(blocks);
  const taken = (r: number) => {
    const x = { c0: at.c, r0: r, c1: at.c + w - 1, r1: r + h - 1 };
    if (items.some((i) => i.c <= x.c1 && i.c + i.w > x.c0 && i.r <= x.r1 && i.r + i.h > x.r0))
      return true;
    for (let y = x.r0; y <= x.r1; y++)
      for (let c = x.c0; c <= x.c1; c++) if (board.cells[key(c, y)] !== undefined) return true;
    return false;
  };
  for (let r = at.r; r < at.r + 500; r++) if (!taken(r)) return { c: at.c, r };
  return at;
}

// ---- Copying parts of a board ----

/** Copied text and items, placed from their own top-left corner (0,0). */
export interface Clip extends Board {
  w: number;
  h: number;
}

const placed = (board: Board, dc: number, dr: number): Board => ({
  cells: Object.fromEntries(
    Object.entries(board.cells).map(([k, v]) => {
      const p = parseKey(k)!;
      return [key(p.c + dc, p.r + dr), v];
    }),
  ),
  items: board.items.map((i) => ({ ...i, c: i.c + dc, r: i.r + dr })),
});

/** What is in `x`, or one item; a section with what is in it. */
export function copyClip(board: Board, from: Rect | BoardItem): Clip {
  if ("kind" in from && from.kind === "section") return copyClip(board, rectOfItem(from));
  if ("kind" in from)
    return { ...placed({ cells: {}, items: [from] }, -from.c, -from.r), w: from.w, h: from.h };
  const cells = Object.fromEntries(
    Object.entries(board.cells).filter(([k]) => inRect(parseKey(k)!, from)),
  );
  return {
    ...placed({ cells, items: itemsIn(board, from) }, -from.c0, -from.r0),
    w: from.c1 - from.c0 + 1,
    h: from.r1 - from.r0 + 1,
  };
}

/** A clip from its JSON, checked like a file; null when it isn't one. */
export function parseClip(text: string): Clip | null {
  try {
    const board = parseBoard(text);
    const o = JSON.parse(text) as { w?: unknown; h?: unknown };
    return { ...board, w: Math.max(1, int(o.w, 1)), h: Math.max(1, int(o.h, 1)) };
  } catch {
    return null;
  }
}

/** The clip's contents with its corner at `at`, its items under new ids. */
export function clipAt(clip: Clip, at: Pos): Board {
  const b = placed(clip, at.c, at.r);
  return { cells: b.cells, items: b.items.map((i) => ({ ...i, id: newId() })) };
}

export const addAll = (board: Board, more: Board): Board => ({
  ...board,
  cells: { ...board.cells, ...more.cells },
  items: [...board.items, ...more.items],
});

// ---- Finding what is on screen ----

/** Cell text by row, left to right, so drawing looks only at the rows on screen. */
export interface CellIndex {
  rows: Map<number, { c: number; text: string }[]>;
  /** Cells of several lines, which reach into the rows below them. */
  tall: { c: number; r: number; lines: number; text: string }[];
}

/** `linesOf` says how many lines a text takes, where that is more than it has. */
export function indexCells(cells: Board["cells"], linesOf?: (text: string) => number): CellIndex {
  const rows: CellIndex["rows"] = new Map();
  const tall: CellIndex["tall"] = [];
  for (const k in cells) {
    const text = cells[k]!;
    const comma = k.indexOf(",");
    const c = Number(k.slice(0, comma));
    const r = Number(k.slice(comma + 1));
    const row = rows.get(r);
    if (row) row.push({ c, text });
    else rows.set(r, [{ c, text }]);
    const lines = Math.max(text.includes("\n") ? text.split("\n").length : 1, linesOf?.(text) ?? 1);
    if (lines > 1) tall.push({ c, r, lines, text });
  }
  for (const row of rows.values()) row.sort((a, b) => a.c - b.c);
  return { rows, tall };
}

export interface ShownCell extends Pos {
  text: string;
  /** Cells its text may run over: up to the next filled cell or item, like a spreadsheet. */
  span: number;
}

/** How far text runs into empty cells on its right. */
export const MAX_SPAN = 40;

/** The filled cell whose text is drawn over cell `p` (its own or one further left), by an
 *  estimate of the text's width. */
export function textOver(index: CellIndex, p: Pos): Pos | null {
  const row = index.rows.get(p.r);
  let i = (row?.length ?? 0) - 1;
  while (i >= 0 && row![i]!.c > p.c) i--;
  if (i < 0) return null;
  const { c, text } = row![i]!;
  return p.c < c + Math.min(MAX_SPAN, textWidth(text)) ? { c, r: p.r } : null;
}

/** The cells whose text can be seen in `v`. */
export function shownCells(index: CellIndex, all: BoardItem[], v: Rect): ShownCell[] {
  const out: ShownCell[] = [];
  const items = all.filter(blocks);
  const near = items.filter((i) => i.r <= v.r1 && i.r + i.h > v.r0 && i.c + i.w > v.c0 - MAX_SPAN);
  const spanOf = (row: { c: number }[], i: number, r: number, near: BoardItem[]) => {
    const { c } = row[i]!;
    let end = c + MAX_SPAN;
    const next = row[i + 1];
    if (next) end = Math.min(end, next.c);
    for (const it of near)
      if (r >= it.r && r < it.r + it.h && it.c + it.w > c + 1) end = Math.min(end, it.c);
    return Math.max(1, end - c);
  };
  for (let r = v.r0; r <= v.r1; r++) {
    const row = index.rows.get(r);
    row?.forEach(({ c, text }, i) => {
      if (c <= v.c1 && c > v.c0 - MAX_SPAN) out.push({ c, r, text, span: spanOf(row, i, r, near) });
    });
  }
  for (const t of index.tall)
    if (t.r < v.r0 && t.r + t.lines > v.r0 && t.c <= v.c1 && t.c > v.c0 - MAX_SPAN) {
      const row = index.rows.get(t.r)!;
      const i = row.findIndex((x) => x.c === t.c);
      out.push({ c: t.c, r: t.r, text: t.text, span: spanOf(row, i, t.r, items) });
    }
  return out;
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

/** Change a table. When it grows over something, what is below it (or right of it) moves out
 *  of the way instead of ending up underneath. */
export function changeTable(board: Board, id: string, fn: (t: TableItem) => TableItem): Board {
  const t = board.items.find((i) => i.id === id);
  if (t?.kind !== "table") return board;
  const next = fn(t);
  let b = board;
  if (next.h > t.h) b = makeRoom(b, t, "r", next.h - t.h);
  if (next.w > t.w) b = makeRoom(b, { ...t, h: next.h }, "c", next.w - t.w);
  return updateItem(b, id, next);
}

/** Move what is past `t`'s bottom ("r") or right ("c") edge on by `n` cells, if the first
 *  `n` cells there hold anything. */
function makeRoom(board: Board, t: TableItem, axis: "r" | "c", n: number): Board {
  const down = axis === "r";
  const edge = down ? t.r + t.h : t.c + t.w;
  const beside = (c: number, r: number, w: number, h: number) =>
    down ? c < t.c + t.w && c + w > t.c : r < t.r + t.h && r + h > t.r;
  const cells = Object.entries(board.cells).map(([k, text]) => ({ k, p: parseKey(k)!, text }));
  const cellPast = (p: Pos) => p[axis] >= edge && beside(p.c, p.r, 1, 1);
  const itemPast = (i: BoardItem) => i.id !== t.id && i[axis] >= edge && beside(i.c, i.r, i.w, i.h);
  const taken =
    cells.some(({ p }) => cellPast(p) && p[axis] < edge + n) ||
    board.items.some((i) => itemPast(i) && i[axis] < edge + n);
  if (!taken) return board;
  return {
    ...board,
    cells: Object.fromEntries(
      cells.map(({ k, p, text }) => [
        cellPast(p) ? key(p.c + (down ? 0 : n), p.r + (down ? n : 0)) : k,
        text,
      ]),
    ),
    items: board.items.map((i) => (itemPast(i) ? { ...i, [axis]: i[axis] + n } : i)),
  };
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

/** What an item says, as plain text for the clipboard. */
export function itemText(i: BoardItem, board: Board): string {
  switch (i.kind) {
    case "table":
      return rowsToTsv(i.cells);
    case "button":
    case "section":
      return i.label;
    case "image":
      return i.src;
    case "sticky":
      return i.text;
    case "line":
      return "";
    case "control":
      return controlText(i, board);
  }
}

/** All the text on a board (cells, button labels, table cells), one piece per line. */
export function boardText(board: Board): string {
  const out = Object.values(board.cells);
  for (const it of board.items) {
    if ("label" in it && it.label) out.push(it.label);
    if (it.kind === "image" && it.alt) out.push(it.alt);
    if ("text" in it && it.text) out.push(it.text);
    if (it.kind === "table") for (const row of it.cells) out.push(...row.filter(Boolean));
  }
  return out.join("\n");
}
