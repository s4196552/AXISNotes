import { type EditorState, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { listHeadings } from "../../lib/headings";
import { docPageStyle } from "./paperLayout";

// The Wiki layout (frontmatter `axis-style: wiki`; editor.css styles the headings like an
// encyclopedia page). A "Contents" box lists the page's sections, numbered 1, 1.1, …,
// just above the first one, after the lead text. A first `# Title` heading is the page's
// title, not a section. Clicking an entry moves the cursor to that heading.

export interface ContentsEntry {
  /** "1", "2.1", … */
  number: string;
  text: string;
  /** Depth in the box: 0 for the top sections. */
  depth: number;
  /** 1-based line of the heading. */
  line: number;
}

/** Fewer sections than this and the box would only repeat what's on screen. */
const MIN_ENTRIES = 2;

/** Heading text as it reads: no link brackets, emphasis marks or inline code ticks. */
function plain(text: string): string {
  return text
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`=~]/g, "")
    .trim();
}

/** The Contents entries for a note's text (empty when there are too few sections). */
export function wikiContents(text: string): ContentsEntry[] {
  let headings = listHeadings(text);
  // A leading H1 is the page title.
  if (headings[0]?.level === 1) headings = headings.slice(1);
  if (headings.length < MIN_ENTRIES) return [];
  // Depth is nesting, not the heading level: a heading sits under the nearest one before
  // it with a smaller level, so a skipped level (## then ####) is still one step down.
  const open: number[] = [];
  const counters: number[] = [];
  return headings.map((h) => {
    while (open.length && open[open.length - 1]! >= h.level) open.pop();
    const depth = open.length;
    open.push(h.level);
    counters.length = depth + 1;
    counters[depth] = (counters[depth] ?? 0) + 1;
    return { number: counters.join("."), text: plain(h.text), depth, line: h.line };
  });
}

class ContentsWidget extends WidgetType {
  constructor(readonly entries: ContentsEntry[]) {
    super();
  }

  eq(other: ContentsWidget) {
    return (
      other.entries.length === this.entries.length &&
      other.entries.every((e, i) => {
        const o = this.entries[i]!;
        return e.number === o.number && e.text === o.text && e.line === o.line;
      })
    );
  }

  toDOM(view: EditorView) {
    const box = document.createElement("nav");
    box.className = "cm-wiki-contents";
    box.setAttribute("aria-label", "Contents");
    const title = document.createElement("div");
    title.className = "cm-wiki-contents-title";
    title.textContent = "Contents";
    box.append(title);
    const list = document.createElement("ol");
    for (const entry of this.entries) {
      const item = document.createElement("li");
      item.style.setProperty("--depth", String(entry.depth));
      const link = document.createElement("button");
      link.type = "button";
      link.className = "cm-wiki-contents-entry";
      const num = document.createElement("span");
      num.className = "cm-wiki-contents-number";
      num.textContent = entry.number;
      link.append(num, document.createTextNode(entry.text));
      link.addEventListener("mousedown", (e) => e.preventDefault());
      link.addEventListener("click", () => goToLine(view, entry.line));
      item.append(link);
      list.append(item);
    }
    box.append(list);
    const wrap = document.createElement("div");
    wrap.className = "cm-wiki-contents-wrap";
    wrap.append(box);
    return wrap;
  }

  ignoreEvent() {
    // The box handles its own clicks; the editor shouldn't move the cursor into it.
    return true;
  }
}

function goToLine(view: EditorView, line: number) {
  if (line > view.state.doc.lines) return;
  const pos = view.state.doc.line(line).to;
  view.dispatch({
    selection: { anchor: pos },
    effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 24 }),
  });
  view.focus();
}

function build(state: EditorState): DecorationSet {
  if (docPageStyle(state) !== "wiki") return Decoration.none;
  const entries = wikiContents(state.doc.toString());
  if (entries.length === 0) return Decoration.none;
  const at = state.doc.line(entries[0]!.line).from;
  return Decoration.set(
    Decoration.widget({ widget: new ContentsWidget(entries), block: true, side: -1 }).range(at),
  );
}

export const wikiLayout = StateField.define<DecorationSet>({
  create: build,
  update: (value, tr) => (tr.docChanged ? build(tr.state) : value),
  provide: (f) => EditorView.decorations.from(f),
});
