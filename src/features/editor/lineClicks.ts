import {
  Annotation,
  EditorSelection,
  type EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
} from "@codemirror/state";
import { BlockType, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

// Clicking where there is nothing to click (T-349). A click on a line of text is
// CodeMirror's; these are the empty places around the text, where it did nothing or put
// the cursor somewhere else:
//
// - below the last line: a new line, ready to type on (whatever the last line is: a
//   heading, a list, an image). It goes away again if you leave it empty.
// - beside an image, table or other block: the line below that block.
// - in the margins beside the text: the line at that height.

interface NewLine {
  /** The text added, `from` to `to`; the cursor sits at `to`. */
  from: number;
  to: number;
}

const setNewLine = StateEffect.define<NewLine | null>();
/** Marks the click's line coming and going: not an edit to the note, so nothing to save. */
export const lineOnly = Annotation.define<boolean>();

/** The line a click added, until something is typed on it (then it's an ordinary line). */
export const newLine = StateField.define<NewLine | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setNewLine)) return e.value;
    return tr.docChanged ? null : value;
  },
});

/** The note's text, without the still-empty line a click added: that is never saved. */
export function noteText(state: EditorState): string {
  const text = state.doc.toString();
  const added = state.field(newLine, false);
  return added ? text.slice(0, added.from) + text.slice(added.to) : text;
}

/** A line that has its marker (`- `, `1. `, `# `, `> `, `- [ ] `) but no text yet. */
const EMPTY_LINE = /^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[^\]]\]\s*)?|#{1,6}\s+|(?:>\s?)+)?$/;
/** Lines that would take the next line in as theirs without a blank line between. */
const TAKES_NEXT = /^\s*(?:[-*+]\s|\d+[.)]\s|>|\|)|^\s*!\[.*[\])>]\s*$/;

/** What to add after `line` so typing there starts a line of its own. */
export const breakAfter = (line: string) => (TAKES_NEXT.test(line) ? "\n\n" : "\n");

function addLine(view: EditorView, at: number) {
  const insert = breakAfter(view.state.doc.lineAt(at).text);
  const to = at + insert.length;
  view.dispatch({
    changes: { from: at, insert },
    selection: { anchor: to },
    effects: setNewLine.of({ from: at, to }),
    // Nothing to undo or save: it's gone again unless something is typed.
    annotations: [
      lineOnly.of(true),
      Transaction.addToHistory.of(false),
      Transaction.userEvent.of("select.pointer"),
    ],
    scrollIntoView: true,
  });
}

/** The cursor on the empty space below the note's last line. */
export function typeBelow(view: EditorView) {
  const { doc, readOnly } = view.state;
  const last = doc.line(doc.lines);
  if (readOnly || EMPTY_LINE.test(last.text))
    view.dispatch({ selection: { anchor: last.to }, userEvent: "select.pointer" });
  else addLine(view, last.to);
  view.focus();
}

const isText = (type: unknown) =>
  type === BlockType.Text ||
  (Array.isArray(type) && type.some((part: { type: unknown }) => part.type === BlockType.Text));

/** The cursor on the line below the block (an image, a table…) that `pos` is in: the next
 *  line of text, or a new line when another block or nothing follows. */
export function typeAfterBlock(view: EditorView, pos: number) {
  const { doc, readOnly } = view.state;
  const end = view.lineBlockAt(pos).to;
  const next = doc.lineAt(end).number + 1;
  if (next <= doc.lines && isText(view.lineBlockAt(doc.line(next).from).type)) {
    const line = doc.line(next);
    view.dispatch({
      selection: { anchor: line.text.trim() ? line.from : line.to },
      userEvent: "select.pointer",
    });
  } else if (!readOnly) addLine(view, end);
  view.focus();
}

/** Block widgets with room beside or around them that isn't theirs to click. */
const BLOCKS =
  ".cm-image-embed, .cm-image-row, .cm-embed-block, .cm-query-block, .cm-lp-props, .cm-markdown-table, .cm-table-tools, .cm-mermaid";

const plainClick = (e: MouseEvent) =>
  e.button === 0 && e.detail < 2 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;

/** Is `y` (in the window) below the last line? */
function belowText(view: EditorView, y: number) {
  const last = view.lineBlockAt(view.state.doc.length);
  return y > view.documentTop + last.bottom * view.scaleY;
}

/** A press in the margin beside the text: the cursor on that row; dragging selects. */
function pressMargin(view: EditorView, e: MouseEvent) {
  const at = (ev: MouseEvent) => view.posAtCoords({ x: ev.clientX, y: ev.clientY }, false);
  const anchor = e.shiftKey ? view.state.selection.main.anchor : at(e);
  const select = (ev: MouseEvent) =>
    view.dispatch({
      selection: EditorSelection.range(anchor, at(ev)),
      userEvent: "select.pointer",
    });
  select(e);
  view.focus();
  const win = view.dom.ownerDocument.defaultView!;
  const move = (ev: MouseEvent) => {
    if (ev.buttons & 1) select(ev);
    else stop();
  };
  const stop = () => {
    win.removeEventListener("mousemove", move);
    win.removeEventListener("mouseup", stop);
  };
  win.addEventListener("mousemove", move);
  win.addEventListener("mouseup", stop);
}

const presses = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {
      // On the scroller: the margins are outside the text, and CodeMirror leaves presses on
      // widgets (which handle their own) out of its event handlers.
      view.scrollDOM.addEventListener("mousedown", this.press);
    }

    update(u: ViewUpdate) {
      const added = u.state.field(newLine);
      if (!added || u.transactions.some((tr) => tr.annotation(lineOnly))) return;
      const { main } = u.state.selection;
      if (main.empty && main.head === added.to) return;
      // Left empty: take the line out again, once this update is done.
      queueMicrotask(() => {
        const { view } = this;
        const still = view.state.field(newLine, false);
        const { main } = view.state.selection;
        if (!still || (main.empty && main.head === still.to)) return;
        view.dispatch({
          changes: { from: still.from, to: still.to },
          effects: setNewLine.of(null),
          annotations: [lineOnly.of(true), Transaction.addToHistory.of(false)],
        });
      });
    }

    destroy() {
      this.view.scrollDOM.removeEventListener("mousedown", this.press);
    }

    private press = (e: MouseEvent) => {
      const { view } = this;
      const target = e.target;
      if (e.defaultPrevented || e.button !== 0 || !(target instanceof HTMLElement)) return;
      if (target === view.scrollDOM) {
        // Not the scrollbar, nor beside the title above the text.
        if (e.offsetX >= view.scrollDOM.clientWidth) return;
        if (e.clientY < view.documentTop || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        if (belowText(view, e.clientY)) {
          if (plainClick(e)) typeBelow(view);
          return;
        }
        const block = view.elementAtHeight((e.clientY - view.documentTop) / view.scaleY);
        if (isText(block.type)) pressMargin(view, e);
        else if (plainClick(e)) typeAfterBlock(view, block.from);
      } else if (
        target.parentElement === view.contentDOM &&
        target.matches(BLOCKS) &&
        plainClick(e)
      ) {
        e.preventDefault();
        typeAfterBlock(view, view.posAtDOM(target));
      }
    };
  },
);

const pressBelow = Prec.highest(
  EditorView.domEventHandlers({
    mousedown(e, view) {
      if (e.target !== view.contentDOM || !plainClick(e) || !belowText(view, e.clientY))
        return false;
      e.preventDefault();
      typeBelow(view);
      return true;
    },
  }),
);
export const lineClicks = [newLine, presses, pressBelow];
