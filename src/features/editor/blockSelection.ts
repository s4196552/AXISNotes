import { foldedRanges, foldEffect } from "@codemirror/language";
import { searchPanelOpen } from "@codemirror/search";
import {
  type ChangeSet,
  type ChangeSpec,
  type EditorState,
  Prec,
  type StateEffect,
} from "@codemirror/state";
import { EditorView, keymap, layer, RectangleMarker } from "@codemirror/view";
import { type BlockSelection, blockSelectionField, setBlockSelection } from "./blockSelectionState";
import {
  blockOf,
  nextBlock,
  type NoteBlock,
  previousBlock,
  rangeFor,
  selectedBlocks,
  selectedLines,
} from "./noteBlocks";
import { indentListItem } from "./outliner";

// Selecting whole blocks, as in Notion (T-355). Escape selects the block the cursor is in;
// then ↑ ↓ go to another block, Shift+↑ ↓ take in more, Enter edits, Delete removes,
// Ctrl+D duplicates, Ctrl+Shift+↑ ↓ (or Alt+↑ ↓) move and Tab indents list items. Escape
// again, a click or typing goes back to the text; typing never replaces the blocks.

export const blockSelection = (state: EditorState): BlockSelection | null =>
  state.field(blockSelectionField, false) ?? null;

/** The blocks selected as blocks, in order; none while text is being edited. */
export function currentBlocks(state: EditorState): NoteBlock[] {
  const sel = blockSelection(state);
  return sel ? selectedBlocks(state, sel) : [];
}

function show(view: EditorView, sel: BlockSelection): boolean {
  const { state } = view;
  const range = rangeFor(state, sel);
  if (!range) return false;
  const count = selectedBlocks(state, sel).length;
  view.dispatch({
    selection: range,
    effects: [
      setBlockSelection.of(sel),
      EditorView.scrollIntoView(sel.head, { y: "nearest", yMargin: 24 }),
      EditorView.announce.of(count === 1 ? "Block selected" : `${count} blocks selected`),
    ],
    userEvent: "select",
  });
  return true;
}

/** Select the block line `n` is in. */
export function selectBlockAt(view: EditorView, n: number, caret: number | null = null): boolean {
  const block = blockOf(view.state, n);
  if (!block) return false;
  const { from } = view.state.doc.line(block.first);
  return show(view, { anchor: from, head: from, caret });
}

/** Select every block of lines `first` to `last`. */
export function selectBlockLines(view: EditorView, first: number, last: number): boolean {
  const { state } = view;
  const a = blockOf(state, first);
  const h = blockOf(state, last);
  if (!a || !h) return false;
  return show(view, {
    anchor: state.doc.line(a.first).from,
    head: state.doc.line(h.first).from,
    caret: null,
  });
}

/** Escape in the text: the block the cursor is in, or the blocks the selection touches. */
function selectBlocks(view: EditorView): boolean {
  const { state } = view;
  // Escape first closes the find bar and drops extra cursors.
  if (state.selection.ranges.length > 1 || searchPanelOpen(state)) return false;
  const r = state.selection.main;
  const { doc } = state;
  const first = doc.lineAt(r.from).number;
  if (r.empty) return selectBlockAt(view, first, r.head);
  let last = doc.lineAt(r.to).number;
  if (last > first && doc.line(last).from === r.to) last--;
  return selectBlockLines(view, first, last);
}

/** Back to the text: the cursor where it was, or at the end of the block's own text. */
function editText(view: EditorView): boolean {
  const sel = blockSelection(view.state);
  if (!sel) return false;
  const { doc } = view.state;
  let at = sel.caret;
  if (at === null) {
    const block = blockOf(view.state, doc.lineAt(sel.head).number);
    // In code, the end of its first line rather than the fence.
    const line = block
      ? block.kind === "code" && block.last > block.first + 1
        ? block.first + 1
        : block.kind === "heading"
          ? block.ownLast
          : block.first
      : doc.lineAt(sel.head).number;
    at = doc.line(line).to;
  }
  view.dispatch({
    selection: { anchor: at },
    effects: setBlockSelection.of(null),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}

function step(dir: 1 | -1, extend: boolean) {
  return (view: EditorView): boolean => {
    const { state } = view;
    const sel = blockSelection(state);
    const lines = sel && selectedLines(state, sel);
    if (!sel || !lines) return false;
    const { doc } = state;
    const head = blockOf(state, doc.lineAt(sel.head).number)!;
    let to: NoteBlock | null;
    if (dir === -1) to = previousBlock(state, head.first);
    else if (extend)
      // Growing takes the next block after all of this one; shrinking gives one back.
      to = nextBlock(state, sel.head < sel.anchor ? head.first : lines.last);
    else {
      // Into a list item's children, unless they are folded away.
      const own = head.kind === "list" ? head.first : head.last;
      to = nextBlock(state, own);
    }
    if (to) {
      const at = doc.line(to.first).from;
      show(view, { anchor: extend ? sel.anchor : at, head: at, caret: null });
    }
    // At either end the selection stays as it is.
    return true;
  };
}

/** Change the note and keep blocks selected: those at lines `first` and `last` after it. */
function change(
  view: EditorView,
  spec: { changes: ChangeSpec; effects?: StateEffect<unknown>[] },
  first: number,
  last: number,
  userEvent: string,
) {
  const after = view.state.update(spec).state;
  const sel: BlockSelection = {
    anchor: after.doc.line(first).from,
    head: after.doc.line(last).from,
    caret: null,
  };
  view.dispatch({
    ...spec,
    selection: rangeFor(after, sel) ?? { anchor: sel.anchor },
    effects: [...(spec.effects ?? []), setBlockSelection.of(sel)],
    scrollIntoView: true,
    userEvent,
  });
}

const blankLine = (state: EditorState, n: number) =>
  n < 1 || n > state.doc.lines || !state.doc.line(n).text.trim();

/** Delete the selected blocks. The cursor goes to the end of the block before them. */
export function deleteBlocks(view: EditorView, userEvent = "delete.block"): boolean {
  const { state } = view;
  const sel = blockSelection(state);
  const lines = sel && selectedLines(state, sel);
  if (!lines) return false;
  if (state.readOnly) return true;
  const { doc } = state;
  const { first } = lines;
  let { last } = lines;
  const before = previousBlock(state, first);
  // Between two blank lines, one of them goes too, so the gap doesn't grow.
  if (first > 1 && last < doc.lines && blankLine(state, first - 1) && blankLine(state, last + 1))
    last++;
  const from = last === doc.lines && first > 1 ? doc.line(first - 1).to : doc.line(first).from;
  const to = last === doc.lines ? doc.length : doc.line(last + 1).from;
  view.dispatch({
    changes: { from, to },
    selection: { anchor: before ? doc.line(before.last).to : from },
    scrollIntoView: true,
    userEvent,
  });
  return true;
}

/** A block id at a line's end (`^id`): a copy of the block can't have the same one. */
const BLOCK_ID = /[ \t]+\^[A-Za-z0-9-]+[ \t]*$/;

/** The text of blocks, as a copy: without the ids that links point at. */
export function copyText(state: EditorState, blocks: readonly NoteBlock[]): string {
  const { doc } = state;
  const out: string[] = [];
  const first = blocks[0]!.first;
  const last = blocks[blocks.length - 1]!.last;
  for (let n = first; n <= last; n++) {
    const text = doc.line(n).text;
    out.push(blockOf(state, n)?.kind === "code" ? text : text.replace(BLOCK_ID, ""));
  }
  return out.join("\n");
}

/** Blocks that would run into one written on the next line. */
const NEEDS_GAP = new Set<NoteBlock["kind"]>(["table", "callout", "quote"]);

/** Put a copy of the selected blocks below them, and select the copy. */
export function duplicateBlocks(view: EditorView): boolean {
  const { state } = view;
  const blocks = currentBlocks(state);
  if (!blocks.length) return false;
  if (state.readOnly) return true;
  const { doc } = state;
  const { first } = blocks[0]!;
  const { last } = blocks[blocks.length - 1]!;
  // Paragraphs set apart by blank lines stay so; lists and lines close together don't.
  const apart =
    blocks.some((b) => b.kind !== "list") &&
    ((first > 1 && blankLine(state, first - 1)) ||
      (last < doc.lines && blankLine(state, last + 1)));
  const gap =
    apart || NEEDS_GAP.has(blocks[0]!.kind) || NEEDS_GAP.has(blocks[blocks.length - 1]!.kind)
      ? "\n\n"
      : "\n";
  const shift = last - first + gap.length;
  change(
    view,
    { changes: { from: doc.line(last).to, insert: gap + copyText(state, blocks) } },
    first + shift,
    blocks[blocks.length - 1]!.first + shift,
    "input.duplicate",
  );
  return true;
}

const indentOf = (state: EditorState, n: number) => /^[ \t]*/.exec(state.doc.line(n).text)![0];

/** The whole block beside lines first..last that they can trade places with, if any. */
function neighbour(state: EditorState, first: number, last: number, dir: 1 | -1): NoteBlock | null {
  let other = dir === 1 ? nextBlock(state, last) : previousBlock(state, first);
  if (!other) return null;
  // Above a list item: the item before it with all its children, not just the last child.
  if (dir === -1)
    for (let n = other.first - 1; n >= 1 && other.kind === "list"; n--) {
      const parent = blockOf(state, n);
      if (!parent || parent.kind === "text" || parent.kind === "heading") break;
      if (parent.kind === "list" && parent.last >= other.last && parent.last < first)
        other = parent;
    }
  // Not out of the list item or callout they are in.
  if (other.first <= first && other.last >= last) return null;
  if (indentOf(state, other.first).length < indentOf(state, first).length) return null;
  const callout = blockOf(state, first)?.kind === "text" && /^>/.test(state.doc.line(first).text);
  if (callout && !/^>/.test(state.doc.line(other.first).text)) return null;
  if (callout && other.kind === "callout") return null;
  return other;
}

/** Move the selected blocks past the block above or below them. */
export function moveBlocks(dir: 1 | -1) {
  return (view: EditorView): boolean => {
    const { state } = view;
    const blocks = currentBlocks(state);
    if (!blocks.length) return false;
    const { doc } = state;
    const { first } = blocks[0]!;
    const tail = blocks[blocks.length - 1]!;
    const other = state.readOnly ? null : neighbour(state, first, tail.last, dir);
    if (!other) return true;
    const from = doc.line(first).from;
    const to = doc.line(tail.last).to;
    const oFrom = doc.line(other.first).from;
    const oTo = doc.line(other.last).to;
    const text = state.sliceDoc(oFrom, oTo);
    let between = dir === 1 ? state.sliceDoc(to, oFrom) : state.sliceDoc(oTo, from);
    if (between === "\n" && [blocks[0]!, tail, other].some((b) => NEEDS_GAP.has(b.kind)))
      between = "\n\n";
    // The other block moves rather than the selected ones, so what is folded in them stays
    // folded; the other's own folds are made again.
    const changes: ChangeSet = state.changes(
      dir === 1
        ? [
            { from, insert: text + between },
            { from: to, to: oTo },
          ]
        : [
            { from: oFrom, to: from },
            { from: to, insert: between + text },
          ],
    );
    const landed = dir === 1 ? from : changes.mapPos(to, -1) + between.length;
    const effects: StateEffect<unknown>[] = [];
    foldedRanges(state).between(oFrom, oTo, (a, b) => {
      if (a >= oFrom && b <= oTo)
        effects.push(foldEffect.of({ from: landed + a - oFrom, to: landed + b - oFrom }));
    });
    const newDoc = changes.apply(doc);
    const newFirst =
      dir === 1
        ? newDoc.lineAt(from + text.length + between.length).number
        : newDoc.lineAt(oFrom).number;
    change(view, { changes, effects }, newFirst, newFirst + tail.first - first, "move.line");
    return true;
  };
}

/** Tab and Shift+Tab: indent the selected list items, with their children. */
function indentBlocks(dir: 1 | -1) {
  return (view: EditorView): boolean => {
    const blocks = currentBlocks(view.state);
    if (!blocks.length) return false;
    let state = view.state;
    let changes: ChangeSet | null = null;
    if (!state.readOnly)
      for (const block of blocks) {
        if (block.kind !== "list") continue;
        const at = state.update({ selection: { anchor: state.doc.line(block.first).from } }).state;
        const spec = indentListItem(at, dir);
        if (!spec) continue;
        const tr = at.update(spec);
        changes = changes ? changes.compose(tr.changes) : tr.changes;
        state = tr.state;
      }
    if (changes)
      change(
        view,
        { changes },
        blocks[0]!.first,
        blocks[blocks.length - 1]!.first,
        dir === 1 ? "input.indent" : "delete.dedent",
      );
    return true;
  };
}

const BLEED = 4;

/** The padding over a line's text, less the same bleed as at its sides. */
function spaceAbove(view: EditorView, pos: number): number {
  const { node } = view.domAtPos(pos);
  const el = (node instanceof Element ? node : node.parentElement)?.closest(".cm-line");
  return el ? Math.max(0, (parseFloat(getComputedStyle(el).paddingTop) || 0) - BLEED) : 0;
}

/** Selected blocks are boxes over the page, so tables and images get them like text does. */
const boxes = layer({
  above: true,
  class: "cm-blockSelectionLayer",
  update: (u) =>
    u.docChanged ||
    u.geometryChanged ||
    u.viewportChanged ||
    u.startState.field(blockSelectionField) !== u.state.field(blockSelectionField),
  markers(view) {
    const { state } = view;
    // Only what is near the screen, as the editor draws the text itself.
    const { from: top, to: end } = view.viewport;
    const blocks = currentBlocks(state).filter(
      (b) => state.doc.line(b.first).from <= end && state.doc.line(b.last).to >= top,
    );
    if (!blocks.length) return [];
    const scroller = view.scrollDOM.getBoundingClientRect();
    const content = view.contentDOM.getBoundingClientRect();
    const style = getComputedStyle(view.contentDOM);
    // A little wider than the text, so its first letters don't touch the edge.
    const left = content.left + ((parseFloat(style.paddingLeft) || 0) - BLEED) * view.scaleX;
    const right = content.right - ((parseFloat(style.paddingRight) || 0) - BLEED) * view.scaleX;
    const baseLeft = scroller.left - view.scrollDOM.scrollLeft * view.scaleX;
    const baseTop = scroller.top - view.scrollDOM.scrollTop * view.scaleY;
    return blocks.map((b) => {
      const { from } = state.doc.line(b.first);
      let { top } = view.lineBlockAt(from);
      // The space above a heading isn't part of it.
      if (b.kind === "heading") top += spaceAbove(view, from);
      const { bottom } = view.lineBlockAt(state.doc.line(b.last).to);
      return new RectangleMarker(
        "cm-blockSelected",
        left - baseLeft,
        // A hair apart, so blocks on lines next to each other show as separate boxes.
        view.documentTop + (top + 1) * view.scaleY - baseTop,
        Math.max(0, right - left),
        Math.max(0, bottom - top - 2) * view.scaleY,
      );
    });
  },
});

/** Keys that type a character, or start composing one. */
const types = (e: KeyboardEvent) =>
  (e.key.length === 1 || e.key === "Process" || e.key === "Dead") &&
  ((!e.ctrlKey && !e.metaKey && !e.altKey) || e.getModifierState("AltGraph"));

/** For `Editor.tsx`, before the usual keys so Escape reaches the text's own uses first. */
export const blockSelectionKeys = [
  blockSelectionField,
  boxes,
  EditorView.editorAttributes.compute([blockSelectionField], (state) =>
    state.field(blockSelectionField) ? { class: "cm-blocks-selected" } : ({} as { class: string }),
  ),
  Prec.highest([
    EditorView.domEventHandlers({
      // Typing goes on in the text, at the cursor, instead of replacing whole blocks.
      keydown(e, view) {
        if (blockSelection(view.state) && types(e)) editText(view);
        return false;
      },
      cut(e, view) {
        const blocks = currentBlocks(view.state);
        if (!blocks.length || !e.clipboardData || view.state.readOnly) return false;
        const { from, to } = view.state.selection.main;
        e.clipboardData.setData("text/plain", view.state.sliceDoc(from, to));
        e.preventDefault();
        return deleteBlocks(view, "delete.cut");
      },
    }),
    keymap.of([
      { key: "Escape", run: editText },
      { key: "Enter", run: editText },
      { key: "ArrowUp", run: step(-1, false), shift: step(-1, true) },
      { key: "ArrowDown", run: step(1, false), shift: step(1, true) },
      { key: "Backspace", run: (view) => deleteBlocks(view) },
      { key: "Delete", run: (view) => deleteBlocks(view) },
      { key: "Mod-d", run: duplicateBlocks },
      { key: "Mod-Shift-ArrowUp", run: moveBlocks(-1) },
      { key: "Mod-Shift-ArrowDown", run: moveBlocks(1) },
      { key: "Alt-ArrowUp", run: moveBlocks(-1) },
      { key: "Alt-ArrowDown", run: moveBlocks(1) },
      { key: "Tab", run: indentBlocks(1), shift: indentBlocks(-1) },
    ]),
  ]),
  keymap.of([{ key: "Escape", run: selectBlocks }]),
];
