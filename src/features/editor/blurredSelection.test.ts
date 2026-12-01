import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { blurredSelection } from "./blurredSelection";

// T-305: the selection stays visible while focus is elsewhere (the AI chat, a search box).

const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((f) => f()));

function setup() {
  const parent = document.body.appendChild(document.createElement("div"));
  const other = document.body.appendChild(document.createElement("textarea"));
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: "one two three\nfour five", extensions: [blurredSelection] }),
  });
  cleanup.push(() => {
    view.destroy();
    parent.remove();
    other.remove();
  });
  return { view, other };
}

const marked = (view: EditorView) =>
  [...view.dom.querySelectorAll(".cm-blurredSelection")].map((e) => e.textContent).join("|");

describe("the selection while the editor isn't focused", () => {
  it("marks the selected text when focus moves away, and drops the mark on return", () => {
    const { view, other } = setup();
    view.focus();
    view.dispatch({ selection: EditorSelection.range(4, 18) });
    view.update([]);
    expect(marked(view)).toBe("");
    other.focus();
    view.update([]);
    expect(view.hasFocus).toBe(false);
    expect(marked(view)).toBe("two three|four");
    view.focus();
    view.update([]);
    expect(marked(view)).toBe("");
  });

  it("marks nothing for a bare cursor, and follows a selection changed while unfocused", () => {
    const { view, other } = setup();
    other.focus();
    view.update([]);
    expect(marked(view)).toBe("");
    view.dispatch({ selection: EditorSelection.range(0, 3) });
    expect(marked(view)).toBe("one");
  });
});
