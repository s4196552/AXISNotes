import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

/** How long the pointer rests on a row before its description shows. */
export const HOVER_DELAY_MS = 300;
const GAP = 6;
const MARGIN = 8;

/** The command-menu row under `target`, when it has a description to show. */
function rowAt(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const li = target.closest("li");
  if (!li?.closest(".cm-tooltip-autocomplete")) return null;
  return descriptionOf(li) ? li : null;
}

const descriptionOf = (li: Element) =>
  li.querySelector(":scope > .cm-commandDescription")?.textContent?.trim() ?? "";

/**
 * The command menu (Ctrl+/ and the table cell menu) shows only each command's icon, name
 * and Markdown hint. Resting the mouse on a row opens a small popup beside the menu with
 * its description, like Notion's. It is mouse-only: a key press, click or scroll closes it,
 * and it closes with the menu.
 */
export const commandHoverInfo = ViewPlugin.fromClass(
  class {
    private popup: HTMLElement | null = null;
    private row: HTMLElement | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly view: EditorView) {
      const dom = view.dom;
      dom.addEventListener("mouseover", this.over);
      dom.addEventListener("mouseout", this.out);
      dom.addEventListener("mousedown", this.hide, true);
      dom.addEventListener("keydown", this.hide, true);
      dom.addEventListener("scroll", this.hide, true);
    }

    update(_u: ViewUpdate) {
      // The menu closed or redrew its rows.
      if (this.row && !this.row.isConnected) this.hide();
    }

    destroy() {
      this.hide();
      const dom = this.view.dom;
      dom.removeEventListener("mouseover", this.over);
      dom.removeEventListener("mouseout", this.out);
      dom.removeEventListener("mousedown", this.hide, true);
      dom.removeEventListener("keydown", this.hide, true);
      dom.removeEventListener("scroll", this.hide, true);
    }

    private over = (e: MouseEvent) => {
      const li = rowAt(e.target);
      if (!li || li === this.row) return;
      this.row = li;
      clearTimeout(this.timer);
      // Once one description is showing, moving to the next row swaps it at once.
      if (this.popup) this.show();
      else this.timer = setTimeout(this.show, HOVER_DELAY_MS);
    };

    private out = (e: MouseEvent) => {
      if (!this.row) return;
      const to = e.relatedTarget;
      if (to instanceof Node && this.row.contains(to)) return;
      // Onto another described row: `over` swaps the popup.
      if (rowAt(to)) return;
      this.hide();
    };

    private show = () => {
      const li = this.row;
      const menu = li?.closest<HTMLElement>(".cm-tooltip-autocomplete");
      const text = li ? descriptionOf(li) : "";
      if (!li?.isConnected || !menu || !text) return this.hide();
      if (!this.popup) {
        this.popup = document.createElement("div");
        this.popup.className = "cm-commandHoverInfo";
        this.popup.setAttribute("aria-hidden", "true");
        this.view.dom.append(this.popup);
      }
      const popup = this.popup;
      popup.textContent = text;
      // Fixed position, corrected for a transformed ancestor (its containing block).
      popup.style.left = "0px";
      popup.style.top = "0px";
      const origin = popup.getBoundingClientRect();
      const box = menu.getBoundingClientRect();
      const at = li.getBoundingClientRect();
      const w = origin.width;
      const h = origin.height;
      const right = box.right + GAP;
      const x =
        right + w <= window.innerWidth - MARGIN ? right : Math.max(MARGIN, box.left - GAP - w);
      const y = Math.min(Math.max(MARGIN, at.top), window.innerHeight - MARGIN - h);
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
