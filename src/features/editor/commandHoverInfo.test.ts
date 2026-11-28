import {
  autocompletion,
  type Completion,
  currentCompletions,
  selectedCompletionIndex,
  startCompletion,
} from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { Heading1, Heading2, List } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandHoverInfo, commandPreview, HOVER_DELAY_MS } from "./commandHoverInfo";
import { commandMenuRender } from "./quickCommands";

/** A command menu like CodeMirror's, inside the editor: icon, name, hidden description, hint. */
function menu(view: EditorView, rows: [label: string, description: string, hint?: string][]) {
  const tooltip = document.createElement("div");
  tooltip.className = "cm-tooltip cm-tooltip-autocomplete";
  const ul = document.createElement("ul");
  const items = rows.map(([label, description, hint]) => {
    const li = document.createElement("li");
    li.innerHTML = '<span class="cm-commandIcon"><svg></svg></span>';
    const name = document.createElement("span");
    name.className = "cm-completionLabel";
    name.textContent = label;
    const desc = document.createElement("div");
    desc.className = "cm-commandDescription";
    desc.textContent = description;
    li.append(name, desc);
    if (hint) {
      const kbd = document.createElement("kbd");
      kbd.className = "cm-commandMarkdown";
      kbd.textContent = hint;
      li.append(kbd);
    }
    ul.append(li);
    return li;
  });
  tooltip.append(ul);
  view.dom.append(tooltip);
  return { tooltip, items };
}

let x = 0;
/** Move the mouse from `from` onto `to` (each call a new position). */
const hover = (from: Element | null, to: Element | null) => {
  x += 3;
  from?.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: to }));
  to?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: x }));
};
const popup = (view: EditorView) => view.dom.querySelector(".cm-commandHoverInfo");
const caption = (view: EditorView) =>
  popup(view)?.querySelector(".cm-commandPreviewCaption")?.textContent;

describe("command menu hover preview", () => {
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

  it("shows a preview and the description once the mouse rests on a row", () => {
    const { items } = menu(view, [["Heading 1", "Big section heading", "#"]]);
    hover(null, items[0]!.querySelector(".cm-completionLabel"));
    expect(popup(view)).toBeNull();
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    expect(caption(view)).toBe("Big section heading");
    expect(popup(view)?.querySelector(".cm-previewHeading")?.textContent).toBe("Heading");
  });

  it("swaps at once between rows, and closes when the mouse leaves the rows", () => {
    const { tooltip, items } = menu(view, [
      ["Heading 1", "Big section heading", "#"],
      ["Heading 2", "Medium section heading", "##"],
    ]);
    hover(null, items[0]!);
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    hover(items[0]!, items[1]!);
    expect(caption(view)).toBe("Medium section heading");
    hover(items[1]!, tooltip);
    expect(popup(view)).toBeNull();
  });

  it("ignores the list scrolling under a still mouse", () => {
    const { items } = menu(view, [
      ["Heading 1", "Big section heading"],
      ["Heading 2", "Medium section heading"],
    ]);
    items[0]!.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, clientX: 500, clientY: 500 }),
    );
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    items[1]!.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, clientX: 500, clientY: 500 }),
    );
    expect(caption(view)).toBe("Big section heading");
  });

  it("closes on a key press, click or wheel, and with the menu", () => {
    const { tooltip, items } = menu(view, [["Heading 1", "Big section heading"]]);
    const open = () => {
      hover(tooltip, items[0]!);
      vi.advanceTimersByTime(HOVER_DELAY_MS);
      expect(popup(view)).not.toBeNull();
    };
    open();
    view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }),
    );
    expect(popup(view)).toBeNull();
    open();
    items[0]!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(popup(view)).toBeNull();
    open();
    items[0]!.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    expect(popup(view)).toBeNull();
    open();
    tooltip.remove();
    view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(popup(view)).toBeNull();
  });

  it("ignores rows outside a menu and rows without a command icon", () => {
    const loose = document.createElement("li");
    loose.innerHTML =
      '<span class="cm-commandIcon"></span><div class="cm-commandDescription">No</div>';
    view.dom.append(loose);
    const { items } = menu(view, [["Heading 1", "Big section heading"]]);
    items[0]!.querySelector(".cm-commandIcon")!.remove();
    hover(null, loose);
    hover(loose, items[0]!);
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

describe("command preview samples", () => {
  const row = (hint?: string) => {
    const li = document.createElement("li");
    li.innerHTML = '<span class="cm-commandIcon"><svg data-icon="main"></svg></span>';
    if (hint) li.insertAdjacentHTML("beforeend", `<kbd class="cm-commandMarkdown">${hint}</kbd>`);
    return li;
  };

  it("draws headings at their size, lists and to-dos as samples", () => {
    const h1 = commandPreview(row("#")).querySelector<HTMLElement>(".cm-previewHeading")!;
    const h3 = commandPreview(row("###")).querySelector<HTMLElement>(".cm-previewHeading")!;
    expect(parseFloat(h1.style.fontSize)).toBeGreaterThan(parseFloat(h3.style.fontSize));
    expect(commandPreview(row("-")).textContent).toContain("•");
    expect(commandPreview(row("1.")).textContent).toContain("2.");
    expect(commandPreview(row("- [ ]")).textContent).toContain("☐");
  });

  it("shows the command's icon, large, when there's no sample", () => {
    const preview = commandPreview(row());
    expect(preview).toHaveClass("cm-previewIcon");
    expect(preview.querySelector("svg[data-icon=main]")).not.toBeNull();
  });
});

describe("hovering the real command menu", () => {
  it("selects the row under the mouse, like the arrow keys", async () => {
    const options = [
      { label: "Heading 1", icon: Heading1, markdown: "#" },
      { label: "Heading 2", icon: Heading2, markdown: "##" },
      { label: "Bulleted list", icon: List, markdown: "-" },
    ].map(
      (o): Completion =>
        ({
          label: o.label,
          type: "command",
          commandIcon: o.icon,
          description: `${o.label} description`,
          markdown: o.markdown,
        }) as Completion,
    );
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: "",
        extensions: [
          autocompletion({
            override: [(ctx) => ({ from: ctx.pos, options })],
            addToOptions: commandMenuRender,
            interactionDelay: 0,
          }),
          commandHoverInfo,
        ],
      }),
    });
    startCompletion(view);
    await vi.waitFor(() => expect(currentCompletions(view.state)).toHaveLength(3));
    await vi.waitFor(() =>
      expect(view.dom.querySelectorAll(".cm-tooltip-autocomplete li")).toHaveLength(3),
    );
    expect(selectedCompletionIndex(view.state)).toBe(0);
    const third = view.dom.querySelectorAll(".cm-tooltip-autocomplete li")[2]!;
    third.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 9, clientY: 9 }));
    expect(selectedCompletionIndex(view.state)).toBe(2);
    expect(third).toHaveAttribute("aria-selected", "true");
    await vi.waitFor(() =>
      expect(view.dom.querySelector(".cm-commandPreviewCaption")?.textContent).toBe(
        `${third.querySelector(".cm-completionLabel")!.textContent} description`,
      ),
    );
    view.destroy();
  });
});
