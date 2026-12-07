// Where the items of a list move to while something is dragged among them (T-310). Pure
// geometry, so it can be tested: dragPreview.ts measures the boxes and applies the moves.

/** A box on screen, in viewport pixels. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** How far a box moves, in viewport pixels. */
export interface Shift {
  dx: number;
  dy: number;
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

const start = (b: Box, flow: "x" | "y") => (flow === "x" ? b.left : b.top);
const size = (b: Box, flow: "x" | "y") => (flow === "x" ? b.width : b.height);

/** The usual space between neighbours along a row or column (the median; never negative). */
export function gapOf(boxes: readonly Box[], flow: "x" | "y"): number {
  const gaps: number[] = [];
  for (let i = 1; i < boxes.length; i++) {
    const a = boxes[i - 1]!;
    gaps.push(start(boxes[i]!, flow) - (start(a, flow) + size(a, flow)));
  }
  if (!gaps.length) return 0;
  gaps.sort((a, b) => a - b);
  return Math.max(0, gaps[Math.floor(gaps.length / 2)]!);
}

/** The places in a grid, with one more after the last for an item joining it. */
function gridSlots(boxes: readonly Box[]): Box[] {
  const slots = [...boxes];
  const last = boxes[boxes.length - 1];
  if (!last) return slots;
  const prev = boxes[boxes.length - 2];
  const right = Math.max(...boxes.map((b) => b.left + b.width));
  const left = Math.min(...boxes.map((b) => b.left));
  const sameRow = prev && Math.abs(prev.top - last.top) < 3;
  const step = sameRow ? last.left - prev.left : last.width + gapOf(boxes, "x");
  if (last.left + step + last.width <= right + 1) {
    slots.push({ ...last, left: last.left + step });
  } else {
    const rowGap = Math.max(0, gapOf(boxes, "x"));
    slots.push({ ...last, left, top: last.top + last.height + rowGap });
  }
  return slots;
}

/**
 * Lay out `order` (boxes of the list, and possibly the moving one) the way `list` is laid
 * out, and say where each lands. `size` gives the moving box's size.
 */
function layout(list: readonly Box[], order: readonly Box[], flow: Flow, gap: number): Box[] {
  if (flow === "grid") {
    const slots = gridSlots(list);
    return order.map((b, i) => {
      const slot = slots[i] ?? slots[slots.length - 1]!;
      return { left: slot.left, top: slot.top, width: b.width, height: b.height };
    });
  }
  const first = list[0]!;
  let pos = start(first, flow);
  return order.map((b) => {
    const at = pos;
    pos += size(b, flow) + gap;
    // Across the flow each box keeps its own place; the moving one lines up with the list.
    return flow === "x"
      ? { left: at, top: list.includes(b) ? b.top : first.top, width: b.width, height: b.height }
      : { left: list.includes(b) ? b.left : first.left, top: at, width: b.width, height: b.height };
  });
}

const shift = (from: Box, to: Box): Shift => ({ dx: to.left - from.left, dy: to.top - from.top });

export interface ShiftPlan {
  /** How each box of the list the item comes from moves (the item itself: to where it lands). */
  from: Shift[];
  /** How each box of the list it goes to moves, when that is another list. */
  into: Shift[];
  /** Where the moving item lands. */
  landing: Box;
}

/**
 * Item `fromIndex` of list `from` moves to `insert` in list `into` (counted without the
 * item; null `into` means the same list). The other items slide to make room for it where
 * it lands and to close the space it left.
 */
export function planShift(
  from: readonly Box[],
  fromIndex: number,
  into: readonly Box[] | null,
  insert: number,
): ShiftPlan {
  const moving = from[fromIndex]!;
  const others = from.filter((_, i) => i !== fromIndex);
  const fromFlow = flowOf(from);
  const fromGap = fromFlow === "grid" ? 0 : gapOf(from, fromFlow);
  if (!into) {
    const at = Math.max(0, Math.min(insert, others.length));
    const order = [...others.slice(0, at), moving, ...others.slice(at)];
    const placed = layout(from, order, fromFlow, fromGap);
    const where = new Map(order.map((b, i) => [b, placed[i]!]));
    return {
      from: from.map((b) => shift(b, where.get(b)!)),
      into: [],
      landing: where.get(moving)!,
    };
  }
  // Leaving: the rest of its list closes up.
  const closed = others.length ? layout(from, others, fromFlow, fromGap) : [];
  const fromShifts = from.map((b, i) =>
    i === fromIndex ? { dx: 0, dy: 0 } : shift(b, closed[i < fromIndex ? i : i - 1]!),
  );
  if (!into.length) return { from: fromShifts, into: [], landing: moving };
  // Arriving: the other list opens up.
  const intoFlow = into.length > 1 ? flowOf(into) : flowOf(into) === "x" ? "x" : "y";
  const intoGap = intoFlow === "grid" ? 0 : into.length > 1 ? gapOf(into, intoFlow) : fromGap;
  const at = Math.max(0, Math.min(insert, into.length));
  const order = [...into.slice(0, at), moving, ...into.slice(at)];
  const placed = layout(into, order, intoFlow, intoGap);
  return {
    from: fromShifts,
    into: into.map((b, i) => shift(b, placed[i < at ? i : i + 1]!)),
    landing: placed[at]!,
  };
}
