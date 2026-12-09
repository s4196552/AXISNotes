import { refName } from "../../lib/formula/parser";
import { parseRange, rangeName, type SheetData } from "../../lib/formula/sheet";
import type { Pos, Rect } from "./model";

// Merged cells (T-343): the top-left cell (the anchor) holds the value and is drawn over
// the whole area; selecting or moving into a merge lands on its anchor, like Excel.

export function mergesOf(sheet: Pick<SheetData, "merges">): Rect[] {
  return (sheet.merges ?? []).map(parseRange).filter((m): m is Rect => m !== null);
}

export const contains = (m: Rect, c: number, r: number) =>
  c >= m.c1 && c <= m.c2 && r >= m.r1 && r <= m.r2;

export const overlaps = (a: Rect, b: Rect) =>
  a.c1 <= b.c2 && b.c1 <= a.c2 && a.r1 <= b.r2 && b.r1 <= a.r2;

export function mergeAt(merges: Rect[], c: number, r: number): Rect | undefined {
  return merges.find((m) => contains(m, c, r));
}

/** `rect` grown until it cuts through no merge (Excel selects merges whole). */
export function expandToMerges(rect: Rect, merges: Rect[]): Rect {
  let out = rect;
  for (let changed = true; changed;) {
    changed = false;
    for (const m of merges)
      if (overlaps(out, m)) {
        const next = {
          c1: Math.min(out.c1, m.c1),
          r1: Math.min(out.r1, m.r1),
          c2: Math.max(out.c2, m.c2),
          r2: Math.max(out.r2, m.r2),
        };
        if (next.c1 !== out.c1 || next.r1 !== out.r1 || next.c2 !== out.c2 || next.r2 !== out.r2) {
          out = next;
          changed = true;
        }
      }
  }
  return out;
}

/**
 * Where a move from `from` to `to` lands: leaving a merge steps past its far edge, and
 * landing inside a merge lands on its anchor.
 */
export function stepInto(merges: Rect[], from: Pos, to: Pos): Pos {
  let p = to;
  const here = mergeAt(merges, from.c, from.r);
  if (here && contains(here, p.c, p.r) && (p.c !== from.c || p.r !== from.r)) {
    p = {
      c: p.c > from.c ? here.c2 + 1 : p.c < from.c ? here.c1 - 1 : p.c,
      r: p.r > from.r ? here.r2 + 1 : p.r < from.r ? here.r1 - 1 : p.r,
    };
  }
  const there = mergeAt(merges, p.c, p.r);
  return there ? { c: there.c1, r: there.r1 } : p;
}

/**
 * Merge `rect`: merges it overlaps are replaced, and every cell but the top-left one is
 * emptied (Excel keeps only the top-left value; undo brings the others back).
 */
export function mergeCells(sheet: SheetData, rect: Rect): SheetData {
  if (rect.c1 === rect.c2 && rect.r1 === rect.r2) return sheet;
  const cells = { ...sheet.cells };
  for (let r = rect.r1; r <= rect.r2; r++)
    for (let c = rect.c1; c <= rect.c2; c++)
      if (c !== rect.c1 || r !== rect.r1) delete cells[refName(c, r)];
  const kept = (sheet.merges ?? []).filter((m) => {
    const span = parseRange(m);
    return span && !overlaps(span, rect);
  });
  return { ...sheet, cells, merges: [...kept, rangeName(rect)] };
}

/** Split every merge that overlaps `rect`; the same sheet when there is none. */
export function unmergeCells(sheet: SheetData, rect: Rect): SheetData {
  const all = sheet.merges ?? [];
  const kept = all.filter((m) => {
    const span = parseRange(m);
    return span && !overlaps(span, rect);
  });
  if (kept.length === all.length) return sheet;
  return { ...sheet, merges: kept.length ? kept : undefined };
}
