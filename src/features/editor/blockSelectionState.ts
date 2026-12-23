import {
  type EditorState,
  Facet,
  type SelectionRange,
  StateEffect,
  StateField,
} from "@codemirror/state";

// Which blocks are selected as whole blocks (T-355): Escape, a click on a block's handle.
// The editor's own selection covers the same text, so copying, asking AI and the like work
// on it as on any selection. It ends as soon as the selection or the text changes.

export interface BlockSelection {
  /** Where the block the selection started at begins, and the one it goes to. */
  anchor: number;
  head: number;
  /** Where the text cursor was, to go back to while no other block has been picked. */
  caret: number | null;
}

export const setBlockSelection = StateEffect.define<BlockSelection | null>();

export const blockSelectionField = StateField.define<BlockSelection | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setBlockSelection)) return e.value;
    return tr.docChanged || tr.selection ? null : value;
  },
});

/** Text that is only shown, never edited where it is (a freeform's cells, T-356). */
export const showOnly = Facet.define<boolean, boolean>({ combine: (v) => v.includes(true) });

const NONE: readonly SelectionRange[] = [];

/** Where text is being edited, which shows its Markdown: nowhere while whole blocks are
 *  selected (or in text that is only shown), so picking a block changes nothing in how it looks. */
export const textSelections = (state: EditorState): readonly SelectionRange[] =>
  state.facet(showOnly) || state.field(blockSelectionField, false) ? NONE : state.selection.ranges;
