import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { embeds, isEmbedLine } from "./embeds";
import {
  addBeside,
  deleteEmbed,
  embedAt,
  imageSelection,
  placeBeside,
  relocateEmbed,
} from "./imageEditor";

// Images side by side (T-349): several on one line of the note.

const A = "![[a.png|300]]";
const B = "![[b.png|200]]";
const C = "![[c.png]]";

const start = (doc: string) => EditorState.create({ doc, extensions: embeds("Note.md") });

/** The note after a change, and the embed that is selected in it. */
function after(state: EditorState, spec: ReturnType<typeof placeBeside>) {
  if (!spec) return null;
  const next = state.update(spec).state;
  const at = next.field(imageSelection);
  return [next.doc.toString(), at === null ? null : (embedAt(next, at)?.text ?? "?")];
}

describe("putting an image beside another", () => {
  const beside = (doc: string, src: string, row: number, index: number, copy = false) => {
    const state = start(doc);
    return after(state, placeBeside(state, doc.indexOf(src), row, index, copy));
  };

  it("joins their lines, before or after, wherever it comes from", () => {
    const doc = `Top\n\n${A}\n\nmiddle\n\n${B}\n\nend`;
    expect(beside(doc, B, 3, 1)).toEqual([`Top\n\n${A} ${B}\n\nmiddle\n\nend`, B]);
    expect(beside(doc, B, 3, 0)).toEqual([`Top\n\n${B} ${A}\n\nmiddle\n\nend`, B]);
    expect(beside(doc, A, 7, 1)).toEqual([`Top\n\nmiddle\n\n${B} ${A}\n\nend`, A]);
    expect(beside(doc, A, 7, 1, true)).toEqual([`Top\n\n${A}\n\nmiddle\n\n${B} ${A}\n\nend`, A]);
    // Next to each other, and at the ends of the note.
    expect(beside(`${A}\n${B}`, B, 1, 1)).toEqual([`${A} ${B}`, B]);
    expect(beside(`${A}\n${B}`, A, 2, 0)).toEqual([`${A} ${B}`, A]);
  });

  it("moves within a row and between rows, leaving the others as they are", () => {
    const row = `${A} ${B} ${C}`;
    expect(beside(row, A, 1, 3)).toEqual([`${B} ${C} ${A}`, A]);
    expect(beside(row, C, 1, 0)).toEqual([`${C} ${A} ${B}`, C]);
    expect(beside(row, B, 1, 1)).toBeNull(); // where it already is
    expect(beside(row, B, 1, 2)).toBeNull();
    expect(beside(row, B, 1, 3, true)).toEqual([`${row} ${B}`, B]);
    expect(beside(`${A} ${B}\n\n${C}`, A, 3, 1)).toEqual([`${B}\n\n${C} ${A}`, A]);
    expect(beside(`${A} ${B}\n\n${C}`, B, 3, 0)).toEqual([`${A}\n\n${B} ${C}`, B]);
  });

  it("only goes beside media", () => {
    expect(beside(`text\n${A}`, A, 1, 0)).toBeNull();
    expect(beside(`![[Note]]\n${A}`, A, 1, 1)).toBeNull();
    expect(beside(A, A, 1, 1)).toBeNull();
  });

  it("writes the sizes that make them fit", () => {
    const state = start(`${A}\n\n${C}`);
    const sizes = [
      { width: 250, height: 180 },
      { width: 110, height: 180 },
    ];
    expect(after(state, placeBeside(state, A.length + 2, 1, 1, false, sizes))).toEqual([
      "![[a.png|250]] ![[c.png|110]]\n",
      "![[c.png|110]]",
    ]);
  });

  it("adds new files to a row", () => {
    const state = start(`${A}\ntext`);
    expect(state.update(addBeside(state, 1, 0, [B, C])!).state.doc.toString()).toBe(
      `${B} ${C} ${A}\ntext`,
    );
    expect(addBeside(state, 2, 0, [B])).toBeNull();
  });
});

describe("taking an image out of a row", () => {
  it("gives it a line of its own", () => {
    const state = start(`Top\n\n${A} ${B}\n\nend`);
    const out = (cell: number, to: number, copy = false) =>
      after(state, relocateEmbed(state, 3, to, copy, cell));
    expect(out(1, 3)).toEqual([`Top\n\n${A}\n\n${B}\n\nend`, B]);
    expect(out(0, 3)).toEqual([`Top\n\n${B}\n\n${A}\n\nend`, A]);
    expect(out(0, 2)).toEqual([`Top\n\n${A}\n\n${B}\n\nend`, A]);
    expect(out(1, 0)).toEqual([`${B}\n\nTop\n\n${A}\n\nend`, B]);
    expect(out(1, 5, true)).toEqual([`Top\n\n${A} ${B}\n\nend\n\n${B}`, B]);
    expect(out(5, 0)).toBeNull();
  });
});

describe("a row in the note", () => {
  let view: EditorView;
  afterEach(() => view?.destroy());
  const open = (doc: string) => {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc, extensions: embeds("Note.md") }),
    });
  };

  it("is drawn as one block, and as text while the cursor is on its line", () => {
    const web = "![x](https://x.org/a.png) ![y](https://x.org/b.png)";
    expect(isEmbedLine(web)).toBe(true);
    open(`text\n${web}\nmore`);
    const row = () => view.dom.querySelector(".cm-image-row");
    expect(row()!.querySelectorAll(".cm-image-embed img")).toHaveLength(2);
    view.dispatch({ selection: EditorSelection.cursor(8) });
    expect(row()).toBeNull();
    expect(view.dom.textContent).toContain(web);
  });

  it("deletes one image and keeps the rest", () => {
    open(`text\n${A} ${B} ${C}`);
    deleteEmbed(view, 5 + A.length + 1);
    expect(view.state.doc.toString()).toBe(`text\n${A} ${C}`);
    deleteEmbed(view, 5 + A.length + 1);
    expect(view.state.doc.toString()).toBe(`text\n${A}`);
    deleteEmbed(view, 5);
    expect(view.state.doc.toString()).toBe("text");
  });
});
