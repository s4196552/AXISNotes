import { foldedRanges, unfoldEffect } from "@codemirror/language";
import {
  EditorSelection,
  type EditorState,
  type Range,
  StateEffect,
  StateField,
} from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { GripVertical, Plus } from "lucide-react";
import { type DragPreview, startDragPreview } from "../../app/dragPreview";
import { DRAG_START } from "../../app/usePointerDrag";
import { headingTitleAt, structuralLine } from "./headingSections";
import { dropTarget } from "./imageEditor";
import { lucideSvg } from "./lucideSvg";
import { handledBlockAt, moveLinesToBoundary } from "./outliner";
import { openCommandMenu } from "./quickCommands";

function addBelow(view: EditorView, n: number) {
  if (view.state.readOnly) return;
  const block = handledBlockAt(view.state, n);
  if (!block) return;
  const { doc, lineBreak } = view.state;
  const at = doc.line(block.insertAfter).to;
  const effects: ReturnType<typeof unfoldEffect.of>[] = [];
  // The new line must be visible even when it opens a folded heading's body.
  foldedRanges(view.state).between(at, at, (from, to) => {
    if (from <= at && at < to) effects.push(unfoldEffect.of({ from, to }));
  });
  if (effects.length) view.dispatch({ effects });
  view.dispatch({
    changes: { from: at, insert: lineBreak },
    selection: { anchor: at + 1 },
    scrollIntoView: true,
    userEvent: "input",
  });
  openCommandMenu(view);
}

function selectBlock(view: EditorView, n: number) {
  const block = handledBlockAt(view.state, n);
  if (!block) return;
  const { doc } = view.state;
  view.dispatch({
    selection: EditorSelection.range(doc.line(block.last).to, doc.line(block.first).from),
    userEvent: "select.pointer",
  });
  view.focus();
}

function targetBoundary(view: EditorView, x: number, y: number) {
  const rect = view.scrollDOM.getBoundingClientRect();
  if (y < Math.max(rect.top, view.documentTop) || y > rect.bottom) return null;
  const target = dropTarget(view, x, y);
  if (!target) return null;
  const { state } = view;
  const { doc } = state;
  const after =
    target.after === doc.lines && doc.line(doc.lines).length === 0
      ? target.after - 1
      : target.after;
  const before = after + 1;
  // Keep the YAML at the top and avoid dropping into an opaque region or
  // splitting a multi-line Setext heading from its underline.
  if (after === 0 && /^\uFEFF?---[ \t]*$/.test(doc.line(1).text) && !structuralLine(state, 1))
    return null;
  if (!structuralLine(state, after) && !structuralLine(state, before)) return null;
  const heading = headingTitleAt(state, after);
  if (heading && heading === headingTitleAt(state, before)) return null;
  return { ...target, after };
}

// ---- How a dragged block looks (T-310) ----
// Its lines fade where they were, a space eases open where it would land (the lines below
// slide down to make room, and the old space eases shut), and once dropped it glows briefly.

interface DragGap {
  id: number;
  after: number;
  height: number;
  closing: boolean;
}

interface DragLook {
  source: { first: number; last: number } | null;
  gaps: DragGap[];
  landed: { first: number; last: number } | null;
}

const EMPTY_LOOK: DragLook = { source: null, gaps: [], landed: null };
const setDragLook = StateEffect.define<Partial<DragLook>>();

class GapWidget extends WidgetType {
  constructor(
    readonly id: number,
    readonly height: number,
    readonly closing: boolean,
  ) {
    super();
  }
  eq(other: GapWidget) {
    return other.id === this.id && other.closing === this.closing;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = this.closing ? "cm-drag-gap closing" : "cm-drag-gap";
    el.style.setProperty("--gap-h", `${this.height}px`);
    el.setAttribute("aria-hidden", "true");
    return el;
  }
  get estimatedHeight() {
    return this.closing ? 0 : this.height;
  }
  ignoreEvent() {
    return true;
  }
}

const sourceLine = Decoration.line({ class: "cm-line-drag-source" });
const landedLine = Decoration.line({ class: "cm-line-landed" });

const dragLookField = StateField.define<DragLook>({
  create: () => EMPTY_LOOK,
  update(value, tr) {
    // A change to the note ends a drag, unless it is the drop itself.
    let next = tr.docChanged ? EMPTY_LOOK : value;
    for (const e of tr.effects) if (e.is(setDragLook)) next = { ...next, ...e.value };
    return next;
  },
  provide: (field) =>
    EditorView.decorations.compute([field], (state) => lookDecorations(state, state.field(field))),
});

function lookDecorations(state: EditorState, look: DragLook) {
  if (look === EMPTY_LOOK) return Decoration.none;
  const { doc } = state;
  const out: Range<Decoration>[] = [];
  const lines = (span: { first: number; last: number } | null, deco: Decoration) => {
    if (!span) return;
    for (let n = Math.max(1, span.first); n <= Math.min(span.last, doc.lines); n++)
      out.push(deco.range(doc.line(n).from));
  };
  lines(look.source, sourceLine);
  lines(look.landed, landedLine);
  for (const g of look.gaps) {
    if (g.after > doc.lines) continue;
    const widget = new GapWidget(g.id, g.height, g.closing);
    out.push(
      g.after < 1
        ? Decoration.widget({ widget, block: true, side: -1 }).range(0)
        : Decoration.widget({ widget, block: true, side: 1 }).range(doc.line(g.after).to),
    );
  }
  return Decoration.set(out, true);
}

let gapIds = 0;

/** Open the space for the dragged block after line `after` (null: nowhere), easing any
 *  space opened before shut. */
function showGap(view: EditorView, after: number | null, height: number) {
  const look = view.state.field(dragLookField, false);
  if (!look) return;
  const gaps = look.gaps
    .filter((g) => !g.closing)
    .map((g) => ({ ...g, closing: true }))
    .concat(after === null ? [] : [{ id: ++gapIds, after, height, closing: false }]);
  view.dispatch({ effects: setDragLook.of({ gaps }) });
  const closing = new Set(gaps.filter((g) => g.closing).map((g) => g.id));
  if (!closing.size) return;
  view.dom.ownerDocument.defaultView?.setTimeout(() => {
    const now = view.state.field(dragLookField, false);
    if (!now?.gaps.some((g) => closing.has(g.id))) return;
    view.dispatch({
      effects: setDragLook.of({ gaps: now.gaps.filter((g) => !closing.has(g.id)) }),
    });
  }, 200);
}

class LineToolsWidget extends WidgetType {
  toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const controls = doc.createElement("span");
    controls.className = "cm-line-tools";
    controls.contentEditable = "false";
    // The strip spans the whole line (editor.css), so a click a little above or below a
    // control reaches that line's control; stray clicks in it never move the caret.
    controls.addEventListener("mousedown", (e) => e.preventDefault());
    const line = () => view.state.doc.lineAt(view.posAtDOM(controls)).number;
    const button = (label: string, icon: typeof Plus, className: string) => {
      const el = doc.createElement("button");
      el.type = "button";
      el.className = className;
      el.title = label;
      el.setAttribute("aria-label", label);
      // The button fills the strip; the visible control sits in the line's first row.
      const row = doc.createElement("span");
      row.className = "cm-line-tool-row";
      const face = doc.createElement("span");
      face.className = "cm-line-tool-face";
      face.append(lucideSvg(icon, 13));
      row.append(face);
      el.append(row);
      controls.append(el);
      return el;
    };
    const add = button("Add line below and open command menu", Plus, "cm-line-add");
    const grip = button(
      "Drag to move · Double-click to select block",
      GripVertical,
      "cm-line-grip",
    );
    add.addEventListener("click", () => addBelow(view, line()));
    grip.addEventListener("pointerdown", (e) => view.plugin(blockTools)?.start(e, line()));
    grip.addEventListener("dblclick", () => selectBlock(view, line()));
    grip.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      selectBlock(view, line());
    });
    return controls;
  }
}

const toolLine = Decoration.line({ class: "cm-has-line-tools" });
const activeLine = Decoration.line({ class: "cm-line-tools-active" });
const toolsWidget = Decoration.widget({ widget: new LineToolsWidget(), side: -1 });

function decorations(view: EditorView) {
  const out: Range<Decoration>[] = [];
  const { state } = view;
  if (state.readOnly) return Decoration.none;
  const active = state.doc.lineAt(state.selection.main.head).number;
  let last = 0;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = state.doc.lineAt(pos);
      if (line.from >= from && line.number > last && handledBlockAt(state, line.number)) {
        out.push(toolLine.range(line.from), toolsWidget.range(line.from));
        if (line.number === active) out.push(activeLine.range(line.from));
        last = line.number;
      }
      pos = line.to + 1;
    }
  }
  return Decoration.set(out, true);
}

export const blockTools = ViewPlugin.fromClass(
  class {
    decorations: ReturnType<typeof decorations>;
    private stopDrag?: () => void;

    constructor(readonly view: EditorView) {
      this.decorations = decorations(view);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.state.readOnly) this.stopDrag?.();
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        update.transactions.some((tr) => tr.reconfigured)
      )
        this.decorations = decorations(update.view);
    }

    destroy() {
      this.stopDrag?.();
    }

    start(event: PointerEvent, n: number) {
      const { view } = this;
      if (event.button !== 0 || view.state.readOnly || this.stopDrag) return;
      const block = handledBlockAt(view.state, n);
      if (!block) return;
      const doc = view.dom.ownerDocument;
      const win = doc.defaultView!;
      const origin = view.state.doc;
      const { clientX: startX, clientY: startY, pointerId } = event;
      let x = startX;
      let y = startY;
      let dragging = false;
      let frame = 0;
      let preview: DragPreview | null = null;
      /** Where the block would land now (a line boundary), as shown by the open gap. */
      let shown: number | null = null;
      let ghostBox: { left: number; width: number; height: number } | null = null;

      const boundary = () => {
        // Over the space opened for the block, it stays where it would land.
        const gap = view.contentDOM.querySelector(".cm-drag-gap:not(.closing)");
        const g = gap?.getBoundingClientRect();
        if (shown !== null && g && y >= g.top - 2 && y <= g.bottom + 2) return { after: shown };
        const hit = targetBoundary(view, x, y);
        return hit && (hit.after < block.first - 1 || hit.after > block.last) ? hit : null;
      };
      const paint = () => {
        const after = boundary()?.after ?? null;
        if (after === shown) return;
        shown = after;
        const { doc: text } = view.state;
        const height =
          view.lineBlockAt(text.line(block.last).from).bottom -
          view.lineBlockAt(text.line(block.first).from).top;
        showGap(view, after, height);
      };
      const scroll = () => {
        const rect = view.scrollDOM.getBoundingClientRect();
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          const step = y < rect.top + 30 ? -12 : y > rect.bottom - 30 ? 12 : 0;
          if (step) {
            view.scrollDOM.scrollTop += step;
            paint();
          }
        }
        frame = win.requestAnimationFrame(scroll);
      };
      /** The block's rendered lines and widgets, lifted together as the copy. */
      const blockElements = () => {
        const { doc: text } = view.state;
        const from = text.line(block.first).from;
        const to = text.line(block.last).to;
        return [...view.contentDOM.children].filter((el): el is HTMLElement => {
          if (!(el instanceof HTMLElement) || el.classList.contains("cm-drag-gap")) return false;
          try {
            const pos = view.posAtDOM(el, 0);
            return pos >= from && pos <= to;
          } catch {
            return false;
          }
        });
      };
      const move = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        x = e.clientX;
        y = e.clientY;
        if (!dragging) {
          if (Math.hypot(x - startX, y - startY) < DRAG_START) return;
          dragging = true;
          view.dom.classList.add("cm-line-dragging");
          const els = blockElements();
          if (els.length) {
            const rects = els.map((el) => el.getBoundingClientRect());
            const top = Math.min(...rects.map((r) => r.top));
            ghostBox = {
              left: Math.min(...rects.map((r) => r.left)),
              width: Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left)),
              height: Math.max(...rects.map((r) => r.bottom)) - top,
            };
            preview = startDragPreview(els[0]!, startX, startY, {
              ghostOf: els,
              hideSource: false,
              maxWidth: 640,
              maxHeight: 280,
            });
          }
          view.dispatch({ effects: setDragLook.of({ source: block }) });
          frame = win.requestAnimationFrame(scroll);
        }
        e.preventDefault();
        preview?.move(x, y);
        paint();
      };
      const stop = (dropped?: { first: number }) => {
        this.stopDrag = undefined;
        win.cancelAnimationFrame(frame);
        view.dom.classList.remove("cm-line-dragging");
        win.removeEventListener("pointermove", move);
        win.removeEventListener("pointerup", up);
        win.removeEventListener("pointercancel", cancel);
        win.removeEventListener("blur", blur);
        win.removeEventListener("keydown", key, true);
        view.scrollDOM.removeEventListener("scroll", paint);
        if (dropped && ghostBox) {
          // The block has moved: settle the copy onto its new place.
          const top = view.coordsAtPos(view.state.doc.line(dropped.first).from)?.top;
          if (top !== undefined) preview?.end(true, { ...ghostBox, top }, true);
          else preview?.end(false);
        } else {
          preview?.end(false);
        }
        // Not while the editor is updating (a change to the note ends a drag from there).
        if (view.state.field(dragLookField, false)?.source)
          queueMicrotask(() => view.dispatch({ effects: setDragLook.of(EMPTY_LOOK) }));
      };
      const blur = () => stop();
      const up = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        x = e.clientX;
        y = e.clientY;
        const hit = dragging ? boundary() : null;
        if (!hit || view.state.doc !== origin || view.state.readOnly) {
          stop();
          return;
        }
        const spec = moveLinesToBoundary(view.state, block, hit.after);
        if (!spec) {
          stop();
          return;
        }
        // The drop changes the note, which would end the drag as cancelled: end it here.
        this.stopDrag = undefined;
        view.dispatch({ ...spec, effects: setDragLook.of(EMPTY_LOOK), userEvent: "move.drop" });
        const first = view.state.doc.lineAt(view.state.selection.main.anchor).number;
        const landed = { first, last: first + block.last - block.first };
        stop({ first });
        view.dispatch({ effects: setDragLook.of({ landed }) });
        // The moved block glows briefly where it landed.
        win.setTimeout(() => {
          if (view.state.field(dragLookField, false)?.landed === landed)
            view.dispatch({ effects: setDragLook.of({ landed: null }) });
        }, 700);
        view.focus();
      };
      const cancel = (e: PointerEvent) => {
        if (e.pointerId === pointerId) stop();
      };
      const key = (e: KeyboardEvent) => {
        if (e.key !== "Escape" || !dragging) return;
        e.preventDefault();
        e.stopPropagation();
        stop();
      };
      this.stopDrag = stop;
      win.addEventListener("pointermove", move);
      win.addEventListener("pointerup", up);
      win.addEventListener("pointercancel", cancel);
      win.addEventListener("blur", blur);
      win.addEventListener("keydown", key, true);
      view.scrollDOM.addEventListener("scroll", paint);
    }
  },
  { decorations: (plugin) => plugin.decorations, provide: () => dragLookField },
);
