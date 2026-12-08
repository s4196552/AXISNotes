import { findWikilinks, splitFrontmatter } from "../../lib/markdown";

// PDF highlights (T-324) are kept as an ordinary Markdown note beside the PDF:
//
//   > The mitochondrion is the powerhouse of the cell.
//   > — [[Papers/Bio.pdf#page=3&selection=4,0,6,12|Bio, p. 3]]
//
// The link uses the PDF++ plugin's form (`#page=N&selection=a,b,c,d`: from text item a,
// character b, to text item c, character d), so Obsidian opens the page and PDF++ shows
// the selection. AXISNotes reads the note back to draw the highlights on the pages.

/** A place in a page's text: [text item, character in it]. */
export type TextPoint = [item: number, offset: number];

export interface PdfSelection {
  begin: TextPoint;
  end: TextPoint;
}

export interface PdfHighlight {
  page: number;
  selection: PdfSelection | null;
  text: string;
}

/** The note that holds a PDF's highlights: `Papers/Bio.pdf` → `Papers/Bio (highlights).md`. */
export function highlightsNotePath(pdfPath: string): string {
  return `${pdfPath.replace(/\.pdf$/i, "")} (highlights).md`;
}

const pdfName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.pdf$/i, "");

/** The link's `#…` part: `page=3&selection=4,0,6,12`. */
export function pdfSubpath(page: number, selection?: PdfSelection | null): string {
  const s = selection ? `&selection=${[...selection.begin, ...selection.end].join(",")}` : "";
  return `page=${page}${s}`;
}

/** Read `page=3&selection=4,0,6,12` (or `page=3`); null when it isn't a PDF subpath. */
export function parsePdfSubpath(
  sub: string | null | undefined,
): { page: number; selection: PdfSelection | null } | null {
  if (!sub) return null;
  const params = new URLSearchParams(sub.replace(/^#/, ""));
  const page = Number(params.get("page"));
  if (!Number.isInteger(page) || page < 1) return null;
  const nums = (params.get("selection") ?? "").split(",").map(Number);
  const selection =
    nums.length === 4 && nums.every((n) => Number.isInteger(n) && n >= 0)
      ? { begin: [nums[0]!, nums[1]!] as TextPoint, end: [nums[2]!, nums[3]!] as TextPoint }
      : null;
  return { page, selection };
}

export function pdfLink(pdfPath: string, page: number, selection?: PdfSelection | null): string {
  return `[[${pdfPath}#${pdfSubpath(page, selection)}|${pdfName(pdfPath)}, p. ${page}]]`;
}

/** The Markdown for one highlight, with an optional comment under it. */
export function highlightBlock(pdfPath: string, h: PdfHighlight, comment = ""): string {
  const quote = h.text
    .trim()
    .split(/\r?\n/)
    .map((l) => `> ${l.trim()}`.trimEnd())
    .join("\n");
  const note = comment.trim() ? `\n\n${comment.trim()}` : "";
  return `${quote}\n> — ${pdfLink(pdfPath, h.page, h.selection)}${note}\n`;
}

/** A new highlights note. */
export function newHighlightsNote(pdfPath: string): string {
  return `---\nsource: "[[${pdfPath}]]"\n---\n# Highlights: ${pdfName(pdfPath)}\n`;
}

/** Add a highlight at the end of the note's text. */
export function appendHighlight(note: string, pdfPath: string, h: PdfHighlight, comment = "") {
  const base = note.replace(/\s*$/, "");
  return `${base}\n\n${highlightBlock(pdfPath, h, comment)}`;
}

/** Whether a link target names this PDF (by path or file name, extension optional). */
function targetsPdf(target: string, pdfPath: string): boolean {
  const t = target.trim().replace(/^\/+/, "").toLowerCase();
  const p = pdfPath.toLowerCase();
  const name = p.slice(p.lastIndexOf("/") + 1);
  return t === p || t === name || p.endsWith(`/${t}`) || `${t}.pdf` === name;
}

/**
 * The highlights in a note: each link to `pdfPath` with a page, and the quoted text in
 * the blockquote it ends (empty when the link isn't in one).
 */
export function parseHighlights(note: string, pdfPath: string): PdfHighlight[] {
  const { length } = splitFrontmatter(note);
  const body = note.slice(length);
  const lines = body.split(/\r?\n/);
  const out: PdfHighlight[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    for (const link of findWikilinks(line)) {
      if (!targetsPdf(link.target, pdfPath)) continue;
      const sub = parsePdfSubpath(link.heading);
      if (!sub) continue;
      const quote: string[] = [];
      if (/^\s*>/.test(line)) {
        for (let j = i - 1; j >= 0 && /^\s*>/.test(lines[j]!); j--)
          quote.unshift(lines[j]!.replace(/^\s*>\s?/, ""));
      }
      out.push({ page: sub.page, selection: sub.selection, text: quote.join("\n").trim() });
    }
  }
  return out;
}
