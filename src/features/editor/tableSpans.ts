import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState, Text } from "@codemirror/state";
import { parseTable } from "../../lib/markdownTables";

/** A Markdown table in the note: its first and last line numbers. */
export interface TableSpan {
  first: number;
  last: number;
}

const cache = new WeakMap<Text, readonly TableSpan[]>();

/**
 * Every Markdown table in the note, outside code, front matter and HTML blocks (the same
 * tables the editor shows as tables, tables.ts). Cached per document.
 */
export function tableSpans(state: EditorState): readonly TableSpan[] {
  const { doc } = state;
  const known = cache.get(doc);
  if (known) return known;
  const spans: TableSpan[] = [];
  if (doc.toString().includes("|")) {
    const tree = ensureSyntaxTree(state, doc.length, 100) ?? syntaxTree(state);
    for (let n = 1; n < doc.lines; n++) {
      const first = doc.line(n);
      if (!first.text.includes("|") || /^ {4}|^\t/.test(first.text)) continue;
      let excluded = false;
      for (let node = tree.resolveInner(first.from, 1); node; node = node.parent!) {
        if (/^(FencedCode|CodeBlock|Frontmatter|HTMLBlock)$/.test(node.name)) excluded = true;
      }
      if (excluded) continue;
      if (!parseTable([first.text, doc.line(n + 1).text])) continue;
      let last = n + 1;
      while (last < doc.lines) {
        const text = doc.line(last + 1).text;
        if (!text.trim() || !text.includes("|") || /^\s*(`{3,}|~{3,}|>)/.test(text)) break;
        last++;
      }
      spans.push({ first: n, last });
      n = last;
    }
  }
  cache.set(doc, spans);
  return spans;
}

/** The table line `line` is part of, if any. */
export function tableSpanAt(state: EditorState, line: number): TableSpan | null {
  return tableSpans(state).find((t) => line >= t.first && line <= t.last) ?? null;
}
