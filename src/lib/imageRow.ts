import { mediaKind, isWebUrl, parseImageEmbed, parseMarkdownEmbed } from "./attachments";
import { readImageLayout, writeImageLayout } from "./imageLayout";

// Images side by side (T-349): several media embeds on one line, with only spaces between
// them, are a row. `![[a.png|300]] ![[b.png|300]]` — plain Markdown, which Obsidian and
// others show side by side too. Each embed may have its own `<!-- axis-image … -->` comment.

/** One embed of a line, with its comment: `from` and `to` are offsets in the line. */
export interface RowCell {
  from: number;
  to: number;
  text: string;
}

const CELL =
  /(?:!\[\[[^[\]\n]+?\]\]|!\[[^\]\n]*\]\(\s*(?:<[^>\n]+>|[^\s()]+)(?:\s+"[^"\n]*")?\s*\))(?:\s*<!-- axis-image \{[^\n]*?\} -->)?/y;

/** Whether an embed's text is an image, video or audio (not a note, page or other file). */
export function isMediaEmbed(text: string): boolean {
  const { embed } = readImageLayout(text);
  const wiki = /^\s*!\[\[([^[\]\n]+?)\]\]\s*$/.exec(embed);
  if (wiki) return mediaKind(parseImageEmbed(wiki[1]!).target) !== null;
  const md = parseMarkdownEmbed(embed);
  return !!md && (isWebUrl(md.src) || mediaKind(md.src) !== null);
}

/** The media embeds a line is made of, or null when it has anything else on it. */
export function mediaCells(line: string): RowCell[] | null {
  if (!line.includes("![")) return null;
  const cells: RowCell[] = [];
  let at = /^[ \t]*/.exec(line)![0].length;
  while (at < line.length) {
    CELL.lastIndex = at;
    const text = CELL.exec(line)?.[0];
    if (!text || !isMediaEmbed(text)) return null;
    cells.push({ from: at, to: at + text.length, text });
    at += text.length;
    at += /^[ \t]*/.exec(line.slice(at))![0].length;
  }
  return cells.length ? cells : null;
}

/** The embeds of a line that is a row (two or more side by side), or null. */
export function rowCells(line: string): RowCell[] | null {
  const cells = mediaCells(line);
  return cells && cells.length > 1 ? cells : null;
}

/** A row's line from its embeds, and where each one starts in it. */
export function joinRow(texts: readonly string[]): { line: string; starts: number[] } {
  const starts: number[] = [];
  let line = "";
  for (const text of texts) {
    if (line) line += " ";
    starts.push(line.length);
    line += text.trim();
  }
  return { line, starts };
}

/** How big an embed is drawn, for fitting it into a row; null for one with no set size. */
export type CellSize = { width: number; height: number } | null;

/**
 * Widths that put a new image (`added`, at `index`) into a row: as tall as the row's
 * smallest image, then everything scaled down together if the row is wider than `column`.
 * Null when a size isn't known (then the images keep what they say).
 */
export function fitSizes(
  row: readonly CellSize[],
  added: CellSize,
  index: number,
  column: number,
  gap: number,
): { width: number; height: number }[] | null {
  if (!added || !(added.height > 0) || !(column > 0)) return null;
  const known = row.map((s) => (s && s.width > 0 && s.height > 0 ? s : null));
  if (known.some((s) => !s)) return null;
  const height = Math.min(...known.map((s) => s!.height));
  const sizes = known.map((s) => ({ ...s! }));
  sizes.splice(index, 0, { width: (added.width / added.height) * height, height });
  const room = column - gap * (sizes.length - 1);
  const total = sizes.reduce((sum, s) => sum + s.width, 0);
  const scale = total > room ? room / total : 1;
  return sizes.map((s) => ({
    width: Math.max(1, Math.floor(s.width * scale)),
    height: Math.max(1, Math.round(s.height * scale)),
  }));
}

/** An embed given a new size: its `|width`, and its height too if it had one of its own. */
export function resizeEmbed(text: string, size: { width: number; height: number }): string {
  const { layout } = readImageLayout(text);
  return writeImageLayout(text, {
    ...layout,
    width: size.width,
    height: layout.height === null ? null : size.height,
  });
}
