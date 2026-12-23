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
const MATH = /\$\$[^$]|\$[^\s$](?:[^$\n]*[^\s$])?\$(?!\d)/;

/** Blocks (code, callouts, diagrams, cards, embeds) take room below the cell's own line. */
export function isBlockText(text: string): boolean {
  if (FENCE.test(text) || CALLOUT.test(text)) return true;
  if (/\$\$/.test(text) && MATH.test(text)) return true;
  const withoutIcons = text.replace(ICON, (all, src: string) => (inlineIconTarget(src) ? "" : all));
  return EMBED.test(withoutIcons);
}

const known = new Map<string, false | "block" | "inline">();
/** How a cell's text is drawn by the note's own rendering, or false when it needn't be. */
export function richKind(text: string): false | "block" | "inline" {
  let kind = known.get(text);
  if (kind === undefined) {
    if (!/[$!`~]/.test(text)) kind = false;
    else if (isBlockText(text)) kind = "block";
    else kind = EMBED.test(text) || MATH.test(text) ? "inline" : false;
    if (known.size > 20_000) known.clear();
    known.set(text, kind);
  }
  return kind;
}

/** About how many rows a text reaches down, for drawing what starts above the screen. */
export const linesOf = (text: string) => (richKind(text) === "block" ? 40 : 1);
