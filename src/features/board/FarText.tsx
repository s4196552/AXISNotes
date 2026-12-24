import { useLayoutEffect, useMemo, useRef } from "react";
import { useConfig } from "../../app/config";
import {
  type BoardItem,
  CELL,
  type CellIndex,
  inRect,
  type Rect,
  shownCells,
  tableColLeft,
} from "../../lib/board";
import { isBlock, LINE_HEIGHT, LINE_PADDING } from "./richText";
import { headingLevel, plainLabel } from "./textFormat";

// Zoomed far out, a freeform shows thousands of cells whose text is only a few pixels high.
// They are painted on one canvas then, instead of being thousands of elements (T-354).

const SIZES = [14, 21, 18.2, 16.1];
/** About the width of one character at 14px. */
const CHAR = 7;

export function FarText(props: {
  index: CellIndex;
  items: BoardItem[];
  visible: Rect;
  view: { x: number; y: number; zoom: number };
  size: { w: number; h: number };
  /** "c,r" of a cell being edited. */
  skip: string | null;
  lifted: Rect | null;
  /** Its colour decides the text's. */
  background: string | undefined;
  /** Diagrams, cards and embeds are drawn over this, not painted. */
  skipBlocks: boolean;
}) {
  const { index, items, visible, view, size, skip, lifted, background, skipBlocks } = props;
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useConfig((s) => s.config.theme);
  const cells = useMemo(() => shownCells(index, items, visible), [index, items, visible]);

  useLayoutEffect(() => {
    const el = ref.current;
    const ctx = el?.getContext?.("2d");
    if (!el || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(size.w * dpr);
    const h = Math.round(size.h * dpr);
    if (el.width !== w) el.width = w;
    if (el.height !== h) el.height = h;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const k = dpr * view.zoom;
    ctx.setTransform(k, 0, 0, k, -view.x * k, -view.y * k);
    const style = getComputedStyle(el);
    ctx.fillStyle = style.color;
    const write = (text: string, c: number, r: number, span: number, level = 0) => {
      const px = SIZES[level] ?? 14;
      const font = `${level ? "600 " : ""}${px}px ${style.fontFamily}`;
      if (font !== last) ctx.font = last = font;
      const room = Math.floor((span * CELL) / ((CHAR * px) / 14));
      const lines = plainLabel(text).split("\n");
      const [top, pitch] = lines.length > 1 ? [LINE_PADDING + 15, LINE_HEIGHT] : [21, 0];
      lines.forEach((line, i) =>
        ctx.fillText(line.slice(0, room), c * CELL + 6, r * CELL + top + i * pitch),
      );
    };
    let last = "";
    for (const cell of cells) {
      if (`${cell.c},${cell.r}` === skip || (lifted && inRect(cell, lifted))) continue;
      if (skipBlocks && isBlock(cell.text)) continue;
      write(cell.text, cell.c, cell.r, cell.span, Math.min(3, headingLevel(cell.text)));
    }
    for (const t of items) {
      if (t.kind !== "table") continue;
      const from = Math.max(0, visible.r0 - t.r);
      const to = Math.min(t.cells.length, visible.r1 - t.r + 1);
      if (from >= to || t.c > visible.c1 || t.c + t.w <= visible.c0) continue;
      const lefts = t.widths.map((_, col) => t.c + tableColLeft(t, col));
      for (let r = from; r < to; r++)
        t.cells[r]!.forEach((text, col) => {
          const c = lefts[col]!;
          const span = t.widths[col]!;
          if (text && c <= visible.c1 && c + span > visible.c0) write(text, c, t.r + r, span);
        });
    }
  }, [cells, items, visible, view, size, skip, lifted, theme, background, skipBlocks]);

  return <canvas ref={ref} className="board-far" aria-hidden />;
}
