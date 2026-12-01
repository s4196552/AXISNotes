import type { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

// T-301: the text cursor in code. Inside a fenced code block the editor gets the
// `cm-caret-in-code` class, so editor.css can draw the cursor thicker there: a thin cursor
// is hard to see on the code background and sits right on the indent guides.

/** Is `pos` inside a fenced code block (its fences included)? */
export function inCodeBlock(state: EditorState, pos: number): boolean {
  // Parsed up to the cursor (briefly), so a busy moment doesn't miss the block.
  const tree = ensureSyntaxTree(state, pos, 50) ?? syntaxTree(state);
  for (let node = tree.resolveInner(pos, -1); node.parent; node = node.parent)
    if (node.name === "FencedCode") return true;
  // The end of a closed block is past its node; the line before it is still in it.
  for (let node = tree.resolveInner(pos, 1); node.parent; node = node.parent)
    if (node.name === "FencedCode") return true;
  return false;
}

const IN_CODE = { class: "cm-caret-in-code" };

/**
 * The class goes through `EditorView.editorAttributes` (T-305): CodeMirror rewrites the
 * editor's whole class attribute when focus changes, which dropped a class set by hand.
 */
export const codeCaret = ViewPlugin.fromClass(
  class {
    inCode: boolean;
    constructor(view: EditorView) {
      this.inCode = inCodeBlock(view.state, view.state.selection.main.head);
    }
    update(u: ViewUpdate) {
      if (u.selectionSet || u.docChanged || u.viewportChanged)
        this.inCode = inCodeBlock(u.state, u.state.selection.main.head);
    }
  },
  {
    provide: (plugin) =>
      EditorView.editorAttributes.of((view) => (view.plugin(plugin)?.inCode ? IN_CODE : null)),
  },
);
