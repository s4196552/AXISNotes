import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandHoverInfo, HOVER_DELAY_MS } from "./commandHoverInfo";

/** A command menu like CodeMirror's, inside the editor: rows with hidden descriptions. */
function menu(view: EditorView, rows: [label: string, description: string][]) {
  const tooltip = document.createElement("div");
  tooltip.className = "cm-tooltip cm-tooltip-autocomplete";
  const ul = document.createElement("ul");
  const items = rows.map(([label, description]) => {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.className = "cm-completionLabel";
    name.textContent = label;
    li.append(name);
    if (description) {
      const desc = document.createElement("div");
      desc.className = "cm-commandDescription";
      desc.textContent = description;
      li.append(desc);
    }
    ul.append(li);
    return li;
  });
  tooltip.append(ul);
  view.dom.append(tooltip);
  return { tooltip, items };
}

const hover = (from: Element | null, to: Element | null) => {
  from?.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: to }));
  to?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: from }));
};
const popup = (view: EditorView) => view.dom.querySelector(".cm-commandHoverInfo");

describe("command menu hover description", () => {
  let view: EditorView;
  beforeEach(() => {
    vi.useFakeTimers();
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: "", extensions: [commandHoverInfo] }),
    });
  });
  afterEach(() => {
    view.destroy();
    vi.useRealTimers();
  });

  it("shows a row's description only after the mouse rests on it", () => {
    const { items } = menu(view, [["Heading 1", "Big section heading"]]);
    hover(null, items[0]!.firstElementChild);
    expect(popup(view)).toBeNull();
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    expect(popup(view)?.textContent).toBe("Big section heading");
  });

  it("swaps at once between rows, and closes when the mouse leaves the rows", () => {
    const { tooltip, items } = menu(view, [
      ["Heading 1", "Big section heading"],
      ["Heading 2", "Medium section heading"],
    ]);
    hover(null, items[0]!);
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    hover(items[0]!, items[1]!);
    expect(popup(view)?.textContent).toBe("Medium section heading");
    hover(items[1]!, tooltip);
    expect(popup(view)).toBeNull();
  });

  it("closes on a key press or click, and with the menu", () => {
    const { tooltip, items } = menu(view, [["Heading 1", "Big section heading"]]);
    hover(null, items[0]!);
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }),
    );
    expect(popup(view)).toBeNull();

    hover(items[0]!, tooltip);
    hover(tooltip, items[0]!);
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    items[0]!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(popup(view)).toBeNull();

    hover(items[0]!, tooltip);
    hover(tooltip, items[0]!);
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    expect(popup(view)).not.toBeNull();
    tooltip.remove();
    view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(popup(view)).toBeNull();
  });

  it("ignores rows without a description and lists outside a menu", () => {
    const { items } = menu(view, [["Plain", ""]]);
    hover(null, items[0]!);
    const loose = document.createElement("li");
    loose.innerHTML = '<div class="cm-commandDescription">Not a menu</div>';
    view.dom.append(loose);
    hover(items[0]!, loose);
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    expect(popup(view)).toBeNull();
  });

  it("removes its popup when the editor closes", () => {
    const { items } = menu(view, [["Heading 1", "Big section heading"]]);
    hover(null, items[0]!);
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    const shown = popup(view);
    view.destroy();
    expect(shown?.isConnected).toBe(false);
  });
});
