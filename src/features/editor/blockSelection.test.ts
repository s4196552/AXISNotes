import { defaultKeymap, history, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { codeFolding, foldedRanges, foldEffect } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  blocksColor,
  canColor,
  canLink,
  canTurn,
  colorBlocks,
  selectedKind,
  turnBlocksInto,
  type TurnKind,
} from "./blockActions";
import { blockSelection, blockSelectionKeys, currentBlocks } from "./blockSelection";
import { outlinerKeys } from "./outlinerView";
import { toggles } from "./toggles";

beforeAll(() => {
  const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect });
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: () => null }) as unknown as DOMRectList;
});

let view: EditorView;
afterEach(() => view.destroy());

/** An editor on `text`, with the cursor at `|`. */
function open(text: string) {
  const at = text.indexOf("|");
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: text.slice(0, at) + text.slice(at + 1),
      selection: { anchor: at },
      extensions: [
        history(),
        outlinerKeys,
        markdown({ base: markdownLanguage }),
        codeFolding(),
        toggles,
        blockSelectionKeys,
        keymap.of(defaultKeymap),
      ],
    }),
  });
}

const CODES: Record<string, number> = {
  Escape: 27,
  Enter: 13,
  ArrowUp: 38,
  ArrowDown: 40,
  Backspace: 8,
  Delete: 46,
  Tab: 9,
  d: 68,
  x: 88,
};
function key(name: string, mods: KeyboardEventInit = {}) {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: name,
      keyCode: CODES[name],
      bubbles: true,
      cancelable: true,
      ...mods,
    }),
  );
}
const shift = { shiftKey: true };
const ctrl = { ctrlKey: true };
const both = { ctrlKey: true, shiftKey: true };
const doc = () => view.state.doc.toString();
/** The text of the selected blocks; null while editing text. */
const picked = () => {
  const { from, to } = view.state.selection.main;
  return blockSelection(view.state) ? view.state.sliceDoc(from, to) : null;
};
const line = (n: number) => view.state.doc.line(n);

describe("selecting blocks with the keyboard", () => {
  it("selects the block on Escape and goes back to the cursor on the next", () => {
    open("One\n\nTw|o words\n\nThree");
    key("Escape");
    expect(picked()).toBe("Two words");
    key("Escape");
    expect(picked()).toBeNull();
    expect(view.state.selection.main.empty).toBe(true);
    expect(view.state.selection.main.head).toBe(line(3).from + 2);
  });

  it("goes on typing where the cursor was, never over the block", () => {
    open("Tw|o words");
    key("Escape");
    key("x");
    expect(picked()).toBeNull();
    expect(view.state.selection.main.empty).toBe(true);
    expect(view.state.selection.main.head).toBe(2);
  });

  it("walks the blocks past blank lines and stops at the ends", () => {
    open("---\ntags: a\n---\nOn|e\n\n## Two\n- a\n  - b\n\n```js\nx\n\ny\n```\nEnd");
    key("Escape");
    const seen = [picked()];
    for (let i = 0; i < 6; i++) {
      key("ArrowDown");
      seen.push(picked());
    }
    expect(seen).toEqual([
      "One",
      "## Two",
      "- a\n  - b",
      "  - b",
      "```js\nx\n\ny\n```",
      "End",
      "End",
    ]);
    for (let i = 0; i < 9; i++) key("ArrowUp");
    // Never into the properties.
    expect(picked()).toBe("One");
  });

  it("extends and shrinks with Shift, and Enter edits the end of the last one", () => {
    open("A|\n\nB\n\nC");
    key("Escape");
    key("ArrowDown", shift);
    key("ArrowDown", shift);
    expect(picked()).toBe("A\n\nB\n\nC");
    key("ArrowUp", shift);
    expect(picked()).toBe("A\n\nB");
    expect(currentBlocks(view.state)).toHaveLength(2);
    key("Enter");
    expect(picked()).toBeNull();
    expect(view.state.selection.main.head).toBe(line(3).to);
  });

  it("turns a text selection into the blocks it touches", () => {
    open("|One\nTwo\nThree");
    view.dispatch({ selection: { anchor: 1, head: 5 } });
    key("Escape");
    expect(picked()).toBe("One\nTwo");
  });

  it("does nothing in the properties", () => {
    open("---\nta|gs: a\n---\nOne");
    key("Escape");
    expect(picked()).toBeNull();
  });

  it("keeps a closed toggle closed and takes what it hides", () => {
    open("Abov|e\n> [!toggle]- Title\n> inside\n\nBelow");
    key("Escape");
    key("ArrowDown");
    expect(picked()).toBe("> [!toggle]- Title\n> inside");
    expect(view.contentDOM.textContent).not.toContain("inside");
    key("ArrowDown");
    expect(picked()).toBe("Below");
    key("ArrowUp");
    expect(picked()).toBe("> [!toggle]- Title\n> inside");
  });

  it("takes a heading alone, and its section only while folded", () => {
    open("# On|e\nBody\n# Two");
    key("Escape");
    expect(picked()).toBe("# One");
    view.dispatch({ effects: foldEffect.of({ from: line(1).to, to: line(2).to }) });
    key("Escape");
    key("Escape");
    expect(picked()).toBe("# One\nBody");
    key("ArrowDown");
    expect(picked()).toBe("# Two");
  });
});

describe("changing selected blocks", () => {
  it("deletes a block with one of the blank lines around it, and undoes it in one step", () => {
    open("A\n\nB|\n\nC");
    key("Escape");
    key("Backspace");
    expect(doc()).toBe("A\n\nC");
    expect(view.state.selection.main.head).toBe(1);
    undo(view);
    expect(doc()).toBe("A\n\nB\n\nC");
  });

  it("deletes the first, last and only block", () => {
    open("A|\nB\nC");
    key("Escape");
    key("Delete");
    expect(doc()).toBe("B\nC");
    view.dispatch({ selection: { anchor: doc().length } });
    key("Escape");
    key("Delete");
    expect(doc()).toBe("B");
    key("Escape");
    key("Delete");
    expect(doc()).toBe("");
  });

  it("leaves no blank line at the top when the first block goes", () => {
    open("A|\n\nB\n");
    key("Escape");
    key("Delete");
    expect(doc()).toBe("B\n");
  });

  it("duplicates below without the block id, and selects the copy", () => {
    open("- a|b ^id1\n  - c\n- d");
    key("Escape");
    key("d", ctrl);
    expect(doc()).toBe("- ab ^id1\n  - c\n- ab\n  - c\n- d");
    expect(picked()).toBe("- ab\n  - c");
    expect(view.state.selection.main.from).toBe(line(3).from);
  });

  it("keeps duplicated paragraphs and tables apart", () => {
    open("A|\n\nB");
    key("Escape");
    key("d", ctrl);
    expect(doc()).toBe("A\n\nA\n\nB");
    view.destroy();
    open("|| a |\n| - |\n| 1 |\nEnd");
    key("Escape");
    key("d", ctrl);
    expect(doc()).toBe("| a |\n| - |\n| 1 |\n\n| a |\n| - |\n| 1 |\nEnd");
  });

  it("moves blocks past their neighbours and keeps them selected", () => {
    open("A\n\nB|\n\n- c\n  - d\n\nE");
    key("Escape");
    key("ArrowDown", both);
    expect(doc()).toBe("A\n\n- c\n  - d\n\nB\n\nE");
    expect(picked()).toBe("B");
    key("ArrowUp", both);
    key("ArrowUp", both);
    expect(doc()).toBe("B\n\nA\n\n- c\n  - d\n\nE");
    expect(picked()).toBe("B");
    key("ArrowUp", both);
    expect(doc()).toBe("B\n\nA\n\n- c\n  - d\n\nE");
  });

  it("moves a list item among its siblings with its children, not out of its parent", () => {
    open("- a\n  - a1\n- b|\n  - b1\n- c");
    key("Escape");
    key("ArrowUp", { altKey: true });
    expect(doc()).toBe("- b\n  - b1\n- a\n  - a1\n- c");
    key("ArrowDown");
    expect(picked()).toBe("  - b1");
    key("ArrowDown", { altKey: true });
    key("ArrowUp", { altKey: true });
    expect(doc()).toBe("- b\n  - b1\n- a\n  - a1\n- c");
  });

  it("keeps folds on both sides of a move", () => {
    open("# One|\nBody one\n# Two\nBody two");
    view.dispatch({
      effects: [
        foldEffect.of({ from: line(1).to, to: line(2).to }),
        foldEffect.of({ from: line(3).to, to: line(4).to }),
      ],
    });
    key("Escape");
    key("ArrowDown", both);
    expect(doc()).toBe("# Two\nBody two\n# One\nBody one");
    expect(picked()).toBe("# One\nBody one");
    const folds: [number, number][] = [];
    foldedRanges(view.state).between(0, doc().length, (a, b) => void folds.push([a, b]));
    expect(folds).toEqual([
      [line(1).to, line(2).to],
      [line(3).to, line(4).to],
    ]);
  });

  it("indents several list items together and swallows Tab on a paragraph", () => {
    open("- a\n- b|\n- c");
    key("Escape");
    key("ArrowDown", shift);
    key("Tab");
    expect(doc()).toBe("- a\n  - b\n  - c");
    expect(currentBlocks(view.state)).toHaveLength(2);
    key("Tab", shift);
    expect(doc()).toBe("- a\n- b\n- c");
    view.destroy();
    open("Tex|t");
    key("Escape");
    key("Tab");
    expect(doc()).toBe("Text");
    expect(picked()).toBe("Text");
  });
});

describe("Turn into", () => {
  const cases: [string, TurnKind, string][] = [
    ["Text|", "h2", "## Text"],
    ["## Text| ##", "text", "Text"],
    ["Title|\n===", "h3", "### Title"],
    ["- [x] Done|", "bullet", "- Done"],
    ["- a|\n  - b", "numbered", "1. a\n  - b"],
    ["- a|\n  - b\n    - c", "toggle", "> [!toggle]+ a\n> - b\n>   - c"],
    ["> [!toggle]+ a|\n> - b", "text", "a\n- b"],
    ["> [!toggle]- a|\n> b", "callout", "> [!note] a\n> b"],
    ["> [!note]|\n> a\n> b", "toggle", "> [!toggle]+ a\n> b"],
    ["> [!NOTE] TITLE|\n> a", "text", "a"],
    ["> a|\n> b", "code", "```\na\nb\n```"],
    ["```js\na\n|b\n```", "text", "a\nb"],
    ["Text|", "quote", "> [!NOTE] TITLE\n> Text"],
    ["Text|\nNext", "callout", "> [!note]\n> Text\n\nNext"],
    ["a|", "code", "```\na\n```"],
    ["-|", "task", "- [ ] "],
  ];
  it.each(cases)("%j → %s", (from, kind, to) => {
    open(from);
    key("Escape");
    expect(turnBlocksInto(view, kind)).toBe(true);
    expect(doc()).toBe(to);
    expect(blockSelection(view.state)).not.toBeNull();
    expect(selectedKind(view.state)).toBe(kind);
  });

  it("numbers several blocks in turn, keeps them selected and undoes in one step", () => {
    open("A|\nB\nC");
    key("Escape");
    key("ArrowDown", shift);
    key("ArrowDown", shift);
    turnBlocksInto(view, "numbered");
    expect(doc()).toBe("1. A\n2. B\n3. C");
    expect(currentBlocks(view.state)).toHaveLength(3);
    turnBlocksInto(view, "callout");
    expect(doc()).toBe("> [!note]\n> A\n\n> [!note]\n> B\n\n> [!note]\n> C");
    expect(currentBlocks(view.state)).toHaveLength(3);
    undo(view);
    expect(doc()).toBe("1. A\n2. B\n3. C");
  });

  it("isn't offered for tables and dividers", () => {
    open("|| a |\n| - |\n| 1 |");
    key("Escape");
    expect(currentBlocks(view.state)[0]?.kind).toBe("table");
    expect(canTurn(view.state)).toBe(false);
    expect(canColor(view.state)).toBe(false);
    view.destroy();
    open("a\n\n---|\n\nb");
    key("Escape");
    expect(canTurn(view.state)).toBe(false);
  });
});

describe("Color and links", () => {
  it("colours each line's text, keeping markers and the block id, and takes it off", () => {
    open("- [ ] a| ^id1\n  - **b**");
    key("Escape");
    colorBlocks(view, "red");
    expect(doc()).toBe("- [ ] `red`a`` ^id1\n  - `red`**b**``");
    expect(blocksColor(view.state)).toBe("red");
    colorBlocks(view, "blue");
    expect(doc()).toBe("- [ ] `blue`a`` ^id1\n  - `blue`**b**``");
    colorBlocks(view, null);
    expect(doc()).toBe("- [ ] a ^id1\n  - **b**");
  });

  it("links to one paragraph, item or heading a link can find", () => {
    const can = (text: string) => {
      open(text);
      key("Escape");
      const ok = canLink(view.state);
      view.destroy();
      return ok;
    };
    expect(can("Text|")).toBe(true);
    expect(can("- a|")).toBe(true);
    expect(can("# Head|")).toBe(true);
    expect(can("# Head\n# Head|")).toBe(false);
    expect(can("# C#| notes")).toBe(false);
    expect(can("```\na|\n```")).toBe(false);
    open("A|\nB");
    key("Escape");
    key("ArrowDown", shift);
    expect(canLink(view.state)).toBe(false);
  });
});
