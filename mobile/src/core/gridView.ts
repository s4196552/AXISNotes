import { isErr, type Scalar } from "@axis/lib/formula/evaluate";
import { colName, refName } from "@axis/lib/formula/parser";
import {
  type CellStyle,
  computeSheet,
  displayValue,
  effectiveFormat,
  type SheetData,
} from "@axis/lib/formula/sheet";
import { parseBorder, readableOn, safeColor } from "@axis/features/grid/cellStyle";
import { mergesOf } from "@axis/features/grid/merges";

// The phone's read-only grid: where each cell goes, which ones are on screen, and how each
// looks, by the desktop's rules (formats, merges, hidden rows and columns, widths, heights).
// Values come from the desktop's formula engine.

export { parseWorkbook, sheetLabel, NewerGridError } from "@axis/lib/formula/sheet";
export { loadFunctions, onFunctionsLoaded } from "@axis/lib/formula/functions";

/** The desktop's default sizes, in px. */
export const DEFAULT_W = 100;
export const ROW_H = 26;
export const HEAD_H = 24;
export const ROW_HEAD_W = 44;

interface Rect {
  c1: number;
  r1: number;
  c2: number;
  r2: number;
}

export interface GridLayout {
  /** Columns and rows shown: up to the last one holding a value or a merge. */
  cols: number;
  rows: number;
  /** Left edge of each column and top of each row, plus the end (length cols+1 / rows+1). */
  x: number[];
  y: number[];
  width: number;
  height: number;
  merges: Rect[];
  values: Map<string, Scalar>;
}

/** Last used column and row (0-based), from cells with a value and merges. */
function extent(sheet: SheetData, merges: Rect[]): { cols: number; rows: number } {
  let cols = 0;
  let rows = 0;
  for (const [addr, raw] of Object.entries(sheet.cells)) {
    if (raw === "") continue;
    const m = /^([A-Z]+)(\d+)$/.exec(addr);
    if (!m) continue;
    let c = 0;
    for (const ch of m[1]!) c = c * 26 + (ch.charCodeAt(0) - 64);
    cols = Math.max(cols, c);
    rows = Math.max(rows, Number(m[2]));
  }
  for (const m of merges) {
    cols = Math.max(cols, m.c2 + 1);
    rows = Math.max(rows, m.r2 + 1);
  }
  return { cols: Math.max(cols, 1), rows: Math.max(rows, 1) };
}

export function gridLayout(sheet: SheetData): GridLayout {
  const merges = mergesOf(sheet);
  const { cols, rows } = extent(sheet, merges);
  const hiddenCols = new Set(sheet.hidden?.cols ?? []);
  const hiddenRows = new Set((sheet.hidden?.rows ?? []).map(Number));
  const x = [0];
  for (let c = 0; c < cols; c++) {
    const name = colName(c);
    const w = hiddenCols.has(name) ? 0 : (sheet.widths[name] ?? DEFAULT_W);
    x.push(x[c]! + Math.max(0, w));
  }
  const y = [0];
  for (let r = 0; r < rows; r++) {
    const h = hiddenRows.has(r + 1) ? 0 : (sheet.heights?.[String(r + 1)] ?? ROW_H);
    y.push(y[r]! + Math.max(0, h));
  }
  return {
    cols,
    rows,
    x,
    y,
    width: x[cols]!,
    height: y[rows]!,
    merges,
    values: computeSheet(sheet),
  };
}

/** First index whose start is after `v` minus one: the column or row containing `v`. */
function indexAt(edges: number[], v: number): number {
  let lo = 0;
  let hi = edges.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (edges[mid]! <= v) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

export interface PlacedCell {
  c: number;
  r: number;
  addr: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Covers more than one cell (a merge's top-left cell). */
  merged: boolean;
}

/** The cells to draw for a viewport (in grid px), merges drawn whole once. */
export function visibleCells(
  layout: GridLayout,
  view: { x: number; y: number; w: number; h: number },
): PlacedCell[] {
  const c1 = indexAt(layout.x, view.x);
  const c2 = indexAt(layout.x, view.x + view.w);
  const r1 = indexAt(layout.y, view.y);
  const r2 = indexAt(layout.y, view.y + view.h);
  const out: PlacedCell[] = [];
  const covered = (c: number, r: number) =>
    layout.merges.find((m) => c >= m.c1 && c <= m.c2 && r >= m.r1 && r <= m.r2);
  const place = (c: number, r: number, c2: number, r2: number, merged: boolean) => {
    const w = layout.x[c2 + 1]! - layout.x[c]!;
    const h = layout.y[r2 + 1]! - layout.y[r]!;
    if (w > 0 && h > 0)
      out.push({ c, r, addr: refName(c, r), x: layout.x[c]!, y: layout.y[r]!, w, h, merged });
  };
  for (let r = r1; r <= r2; r++)
    for (let c = c1; c <= c2; c++) {
      if (!covered(c, r)) place(c, r, c, r, false);
    }
  // A merge reaching into view is drawn from its top-left cell, even when that's off screen.
  for (const m of layout.merges) {
    if (m.c2 < c1 || m.c1 > c2 || m.r2 < r1 || m.r1 > r2) continue;
    place(m.c1, m.r1, Math.min(m.c2, layout.cols - 1), Math.min(m.r2, layout.rows - 1), true);
  }
  return out;
}

/** What a cell shows and how: plain values, ready for a native text style. */
export interface CellLook {
  text: string;
  error: boolean;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color?: string;
  fill?: string;
  /** Points, as in the file. */
  fontSize?: number;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  wrap: boolean;
  border: { r?: Edge; b?: Edge; t?: Edge; l?: Edge };
}
export interface Edge {
  width: number;
  style: string;
  color?: string;
}

export function cellLook(sheet: SheetData, layout: GridLayout, c: number, r: number): CellLook {
  const v = layout.values.get(refName(c, r));
  const fmt: CellStyle = effectiveFormat(sheet, c, r);
  const error = v !== undefined && v !== null && isErr(v);
  const fill = safeColor(fmt.fill);
  const color = safeColor(fmt.color) ?? (fill ? readableOn(fill) : undefined);
  const size =
    typeof fmt.fontSize === "number" && fmt.fontSize >= 4 && fmt.fontSize <= 96
      ? fmt.fontSize
      : undefined;
  const border: CellLook["border"] = {};
  if (fmt.border && typeof fmt.border === "object")
    for (const side of ["t", "r", "b", "l"] as const) {
      const b = parseBorder(fmt.border[side]);
      if (b) border[side] = b;
    }
  return {
    text: displayValue(v),
    error,
    bold: !!fmt.bold,
    italic: !!fmt.italic,
    underline: !!fmt.underline,
    strike: !!fmt.strike,
    color,
    fill,
    fontSize: size,
    align: fmt.align ?? (typeof v === "number" ? "right" : error ? "center" : "left"),
    valign: fmt.valign ?? "bottom",
    wrap: !!fmt.wrap,
    border,
  };
}
