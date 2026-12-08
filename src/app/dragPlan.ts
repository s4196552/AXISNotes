// Where the drop line goes while something is dragged among a list's items (T-310, T-314).
// Pure geometry, so it can be tested: dragPreview.ts measures the boxes and draws the line.

/** A box on screen, in viewport pixels. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** How a list is laid out: one row, one column, or rows that wrap. */
export type Flow = "x" | "y" | "grid";

const overlaps = (a0: number, a1: number, b0: number, b1: number) =>
  Math.min(a1, b1) - Math.max(a0, b0) > Math.min(a1 - a0, b1 - b0) / 2;

/** One row, one column, or a grid. A single box is a column when it is a full-width row. */
export function flowOf(boxes: readonly Box[]): Flow {
  const first = boxes[0];
  if (!first) return "y";
  if (boxes.length === 1) return first.width > first.height * 2.5 ? "y" : "x";
  const row = boxes.every((b) =>
    overlaps(b.top, b.top + b.height, first.top, first.top + first.height),
  );
  if (row) return "x";
  const column = boxes.every((b) =>
    overlaps(b.left, b.left + b.width, first.left, first.left + first.width),
  );
  return column ? "y" : "grid";
}

/**
 * The thin line that shows where a dragged item lands (viewport pixels). A horizontal line
 * starts at `left`, `top` and runs `length` to the right; a vertical one runs down.
 */
export interface DropLine {
  left: number;
  top: number;
  length: number;
  vertical: boolean;
}

/** Largest space (px) between neighbours the line still splits; wider, it hugs the item. */
const SPLIT_MAX = 24;

/**
 * The line for a drop before or after item `index` of a list laid out as `boxes`: across
 * the list's flow (between two rows of a column; beside an item of a row or grid), in the
 * middle of the space to the neighbour on that side when there is one close by.
 */
export function lineBeside(boxes: readonly Box[], index: number, after: boolean): DropLine {
  const b = boxes[index]!;
  const vertical = flowOf(boxes) !== "y";
  const near = boxes[after ? index + 1 : index - 1];
  if (!vertical) {
    const edge = after ? b.top + b.height : b.top;
    let at = edge;
    if (near && overlaps(near.left, near.left + near.width, b.left, b.left + b.width)) {
      const other = after ? near.top : near.top + near.height;
      if (Math.abs(other - edge) <= SPLIT_MAX) at = (edge + other) / 2;
    }
    return { left: b.left, top: at, length: b.width, vertical };
  }
  const edge = after ? b.left + b.width : b.left;
  let at = edge;
  // In a grid the neighbour may start the next row: only split with one on the same row.
  if (near && overlaps(near.top, near.top + near.height, b.top, b.top + b.height)) {
    const other = after ? near.left : near.left + near.width;
    if (Math.abs(other - edge) <= SPLIT_MAX) at = (edge + other) / 2;
  }
  return { left: at, top: b.top, length: b.height, vertical };
}

/** Whether dropping item `from` beside item `index` (before, or after) keeps the order. */
export function staysPut(from: number, index: number, after: boolean): boolean {
  if (from < 0 || index < 0) return false;
  return index === from || (after ? index === from - 1 : index === from + 1);
}
