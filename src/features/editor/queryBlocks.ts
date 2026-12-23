import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { backend, HL_END, HL_START, type SearchHit } from "../../ipc";
import { useAppStore } from "../../app/store";
import { textSelections } from "./blockSelectionState";

// Obsidian's search embeds: a ```query block shows the live results of its search, as
// Obsidian's Search core plugin does. Move the caret into the block to edit the query.

const LIMIT = 50;

/** The query in a ```query block's body (lines joined; blank lines dropped). */
export function queryText(body: string): string {
  return body
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ");
}

/** A snippet with its matches wrapped in <mark>, built from text nodes only. */
export function snippetNodes(snippet: string): Node[] {
  const out: Node[] = [];
  const parts = snippet.split(HL_START);
  out.push(document.createTextNode(parts[0]!));
  for (const part of parts.slice(1)) {
    const [hit = "", rest = ""] = part.split(HL_END);
    const mark = document.createElement("mark");
    mark.textContent = hit;
    out.push(mark, document.createTextNode(rest));
  }
  return out;
}

class QueryWidget extends WidgetType {
  constructor(readonly query: string) {
    super();
  }
  eq(other: QueryWidget) {
    return other.query === this.query;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-query-block";
    const head = document.createElement("div");
    head.className = "cm-query-head";
    const list = document.createElement("div");
    const box = document.createElement("div");
    box.className = "cm-query-box";
    box.append(head, list);
    wrap.append(box);
    let live = true;
    cleanups.set(wrap, () => (live = false));
    const show = (hits: SearchHit[]) => {
      if (!live) return;
      head.textContent =
        hits.length === 0
          ? `No results for “${this.query}”`
          : `${hits.length}${hits.length === LIMIT ? "+" : ""} result${hits.length === 1 ? "" : "s"} for “${this.query}”`;
      list.replaceChildren(
        ...hits.map((hit) => {
          const row = document.createElement("a");
          row.className = "cm-query-hit";
          row.title = hit.path;
          const title = document.createElement("span");
          title.className = "cm-query-hit-title";
          title.textContent = hit.title || hit.path;
          row.append(title);
          if (hit.snippet) {
            const snip = document.createElement("span");
            snip.className = "cm-query-hit-snippet";
            snip.append(...snippetNodes(hit.snippet));
            row.append(snip);
          }
          row.addEventListener("mousedown", (e) => {
            if (e.button !== 0 && e.button !== 1) return;
            e.preventDefault();
            useAppStore
              .getState()
              .openFile(hit.path, undefined, { newTab: e.button === 1 || e.ctrlKey || e.metaKey });
          });
          return row;
        }),
      );
      view.requestMeasure();
    };
    head.textContent = `Searching for “${this.query}”…`;
    backend.search(this.query, LIMIT).then(show, (e: unknown) => {
      if (!live) return;
      head.textContent = `Search failed: ${e instanceof Error ? e.message : String(e)}`;
    });
    // A double-click shows the query to edit.
    wrap.addEventListener("dblclick", () => {
      const line = view.state.doc.lineAt(view.posAtDOM(wrap));
      view.dispatch({ selection: { anchor: Math.min(line.to + 1, view.state.doc.length) } });
      view.focus();
    });
    return wrap;
  }
  get estimatedHeight() {
    return 120;
  }
  destroy(dom: HTMLElement) {
    cleanups.get(dom)?.();
  }
}

const cleanups = new WeakMap<HTMLElement, () => void>();

function build(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name !== "FencedCode") return;
      const info = node.node.getChild("CodeInfo");
      if (!info || state.sliceDoc(info.from, info.to).trim().toLowerCase() !== "query")
        return false;
      const first = state.doc.lineAt(node.from);
      const last = state.doc.lineAt(node.to);
      if (textSelections(state).some((sel) => sel.from <= last.to && sel.to >= first.from))
        return false; // being edited
      const closed = last.number > first.number && /^\s*(```|~~~)/.test(last.text);
      const codeEnd = closed ? last.from - 1 : last.to;
      const query = queryText(first.to < codeEnd ? state.sliceDoc(first.to + 1, codeEnd) : "");
      if (!query) return false;
      out.push(
        Decoration.replace({ widget: new QueryWidget(query), block: true }).range(
          first.from,
          last.to,
        ),
      );
      return false;
    },
  });
  return Decoration.set(out, true);
}

/** Render ```query blocks as live search results (except the one being edited). */
export const queryBlocks = StateField.define<DecorationSet>({
  create: build,
  update: (value, tr) =>
    tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState)
      ? build(tr.state)
      : value,
  provide: (f) => EditorView.decorations.from(f),
});
