import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

// T-305: the selection while the editor isn't focused. T-302 shows selected text with the
// browser's own selection (on the text only) and turns CodeMirror's selection layer off,
// but the browser's selection leaves the editor when focus moves elsewhere, such as the AI
// chat that is about to use it. So while the editor is unfocused, the selected text is
// marked instead, on the text only as well.

const mark = Decoration.mark({ class: "cm-blurredSelection" });

function build(view: EditorView): DecorationSet {
  if (view.hasFocus) return Decoration.none;
  const ranges = view.state.selection.ranges.filter((r) => !r.empty);
  return ranges.length
    ? Decoration.set(
        ranges.map((r) => mark.range(r.from, r.to)),
        true,
      )
    : Decoration.none;
}

export const blurredSelection = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.focusChanged || u.selectionSet || u.docChanged) this.decorations = build(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);
