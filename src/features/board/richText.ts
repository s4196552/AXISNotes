import { CELL } from "../../lib/board";
import { inlineIconTarget } from "../editor/inlineIcons";

// Which cell text needs the note's own rendering (T-356). Most cells are plain words or
// simple Markdown, which are drawn without an editor (layers.tsx).

/** Commands that change the whole note, which a cell hasn't got. */
export const NOT_IN_CELLS = ["style-plain", "style-grid", "style-cornell", "style-wiki"];

/** Commands the freeform does itself: its own tables and pictures, not Markdown ones. */
export const FREEFORM_COMMANDS = ["table", "media", "image-row"];

const FENCE = /^\s*(?:```|~~~)/m;
const CALLOUT = /^\s*> ?\[!/m;
const EMBED = /!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\((?:<[^>\n]+>|[^)\s]+)[^)\n]*\)/;
const ICON = /!\[[^\]\n]*\]\(<([^>\n]+)>\)/g;
/** A formula on lines of its own; one inside a line is part of the text. */
const DISPLAY_MATH = /^\s*\$\$/m;

function hasBlock(text: string): boolean {
  if (FENCE.test(text) || CALLOUT.test(text) || DISPLAY_MATH.test(text)) return true;
  const withoutIcons = text.replace(ICON, (all, src: string) => (inlineIconTarget(src) ? "" : all));
  return EMBED.test(withoutIcons);
}

const known = new Map<string, boolean>();
/** Diagrams, cards, callouts, code and embeds: drawn by the note's own rendering, and taking
 *  room below the cell's own line. */
export function isBlock(text: string): boolean {
  if (!/[$!`~]/.test(text)) return false;
  let block = known.get(text);
  if (block === undefined) {
    if (known.size > 20_000) known.clear();
    known.set(text, (block = hasBlock(text)));
  }
  return block;
}

/** About how many rows a text reaches down, for drawing what starts above the screen. */
export const linesOf = (text: string) => (isBlock(text) ? 40 : 1);

/** The lines of a cell with several are as close as a note's (board.css). */
export const LINE_HEIGHT = 21;
export const LINE_PADDING = 5;

/** How many rows a text takes when it is drawn, by the sizes its parts have (board.css and
 *  editor.css). `diagram` is the size of its Mermaid diagram. */
export function drawnRows(text: string, diagram?: { w: number; h: number } | null): number {
  const lines = text.split("\n");
  /** Lines after wrapping: a block isn't wider than `BLOCK_WIDTH`. */
  const wrapped = (own: string[]) =>
    own.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / BLOCK_CHARS)), 0);
  const rows = (px: number) => Math.max(1, Math.ceil(px / CELL));
  if (!isBlock(text)) {
    return lines.length > 1 ? rows(lines.length * LINE_HEIGHT + 2 * LINE_PADDING) : 1;
  }
  const fence = /^\s*(?:```+|~~~+)\s*([\w-]*)/.exec(lines[0]!);
  if (fence && diagram) return rows(diagram.h * Math.min(1, DIAGRAM_WIDTH / diagram.w) + 38);
  if (fence && /^(mermaid|flashcards|quiz|mindmap)$/.test(fence[1]!)) return 9;
  if (fence) return rows(60 + 19 * wrapped(lines.slice(1, -1)));
  if (CALLOUT.test(lines[0]!))
    return rows(lines.length > 1 ? 83 + 21 * wrapped(lines.slice(1)) : 53);
  if (DISPLAY_MATH.test(lines[0]!)) return Math.max(3, lines.length);
  return Math.max(8, lines.length);
}
/** The widest a diagram is drawn in a cell, in pixels. */
const DIAGRAM_WIDTH = 300;
const BLOCK_CHARS = 52;

/** The widest a diagram, card or embed is drawn, in cells. */
export const BLOCK_WIDTH = 14;
/** About the size of one, for fitting everything on the screen. */
export const blockSize = (text: string) =>
  isBlock(text) ? { w: BLOCK_WIDTH, h: Math.max(8, text.split("\n").length + 1) } : null;
