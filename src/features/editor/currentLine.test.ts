import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, type SelectionRange } from "@codemirror/state";
import type { Decoration } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { codePlace, currentLineDecorations } from "./currentLine";
import { buildDecorations } from "./livePreview";

// T-299: the caret's line is highlighted, and in a code block its place shows in the header.

const DOC = "Intro\n\n```js\nfunction add(a, b) {\n\treturn a + b;\n}\n```\n\nAfter";

function state(doc: string, selection: EditorSelection | SelectionRange) {
  const s = EditorState.create({
    doc,
    selection,
    extensions: [markdown({ base: markdownLanguage })],
  });
  // Parse the whole document: on a busy machine the parser's time budget can stop early.
  ensureSyntaxTree(s, s.doc.length, 10_000);
  return s;
}
/** A caret on line `n` (1-based), `col` characters in. */
function at(doc: string, n: number, col = 0) {
  const s = state(doc, EditorSelection.cursor(0));
  return s.update({ selection: EditorSelection.cursor(s.doc.line(n).from + col) }).state;
}
function lineClasses(s: EditorState, focused = true) {
  const out: { line: number; cls: string }[] = [];
  currentLineDecorations(s, focused).between(0, s.doc.length, (from, _to, deco: Decoration) => {
    out.push({ line: s.doc.lineAt(from).number, cls: (deco.spec as { class: string }).class });
  });
  return out;
}
/** The text of the code block header's place label, if any. */
function headerPlace(s: EditorState): string | undefined {
  let place: string | undefined;
  buildDecorations(s).between(0, s.doc.length, (_f, _t, deco: Decoration) => {
    const widget = (deco.spec as { widget?: { place?: string } }).widget;
    if (widget && "place" in widget) place = widget.place;
  });
  return place;
}

describe("the caret's place in a code block", () => {
  it("counts code lines from the first one after the fence, and columns from 1", () => {
    expect(codePlace(at(DOC, 4), at(DOC, 4).doc.line(4).from)).toEqual({ line: 1, col: 1 });
    const s = at(DOC, 4, 9);
    expect(codePlace(s, s.selection.main.head)).toEqual({ line: 1, col: 10 });
  });

  it("counts a tab up to the next multiple of four columns", () => {
    const s = at(DOC, 5, 1);
    expect(codePlace(s, s.selection.main.head)).toEqual({ line: 2, col: 5 });
  });

  it("is none on the fences or outside the block", () => {
    for (const n of [1, 3, 7, 9]) {
      const s = at(DOC, n);
      expect(codePlace(s, s.selection.main.head)).toBeNull();
    }
  });

  it("counts the last line of a block that isn't closed yet as code", () => {
    const doc = "```py\nx = 1\ny";
    const s = at(doc, 3, 1);
    expect(codePlace(s, s.selection.main.head)).toEqual({ line: 2, col: 2 });
  });
});

describe("current line highlight", () => {
  it("marks the caret's line, and a code line as a code line", () => {
    expect(lineClasses(at(DOC, 1))).toEqual([{ line: 1, cls: "cm-current-line" }]);
    expect(lineClasses(at(DOC, 5))).toEqual([
      { line: 5, cls: "cm-current-line cm-current-code-line" },
    ]);
    // A fence is a plain current line.
    expect(lineClasses(at(DOC, 3))).toEqual([{ line: 3, cls: "cm-current-line" }]);
  });

  it("marks nothing without focus or while text is selected", () => {
    expect(lineClasses(at(DOC, 1), false)).toEqual([]);
    const selected = state(DOC, EditorSelection.single(0, 4));
    expect(lineClasses(selected)).toEqual([]);
  });

  it("marks each line with a caret once", () => {
    const s = EditorState.create({
      doc: DOC,
      extensions: [
        markdown({ base: markdownLanguage }),
        EditorState.allowMultipleSelections.of(true),
      ],
      selection: EditorSelection.create([
        EditorSelection.cursor(0),
        EditorSelection.cursor(2),
        EditorSelection.cursor(DOC.length),
      ]),
    });
    expect(lineClasses(s).map((l) => l.line)).toEqual([1, 9]);
  });
});

describe("code block header", () => {
  it("shows where the caret is while it is on a code line", () => {
    expect(headerPlace(at(DOC, 5, 1))).toBe("Ln 2, Col 5");
    expect(headerPlace(at(DOC, 4, 3))).toBe("Ln 1, Col 4");
  });

  it("shows nothing on a fence, outside the block or with a selection", () => {
    expect(headerPlace(at(DOC, 3))).toBe("");
    expect(headerPlace(at(DOC, 1))).toBe("");
    const s = at(DOC, 4);
    const selected = s.update({
      selection: EditorSelection.single(s.doc.line(4).from, s.doc.line(4).to),
    }).state;
    expect(headerPlace(selected)).toBe("");
  });
});
