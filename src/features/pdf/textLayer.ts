import type { PdfSelection, TextPoint } from "./highlights";

// Between DOM selections in a page's text layer and highlight positions (text item and
// character), both ways.

/** The text item a node sits in, or -1. */
function itemOf(divs: HTMLElement[], node: Node): number {
  let el: Node | null = node;
  while (el) {
    const i = divs.indexOf(el as HTMLElement);
    if (i !== -1) return i;
    el = el.parentNode;
  }
  return -1;
}

/** A range boundary as [item, character]. */
function pointOf(divs: HTMLElement[], node: Node, offset: number): TextPoint | null {
  const item = itemOf(divs, node);
  if (item === -1) return null;
  const div = divs[item]!;
  if (node === div) {
    // Between child nodes: before the first, or after all of them.
    return [item, offset === 0 ? 0 : (div.textContent ?? "").length];
  }
  // Characters before `node` within the item, plus the offset in it.
  let before = 0;
  const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t && t !== node; t = walker.nextNode())
    before += t.textContent?.length ?? 0;
  return [item, before + (node.nodeType === Node.TEXT_NODE ? offset : 0)];
}

/**
 * Where `range` sits in a page whose text items are `divs`: null when it doesn't start in
 * this page. A selection running past the page ends at its last item.
 */
export function selectionIn(divs: HTMLElement[], range: Range): PdfSelection | null {
  const begin = pointOf(divs, range.startContainer, range.startOffset);
  if (!begin) return null;
  const last = divs.length - 1;
  const end = pointOf(divs, range.endContainer, range.endOffset) ?? [
    last,
    (divs[last]?.textContent ?? "").length,
  ];
  if (end[0] < begin[0] || (end[0] === begin[0] && end[1] <= begin[1])) return null;
  return { begin, end };
}

/** The text node and offset at character `offset` of item `div`. */
function locate(div: HTMLElement, offset: number): [Node, number] {
  const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
  let left = offset;
  let lastText: Node | null = null;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const len = t.textContent?.length ?? 0;
    if (left <= len) return [t, left];
    left -= len;
    lastText = t;
  }
  return lastText ? [lastText, lastText.textContent?.length ?? 0] : [div, 0];
}

/** A DOM range over a saved selection, or null when the page's text doesn't have it. */
export function rangeFor(divs: HTMLElement[], sel: PdfSelection): Range | null {
  const a = divs[sel.begin[0]];
  const b = divs[sel.end[0]];
  if (!a || !b) return null;
  const range = document.createRange();
  try {
    range.setStart(...locate(a, sel.begin[1]));
    range.setEnd(...locate(b, sel.end[1]));
  } catch {
    return null;
  }
  return range;
}

/** Boxes to draw for a saved selection, relative to `page`. */
export function boxesFor(
  divs: HTMLElement[],
  sel: PdfSelection,
  page: HTMLElement,
): { left: number; top: number; width: number; height: number }[] {
  const range = rangeFor(divs, sel);
  if (!range || typeof range.getClientRects !== "function") return [];
  const origin = page.getBoundingClientRect();
  return Array.from(range.getClientRects())
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({
      left: r.left - origin.left,
      top: r.top - origin.top,
      width: r.width,
      height: r.height,
    }));
}
