import { selectedCompletionIndex, setSelectedCompletion } from "@codemirror/autocomplete";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { menuHost } from "./menuHost";

/** How long the pointer rests on a row before its preview shows. */
export const HOVER_DELAY_MS = 200;
const GAP = 4;
const MARGIN = 8;

/** The command-menu row under `target` (one with a command icon), if any. */
function rowAt(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const li = target.closest("li");
  if (!li?.closest(".cm-tooltip-autocomplete")) return null;
  return li.querySelector(":scope > .cm-commandIcon") ? li : null;
}

const textOf = (li: Element, cls: string) =>
  li.querySelector(`:scope > .${cls}`)?.textContent?.trim() ?? "";

const HEADING_SIZES = [20, 17, 15, 13.5, 12.5, 12];

function line(text: string, cls?: string, fontSize?: number): HTMLElement {
  const div = document.createElement("div");
  if (cls) div.className = cls;
  if (fontSize) div.style.fontSize = `${fontSize}px`;
  div.textContent = text;
  return div;
}

/**
 * A small sample of what the command makes, drawn from its Markdown hint: a heading at its
 * size, list items, a quote and so on. Anything else shows its icon, large.
 */
export function commandPreview(li: Element): HTMLElement {
  const box = document.createElement("div");
  box.className = "cm-commandPreview";
  const hint = textOf(li, "cm-commandMarkdown");
  const heading = /^#{1,6}$/.exec(hint)?.[0].length;
  const toggleHeading = /^> \[!toggle\|h([1-6])\]$/.exec(hint)?.[1];
  const parts: HTMLElement[] = [];
  if (heading) parts.push(line("Heading", "cm-previewHeading", HEADING_SIZES[heading - 1]));
  else if (toggleHeading)
    parts.push(line("▸ Heading", "cm-previewHeading", HEADING_SIZES[Number(toggleHeading) - 1]));
  else if (hint === "> [!toggle]")
    parts.push(line("▸ Toggle"), line("   Hidden inside", "cm-previewMuted"));
  else if (hint === "-") parts.push(line("•  List item"), line("•  List item"));
  else if (hint === "1.") parts.push(line("1.  First"), line("2.  Second"));
  else if (hint === "- [ ]") parts.push(line("☐  To-do"), line("☑  Done", "cm-previewMuted"));
  else if (hint === "---") parts.push(line("Above"), line("", "cm-previewRule"), line("Below"));
  else if (hint === "> [!note]") parts.push(line("ⓘ  Callout text", "cm-previewBox"));
  else if (hint === "```") parts.push(line("const x = 1;", "cm-previewBox cm-previewCode"));
  else if (hint === "`code`") {
    const row = line("Text with ");
    row.append(
      Object.assign(document.createElement("span"), {
        className: "cm-previewCode",
        textContent: "code",
      }),
    );
    parts.push(row);
  } else if (/^(>|")$/.test(hint)) parts.push(line("A quote", "cm-previewQuote"));
  if (parts.length) {
    box.append(...parts);
    return box;
  }
  box.classList.add("cm-previewIcon");
  const icon = li.querySelector(":scope > .cm-commandIcon");
  // The main icon, without the small badge a toggle heading carries.
  const svg = icon?.querySelector("svg:last-of-type");
  if (svg) box.append(svg.cloneNode(true));
  return box;
}

/**
 * The command menu (Ctrl+/ and the table cell menu), like Notion's: moving the mouse over
 * a row selects it, and resting there opens a small card beside the menu with a preview of
 * the block and the command's description. Mouse only: a key press, click or wheel closes
 * it, and it closes with the menu.
 */
export const commandHoverInfo = ViewPlugin.fromClass(
  class {
    private popup: HTMLElement | null = null;
    private row: HTMLElement | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private lastX = NaN;
    private lastY = NaN;
    /** Where the menu and its preview are. */
    private readonly host: HTMLElement;

    constructor(private readonly view: EditorView) {
      const dom = (this.host = menuHost(view));
      dom.addEventListener("mousemove", this.move);
      dom.addEventListener("mouseout", this.out);
      dom.addEventListener("mousedown", this.hide, true);
      dom.addEventListener("keydown", this.hide, true);
      dom.addEventListener("wheel", this.hide, { capture: true, passive: true });
    }

    update(_u: ViewUpdate) {
      // The menu closed or redrew its rows.
      if (this.row && !this.row.isConnected) this.hide();
    }

    destroy() {
      this.hide();
      const dom = this.host;
      dom.removeEventListener("mousemove", this.move);
      dom.removeEventListener("mouseout", this.out);
      dom.removeEventListener("mousedown", this.hide, true);
      dom.removeEventListener("keydown", this.hide, true);
      dom.removeEventListener("wheel", this.hide, { capture: true });
    }

    private move = (e: MouseEvent) => {
      // Only a real move: the list scrolling under a still pointer doesn't count.
      if (e.clientX === this.lastX && e.clientY === this.lastY) return;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      const li = rowAt(e.target);
      if (!li || li === this.row) return;
      this.row = li;
      this.select(li);
      clearTimeout(this.timer);
      // Once a preview is showing, moving to the next row swaps it at once.
      if (this.popup) this.show();
      else this.timer = setTimeout(this.show, HOVER_DELAY_MS);
    };

    /** Highlight the row under the mouse, as the arrow keys would. */
    private select(li: HTMLElement) {
      // The table cell menu selects its own rows.
      if (li.closest(".cm-table-cell-menu")) return;
      const index = /-(\d+)$/.exec(li.id)?.[1];
      if (index === undefined) return;
      const i = Number(index);
      if (selectedCompletionIndex(this.view.state) !== i)
        this.view.dispatch({ effects: setSelectedCompletion(i) });
    }

    private out = (e: MouseEvent) => {
      if (!this.row) return;
      const to = e.relatedTarget;
      if (to instanceof Node && this.row.contains(to)) return;
      // Onto another row: `move` swaps the preview.
      if (rowAt(to)) return;
      this.hide();
    };

    private show = () => {
      const li = this.row;
      const menu = li?.closest<HTMLElement>(".cm-tooltip-autocomplete");
      if (!li?.isConnected || !menu) return this.hide();
      if (!this.popup) {
        this.popup = document.createElement("div");
        this.popup.className = "cm-commandHoverInfo";
        this.popup.setAttribute("aria-hidden", "true");
        this.host.append(this.popup);
      }
      const popup = this.popup;
      const description = textOf(li, "cm-commandDescription");
      const caption = document.createElement("div");
      caption.className = "cm-commandPreviewCaption";
      caption.textContent = description || textOf(li, "cm-completionLabel");
      popup.replaceChildren(commandPreview(li), caption);
      // Beside the menu at its top, like Notion's; fixed position, corrected for a
      // transformed ancestor (its containing block).
      popup.style.left = "0px";
      popup.style.top = "0px";
      const origin = popup.getBoundingClientRect();
      const box = menu.getBoundingClientRect();
      const w = origin.width;
      const h = origin.height;
      const right = box.right + GAP;
      const x =
        right + w <= window.innerWidth - MARGIN ? right : Math.max(MARGIN, box.left - GAP - w);
      const y = Math.min(Math.max(MARGIN, box.top), window.innerHeight - MARGIN - h);
      popup.style.left = `${x - origin.left}px`;
      popup.style.top = `${y - origin.top}px`;
    };

    private hide = () => {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.row = null;
      this.popup?.remove();
      this.popup = null;
    };
  },
);
