import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { codeCaret, inCodeBlock } from "./codeCaret";

// T-301: the editor knows when the cursor is in a code block, for a thicker cursor there.

const DOC = "Intro\n\n```js\nfunction f() {\n  return 1;\n}\n```\n\nAfter";
const lang = markdown({ base: markdownLanguage });

function stateAt(line: number, col = 0) {
  const s = EditorState.create({ doc: DOC, extensions: [lang] });
  return s.update({ selection: EditorSelection.cursor(s.doc.line(line).from + col) }).state;
}

describe("the cursor in a code block", () => {
  it("is in the block on its code lines and fences", () => {
    for (const [line, col] of [
      [3, 0],
      [3, 5],
      [4, 0],
      [5, 2],
      [5, 11],
      [6, 1],
      [7, 3],
    ] as const) {
      const s = stateAt(line, col);
      expect(inCodeBlock(s, s.selection.main.head), `line ${line} col ${col}`).toBe(true);
    }
  });

  it("is not in it on the lines around the block", () => {
    for (const line of [1, 2, 8, 9]) {
      const s = stateAt(line);
      expect(inCodeBlock(s, s.selection.main.head), `line ${line}`).toBe(false);
    }
  });

  it("marks the editor while the cursor is in a block, and unmarks it when it leaves", () => {
    const view = new EditorView({
      state: EditorState.create({ doc: DOC, extensions: [lang, codeCaret] }),
    });
    expect(view.dom.classList.contains("cm-caret-in-code")).toBe(false);
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(5).from + 2) });
    expect(view.dom.classList.contains("cm-caret-in-code")).toBe(true);
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length) });
    expect(view.dom.classList.contains("cm-caret-in-code")).toBe(false);
    view.destroy();
  });

  it("keeps the mark when the editor gains or loses focus (T-305)", () => {
    const parent = document.body.appendChild(document.createElement("div"));
    const other = document.body.appendChild(document.createElement("input"));
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: DOC, extensions: [lang, codeCaret] }),
    });
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(5).from + 2) });
    view.focus();
    // CodeMirror redraws the editor's class attribute on a focus change.
    view.update([]);
    expect(view.hasFocus).toBe(true);
    expect(view.dom.classList.contains("cm-focused")).toBe(true);
    expect(view.dom.classList.contains("cm-caret-in-code")).toBe(true);
    other.focus();
    view.update([]);
    expect(view.dom.classList.contains("cm-focused")).toBe(false);
    expect(view.dom.classList.contains("cm-caret-in-code")).toBe(true);
    view.destroy();
    parent.remove();
    other.remove();
  });
});
