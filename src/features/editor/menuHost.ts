import { type Extension, Facet } from "@codemirror/state";
import { type EditorView, tooltips } from "@codemirror/view";

// Menus normally sit inside their editor. An editor in something scaled or clipped (a
// freeform's cell) shows them in an element of its own on the page instead (T-356).

const host = Facet.define<HTMLElement, HTMLElement | null>({ combine: (v) => v[0] ?? null });

export const menusIn = (el: HTMLElement): Extension => [host.of(el), tooltips({ parent: el })];

/** The element this editor's menus are in. */
export const menuHost = (view: EditorView): HTMLElement => view.state.facet(host) ?? view.dom;
