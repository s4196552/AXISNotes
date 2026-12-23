import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { breakAfter, lineClicks, newLine, noteText, typeAfterBlock, typeBelow } from "./lineClicks";
import { hintFor } from "./lineHint";
import { embeds } from "./embeds";

// Clicking where there is no text yet (T-349).

let view: EditorView;
afterEach(() => view?.destroy());

function open(doc: string, extra: Parameters<typeof EditorState.create>[0] = {}) {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: [history(), lineClicks, embeds("Note.md"), extra.extensions ?? []],
    }),
  });
  return view;
}
const text = () => view.state.doc.toString();
const head = () => view.state.selection.main.head;
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("a click below the last line", () => {
  it.each([
    ["a heading", "## Plan", "## Plan\n"],
    ["text", "last words", "last words\n"],
    ["a numbered list", "1. one\n2. two", "1. one\n2. two\n\n"],
    ["a to-do", "- [ ] pack", "- [ ] pack\n\n"],
    ["a callout", "> [!note] hi\n> body", "> [!note] hi\n> body\n\n"],
    ["a table", "| a |\n|---|\n| 1 |", "| a |\n|---|\n| 1 |\n\n"],
    ["an image", "x\n![[a.png|200]]", "x\n![[a.png|200]]\n\n"],
  ])("starts a line under %s", (_what, doc, after) => {
    open(doc);
    typeBelow(view);
    expect(text()).toBe(after);
    expect(head()).toBe(after.length);
    expect(view.state.field(newLine)).not.toBeNull();
    // Only there to type on: the file isn't given it.
    expect(noteText(view.state)).toBe(doc);
  });

  it.each(["text\n", "# ", "- a\n- ", "1. ", "- [ ] ", "> "])(
    "uses the empty line that is already there (%j)",
    (doc) => {
      open(doc);
      typeBelow(view);
      expect(text()).toBe(doc);
      expect(head()).toBe(doc.length);
    },
  );

  it("takes the line out again when it is left empty, and keeps it once typed on", async () => {
    open("# Plan");
    typeBelow(view);
    view.dispatch({ selection: EditorSelection.cursor(2) });
    await settle();
    expect(text()).toBe("# Plan");
    expect(head()).toBe(2);

    typeBelow(view);
    view.dispatch(view.state.replaceSelection("Go"));
    view.dispatch({ selection: EditorSelection.cursor(0) });
    await settle();
    expect(text()).toBe("# Plan\nGo");
    expect(noteText(view.state)).toBe("# Plan\nGo");
  });

  it("leaves nothing to undo", () => {
    open("# Plan");
    typeBelow(view);
    expect(undo(view)).toBe(false);
  });

  it("adds nothing to a read-only note", () => {
    open("# Plan", { extensions: EditorState.readOnly.of(true) });
    typeBelow(view);
    expect(text()).toBe("# Plan");
  });
});

describe("a click beside a block", () => {
  it("goes to the line below it, or a new one between two blocks", () => {
    open("intro\n\n![[a.png]]\n\nafter");
    typeAfterBlock(view, 7);
    expect(head()).toBe(text().indexOf("\n\nafter") + 1);
    expect(text()).toBe("intro\n\n![[a.png]]\n\nafter");
    view.destroy();

    open("intro\n![[a.png]]\n![[b.png]]\nend");
    typeAfterBlock(view, 6);
    expect(text()).toBe("intro\n![[a.png]]\n\n\n![[b.png]]\nend");
    expect(head()).toBe("intro\n![[a.png]]\n\n".length);
  });
});

it("puts a blank line only after what would take the next line in", () => {
  for (const line of ["text", "# h", "```", "---", "$$", ""]) expect(breakAfter(line)).toBe("\n");
  for (const line of ["- a", "3) b", "> q", "| a |", "![[x.png]]", "![a](b.png)"])
    expect(breakAfter(line)).toBe("\n\n");
});

it("names what an empty line is", () => {
  const cases: [string, string | null][] = [
    ["", "blank"],
    ["   ", "blank"],
    ["# ", "Heading 1"],
    ["### ", "Heading 3"],
    ["- ", "List"],
    ["  * ", "List"],
    ["12. ", "Numbered list"],
    ["- [ ] ", "To-do"],
    ["1. [x] ", "To-do"],
    ["> ", "Quote"],
    ["#tag", null],
    ["# Title", null],
    ["- item", null],
    ["text", null],
  ];
  for (const [line, hint] of cases) expect([line, hintFor(line, "blank")]).toEqual([line, hint]);
});
