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

/** The widest a diagram, card or embed is drawn, in cells. */
export const BLOCK_WIDTH = 14;
/** About the size of one, for fitting everything on the screen. */
export const blockSize = (text: string) =>
  isBlock(text) ? { w: BLOCK_WIDTH, h: Math.max(8, text.split("\n").length + 1) } : null;
