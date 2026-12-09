import { evaluateSource, FormulaError, isErr, scalar, type Scalar, toText } from "./evaluate";
import { colName, parseFormula, refName } from "./parser";

// The `.axgrid` file format and whole-sheet recalculation.
//
// A grid with one sheet is written in the original layout (`version: 1`, cells at the top
// level); formatting, merges and the like are extra top-level keys, which every build since
// 0.3.144 keeps when it saves. Only a grid with several sheets (or defined names) is written
// as `version: 2` with a `sheets` array, which older builds open read-only (T-342).

/** Formatting a cell, row, column or named style can carry. */
export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** Text colour, `#RRGGBB`. */
  color?: string;
  /** Background colour, `#RRGGBB`. */
  fill?: string;
  /** Font size in points. */
  fontSize?: number;
  font?: string;
  align?: "left" | "center" | "right";
  valign?: "top" | "middle" | "bottom";
  wrap?: boolean;
  /** Excel number-format code, such as `#,##0.00` or `dd/mm/yyyy`. */
  numFmt?: string;
  /** A border per side, such as `{ b: "thin #999999" }`. */
  border?: { t?: string; r?: string; b?: string; l?: string };
}

/**
 * The format of a cell, row or column: a named style from the sheet's `styles` (`s`) plus
 * its own properties, which win. Properties this version doesn't know are kept as they are.
 */
export interface CellFormat extends CellStyle {
  s?: string;
  [other: string]: unknown;
}

export interface SheetData {
  version: 1;
  /** The sheet's tab label; unnamed sheets show as "Sheet N". */
  name?: string;
  rows: number;
  cols: number;
  /** Raw input by A1 address: text, a number, or a formula starting with "=". */
  cells: Record<string, string>;
  /** Column widths in px by column letter. */
  widths: Record<string, number>;
  formats: Record<string, CellFormat>;
  /** Named styles that formats refer to with `s`, so a big import doesn't repeat them. */
  styles?: Record<string, CellStyle>;
  /** Whole-column formats by letter. A row's format wins over its column's, a cell's over both. */
  colFormats?: Record<string, CellFormat>;
  /** Whole-row formats by 1-based row number. */
  rowFormats?: Record<string, CellFormat>;
  /** Row heights in px by 1-based row number. */
  heights?: Record<string, number>;
  /** Merged ranges such as "A1:C1"; the top-left cell holds the value. */
  merges?: string[];
  /** Rows at the top and columns at the left that stay in view when scrolling. */
  freeze?: { rows: number; cols: number };
  /** Hidden rows (1-based numbers) and columns (letters). */
  hidden?: { rows?: number[]; cols?: string[] };
  /**
   * Keys this version doesn't know, kept as they are and written back, so a file touched
   * by a newer AXISNotes doesn't lose them when this version saves it.
   */
  extra?: Record<string, unknown>;
}

/** A grid file: one or more sheets. */
export interface Workbook {
  sheets: SheetData[];
  /** Defined names: name → reference, such as `TaxRate` → `Budget!$B$1`. */
  names: Record<string, string>;
  /** File-level keys this version doesn't know (version 2 files). */
  extra?: Record<string, unknown>;
}

/** The newest `.axgrid` version this build can edit. */
export const SHEET_VERSION = 2;

/** Thrown for a grid saved in a newer format than this build can edit. */
export class NewerGridError extends Error {
  constructor(readonly version: number) {
    super(`grid format ${version} is newer than this version of AXISNotes`);
  }
}

const SHEET_KEYS = new Set([
  "version",
  "name",
  "rows",
  "cols",
  "cells",
  "widths",
  "formats",
  "styles",
  "colFormats",
  "rowFormats",
  "heights",
  "merges",
  "freeze",
  "hidden",
]);
const BOOK_KEYS = new Set(["version", "sheets", "names"]);

export const DEFAULT_ROWS = 100;
export const DEFAULT_COLS = 26;

export function emptySheet(): SheetData {
  return { version: 1, rows: DEFAULT_ROWS, cols: DEFAULT_COLS, cells: {}, widths: {}, formats: {} };
}

export function emptyWorkbook(): Workbook {
  return { sheets: [emptySheet()], names: {} };
}

/** The label shown on a sheet's tab. */
export function sheetLabel(sheet: SheetData, index: number): string {
  return sheet.name?.trim() || `Sheet ${index + 1}`;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const COL_KEY = /^[A-Z]{1,3}$/;
const ROW_KEY = /^[1-9]\d*$/;
const RANGE = /^([A-Z]{1,3})([1-9]\d*):([A-Z]{1,3})([1-9]\d*)$/;

function readMap<T>(
  v: unknown,
  key: (k: string) => string | null,
  value: (x: unknown) => x is T,
): Record<string, T> | undefined {
  if (!isObj(v)) return undefined;
  const out: Record<string, T> = {};
  for (const [k, x] of Object.entries(v)) {
    const kk = key(k);
    if (kk !== null && value(x)) out[kk] = x;
  }
  return Object.keys(out).length ? out : undefined;
}

const colKey = (k: string) => (COL_KEY.test(k.toUpperCase()) ? k.toUpperCase() : null);
const rowKey = (k: string) => (ROW_KEY.test(k) ? k : null);
const anyKey = (k: string) => k;
const isFormat = (x: unknown): x is CellFormat => isObj(x);
const isSize = (x: unknown): x is number => typeof x === "number" && x > 0;
const count = (x: unknown) => (typeof x === "number" && x > 0 ? Math.floor(x) : 0);

/** One sheet from its JSON object (the top level of a version 1 file, or an entry of `sheets`). */
function sheetFromJson(raw: Record<string, unknown>): SheetData {
  const sheet = emptySheet();
  const extra = Object.fromEntries(Object.entries(raw).filter(([k]) => !SHEET_KEYS.has(k)));
  if (Object.keys(extra).length > 0) sheet.extra = extra;
  if (typeof raw.name === "string" && raw.name.trim()) sheet.name = raw.name;
  if (typeof raw.rows === "number" && raw.rows > 0) sheet.rows = Math.floor(raw.rows);
  if (typeof raw.cols === "number" && raw.cols > 0) sheet.cols = Math.floor(raw.cols);
  for (const [k, v] of Object.entries(isObj(raw.cells) ? raw.cells : {})) {
    if (typeof v === "string" || typeof v === "number") sheet.cells[k.toUpperCase()] = String(v);
  }
  for (const [k, v] of Object.entries(isObj(raw.widths) ? raw.widths : {}))
    if (typeof v === "number") sheet.widths[k] = v;
  for (const [k, v] of Object.entries(isObj(raw.formats) ? raw.formats : {}))
    if (isFormat(v)) sheet.formats[k] = v;
  const styles = readMap(raw.styles, anyKey, isFormat);
  if (styles) sheet.styles = styles;
  const colFormats = readMap(raw.colFormats, colKey, isFormat);
  if (colFormats) sheet.colFormats = colFormats;
  const rowFormats = readMap(raw.rowFormats, rowKey, isFormat);
  if (rowFormats) sheet.rowFormats = rowFormats;
  const heights = readMap(raw.heights, rowKey, isSize);
  if (heights) sheet.heights = heights;
  if (Array.isArray(raw.merges)) {
    const merges = raw.merges
      .filter((m): m is string => typeof m === "string")
      .map((m) => m.toUpperCase())
      .filter((m) => RANGE.test(m));
    if (merges.length) sheet.merges = merges;
  }
  if (isObj(raw.freeze)) {
    const freeze = { rows: count(raw.freeze.rows), cols: count(raw.freeze.cols) };
    if (freeze.rows || freeze.cols) sheet.freeze = freeze;
  }
  if (isObj(raw.hidden)) {
    const rows = Array.isArray(raw.hidden.rows)
      ? raw.hidden.rows.filter((r): r is number => Number.isInteger(r) && (r as number) > 0)
      : [];
    const cols = Array.isArray(raw.hidden.cols)
      ? raw.hidden.cols
          .filter((c): c is string => typeof c === "string")
          .map((c) => c.toUpperCase())
          .filter((c) => COL_KEY.test(c))
      : [];
    if (rows.length || cols.length)
      sheet.hidden = { ...(rows.length ? { rows } : {}), ...(cols.length ? { cols } : {}) };
  }
  return sheet;
}

function parseJson(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (!isObj(parsed)) throw new Error("not a grid file");
  if (typeof parsed.version === "number" && parsed.version > SHEET_VERSION)
    throw new NewerGridError(parsed.version);
  return parsed;
}

/**
 * Parse an `.axgrid` file (either layout) leniently: bad values are defaulted, and keys this
 * version doesn't know are kept in `extra` (and unknown format properties in place) to be
 * written back. A file from a newer format version throws `NewerGridError`, so the grid
 * opens read-only and is never saved over by a version that can't represent it.
 */
export function parseWorkbook(text: string): Workbook {
  if (!text.trim()) return emptyWorkbook();
  const raw = parseJson(text);
  if (!Array.isArray(raw.sheets)) return { sheets: [sheetFromJson(raw)], names: {} };
  const sheets = raw.sheets.filter(isObj).map(sheetFromJson);
  const book: Workbook = {
    sheets: sheets.length ? sheets : [emptySheet()],
    names: readMap(raw.names, anyKey, (x): x is string => typeof x === "string") ?? {},
  };
  const extra = Object.fromEntries(Object.entries(raw).filter(([k]) => !BOOK_KEYS.has(k)));
  if (Object.keys(extra).length > 0) book.extra = extra;
  return book;
}

/** The first sheet of an `.axgrid` file (see `parseWorkbook`). */
export function parseSheet(text: string): SheetData {
  return parseWorkbook(text).sheets[0]!;
}

// Cells and other A1-keyed maps are written row-major, so diffs stay stable.
const cellOrder = (a: string, b: string) => {
  const pa = /^([A-Z]+)(\d+)$/.exec(a);
  const pb = /^([A-Z]+)(\d+)$/.exec(b);
  if (!pa || !pb) return a < b ? -1 : 1;
  return (
    Number(pa[2]) - Number(pb[2]) || pa[1]!.length - pb[1]!.length || (pa[1]! < pb[1]! ? -1 : 1)
  );
};
const colOrder = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
const rowOrder = (a: string, b: string) => Number(a) - Number(b);
const sortedBy = <T>(o: Record<string, T>, order: (a: string, b: string) => number) =>
  Object.fromEntries(
    Object.keys(o)
      .sort(order)
      .map((k) => [k, o[k]!]),
  );
const nonEmpty = (o: object | undefined) => !!o && Object.keys(o).length > 0;

/** A sheet as a JSON object, with optional keys written only when they hold something. */
function sheetToJson(sheet: SheetData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (sheet.name) out.name = sheet.name;
  out.rows = sheet.rows;
  out.cols = sheet.cols;
  out.cells = sortedBy(
    Object.fromEntries(Object.entries(sheet.cells).filter(([, v]) => v !== "")),
    cellOrder,
  );
  out.widths = sheet.widths;
  out.formats = sortedBy(sheet.formats, cellOrder);
  if (nonEmpty(sheet.styles)) out.styles = sheet.styles;
  if (nonEmpty(sheet.colFormats)) out.colFormats = sortedBy(sheet.colFormats!, colOrder);
  if (nonEmpty(sheet.rowFormats)) out.rowFormats = sortedBy(sheet.rowFormats!, rowOrder);
  if (nonEmpty(sheet.heights)) out.heights = sortedBy(sheet.heights!, rowOrder);
  if (sheet.merges?.length) out.merges = sheet.merges;
  if (sheet.freeze && (sheet.freeze.rows || sheet.freeze.cols)) out.freeze = sheet.freeze;
  if (sheet.hidden && (sheet.hidden.rows?.length || sheet.hidden.cols?.length))
    out.hidden = sheet.hidden;
  // Known keys win: an `extra` entry can never replace one of them.
  for (const [k, v] of Object.entries(sheet.extra ?? {})) if (!SHEET_KEYS.has(k)) out[k] = v;
  return out;
}

const json = (o: unknown) => JSON.stringify(o, null, 2) + "\n";

/** One sheet in the version 1 layout: stable, diff-friendly JSON. */
export function serializeSheet(sheet: SheetData): string {
  return json({ version: 1, ...sheetToJson(sheet) });
}

/**
 * A workbook as `.axgrid` text: the version 1 layout when it is one sheet with nothing
 * that needs version 2, else `version: 2` with a `sheets` array.
 */
export function serializeWorkbook(book: Workbook): string {
  const only = book.sheets.length === 1 ? book.sheets[0]! : null;
  const fitsV1 =
    only &&
    !nonEmpty(book.names) &&
    !nonEmpty(book.extra) &&
    // A kept key named like a version 2 key would turn the file into one on reload.
    !Object.keys(only.extra ?? {}).some((k) => BOOK_KEYS.has(k));
  if (fitsV1) return serializeSheet(only);
  const out: Record<string, unknown> = { version: 2, sheets: book.sheets.map(sheetToJson) };
  if (nonEmpty(book.names)) out.names = book.names;
  for (const [k, v] of Object.entries(book.extra ?? {})) if (!BOOK_KEYS.has(k)) out[k] = v;
  return json(out);
}

// ---- Formats ----

const OWN_ONLY = new Set(["s"]);

function resolve(f: CellFormat | undefined, styles: SheetData["styles"]): CellStyle {
  if (!f) return {};
  const own = Object.fromEntries(Object.entries(f).filter(([k]) => !OWN_ONLY.has(k)));
  return { ...(f.s ? styles?.[f.s] : undefined), ...own };
}

/**
 * The format a cell inherits before its own properties: its column's, then its row's, then
 * the named style it refers to.
 */
export function baseFormat(sheet: SheetData, c: number, r: number): CellStyle {
  const s = sheet.formats[refName(c, r)]?.s;
  return {
    ...resolve(sheet.colFormats?.[colName(c)], sheet.styles),
    ...resolve(sheet.rowFormats?.[String(r + 1)], sheet.styles),
    ...(s ? sheet.styles?.[s] : undefined),
  };
}

/** The format a cell is drawn with: column, row, named style, then its own properties. */
export function effectiveFormat(sheet: SheetData, c: number, r: number): CellStyle {
  const own = sheet.formats[refName(c, r)];
  if (!own && !sheet.colFormats && !sheet.rowFormats) return {};
  return { ...baseFormat(sheet, c, r), ...resolve(own, undefined) };
}

/**
 * A cell's format with `key` set so the cell shows `value`: the property is removed when
 * the cell already inherits that value (so it follows its style), and set otherwise.
 */
export function withFormat<K extends keyof CellStyle>(
  sheet: SheetData,
  c: number,
  r: number,
  key: K,
  value: CellStyle[K] | undefined,
): CellFormat {
  const next: CellFormat = { ...sheet.formats[refName(c, r)] };
  const inherited = baseFormat(sheet, c, r)[key];
  const same = (a: unknown, b: unknown) =>
    a === b || ((a === undefined || a === false) && (b === undefined || b === false));
  // Without a value, the cell follows what it inherits.
  if (same(inherited, value) || value === undefined) delete next[key];
  else next[key] = value as CellFormat[K];
  return next;
}

/** Literal input → value: numbers become numbers, TRUE/FALSE booleans, else text. */
export function literal(raw: string): Scalar {
  const t = raw.trim();
  if (t === "") return null;
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return Number(t);
  if (/^[+-]?\d+(\.\d+)?%$/.test(t)) return Number(t.slice(0, -1)) / 100;
  const up = t.toUpperCase();
  if (up === "TRUE" || up === "FALSE") return up === "TRUE";
  return raw;
}

/** Evaluate every non-empty cell. Cycles yield #CIRC! for the cells on the cycle. */
export function computeSheet(sheet: SheetData): Map<string, Scalar> {
  const results = new Map<string, Scalar>();
  const visiting = new Set<string>();
  const valueOf = (addr: string): Scalar => {
    const done = results.get(addr);
    if (done !== undefined || results.has(addr)) return done ?? null;
    const raw = sheet.cells[addr];
    if (raw === undefined || raw === "") return null;
    if (!raw.startsWith("=")) {
      const v = literal(raw);
      results.set(addr, v);
      return v;
    }
    if (visiting.has(addr)) return new FormulaError("#CIRC!", `Circular reference at ${addr}`);
    visiting.add(addr);
    const v = scalar(
      evaluateSource(raw.slice(1), {
        cell: (c, r) => (c < 0 || r < 0 ? new FormulaError("#REF!") : valueOf(refName(c, r))),
        name: () => undefined,
      }),
    );
    visiting.delete(addr);
    results.set(addr, v);
    return v;
  };
  for (const addr of Object.keys(sheet.cells)) valueOf(addr);
  return results;
}

/** Text shown in a cell for a computed value. */
export function displayValue(v: Scalar | undefined): string {
  if (v === undefined || v === null) return "";
  if (isErr(v)) return v.code;
  return toText(v);
}

/** Text of all cells, for search indexing and previews. */
export function sheetText(sheet: SheetData): string {
  return Object.values(sheet.cells)
    .filter((v) => v && !v.startsWith("="))
    .join("\n");
}

// ---- Structural edits (formulas are shifted like Excel) ----

// A1-style refs (any case), not part of a longer name or a function call like LOG10(.
const REF_IN_FORMULA = /(?<![\w.$])(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![\w(.])/g;

function shiftFormula(raw: string, axis: "row" | "col", at: number, delta: number): string {
  if (!raw.startsWith("=")) return raw;
  // Don't touch refs inside string literals.
  return raw.replace(/"(?:[^"]|"")*"|[^"]+/g, (chunk) =>
    chunk.startsWith('"')
      ? chunk
      : chunk.replace(REF_IN_FORMULA, (_m, d1: string, col: string, d2: string, row: string) => {
          let c = colIndexOf(col);
          let r = Number(row) - 1;
          const idx = axis === "row" ? r : c;
          // Deleting: references into the deleted span become #REF!.
          if (delta < 0 && idx >= at && idx < at - delta) return "#REF!";
          if (idx >= at) {
            if (axis === "row") r += delta;
            else c += delta;
          }
          return `${d1}${colName(c)}${d2}${r + 1}`;
        }),
  );
}

function colIndexOf(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Where index `i` goes when `count` rows/columns are inserted (> 0) or deleted (< 0) at `at`; null if deleted. */
function moveIndex(i: number, at: number, count: number): number | null {
  if (count >= 0) return i >= at ? i + count : i;
  if (i < at) return i;
  return i < at - count ? null : i + count;
}

/**
 * The span [a, b] after the same edit, or null when none of it is left. Inserting inside a
 * span widens it and inserting at its start moves it, as Excel does with merged cells.
 */
function moveSpan(a: number, b: number, at: number, count: number): [number, number] | null {
  if (count >= 0) {
    if (at <= a) return [a + count, b + count];
    return at <= b ? [a, b + count] : [a, b];
  }
  const end = at - count; // first index after the deleted block
  const na = a < at ? a : a >= end ? a + count : at;
  const nb = b < at ? b : b >= end ? b + count : at - 1;
  return nb < na ? null : [na, nb];
}

/** A map keyed by row number or column letter, re-keyed for the edit (deleted keys go). */
function moveKeys<T>(
  o: Record<string, T> | undefined,
  axis: "row" | "col",
  at: number,
  count: number,
): Record<string, T> | undefined {
  if (!o) return undefined;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(o)) {
    const i = axis === "row" ? Number(k) - 1 : colIndexOf(k);
    const to = moveIndex(i, at, count);
    if (to !== null) out[axis === "row" ? String(to + 1) : colName(to)] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Insert (count > 0) or delete (count < 0) rows/columns at index `at`. */
export function shiftSheet(
  sheet: SheetData,
  axis: "row" | "col",
  at: number,
  count: number,
): SheetData {
  const cells: Record<string, string> = {};
  const formats: Record<string, CellFormat> = {};
  const move = (addr: string): string | null => {
    const m = /^([A-Z]+)(\d+)$/.exec(addr);
    if (!m) return addr;
    let c = colIndexOf(m[1]!);
    let r = Number(m[2]) - 1;
    const idx = axis === "row" ? r : c;
    if (count < 0 && idx >= at && idx < at - count) return null; // deleted
    if (idx >= at) {
      if (axis === "row") r += count;
      else c += count;
    }
    return refName(c, r);
  };
  for (const [addr, raw] of Object.entries(sheet.cells)) {
    const to = move(addr);
    if (to) cells[to] = shiftFormula(raw, axis, at, count);
  }
  for (const [addr, f] of Object.entries(sheet.formats)) {
    const to = move(addr);
    if (to) formats[to] = f;
  }
  const next: SheetData = {
    ...sheet,
    rows: axis === "row" ? Math.max(1, sheet.rows + count) : sheet.rows,
    cols: axis === "col" ? Math.max(1, sheet.cols + count) : sheet.cols,
    cells,
    formats,
  };
  if (axis === "col") {
    next.widths = moveKeys(sheet.widths, "col", at, count) ?? {};
    next.colFormats = moveKeys(sheet.colFormats, "col", at, count);
  } else {
    next.rowFormats = moveKeys(sheet.rowFormats, "row", at, count);
    next.heights = moveKeys(sheet.heights, "row", at, count);
  }
  if (sheet.merges) {
    const merges: string[] = [];
    for (const m of sheet.merges) {
      const rect = parseRange(m);
      if (!rect) continue;
      const [a, b] = axis === "row" ? [rect.r1, rect.r2] : [rect.c1, rect.c2];
      const span = moveSpan(a, b, at, count);
      if (!span) continue;
      const moved =
        axis === "row"
          ? { ...rect, r1: span[0], r2: span[1] }
          : { ...rect, c1: span[0], c2: span[1] };
      // A merge squeezed down to one cell is no merge.
      if (moved.r1 === moved.r2 && moved.c1 === moved.c2) continue;
      merges.push(rangeName(moved));
    }
    next.merges = merges.length ? merges : undefined;
  }
  if (sheet.hidden) {
    const rows =
      axis === "row"
        ? (sheet.hidden.rows ?? [])
            .map((r) => moveIndex(r - 1, at, count))
            .filter((r): r is number => r !== null)
            .map((r) => r + 1)
        : sheet.hidden.rows;
    const cols =
      axis === "col"
        ? (sheet.hidden.cols ?? [])
            .map((c) => moveIndex(colIndexOf(c), at, count))
            .filter((c): c is number => c !== null)
            .map(colName)
        : sheet.hidden.cols;
    next.hidden =
      rows?.length || cols?.length
        ? { ...(rows?.length ? { rows } : {}), ...(cols?.length ? { cols } : {}) }
        : undefined;
  }
  if (sheet.freeze) {
    const key = axis === "row" ? "rows" : "cols";
    const n = sheet.freeze[key];
    const span = n > 0 ? moveSpan(0, n - 1, at, count) : null;
    const freeze = { ...sheet.freeze, [key]: span ? span[1] + 1 : 0 };
    next.freeze = freeze.rows || freeze.cols ? freeze : undefined;
  }
  return next;
}

/** A range such as "A1:C3" as 0-based corners, or null if it isn't one. */
export function parseRange(
  range: string,
): { c1: number; r1: number; c2: number; r2: number } | null {
  const m = RANGE.exec(range.toUpperCase());
  if (!m) return null;
  const a = { c: colIndexOf(m[1]!), r: Number(m[2]) - 1 };
  const b = { c: colIndexOf(m[3]!), r: Number(m[4]) - 1 };
  return {
    c1: Math.min(a.c, b.c),
    r1: Math.min(a.r, b.r),
    c2: Math.max(a.c, b.c),
    r2: Math.max(a.r, b.r),
  };
}

export function rangeName(rect: { c1: number; r1: number; c2: number; r2: number }): string {
  return `${refName(rect.c1, rect.r1)}:${refName(rect.c2, rect.r2)}`;
}

/**
 * Adjust a formula copied `dc` columns and `dr` rows away (relative refs move, `$`
 * parts stay). References pushed off the sheet become #REF!.
 */
export function offsetFormula(raw: string, dc: number, dr: number): string {
  if (!raw.startsWith("=") || (dc === 0 && dr === 0)) return raw;
  return raw.replace(/"(?:[^"]|"")*"|[^"]+/g, (chunk) =>
    chunk.startsWith('"')
      ? chunk
      : chunk.replace(REF_IN_FORMULA, (_m, d1: string, col: string, d2: string, row: string) => {
          const c = colIndexOf(col) + (d1 ? 0 : dc);
          const r = Number(row) - 1 + (d2 ? 0 : dr);
          if (c < 0 || r < 0) return "#REF!";
          return `${d1}${colName(c)}${d2}${r + 1}`;
        }),
  );
}

/** True if `raw` is a formula that parses. */
export function isValidFormula(raw: string): boolean {
  if (!raw.startsWith("=")) return true;
  try {
    parseFormula(raw.slice(1));
    return true;
  } catch {
    return false;
  }
}
