import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";

// A faint note of what an empty line is (T-349), so it's plain where you'll type: "Heading 2",
// "Numbered list", "To-do" on a line with only its marker, and how to open the command menu on
// a blank one. It shows on the cursor's line; an empty heading shows it always, as with its #s
// hidden it would look like a blank line. Settings → Appearance → Cursor turns it off
// (`data-line-hint="off"`, editor.css).

/** The hint for a line's text, or null when it has text of its own. */
export function hintFor(text: string, blank: string): string | null {
  if (!text.trim()) return blank;
  const heading = /^ {0,3}(#{1,6})[ \t]+$/.exec(text);
  if (heading) return `Heading ${heading[1]!.length}`;
  if (/^\s*(?:[-*+]|\d+[.)])[ \t]+\[[^\]]\][ \t]*$/.test(text)) return "To-do";
  if (/^\s*[-*+][ \t]+$/.test(text)) return "List";
  if (/^\s*\d+[.)][ \t]+$/.test(text)) return "Numbered list";
  if (/^\s*(?:>[ \t]*)+$/.test(text)) return "Quote";
  return null;
}

class Hint extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: Hint) {
    return other.text === this.text;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-line-hint";
    // Drawn by CSS from here, so it is never part of the note's text (copying, tests).
    el.dataset.hint = this.text;
    el.setAttribute("aria-hidden", "true");
    return el;
  }
  /** The cursor goes before the hint, at the height of a line of text. */
  coordsAt(dom: HTMLElement) {
    const r = dom.getBoundingClientRect();
    if (!r.height) return null;
    return { left: r.left, right: r.left, top: r.top, bottom: r.bottom };
  }
  ignoreEvent() {
    return false;
  }
}

/** Places whose empty lines are left alone: code, maths, YAML, HTML and comments. */
const NOT_TEXT = /Code|Math|Frontmatter|HTML|Comment|Table/;

function inText(state: EditorState, pos: number) {
  for (let node = syntaxTree(state).resolveInner(pos, -1); ; node = node.parent!) {
    if (NOT_TEXT.test(node.name)) return false;
    if (!node.parent) return true;
  }
}

/** Whether `pos` is inside `---` frontmatter or a `$$` block, which the parser may not mark. */
function inFencedText(state: EditorState, line: number) {
  const { doc } = state;
  if (/^---\s*$/.test(doc.line(1).text)) {
    for (let n = 2; n <= doc.lines; n++) {
      if (!/^(---|\.\.\.)\s*$/.test(doc.line(n).text)) continue;
      if (line <= n) return true;
      break;
    }
  }
  let maths = false;
  for (let n = Math.max(1, line - 200); n < line; n++) {
    const text = doc.line(n).text;
    if (((text.match(/\$\$/g)?.length ?? 0) & 1) === 1) maths = !maths;
  }
  return maths;
}

export function hintDecorations(view: EditorView, blank: string): DecorationSet {
  const { state } = view;
  if (state.readOnly) return Decoration.none;
  const out: Range<Decoration>[] = [];
  const add = (at: number, text: string) =>
    out.push(Decoration.widget({ widget: new Hint(text), side: 1 }).range(at));
  const { main, ranges } = state.selection;
  const here =
    view.hasFocus && main.empty && ranges.length === 1 ? state.doc.lineAt(main.head) : null;
  if (here && main.head === here.to) {
    const text = hintFor(here.text, blank);
    if (text && inText(state, here.to) && !inFencedText(state, here.number)) add(here.to, text);
  }
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = state.doc.lineAt(pos);
      pos = line.to + 1;
      if (line.from === here?.from) continue;
      const heading = /^ {0,3}(#{1,6})[ \t]+$/.test(line.text) && hintFor(line.text, "");
      if (heading && inText(state, line.to)) add(line.to, heading);
    }
  }
  return Decoration.set(out, true);
}

/** `blank` says what a blank line offers, read each time (its shortcut can be remapped). */
export function lineHint(blank: () => string): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = hintDecorations(view, blank());
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.selectionSet ||
          u.focusChanged ||
          u.viewportChanged ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        )
          this.decorations = hintDecorations(u.view, blank());
      }
    },
    { decorations: (p) => p.decorations },
  );
}
