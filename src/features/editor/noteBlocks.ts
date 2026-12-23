import { foldedRanges } from "@codemirror/language";
import { EditorSelection, type EditorState, type SelectionRange } from "@codemirror/state";
import type { BlockSelection } from "./blockSelectionState";
import { calloutBlocks, codeFences, headingTitleAt, structuralLine } from "./headingSections";
import { mathRanges } from "./math";
import { listItemSpans } from "./outliner";
import { tableSpanAt } from "./tableSpans";
import { findToggles } from "./toggles";

// The blocks of a note as Notion has them (T-355), found in its Markdown lines: a line of
// text, a list item with its children, a heading, a callout or toggle, a run of quoted
// lines, a code block, a table, an equation. Line numbers start at 1.

export interface NoteBlock {
  first: number;
  /** The last line, with what belongs to the block (children, a folded heading's section). */
  last: number;
  /** The last line of the block's own text. */
  ownLast: number;
  kind: "text" | "blank" | "list" | "heading" | "callout" | "quote" | "code" | "table" | "math";
}

const QUOTED = /^>/;

const foldedAt = (state: EditorState, pos: number) => {
  let folded = false;
  foldedRanges(state).between(pos, pos, (from) => {
    if (from === pos) folded = true;
  });
  return folded;
};

const calloutAround = (state: EditorState, n: number) =>
  calloutBlocks(state).find((c) => n >= c.first && n <= c.last);

/** The block line `n` belongs to; null in the properties and in comments. */
export function blockOf(state: EditorState, n: number): NoteBlock | null {
  const { doc } = state;
  const whole = (first: number, last: number, kind: NoteBlock["kind"]): NoteBlock => ({
    first,
    last,
    ownLast: last,
    kind,
  });
  const fence = codeFences(state).find((f) => n >= f.first && n <= f.last);
  if (fence) return whole(fence.first, fence.last, "code");
  const around = calloutAround(state, n);
  // Code inside a callout: the callout.
  if (!structuralLine(state, n)) return around ? blockOf(state, around.first) : null;
  const table = tableSpanAt(state, n);
  if (table) return whole(table.first, table.last, "table");
  const line = doc.line(n);
  for (const m of mathRanges(state)) {
    if (m.from > line.to) break;
    if (m.to < line.from) continue;
    const first = doc.lineAt(m.from).number;
    const last = doc.lineAt(m.to).number;
    if (last > first) return whole(first, last, "math");
  }
  const heading = headingTitleAt(state, n);
  if (around?.first === n) {
    // A closed toggle heading hides its whole section, so that goes with it.
    const closed = heading?.kind === "toggle" && around.head[2] === "-";
    return {
      first: n,
      last: closed ? Math.max(heading.last, around.last) : around.last,
      ownLast: around.last,
      kind: "callout",
    };
  }
  if (heading) {
    const ownLast = doc.lineAt(heading.to).number;
    return {
      first: heading.first,
      last: foldedAt(state, heading.to) ? heading.last : ownLast,
      ownLast,
      kind: "heading",
    };
  }
  if (around) return whole(n, n, "text");
  if (QUOTED.test(line.text)) {
    const quoted = (at: number) =>
      at >= 1 &&
      at <= doc.lines &&
      structuralLine(state, at) &&
      QUOTED.test(doc.line(at).text) &&
      !calloutAround(state, at);
    let first = n;
    let last = n;
    while (quoted(first - 1)) first--;
    while (quoted(last + 1)) last++;
    return whole(first, last, "quote");
  }
  const item = listItemSpans(state).get(n);
  if (item) return { first: n, last: item, ownLast: n, kind: "list" };
  return whole(n, n, line.text.trim() ? "text" : "blank");
}

/** Line `n`, or the title line of the closed toggle, heading or list item that hides it. */
function shownLine(state: EditorState, n: number): number {
  let line = state.doc.line(n);
  for (;;) {
    let owner = -1;
    const hides = (from: number, to: number) => {
      if (from < line.from && line.from <= to && (owner < 0 || from < owner)) owner = from;
    };
    foldedRanges(state).between(line.from, line.from, (from, to) => hides(from, to));
    for (const t of findToggles(state)) if (!t.open) hides(t.to, t.bodyTo);
    if (owner < 0) return line.number;
    line = state.doc.lineAt(owner);
  }
}

const blank = (state: EditorState, n: number) => !state.doc.line(n).text.trim();

/** The first block with text that starts after line `after`. */
export function nextBlock(state: EditorState, after: number): NoteBlock | null {
  for (let n = after + 1; n <= state.doc.lines; n++) {
    if (blank(state, n) || shownLine(state, n) !== n) continue;
    const block = blockOf(state, n);
    if (block) return block;
  }
  return null;
}

/** The last block with text that starts before line `before`. */
export function previousBlock(state: EditorState, before: number): NoteBlock | null {
  for (let n = before - 1; n >= 1; n--) {
    if (blank(state, n)) continue;
    let at = shownLine(state, n);
    // From outside a callout, the callout; from inside it, its lines.
    const callout = calloutAround(state, at);
    if (callout && callout.last < before) at = callout.first;
    const block = blockOf(state, at);
    if (block && block.first < before) return block;
  }
  return null;
}

/** The first and last line a block selection covers; null when it no longer fits the note. */
export function selectedLines(
  state: EditorState,
  sel: BlockSelection,
): { first: number; last: number; single: boolean; down: boolean } | null {
  const at = (pos: number) => blockOf(state, state.doc.lineAt(pos).number);
  if (Math.max(sel.anchor, sel.head) > state.doc.length) return null;
  const a = at(sel.anchor);
  const h = at(sel.head);
  if (!a || !h) return null;
  return {
    first: Math.min(a.first, h.first),
    last: Math.max(a.last, h.last),
    single: a.first === h.first,
    down: h.first > a.first,
  };
}

/** The selected blocks in order, each with its children; blank lines only on their own. */
export function selectedBlocks(state: EditorState, sel: BlockSelection): NoteBlock[] {
  const lines = selectedLines(state, sel);
  if (!lines) return [];
  const out: NoteBlock[] = [];
  for (let n = lines.first; n <= lines.last; n++) {
    const block = blockOf(state, n);
    if (!block) continue;
    out.push(block);
    n = Math.max(n, block.last);
  }
  const text = out.filter((b) => b.kind !== "blank");
  return text.length ? text : out;
}

/** The editor's selection for a block selection: all of its text. */
export function rangeFor(state: EditorState, sel: BlockSelection): SelectionRange | null {
  const lines = selectedLines(state, sel);
  if (!lines) return null;
  const from = state.doc.line(lines.first).from;
  const to = state.doc.line(lines.last).to;
  return lines.down ? EditorSelection.range(from, to) : EditorSelection.range(to, from);
}
