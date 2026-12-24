import { AI_ACCESS_KEY } from "../../lib/aiAccess";
import { isWebUrl, mediaKind, parseImageEmbed, parseMarkdownEmbed } from "../../lib/attachments";
import {
  type Board,
  type BoardItem,
  buttonWidth,
  type ButtonAction,
  type ButtonColor,
  CELL,
  emptyBoard,
  inRect,
  isInside,
  itemText,
  key,
  newId as newItemId,
  parseBoard,
  parseKey,
  type SectionItem,
  serializeBoard,
  tableColLeft,
  type TableItem,
  tableSize,
} from "../../lib/board";
import { controlText, rectOfItem } from "../../lib/boardControls";
import { cardLink, cardPath, emptyCanvas, parseCanvas, serializeCanvas } from "../../lib/canvas";
import { type DiagramGraph, graphToMermaid } from "../../lib/diagram";
import { loadFunctions } from "../../lib/formula/functions";
import { colName, parseRef, refName } from "../../lib/formula/parser";
import {
  computeSheet,
  displayValue,
  effectiveFormat,
  emptySheet,
  parseWorkbook,
  type SheetData,
  sheetLabel,
  serializeSheet,
} from "../../lib/formula/sheet";
import { readImageLayout } from "../../lib/imageLayout";
import { mediaCells } from "../../lib/imageRow";
import { plainInline, tokenizeInline } from "../../lib/inlineMarkdown";
import { noteName, splitFrontmatter } from "../../lib/markdown";
import { formatTable, parseTable, tableCellSource } from "../../lib/markdownTables";
import { drawnRows, isBlock } from "../board/richText";
import { applyOps, type DrawOp, type El, newId } from "../canvas/canvasOps";

// Converting a file between the four kinds the user writes in (T-351): note, grid, canvas
// and board. A conversion always makes new text and never touches the original. Notes and
// grids are read as a flow of blocks from top to bottom; a board is the in-between for
// everything with positions, so each kind needs only a reader and a writer. What the other
// kind can't hold (pen strokes, a button's command) is counted in `skipped`, never dropped
// silently.

export type ConvertKind = "markdown" | "grid" | "canvas" | "board";

/** What converting needs from the vault. */
export interface ConvertHost {
  /** The vault path of a picture an embed names, or null. */
  media(target: string): string | null;
  /** The vault path of the file a link names, or null. */
  link(target: string): Promise<string | null>;
  /** A picture (vault path or web address) as a data URL with its size, or null. */
  image(src: string): Promise<{ dataUrl: string; w: number; h: number } | null>;
  /** A picture's size in pixels, or null. */
  size(src: string): Promise<{ w: number; h: number } | null>;
  /** Save a picture held inside a canvas as an attachment; its vault path, or null. */
  saveImage(dataUrl: string): Promise<string | null>;
  /** The embed that shows the picture at a vault path. */
  embed(path: string): string;
  /** The size in pixels of a Mermaid diagram, or null when it can't be drawn. */
  diagram?(code: string): Promise<{ w: number; h: number } | null>;
}

export interface Converted {
  text: string;
  /** What couldn't be carried over, such as "3 pen strokes". Empty when everything was. */
  skipped: string[];
}

type Block = { gap?: number } & BlockContent;
/** `gap` (above) is how many blank lines the note has before it. */
type BlockContent =
  | { type: "heading"; level: number; text: string }
  /** Lines of Markdown. `whole`: one unit that can't be split by line (code, a callout). */
  | { type: "text"; lines: string[]; whole?: boolean }
  | { type: "table"; rows: string[][]; header: boolean }
  /** `beside`: next to the block before it (images side by side). */
  | { type: "image"; src: string; alt: string; width: number | null; beside: boolean }
  | { type: "card"; path: string }
  | { type: "button"; label: string; action: ButtonAction };

/** Counts what a conversion leaves out, by name. */
class Skipped {
  /** Links in text that goes where links don't work: their words stay. */
  links(text: string) {
    for (const t of tokenizeInline(text))
      if (t.kind === "link" || t.kind === "wikilink")
        this.add("link (its text is kept)", "links (their text is kept)");
  }
  private counts = new Map<string, [n: number, one: string, many: string]>();
  add(one: string, many = `${one}s`) {
    const c = this.counts.get(one);
    if (c) c[0]++;
    else this.counts.set(one, [1, one, many]);
  }
  list(): string[] {
    return [...this.counts.values()].map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  }
}

/** Convert `text`, a `from` file, to the text of a `to` file. Throws if it can't be read. */
export async function convertText(
  from: ConvertKind,
  to: ConvertKind,
  text: string,
  host: ConvertHost,
): Promise<Converted> {
  const skipped = new Skipped();
  const done = (t: string) => ({ text: t, skipped: skipped.list() });
  if (from === to) return done(text);

  if (from === "markdown") {
    const blocks = await readNote(text, host);
    if (to === "grid") return done(serializeSheet(blocksToSheet(blocks, skipped)));
    if (to === "board") return done(serializeBoard(await blocksToBoard(blocks, host)));
    return done(await blocksToCanvas(blocks, host, skipped));
  }

  if (from === "grid") {
    const sheets = await readGrid(text, skipped);
    if (to === "markdown") return done(blocksToNote(sheetsToBlocks(sheets), host, skipped));
    const board = sheetsToBoard(sheets);
    if (to === "board") return done(serializeBoard(board));
    return done(await boardToCanvas(board, host, skipped));
  }

  if (from === "board") {
    const board = parseBoard(text);
    if (to === "markdown") return done(blocksToNote(boardToBlocks(board), host, skipped));
    if (to === "grid") return done(serializeSheet(boardToSheet(board, skipped)));
    return done(await boardToCanvas(board, host, skipped));
  }

  const canvas = parseCanvas(text);
  const els = (canvas.elements as El[]).filter((e) => e.isDeleted !== true);
  if (to === "markdown") {
    // Shapes joined by arrows become a flowchart; everything else, text in reading order.
    const flow = flowchart(els);
    const { board, rowOf } = await canvasToBoard(els, canvas.files, host, skipped, flow?.used);
    const extra = flow
      ? [{ r: rowOf(flow.top), block: fence("mermaid", graphToMermaid(flow.graph)) }]
      : [];
    return done(blocksToNote(boardToBlocks(board, extra), host, skipped));
  }
  const { board } = await canvasToBoard(els, canvas.files, host, skipped);
  return done(
    to === "board" ? serializeBoard(board) : serializeSheet(boardToSheet(board, skipped)),
  );
}

// ---- Text helpers ----

const fence = (lang: string, code: string): Block => ({
  type: "text",
  lines: ["```" + lang, ...code.split("\n"), "```"],
  whole: true,
});

const LIST = /^(\s*)(?:[-*+]|(\d+[.)]))\s+(?:\[([ xX])\]\s+)?(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/** How deep a list item's indent is: tabs, or every two spaces. */
const depthOf = (indent: string) => Math.floor(indent.replace(/\t/g, "  ").length / 2);

/** A line as a reader sees it, for places that don't show Markdown. */
function plainLine(line: string, bullet: string): { text: string; depth: number } {
  const clean = (s: string) => plainInline(s.replace(/\s\^[\w-]+$/, "")).replace(/==/g, "");
  const li = LIST.exec(line);
  if (!li) return { text: clean(line.replace(/^\s*>\s?(?:\[!\w+\][+-]?\s*)?/, "")), depth: 0 };
  const mark = li[3] ? (li[3] === " " ? "☐ " : "☑ ") : li[2] ? `${li[2]} ` : bullet;
  return { text: mark + clean(li[4]!), depth: depthOf(li[1]!) };
}

/** A list item as a board shows it: each level of nesting is a column to the right. */
function nested(line: string): { c: number; text: string } {
  const li = LIST.exec(line);
  return li ? { c: depthOf(li[1]!), text: line.trimStart() } : { c: 0, text: line };
}

/** Break a line at spaces so no part is much longer than `max`, keeping links, code and
 *  bold text in one piece. */
export function wrapLine(line: string, max: number): string[] {
  if (line.length <= max) return [line];
  const indent = /^\s*/.exec(line)![0];
  const words =
    line
      .slice(indent.length)
      .match(/(?:\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\)|`[^`]*`|\*\*[^*]+\*\*|\S)+/g) ?? [];
  const out: string[] = [];
  let at = indent;
  for (const w of words) {
    if (at.trim() && at.length + 1 + w.length > max) {
      out.push(at);
      at = indent + w;
    } else at = at.trim() ? `${at} ${w}` : indent + w;
  }
  out.push(at);
  return out;
}

const isNumber = (s: string) => /^\s*[-+$€£]?[\d.,]+\s*%?\s*$/.test(s);
/** A first row that names its columns: every cell filled, none of them a number. */
const looksLikeHeader = (rows: string[][]) =>
  rows.length > 1 && rows[0]!.every((t) => t.trim() && !isNumber(t));

// ---- Notes ----

async function readNote(source: string, host: ConvertHost): Promise<Block[]> {
  const fm = splitFrontmatter(source);
  const out: Block[] = [];
  // Frontmatter that can't be read is kept as it is written.
  if (fm.yaml.trim() && !Object.keys(fm.props).length) out.push(fence("yaml", fm.yaml.trimEnd()));
  // The AI access mark isn't content: it goes to the new file as a rule (see convertFile).
  const listed = Object.entries(fm.props).filter(([k]) => k !== AI_ACCESS_KEY);
  const props = listed.map(([k, v]) => [
    k,
    Array.isArray(v)
      ? v.map(String).join(", ")
      : v instanceof Date
        ? v.toISOString().slice(0, 10)
        : v && typeof v === "object"
          ? JSON.stringify(v)
          : String(v ?? ""),
  ]);
  if (props.length)
    out.push({ type: "table", rows: [["Property", "Value"], ...props], header: true });

  const lines = source.slice(fm.length).replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];
  let gap = 0;
  const properties = out.length;
  const put = (...blocks: BlockContent[]) => {
    // A row between the properties, a table by now, and the text.
    if (properties && out.length === properties) gap = 1;
    out.push(...blocks.map((b, i) => ({ ...b, gap: i ? 0 : gap })));
    gap = 0;
  };
  const end = () => {
    if (para.length) put({ type: "text", lines: para });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) {
      end();
      gap++;
      continue;
    }
    const open = /^\s*(`{3,}|~{3,}|\$\$)/.exec(line);
    // `$$ x $$` on one line is closed already.
    if (open && !(open[1] === "$$" && /\$\$.*\$\$\s*$/.test(line))) {
      const mark = open[1]!;
      let j = i + 1;
      while (j < lines.length && !lines[j]!.trimEnd().endsWith(mark)) j++;
      end();
      put({ type: "text", lines: lines.slice(i, j + 1), whole: true });
      i = j;
      continue;
    }
    if (/^\s*>/.test(line)) {
      let j = i;
      while (j < lines.length && /^\s*>/.test(lines[j]!)) j++;
      end();
      put({ type: "text", lines: lines.slice(i, j), whole: true });
      i = j - 1;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      end();
      put({ type: "heading", level: h[1]!.length, text: h[2]! });
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length) {
      let j = i;
      while (j < lines.length && lines[j]!.includes("|") && lines[j]!.trim()) j++;
      const table = parseTable(lines.slice(i, j));
      if (table) {
        end();
        put({
          type: "table",
          rows: table.rows.map((r) => r.map((t) => t.replace(/<br\s*\/?>/gi, "\n"))),
          header: true,
        });
        i = j - 1;
        continue;
      }
    }
    const embeds = await embedBlocks(line, host);
    if (embeds) {
      end();
      put(...embeds);
      continue;
    }
    para.push(line);
  }
  end();
  return out;
}

/** A line made of embeds as blocks: pictures, or one embedded note. Null for other lines
 *  (and for embeds whose file isn't there, which stay as they are written). */
async function embedBlocks(line: string, host: ConvertHost): Promise<Block[] | null> {
  const cells = mediaCells(line);
  if (cells) {
    const out: Block[] = [];
    for (const { text } of cells) {
      const { embed, layout } = readImageLayout(text);
      const wiki = /^\s*!\[\[([^[\]\n]+?)\]\]\s*$/.exec(embed);
      const md = wiki ? null : parseMarkdownEmbed(embed);
      const inner = wiki ? parseImageEmbed(wiki[1]!) : null;
      const target = inner?.target ?? md?.src ?? "";
      const src = isWebUrl(target) ? target : host.media(target);
      if (!src || (!isWebUrl(src) && mediaKind(src) !== "image")) return null;
      out.push({
        type: "image",
        src,
        alt: md?.alt ?? "",
        width: layout.width ?? inner?.width ?? md?.width ?? null,
        beside: out.length > 0,
      });
    }
    return out;
  }
  const note = /^\s*!\[\[([^[\]|#\n]+)\]\]\s*$/.exec(line);
  const path = note && (await host.link(note[1]!.trim()));
  return path && /\.(md|txt)$/i.test(path) ? [{ type: "card", path }] : null;
}

/** Text that can stand between a link's brackets. */
const linkText = (s: string) => s.replace(/[[\]|\n]/g, " ").trim();

function blocksToNote(blocks: Block[], host: ConvertHost, skipped: Skipped): string {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case "heading":
        out.push(`${"#".repeat(b.level)} ${b.text}`);
        break;
      case "text":
        out.push(b.lines.join("\n"));
        break;
      case "table":
        out.push(
          formatTable({
            rows: b.rows.map((r) => r.map(tableCellSource)),
            alignment: b.rows[0]!.map(() => null),
          }),
        );
        break;
      case "image": {
        const embed = isWebUrl(b.src) ? `![${linkText(b.alt)}](${b.src})` : host.embed(b.src);
        if (b.beside && out.length) out[out.length - 1] += ` ${embed}`;
        else out.push(embed);
        break;
      }
      case "card":
        out.push(`![[${b.path.replace(/\.md$/i, "")}]]`);
        break;
      case "button":
        out.push(buttonLink(b.label, b.action, skipped));
        break;
    }
  }
  return out.length ? out.join("\n\n") + "\n" : "";
}

/** A button as a link; one that runs a command keeps only its name. */
function buttonLink(label: string, action: ButtonAction, skipped?: Skipped): string {
  const text = linkText(label);
  if (action.type === "open" && action.target)
    return `[[${action.target.replace(/\.md$/i, "")}${text ? `|${text}` : ""}]]`;
  if (action.type === "url" && action.url) return `[${text || action.url}](${action.url})`;
  if (action.type === "command") skipped?.add("button command");
  return label;
}

// ---- Cells in rows, from a grid or a board ----

interface Cell {
  r: number;
  c: number;
  text: string;
  bold?: boolean;
  /** How many rows the text reaches down, on a freeform. */
  rows?: number;
}

/**
 * Cells as blocks: rows with one filled cell are lines of text, and rows with more are a
 * table. A blank row ends either, and a line of its own above a table is its title.
 */
function cellsToBlocks(cells: Cell[]): { r: number; block: Block }[] {
  const byRow = new Map<number, Cell[]>();
  for (const c of cells) {
    const row = byRow.get(c.r);
    if (row) row.push(c);
    else byRow.set(c.r, [c]);
  }
  const rows = [...byRow.keys()].sort((a, b) => a - b);
  /** Down to where a row's text goes. */
  const reach = (r: number) => Math.max(...byRow.get(r)!.map((c) => c.rows ?? 1));
  const out: { r: number; block: Block }[] = [];
  const text = (run: number[]) => {
    let lines: string[] = [];
    let from = 0;
    // List items further right are nested under the ones before them.
    const left = Math.min(...run.map((r) => byRow.get(r)![0]!.c));
    const end = () => {
      if (lines.length) out.push({ r: from, block: { type: "text", lines } });
      lines = [];
    };
    for (const r of run) {
      const cell = byRow.get(r)![0]!;
      const h = HEADING.exec(cell.text);
      const heading = h ? { level: h[1]!.length, text: h[2]! } : null;
      if (heading || (cell.bold && !cell.text.includes("\n"))) {
        end();
        out.push({
          r,
          block: { type: "heading", level: 2, text: cell.text, ...(heading ?? {}) },
        });
        continue;
      }
      if (cell.text.includes("\n") && !(LIST.test(cell.text.split("\n", 1)[0]!) && cell.rows)) {
        end();
        out.push({ r, block: { type: "text", lines: cell.text.split("\n"), whole: true } });
        continue;
      }
      if (!lines.length) from = r;
      const [line, ...more] = cell.text.split("\n");
      const indent = LIST.test(line!) ? "  ".repeat(cell.c - left) : "";
      lines.push(indent + line, ...more.map((l) => `${indent}  ${l.trimStart()}`));
    }
    end();
  };
  for (let i = 0; i < rows.length;) {
    let j = i + 1;
    while (j < rows.length && rows[j]! <= rows[j - 1]! + reach(rows[j - 1]!)) j++;
    const run = rows.slice(i, j);
    i = j;
    const first = run.findIndex((r) => byRow.get(r)!.length > 1);
    text(first < 0 ? run : run.slice(0, first));
    if (first < 0) continue;
    const body = run.slice(first);
    const cols = [...new Set(body.flatMap((r) => byRow.get(r)!.map((c) => c.c)))].sort(
      (a, b) => a - b,
    );
    const table = body.map((r) => {
      const at = new Map(byRow.get(r)!.map((c) => [c.c, c.text]));
      return cols.map((c) => at.get(c) ?? "");
    });
    out.push({ r: body[0]!, block: { type: "table", rows: table, header: true } });
  }
  return out;
}

// ---- Grids ----

interface ReadSheet {
  /** The sheet's name, when the file has more than one. */
  title: string | null;
  sheet: SheetData;
  /** Filled cells, formulas as their results. */
  cells: Cell[];
}

async function readGrid(text: string, skipped: Skipped): Promise<ReadSheet[]> {
  const book = parseWorkbook(text);
  const formulas = book.sheets.some((s) => Object.values(s.cells).some((v) => v.startsWith("=")));
  if (formulas) await loadFunctions();
  return book.sheets.map((sheet, i) => {
    const values = formulas ? computeSheet(sheet) : null;
    const cells: Cell[] = [];
    for (const [addr, raw] of Object.entries(sheet.cells)) {
      const at = parseRef(addr);
      const shown = raw.startsWith("=") ? displayValue(values?.get(addr)) : raw;
      if (!at || !shown.trim()) continue;
      if (raw.startsWith("="))
        skipped.add("formula (its result is kept)", "formulas (their results are kept)");
      const bold = effectiveFormat(sheet, at.col, at.row).bold;
      cells.push({ r: at.row, c: at.col, text: shown.trim(), ...(bold ? { bold } : {}) });
    }
    return { title: book.sheets.length > 1 ? sheetLabel(sheet, i) : null, sheet, cells };
  });
}

const sheetsToBlocks = (sheets: ReadSheet[]): Block[] =>
  sheets.flatMap(({ title, cells }) => [
    ...(title ? [{ type: "heading" as const, level: 1, text: title }] : []),
    ...cellsToBlocks(cells).map(({ block: b }) =>
      // "☑ Animal" is a task again.
      b.type === "text" && !b.whole ? { ...b, lines: b.lines.map(markdownLine) } : b,
    ),
  ]);

/** The most rows and columns one board table has (see `parseBoard`). */
const TABLE_ROWS = 500;
const TABLE_COLS = 200;

/** A table as board items with its top left at `c`, `r`; long ones continue in more tables
 *  below. `widths` are in cells. */
function tableItems(
  rows: string[][],
  widths: number[],
  c: number,
  r: number,
  header: boolean,
): TableItem[] {
  const out: TableItem[] = [];
  for (let left = 0; left < widths.length; left += TABLE_COLS)
    for (let top = 0; top < rows.length; top += TABLE_ROWS) {
      const w = widths.slice(left, left + TABLE_COLS);
      const cells = rows
        .slice(top, top + TABLE_ROWS)
        .map((row) => w.map((_, i) => row[left + i] ?? ""));
      out.push({
        id: newItemId(),
        kind: "table",
        c,
        r,
        widths: w,
        cells,
        lines: true,
        header: header && top === 0,
        ...tableSize(w, cells),
      });
      r += cells.length;
    }
  return out;
}

function sheetsToBoard(sheets: ReadSheet[]): Board {
  const board = emptyBoard();
  let r = 1;
  for (const { title, sheet, cells } of sheets) {
    if (title) {
      board.cells[key(1, r)] = `## ${title}`;
      r += 2;
    }
    if (!cells.length) continue;
    const c0 = Math.min(...cells.map((x) => x.c));
    const c1 = Math.max(...cells.map((x) => x.c));
    const r0 = Math.min(...cells.map((x) => x.r));
    const r1 = Math.max(...cells.map((x) => x.r));
    const rows = Array.from({ length: r1 - r0 + 1 }, () =>
      Array.from({ length: c1 - c0 + 1 }, () => ""),
    );
    const boldRow = cells.filter((x) => x.r === r0).every((x) => x.bold);
    for (const x of cells)
      rows[x.r - r0]![x.c - c0] =
        x.bold && !(boldRow && x.r === r0) && !/[*\n]/.test(x.text) ? `**${x.text}**` : x.text;
    const widths = rows[0]!.map((_, i) =>
      Math.max(2, Math.min(20, Math.round((sheet.widths[colName(c0 + i)] ?? 100) / CELL))),
    );
    const items = tableItems(rows, widths, 1, r, boldRow || looksLikeHeader(rows));
    board.items.push(...items);
    r = Math.max(...items.map((t) => t.r + t.h)) + 2;
  }
  return board;
}

/** Writes rows of text into a new sheet, sizing its columns to fit. */
class SheetWriter {
  readonly sheet = emptySheet();
  private longest: number[] = [];
  constructor(private skipped: Skipped) {}

  /** `source` may have Markdown: a heading or bold text becomes a bold cell. */
  put(c: number, r: number, source: string, bold = false) {
    const h = HEADING.exec(source);
    const strong = h ?? /^\*\*([^*]+)\*\*$/.exec(source);
    const text = (h ? h[2]! : source)
      .split("\n")
      .map((l) => plainLine(l, "").text)
      .join("\n")
      .trim();
    if (!text) return;
    this.skipped.links(source);
    this.write(c, r, text, bold || !!strong);
  }

  /** A line of code, as it is. */
  raw(c: number, r: number, line: string) {
    if (line.trim()) this.write(c, r, line, false);
  }

  private write(c: number, r: number, text: string, bold: boolean) {
    const addr = refName(c, r);
    const before = this.sheet.cells[addr];
    // Text that starts with "=" would be read as a formula.
    this.sheet.cells[addr] =
      (before ? `${before}\n` : "") + (text.startsWith("=") ? " " : "") + text;
    if (bold) this.sheet.formats[addr] = { bold: true };
    const chars = Math.max(...text.split("\n").map((l) => l.length));
    this.longest[c] = Math.max(this.longest[c] ?? 0, chars);
    this.sheet.cols = Math.max(this.sheet.cols, c + 1);
    this.sheet.rows = Math.max(this.sheet.rows, r + 1);
  }

  finish(): SheetData {
    this.longest.forEach((n, c) => {
      const w = Math.round(Math.min(n, WIDE_CHARS) * 7.5 + 20);
      if (w > 100) this.sheet.widths[colName(c)] = w;
    });
    return this.sheet;
  }
}
/** Characters in the widest column a conversion makes. A grid's rows are one line high, so
 *  longer paragraphs go on in the rows below. */
const WIDE_CHARS = 64;

function blocksToSheet(blocks: Block[], skipped: Skipped): SheetData {
  const out = new SheetWriter(skipped);
  let r = 0;
  let after: Block["type"] | null = null;
  for (const b of blocks) {
    // A blank row between blocks, except under a heading.
    if (after && after !== "heading" && !(b.type === "image" && b.beside)) r++;
    after = b.type;
    switch (b.type) {
      case "heading":
        out.put(0, r++, b.text, true);
        break;
      case "text": {
        // The marks that open and close code aren't part of it.
        const MARK = /^\s*(`{3,}|~{3,}|\$\$)/;
        const code = b.whole && MARK.test(b.lines[0]!);
        for (const line of code ? b.lines.filter((l) => !MARK.test(l)) : b.lines) {
          if (code) {
            out.raw(0, r++, line);
            continue;
          }
          const c = Math.min(plainLine(line, "").depth, 8);
          for (const part of wrapLine(line, WIDE_CHARS)) out.put(c, r++, part);
        }
        break;
      }
      case "table":
        b.rows.forEach((row, i) => {
          row.forEach((t, c) => out.put(c, r, t, b.header && i === 0));
          r++;
        });
        break;
      case "image":
        out.put(0, r++, b.alt ? `${b.alt} (${b.src})` : b.src);
        break;
      case "card":
        out.put(0, r++, `[[${noteName(b.path)}]]`);
        break;
      case "button":
        out.put(0, r++, buttonLink(b.label, b.action, skipped));
        break;
    }
  }
  return out.finish();
}

function boardToSheet(board: Board, skipped: Skipped): SheetData {
  const cells: Cell[] = boardCells(board);
  for (const it of board.items) {
    if (it.kind === "table")
      it.cells.forEach((row, i) =>
        row.forEach((text, j) => {
          const bold = it.header && i === 0;
          if (text) cells.push({ r: it.r + i, c: it.c + tableColLeft(it, j), text, bold });
        }),
      );
    else {
      const text =
        it.kind === "button"
          ? buttonLink(it.label, it.action, skipped)
          : (it.kind === "image" && it.alt) || itemText(it, board);
      if (text) cells.push({ r: it.r, c: it.c, text, bold: it.kind === "section" });
    }
  }
  // A board's cells are small squares: only the columns that hold something become columns,
  // and a longer gap between rows becomes one empty row.
  const cols = [...new Set(cells.map((x) => x.c))].sort((a, b) => a - b);
  const colAt = new Map(cols.map((c, i) => [c, i]));
  const rowAt = new Map<number, number>();
  let next = 0;
  let last: number | null = null;
  for (const r of [...new Set(cells.map((x) => x.r))].sort((a, b) => a - b)) {
    if (last !== null) next += r - last > 1 ? 2 : 1;
    rowAt.set(r, next);
    last = r;
  }
  const out = new SheetWriter(skipped);
  for (const x of cells) out.put(colAt.get(x.c)!, rowAt.get(x.r)!, x.text, x.bold);
  return out.finish();
}

// ---- Boards ----

const boardCells = (board: Board): Cell[] =>
  Object.entries(board.cells).map(([k, text]) => ({
    ...parseKey(k)!,
    text,
    rows: isBlock(text) ? 1 : drawnRows(text),
  }));

/** One item as a block of a note; null when it holds nothing. `whole` is the board that a
 *  progress bar counts the checkboxes of. */
function itemToBlock(it: Exclude<BoardItem, SectionItem>, whole: Board): Block | null {
  switch (it.kind) {
    case "table":
      return { type: "table", rows: it.cells, header: it.header };
    case "button":
      return { type: "button", label: it.label, action: it.action };
    case "image":
      return it.src
        ? { type: "image", src: it.src, alt: it.alt, width: it.w * CELL, beside: false }
        : null;
    case "sticky": {
      if (!it.text.trim()) return null;
      const text = it.text.split("\n").flatMap((l, i, all) => {
        // A line right below a list item would be part of it.
        const apart = i > 0 && LIST.test(all[i - 1]!) && /^\S/.test(l) && !LIST.test(l);
        return apart ? ["", l] : [l];
      });
      const lines = ["> [!note]", ...text.map((l) => `> ${l}`.trimEnd())];
      return { type: "text", lines, whole: true };
    }
    case "line":
      return { type: "text", lines: ["---"], whole: true };
    case "control":
      return { type: "text", lines: [controlText(it, whole)] };
  }
}

/** A board from top to bottom, then left to right. A section is a heading with what is in it
 *  below, so sections side by side don't get mixed up. */
function boardToBlocks(
  board: Board,
  extra: { r: number; block: Block }[] = [],
  whole = board,
  level = 2,
): Block[] {
  const at: { r: number; c: number; blocks: Block[] }[] = [];
  let { cells, items } = board;
  const sections = items.filter((i) => i.kind === "section");
  const outermost = sections.filter(
    (s, n) =>
      !sections.some(
        // Of two the same size, the first holds the other.
        (o, m) => o !== s && isInside(s, rectOfItem(o)) && (m < n || !isInside(o, rectOfItem(s))),
      ),
  );
  for (const s of outermost) {
    const x = rectOfItem(s);
    const inside = Object.entries(cells).filter(([k]) => inRect(parseKey(k)!, x));
    const inner = {
      cells: Object.fromEntries(inside),
      items: items.filter((i) => i !== s && isInside(i, x)),
    };
    cells = Object.fromEntries(Object.entries(cells).filter(([k]) => !(k in inner.cells)));
    items = items.filter((i) => i !== s && !inner.items.includes(i));
    const heading: Block = { type: "heading", level, text: s.label.trim() || "Section" };
    const blocks = [heading, ...boardToBlocks(inner, [], whole, Math.min(6, level + 1))];
    at.push({ r: s.r, c: s.c, blocks });
  }
  for (const b of [...cellsToBlocks(boardCells({ cells, items })), ...extra])
    at.push({ r: b.r, c: -Infinity, blocks: [b.block] });
  for (const it of items) {
    // A section that only overlaps another is still here: its title is all there is to add.
    const block: Block | null =
      it.kind === "section"
        ? { type: "heading", level, text: it.label.trim() || "Section" }
        : itemToBlock(it, whole);
    if (block) at.push({ r: it.r, c: it.c, blocks: [block] });
  }
  at.sort((a, b) => a.r - b.r || (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  // Lines right below each other stay together, such as switches among checkboxes.
  for (let i = at.length - 1; i > 0; i--) {
    const [above] = at[i - 1]!.blocks;
    const [below] = at[i]!.blocks;
    if (above?.type !== "text" || above.whole || below?.type !== "text" || below.whole) continue;
    if (at[i]!.r !== at[i - 1]!.r + above.lines.length) continue;
    if (LIST.test(above.lines.at(-1)!) !== LIST.test(below.lines[0]!)) continue;
    at[i - 1]!.blocks = [{ type: "text", lines: [...above.lines, ...below.lines] }];
    at.splice(i, 1);
  }
  return at.flatMap(({ r, blocks }, i) => {
    const prev = at[i - 1];
    const [block] = blocks;
    return block?.type === "image" && prev?.blocks[0]?.type === "image" && prev.r === r
      ? [{ ...block, beside: true }]
      : blocks;
  });
}

/** Characters on one line of a note's text on a board or canvas. */
const LINE_CHARS = 84;

/** A line across the page: `---`, `***` or `___`. */
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;

/** Lines of text as cells: each list item its own, a paragraph's lines together, so they
 *  are as close as they are in the note. */
function paragraphs(lines: string[]): { c: number; text: string }[] {
  const out: { c: number; text: string }[] = [];
  let open = false;
  for (const line of lines) {
    const { c, text } = nested(line);
    const wrapped = wrapLine(text, LINE_CHARS).join("\n");
    const last = out[out.length - 1];
    const item = LIST.test(line);
    // An indented line goes on with the list item above it.
    if (last && !item && (open || /^\s/.test(line))) last.text += `\n${wrapped}`;
    else out.push({ c, text: wrapped });
    open = !item;
  }
  return out;
}

/** A note's lines on a board, spaced as they are in the note: a blank line is a blank row,
 *  and what has none between it stays together. */
async function blocksToBoard(blocks: Block[], host: ConvertHost): Promise<Board> {
  const board = emptyBoard();
  /** The first free row. */
  let r = 1;
  // Where the next picture beside the last one goes, and where its row ends.
  let side = { r: 1, c: 1 };
  for (const [i, b] of blocks.entries()) {
    // Blank lines at the very top aren't between anything.
    if (i && !(b.type === "image" && b.beside)) r += b.gap ?? 1;
    switch (b.type) {
      case "heading":
        board.cells[key(1, r++)] = `${"#".repeat(b.level)} ${b.text}`;
        break;
      case "text":
        if (b.whole) {
          const text = b.lines.join("\n");
          const mermaid = /^\s*(?:```+|~~~+)\s*mermaid\b/.test(b.lines[0]!);
          const size = mermaid && (await host.diagram?.(b.lines.slice(1, -1).join("\n")));
          board.cells[key(1, r)] = text;
          r += drawnRows(text, size || null);
          break;
        }
        if (b.lines.length === 1 && RULE.test(b.lines[0]!)) {
          const line = { kind: "line", color: "gray", dashed: false } as const;
          board.items.push({ id: newItemId(), ...line, c: 1, r: r++, w: 16, h: 1 });
          break;
        }
        for (const { c, text } of paragraphs(b.lines)) {
          board.cells[key(1 + c, r)] = text;
          r += drawnRows(text);
        }
        break;
      case "table": {
        const items = tableItems(b.rows, columnCells(b.rows), 1, r, b.header);
        board.items.push(...items);
        r = Math.max(...items.map((t) => t.r + t.h));
        break;
      }
      case "image": {
        const size = await host.size(b.src);
        const natural = b.width ?? size?.w ?? 256;
        const w = Math.max(2, Math.min(16, Math.round(natural / CELL)));
        const h = Math.max(1, Math.round(w * (size ? size.h / size.w : 0.75)));
        const at = b.beside ? side : { r, c: 1 };
        const base = { id: newItemId(), c: at.c, r: at.r, w, h };
        board.items.push({ ...base, kind: "image", src: b.src, alt: b.alt });
        side = { r: at.r, c: at.c + w + 1 };
        r = Math.max(r, at.r + h);
        break;
      }
      case "card":
      case "button": {
        const label = b.type === "card" ? noteName(b.path) : b.label;
        const action: ButtonAction =
          b.type === "card" ? { type: "open", target: b.path } : b.action;
        board.items.push(button(1, r++, label, action));
        break;
      }
    }
  }
  return board;
}

const button = (c: number, r: number, label: string, action: ButtonAction): BoardItem => ({
  id: newItemId(),
  kind: "button",
  c,
  r,
  w: buttonWidth(label),
  h: 1,
  label,
  color: "accent",
  action,
});

/** Column widths in board cells that fit a table's text. */
const columnCells = (rows: string[][]) =>
  rows[0]!.map((_, c) => {
    const longest = Math.max(...rows.map((row) => plainInline(row[c] ?? "").length));
    return Math.max(2, Math.min(14, Math.ceil((longest * 7.5 + 16) / CELL)));
  });

// ---- Canvases ----

/** Marks the boxes of a table drawn on a canvas, so converting back finds the table. */
const TABLE_KEY = "axisTable";
/** The vault path a picture on a canvas came from, so converting back needs no new copy. */
const IMAGE_KEY = "axisImage";
/** More cells than this are drawn as columns of text instead of a box for each. */
const MAX_BOXES = 400;
const HEADING_SIZES = [36, 28, 24, 20, 20, 20];

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A freeform's colours as Excalidraw's own light fills. */
const FILLS: Record<ButtonColor, string> = {
  accent: "#d0bfff",
  gray: "#e9ecef",
  red: "#ffc9c9",
  orange: "#ffd8a8",
  green: "#b2f2bb",
  blue: "#a5d8ff",
  purple: "#eebefa",
  yellow: "#ffec99",
};

/** Draws on a canvas being made, through the same operations as the AI and connector. */
class CanvasWriter {
  private els: El[] = [];
  private files: Record<string, unknown> = {};
  /** Draw every table as columns of text (they hold too many cells together for boxes). */
  plainTables = false;
  constructor(
    private host: ConvertHost,
    private skipped: Skipped,
  ) {}

  /** `patch` goes on the element, `label` on the text inside it. */
  private add(
    op: DrawOp,
    patch: Record<string, unknown> = {},
    label: Record<string, unknown> = {},
  ): El {
    const r = applyOps([], [{ op: "add", ...op }], { noteOk: (path) => ({ path }) });
    if (r.problems.length) throw new Error(r.problems[0]);
    const made = r.elements.map((e, i) => ({ ...e, ...(i === 0 ? patch : label) }));
    this.els.push(...made);
    return made[0]!;
  }

  /** Text with its line breaks as given; returns its height. */
  text(x: number, y: number, text: string, fontSize = 20, patch: Record<string, unknown> = {}) {
    if (!text.trim()) return 0;
    return Number(this.add({ type: "text", x, y, text, fontSize }, patch).height);
  }

  /** A box, filled with `color` or empty; `behind` everything drawn so far. */
  box(at: Box, color: string | null, text = "", behind = false) {
    const from = this.els.length;
    this.add({
      type: "rectangle",
      ...at,
      ...(text && { text }),
      ...(color && { backgroundColor: color }),
    });
    if (behind) this.els.unshift(...this.els.splice(from));
  }

  line(x: number, y: number, w: number, h: number) {
    const ends = { startArrowhead: null, endArrowhead: null, startBinding: null, endBinding: null };
    const points = [
      [0, 0],
      [w, h],
    ];
    this.add(
      { type: "rectangle", x, y, width: Math.max(1, w), height: Math.max(1, h) },
      { type: "line", width: w, height: h, points, roundness: null, ...ends },
    );
  }

  card(x: number, y: number, note: string) {
    return Number(this.add({ type: "noteCard", x, y, note }).height);
  }

  async button(x: number, y: number, w: number, h: number, label: string, action: ButtonAction) {
    let link: string | null = null;
    if (action.type === "url") link = action.url || null;
    else if (action.type === "open" && action.target) {
      const path = await this.host.link(action.target);
      if (path) link = cardLink(path);
    } else if (action.type === "command") this.skipped.add("button command");
    this.add(
      {
        type: "rectangle",
        x,
        y,
        width: w,
        height: h,
        text: label || "Button",
        backgroundColor: "#d0bfff",
      },
      { link },
    );
    return h;
  }

  /** A picture `w` wide (its own width, up to `max`, when not given); returns its size. */
  async image(x: number, y: number, src: string, w: number | null, max = 480) {
    const got = await this.host.image(src);
    if (!got) {
      this.skipped.add("picture");
      return { w: 0, h: 0 };
    }
    const width = w ?? Math.min(max, got.w);
    const height = Math.round((width * got.h) / got.w);
    const fileId = newId();
    this.files[fileId] = {
      id: fileId,
      mimeType: /^data:([^;,]+)/.exec(got.dataUrl)?.[1] ?? "image/png",
      dataURL: got.dataUrl,
      created: Date.now(),
    };
    this.add(
      { type: "rectangle", x, y, width, height },
      {
        type: "image",
        fileId,
        status: "saved",
        scale: [1, 1],
        crop: null,
        strokeColor: "transparent",
        roundness: null,
        customData: { [IMAGE_KEY]: src },
      },
    );
    return { w: width, h: height };
  }

  /** A table as grouped boxes; returns its height. */
  table(x: number, y: number, rows: string[][], header: boolean, minWidths: number[] = []) {
    const FONT = 16;
    const CHAR = FONT * 0.6;
    const id = newId();
    const groupIds = [id];
    rows.forEach((row) => row.forEach((t) => this.skipped.links(t)));
    const plain = rows.map((r) => r.map((t) => plainCell(t)));
    const widths = plain[0]!.map((_, c) => {
      const longest = Math.max(
        ...plain.map((r) => Math.max(...r[c]!.split("\n").map((l) => l.length))),
      );
      return Math.max(64, minWidths[c] ?? 0, Math.min(280, Math.ceil(longest * CHAR) + 24));
    });
    if (this.plainTables || plain.length * widths.length > MAX_BOXES) {
      let left = x;
      let height = 0;
      widths.forEach((w, c) => {
        const col = plain.map((r) => r[c]!.replace(/\n/g, " ") || " ").join("\n");
        height = Math.max(height, this.text(left, y, col, FONT, { groupIds }));
        left += Math.max(w, ...plain.map((r) => r[c]!.length * CHAR + 24));
      });
      return height;
    }
    let top = y;
    plain.forEach((row, r) => {
      const wrapped = row.map((t, c) =>
        t.split("\n").flatMap((l) => wrapLine(l, Math.floor((widths[c]! - 20) / CHAR))),
      );
      const lines = Math.max(...wrapped.map((w) => w.length));
      const h = Math.max(40, lines * FONT * 1.25 + 20);
      let left = x;
      row.forEach((text, c) => {
        this.add(
          {
            type: "rectangle",
            x: left,
            y: top,
            width: widths[c],
            height: h,
            fontSize: FONT,
            ...(text ? { text } : {}),
            ...(header && r === 0 ? { backgroundColor: "#e9ecef" } : {}),
          },
          {
            groupIds,
            roundness: null,
            strokeWidth: 1,
            roughness: 0,
            customData: { [TABLE_KEY]: { id, r, c, header } },
          },
          // `originalText` stays the text without these line breaks.
          { groupIds, text: wrapped[c]!.join("\n") },
        );
        left += widths[c]!;
      });
      top += h;
    });
    return top - y;
  }

  finish(): string {
    return serializeCanvas({ ...emptyCanvas(), elements: this.els, files: this.files });
  }
}

const plainCell = (t: string) =>
  t
    .split("\n")
    .map((l) => plainLine(l.replace(/^#{1,6}\s+/, ""), "• ").text)
    .join("\n")
    .trim();

/** Lines of Markdown as text for a canvas, wrapped, with real bullets and boxes. */
function canvasText(lines: string[], skipped: Skipped): string {
  lines.forEach((l) => skipped.links(l));
  return lines
    .flatMap((line) => {
      const { text, depth } = plainLine(line, "• ");
      return wrapLine("    ".repeat(depth) + text, LINE_CHARS - 10);
    })
    .join("\n");
}

async function blocksToCanvas(
  blocks: Block[],
  host: ConvertHost,
  skipped: Skipped,
): Promise<string> {
  const out = new CanvasWriter(host, skipped);
  const GAP = 28;
  let y = 0;
  let side = { x: 0, y: 0 };
  for (const b of blocks) {
    switch (b.type) {
      case "heading":
        y += out.text(0, y, plainInline(b.text), HEADING_SIZES[b.level - 1]) + GAP / 2;
        break;
      case "text":
        y +=
          (b.whole && !/^\s*>/.test(b.lines[0]!)
            ? out.text(0, y, b.lines.join("\n"), 16, { fontFamily: 3 })
            : out.text(0, y, canvasText(b.lines, skipped))) + GAP;
        break;
      case "table":
        y += out.table(0, y, b.rows, b.header) + GAP;
        break;
      case "image": {
        const at = b.beside ? side : { x: 0, y };
        const size = await out.image(at.x, at.y, b.src, b.width);
        side = { x: at.x + (size.w ? size.w + 16 : 0), y: at.y };
        if (size.h) y = Math.max(y, at.y + size.h + GAP);
        break;
      }
      case "card":
        y += out.card(0, y, b.path) + GAP;
        break;
      case "button":
        y += (await out.button(0, y, 180, 48, b.label, b.action)) + GAP;
        break;
    }
  }
  return out.finish();
}

/** A board on a canvas, everything where it was (moved down past tables that grew). */
async function boardToCanvas(board: Board, host: ConvertHost, skipped: Skipped): Promise<string> {
  const out = new CanvasWriter(host, skipped);
  const cells = boardCells(board).sort((a, b) => a.r - b.r || a.c - b.c);
  const grown: { end: number; by: number }[] = [];
  const top = (r: number) => r * CELL + grown.reduce((n, g) => n + (r >= g.end ? g.by : 0), 0);
  const items = [...board.items].sort((a, b) => a.r - b.r || a.c - b.c);
  const tableCells = items.reduce(
    (n, t) => n + (t.kind === "table" ? t.cells.length * t.widths.length : 0),
    0,
  );
  out.plainTables = tableCells > MAX_BOXES;
  // Tables first: how tall they turn out moves what's below them.
  for (const t of items) {
    if (t.kind !== "table") continue;
    const h = out.table(
      t.c * CELL,
      top(t.r),
      t.cells,
      t.header,
      t.widths.map((w) => w * CELL),
    );
    if (h > t.h * CELL) grown.push({ end: t.r + t.h, by: h - t.h * CELL });
  }
  for (const it of items) {
    const [x, y] = [it.c * CELL, top(it.r)];
    if (it.kind === "button")
      await out.button(x, y, it.w * CELL, Math.max(40, it.h * CELL), it.label, it.action);
    else if (it.kind === "image" && it.src) await out.image(x, y, it.src, it.w * CELL);
    else if (it.kind === "sticky") {
      const at = { x, y, width: it.w * CELL, height: it.h * CELL };
      out.box(at, FILLS[it.color], canvasText(it.text.split("\n"), skipped));
    } else if (it.kind === "section") {
      const at = { x, y, width: it.w * CELL, height: top(it.r + it.h) - y };
      out.box(at, null, "", true);
      out.text(x + 10, y + 4, it.label);
    } else if (it.kind === "line") {
      if (it.h > it.w) out.line(x + (it.w * CELL) / 2, y, 0, it.h * CELL);
      else out.line(x, y + (it.h * CELL) / 2, it.w * CELL, 0);
    } else if (it.kind === "control")
      out.text(x, y + 4, canvasText([controlText(it, board)], skipped));
  }
  // Lines of text under each other are one piece of text.
  const inRow = new Map<number, number>();
  for (const x of cells) inRow.set(x.r, (inRow.get(x.r) ?? 0) + 1);
  for (let i = 0; i < cells.length; i++) {
    const first = cells[i]!;
    const h = HEADING.exec(first.text);
    if (h) {
      const size = HEADING_SIZES[h[1]!.length - 1];
      out.text(first.c * CELL, top(first.r), plainInline(h[2]!), size);
      continue;
    }
    const lines = first.text.split("\n");
    if (inRow.get(first.r) === 1)
      while (i + 1 < cells.length) {
        const next = cells[i + 1]!;
        const last = cells[i]!;
        if (next.r !== last.r + 1 || next.c !== first.c || inRow.get(next.r) !== 1) break;
        if (HEADING.test(next.text)) break;
        lines.push(...next.text.split("\n"));
        i++;
      }
    out.text(first.c * CELL, top(first.r), canvasText(lines, skipped));
  }
  return out.finish();
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const boundTo = (e: El, k: "startBinding" | "endBinding") =>
  str((e[k] as { elementId?: unknown } | null | undefined)?.elementId);
const SHAPES = ["rectangle", "ellipse", "diamond"];

/** Each shape's or arrow's own label, by its id. */
function labelsOf(els: El[]): Map<string, El> {
  const ids = new Set(els.map((e) => e.id));
  return new Map(
    els
      .filter((e) => e.type === "text" && ids.has(str(e.containerId)))
      .map((e) => [str(e.containerId), e]),
  );
}
const textOf = (e: El | undefined) => str(e?.originalText) || str(e?.text);

/** The shapes joined by arrows as a flowchart, or null when there are none. */
function flowchart(els: El[]): { graph: DiagramGraph; used: Set<string>; top: number } | null {
  const labels = labelsOf(els);
  const byId = new Map(els.map((e) => [e.id, e]));
  const nodes = new Map<string, DiagramGraph["nodes"][number]>();
  const used = new Set<string>();
  const edges: DiagramGraph["edges"] = [];
  let across = 0;
  let down = 0;
  const node = (e: El) => {
    if (nodes.has(e.id)) return;
    const card = cardPath(str(e.link));
    const label = card && e.type === "embeddable" ? noteName(card) : textOf(labels.get(e.id) ?? e);
    const shape = e.type === "diamond" ? "diamond" : e.type === "ellipse" ? "round" : "box";
    nodes.set(e.id, { id: e.id, label: label || "…", shape });
    used.add(e.id);
    if (labels.has(e.id)) used.add(labels.get(e.id)!.id);
  };
  for (const e of els) {
    if (e.type !== "arrow") continue;
    const from = byId.get(boundTo(e, "startBinding"));
    const to = byId.get(boundTo(e, "endBinding"));
    const joins = (x: El | undefined): x is El =>
      !!x && ([...SHAPES, "text"].includes(x.type) || !!cardPath(str(x.link)));
    if (!joins(from) || !joins(to)) continue;
    node(from);
    node(to);
    used.add(e.id);
    const label = labels.get(e.id);
    if (label) used.add(label.id);
    edges.push({ from: from.id, to: to.id, ...(label ? { label: textOf(label) } : {}) });
    across += Math.abs(num(to.x) - num(from.x));
    down += Math.abs(num(to.y) - num(from.y));
  }
  if (!edges.length) return null;
  const top = Math.min(...[...nodes.keys()].map((id) => num(byId.get(id)!.y)));
  const direction = across > down ? "right" : "down";
  return { graph: { kind: "flowchart", direction, nodes: [...nodes.values()], edges }, used, top };
}

/** What stood on a canvas, on a board in about the same places. `leaveOut` holds the ids of
 *  elements already carried over another way. */
async function canvasToBoard(
  els: El[],
  files: Record<string, unknown>,
  host: ConvertHost,
  skipped: Skipped,
  leaveOut: ReadonlySet<string> = new Set(),
): Promise<{ board: Board; rowOf(y: number): number }> {
  const board = emptyBoard();
  const labels = labelsOf(els);
  const labelIds = new Set([...labels.values()].map((e) => e.id));
  const shown = els
    .filter((e) => !leaveOut.has(e.id) && !labelIds.has(e.id))
    .sort((a, b) => num(a.y) - num(b.y) || num(a.x) - num(b.x));
  // Starts one cell in from the board's corner, like a converted note.
  const all = els.length ? els : [{ x: 0, y: 0 } as unknown as El];
  const minX = Math.min(...all.map((e) => num(e.x)));
  const minY = Math.min(...all.map((e) => num(e.y)));
  const colOf = (x: number) => Math.round((x - minX) / CELL) + 1;
  const rowOf = (y: number) => Math.round((y - minY) / CELL) + 1;

  /** Put lines at a cell, or below it where something is there already. */
  const write = (c: number, r: number, lines: string[]) => {
    for (const line of lines) {
      if (!line.trim()) {
        r++;
        continue;
      }
      const { c: deeper, text } = nested(line);
      while (board.cells[key(c + deeper, r)] !== undefined) r++;
      board.cells[key(c + deeper, r++)] = text;
    }
  };

  // Tables this app drew come back as tables, if their boxes are still together.
  const tables = new Map<string, { at: El; header: boolean; rows: string[][] }>();
  const inTable = new Set<string>();
  for (const e of shown) {
    const mark = (e.customData as Record<string, unknown> | undefined)?.[TABLE_KEY] as
      { id?: unknown; r?: unknown; c?: unknown; header?: unknown } | undefined;
    const group = (Array.isArray(e.groupIds) ? (e.groupIds as unknown[]) : [])[0];
    if (!mark || typeof group !== "string") continue;
    const [r, c] = [num(mark.r), num(mark.c)];
    if (r < 0 || c < 0 || r >= TABLE_ROWS || c >= TABLE_COLS) continue;
    let t = tables.get(group);
    if (!t) tables.set(group, (t = { at: e, header: mark.header === true, rows: [] }));
    while (t.rows.length <= r) t.rows.push([]);
    if (t.rows[r]![c] !== undefined) continue; // a box copied inside the table: a plain shape
    t.rows[r]![c] = textOf(labels.get(e.id));
    inTable.add(e.id);
  }
  for (const { at, header, rows } of tables.values()) {
    const cols = Math.max(...rows.map((r) => r.length));
    const full = rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ""));
    const [c, r] = [colOf(num(at.x)), rowOf(num(at.y))];
    board.items.push(...tableItems(full, columnCells(full), c, r, header));
  }

  for (const e of shown) {
    if (inTable.has(e.id)) continue;
    const [c, r] = [colOf(num(e.x)), rowOf(num(e.y))];
    const link = str(e.link);
    const opens = cardPath(link);
    const label = textOf(labels.get(e.id));
    if (e.type === "text") {
      const lines = textOf(e).split("\n").map(markdownLine);
      const size = num(e.fontSize);
      const level = size >= 36 ? 1 : size >= 28 ? 2 : size >= 24 ? 3 : 0;
      if (opens) board.items.push(button(c, r, textOf(e), { type: "open", target: opens }));
      else if (isWebUrl(link)) write(c, r, [`[${linkText(textOf(e))}](${link})`]);
      else if (level && lines.length === 1) write(c, r, [`${"#".repeat(level)} ${lines[0]}`]);
      else write(c, r, lines);
    } else if (opens) {
      const name = label || noteName(opens);
      board.items.push(button(c, r, name, { type: "open", target: opens }));
    } else if (e.type === "embeddable" || (link && SHAPES.includes(e.type))) {
      const name = label || link;
      if (isWebUrl(link)) board.items.push(button(c, r, name, { type: "url", url: link }));
      else if (label) write(c, r, [label.replace(/\n/g, " ")]);
    } else if (e.type === "image") {
      const dataUrl = str((files[str(e.fileId)] as { dataURL?: unknown } | undefined)?.dataURL);
      const from = str((e.customData as Record<string, unknown> | undefined)?.[IMAGE_KEY]);
      const src =
        from && host.media(from) === from ? from : dataUrl && (await host.saveImage(dataUrl));
      if (!src) {
        skipped.add("picture");
        continue;
      }
      const size = (v: unknown) => Math.max(1, Math.min(500, Math.round(num(v) / CELL)));
      const box = { id: newItemId(), c, r, w: size(e.width), h: size(e.height) };
      board.items.push({ ...box, kind: "image", src, alt: "" });
    } else {
      if (e.type === "freedraw") skipped.add("pen stroke");
      else if (e.type === "arrow" || e.type === "line") skipped.add(e.type);
      else if (!label) skipped.add("empty shape");
      if (label) write(c, r, [label.replace(/\n/g, " ")]);
    }
  }
  return { board, rowOf };
}

/** A line of canvas text as Markdown: bullets and boxes as list items. */
function markdownLine(line: string): string {
  const m = /^(\s*)([•☐☑])\s+(.*)$/.exec(line);
  if (!m) return line;
  const mark = m[2] === "•" ? "- " : m[2] === "☐" ? "- [ ] " : "- [x] ";
  return "  ".repeat(Math.floor(m[1]!.length / 4)) + mark + m[3]!;
}
