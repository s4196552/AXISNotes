import { refName } from "../../lib/formula/parser";
import {
  baseFormat,
  type CellFormat,
  type CellStyle,
  type SheetData,
  withFormat,
} from "../../lib/formula/sheet";
import type { BorderSide } from "./cellStyle";
import type { Rect } from "./model";

// Formatting a range of cells (T-343). Pure, so the grid view only wires buttons to them.

/** Every cell of `rect` with its own format replaced by `fn`'s; empty formats are removed. */
export function formatRect(
  sheet: SheetData,
  rect: Rect,
  fn: (own: CellFormat, c: number, r: number) => CellFormat,
): SheetData {
  const formats = { ...sheet.formats };
  for (let r = rect.r1; r <= rect.r2; r++)
    for (let c = rect.c1; c <= rect.c2; c++) {
      const addr = refName(c, r);
      const f = fn(formats[addr] ?? {}, c, r);
      // Drop a format only when nothing is left in it: it may hold properties this
      // version doesn't know about (written by a newer AXISNotes).
      if (Object.keys(f).length === 0) delete formats[addr];
      else formats[addr] = f;
    }
  return { ...sheet, formats };
}

/** Make every cell of `rect` show `value` for `key` (undefined: none). */
export function setStyle<K extends keyof CellStyle>(
  sheet: SheetData,
  rect: Rect,
  key: K,
  value: CellStyle[K] | undefined,
): SheetData {
  return formatRect(sheet, rect, (_own, c, r) => withFormat(sheet, c, r, key, value));
}

/** Remove the cells' own formatting (row, column and named styles they inherit stay). */
export function clearFormats(sheet: SheetData, rect: Rect): SheetData {
  return formatRect(sheet, rect, () => ({}));
}

export type BorderPreset =
  "all" | "outside" | "thick" | "top" | "bottom" | "left" | "right" | "none";

/** Apply a border preset like Excel's borders menu. */
export function applyBorders(sheet: SheetData, rect: Rect, preset: BorderPreset): SheetData {
  return formatRect(sheet, rect, (own, c, r) => {
    const sides: BorderSide[] = [];
    const edge = { t: r === rect.r1, b: r === rect.r2, l: c === rect.c1, r: c === rect.c2 };
    if (preset === "all") sides.push("t", "r", "b", "l");
    else if (preset === "outside" || preset === "thick")
      (["t", "r", "b", "l"] as const).forEach((s) => edge[s] && sides.push(s));
    else if (preset !== "none") {
      const side = ({ top: "t", bottom: "b", left: "l", right: "r" } as const)[preset];
      if (edge[side]) sides.push(side);
    }
    const next: CellFormat = { ...own };
    if (preset === "none") {
      delete next.border;
      return next;
    }
    if (sides.length === 0) return next;
    const border = { ...(own.border ?? {}) };
    for (const s of sides) border[s] = preset === "thick" ? "medium" : "thin";
    next.border = border;
    return next;
  });
}

const STYLE_KEYS: (keyof CellStyle)[] = [
  "bold",
  "italic",
  "underline",
  "strike",
  "color",
  "fill",
  "fontSize",
  "font",
  "align",
  "valign",
  "wrap",
  "numFmt",
  "border",
];

/** What a cell looks like, as a plain style (for the format painter). */
export function styleOf(sheet: SheetData, c: number, r: number): CellStyle {
  const own = sheet.formats[refName(c, r)];
  const style: CellStyle = { ...baseFormat(sheet, c, r) };
  for (const k of STYLE_KEYS) if (own && k in own) (style as Record<string, unknown>)[k] = own[k];
  return style;
}

/**
 * Give every cell of `rect` the look `style` (the format painter). A property the target
 * inherits but `style` lacks is switched off where the format can say so (bold: false).
 */
export function paintStyle(sheet: SheetData, rect: Rect, style: CellStyle): SheetData {
  return formatRect(sheet, rect, (own, c, r) => {
    const next: CellFormat = {};
    // Keep what this version doesn't know about.
    for (const [k, v] of Object.entries(own))
      if (k !== "s" && !(STYLE_KEYS as string[]).includes(k)) next[k] = v;
    const base = baseFormat(sheet, c, r);
    for (const k of STYLE_KEYS) {
      const want = style[k];
      const has = base[k];
      if (want === has || ((want === undefined || want === false) && !has)) continue;
      if (want !== undefined) (next as Record<string, unknown>)[k] = want;
      else if (typeof has === "boolean") (next as Record<string, unknown>)[k] = false;
    }
    return next;
  });
}
