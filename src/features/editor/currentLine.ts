import { type EditorState, type Range } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

// Where the caret is (T-299): the line it is on gets a soft highlight, stronger inside a
// fenced code block, whose header also shows the caret's place in the code ("Ln 3, Col 5";
// livePreview.ts). Only an empty selection in a focused editor is marked. Settings →
// Appearance → Cursor turns the highlight off (the `data-current-line="off"` rule in
// editor.css).

/** The caret's place in a code block: its line in the code (1 = first code line) and column. */
export interface CodePlace {
  line: number;
  col: number;
}

/**
 * The caret's place inside a fenced code block's code, or null when `pos` isn't on a
 * code line (outside a block, or on a fence).
 */
export function codePlace(state: EditorState, pos: number): CodePlace | null {
  for (let node = syntaxTree(state).resolveInner(pos, -1); node.parent; node = node.parent) {
    if (node.name !== "FencedCode") continue;
    const doc = state.doc;
    const first = doc.lineAt(node.from).number;
    const last = doc.lineAt(node.to).number;
    const here = doc.lineAt(pos);
    const closed = node.getChildren("CodeMark").length > 1;
    if (here.number === first || (here.number === last && closed)) return null;
    return { line: here.number - first, col: columnOf(here.text, pos - here.from) };
  }
  return null;
}

/** The column at `offset` in a line, counting a tab to the next multiple of 4 (1-based). */
function columnOf(text: string, offset: number): number {
  let col = 0;
  for (let i = 0; i < offset && i < text.length; i++)
    col = text[i] === "\t" ? col + 4 - (col % 4) : col + 1;
  return col + 1;
}

const current = Decoration.line({ class: "cm-current-line" });
const currentCode = Decoration.line({ class: "cm-current-line cm-current-code-line" });

/** The decorations for the caret's lines (none without focus or with a selection). */
export function currentLineDecorations(state: EditorState, focused: boolean): DecorationSet {
  if (!focused) return Decoration.none;
  const out: Range<Decoration>[] = [];
  const seen = new Set<number>();
  for (const r of state.selection.ranges) {
    if (!r.empty) continue;
    const line = state.doc.lineAt(r.head);
    if (seen.has(line.number)) continue;
    seen.add(line.number);
    out.push((codePlace(state, r.head) ? currentCode : current).range(line.from));
  }
  return Decoration.set(out, true);
}

export const currentLine = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = currentLineDecorations(view.state, view.hasFocus);
    }
    update(u: ViewUpdate) {
      // The parser works in the background on long notes, so a code block can be found
      // after the caret got there.
      const parsed = syntaxTree(u.startState) !== syntaxTree(u.state);
      if (u.docChanged || u.selectionSet || u.focusChanged || u.viewportChanged || parsed)
        this.decorations = currentLineDecorations(u.state, u.view.hasFocus);
    }
  },
  { decorations: (p) => p.decorations },
);
