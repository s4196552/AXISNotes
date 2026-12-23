import { foldedRanges, unfoldEffect } from "@codemirror/language";
import { type EditorState, Facet, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { GripVertical, Plus } from "lucide-react";
import { type DragPreview, startDragPreview } from "../../app/dragPreview";
import { DRAG_START } from "../../app/usePointerDrag";
import { codeFences, headingTitleAt, structuralLine } from "./headingSections";
import { dropTarget } from "./imageEditor";
import { currentBlocks, selectBlockAt, selectBlockLines } from "./blockSelection";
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

/** Under the handle, or ending at `above` when there is no room below. */
type MenuPlace = { x: number; y: number; above: number };

/** Opens the menu of the selected blocks, or closes it (T-355, Editor.tsx). */
export const blockMenu = Facet.define<(view: EditorView, at: MenuPlace | null) => void>();

const callMenu = (view: EditorView, at: MenuPlace | null) => {
  for (const open of view.state.facet(blockMenu)) open(view, at);
};

/** Double-click: everything the handle drags, so a heading's whole section. */
function selectBlock(view: EditorView, n: number) {
  callMenu(view, null);
  const block = handledBlockAt(view.state, n);
  if (block) selectBlockLines(view, block.first, block.last);
  view.focus();
}

/** Several blocks selected together, when line `n` is in one of them. */
function selectedTogether(state: EditorState, n: number) {
  const blocks = currentBlocks(state);
  const first = blocks[0]?.first ?? 0;
  const last = blocks.at(-1)?.last ?? -1;
  return blocks.length > 1 && n >= first && n <= last ? { first, last } : null;
}

/** A click on the handle: select its block, unless it is among the selected ones, and open
 *  the menu under the handle. */
function openMenu(view: EditorView, n: number, handle: Element) {
  const { left, top, bottom } = handle.getBoundingClientRect();
  if (!selectedTogether(view.state, n) && !selectBlockAt(view, n)) return;
  callMenu(view, { x: left, y: bottom + 2, above: top - 2 });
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
  // Inside code, but not at its edges.
  if (
    !structuralLine(state, after) &&
    !structuralLine(state, before) &&
    !codeFences(state).some((f) => f.first === before || f.last === after)
  )
    return null;
  const heading = headingTitleAt(state, after);
  if (heading && heading === headingTitleAt(state, before)) return null;
  return { ...target, after };
}

// ---- How a dragged block looks (T-310, T-314) ----
// Its lines fade where they were while a translucent copy follows the pointer and a thin
// line shows where it would land (dragPreview.ts); once dropped it glows briefly.

interface DragLook {
  source: { first: number; last: number } | null;
  landed: { first: number; last: number } | null;
}

const EMPTY_LOOK: DragLook = { source: null, landed: null };
const setDragLook = StateEffect.define<Partial<DragLook>>();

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
  return Decoration.set(out, true);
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
      face.append(lucideSvg(icon, 14));
      row.append(face);
      el.append(row);
      controls.append(el);
      return el;
    };
    const add = button("Add line below and open command menu", Plus, "cm-line-add");
    const grip = button("Drag to move · Click for actions", GripVertical, "cm-line-grip");
    add.addEventListener("click", () => addBelow(view, line()));
    grip.addEventListener("pointerdown", (e) => view.plugin(blockTools)?.start(e, line()));
    grip.addEventListener("dblclick", () => selectBlock(view, line()));
    grip.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      openMenu(view, line(), grip.querySelector(".cm-line-tool-face")!);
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
      view.contentDOM.addEventListener("pointerdown", this.tableGrip);
      view.contentDOM.addEventListener("dblclick", this.tableGrip);
    }

    /** A table's own six-dot grip (tables.ts) moves or selects the table like a block. */
    private tableGrip = (e: Event) => {
      const grip = (e.target as Element | null)?.closest?.(".cm-table-block-grip");
      const table = grip?.closest<HTMLElement>(".cm-markdown-table");
      if (!table) return;
      let n: number;
      try {
        n = this.view.state.doc.lineAt(this.view.posAtDOM(table, 0)).number;
      } catch {
        return;
      }
      if (e.type === "dblclick") selectBlock(this.view, n);
      else this.start(e as PointerEvent, n);
    };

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
      this.view.contentDOM.removeEventListener("pointerdown", this.tableGrip);
      this.view.contentDOM.removeEventListener("dblclick", this.tableGrip);
    }

    start(event: PointerEvent, n: number) {
      const { view } = this;
      if (event.button !== 0 || view.state.readOnly || this.stopDrag) return;
      const together = selectedTogether(view.state, n);
      const block = together ?? handledBlockAt(view.state, n);
      if (!block) return;
      const pressed = event.target instanceof Element ? event.target : null;
      const handle = pressed?.closest(".cm-line-grip, .cm-table-block-grip");
      const doc = view.dom.ownerDocument;
      const win = doc.defaultView!;
      const origin = view.state.doc;
      const { clientX: startX, clientY: startY, pointerId } = event;
      let x = startX;
      let y = startY;
      let dragging = false;
      let preview: DragPreview | null = null;
      /** Where the block would land now: after line `after`, at `y` on screen. */
      let shown: { after: number; y: number } | null = null;
      let ghostBox: { left: number; width: number } | null = null;
      /** Blocks drawn by a widget (a table): faded here, as lines are by decoration. */
      let widgets: HTMLElement[] = [];

      const boundary = () => {
        const hit = targetBoundary(view, x, y);
        return hit && (hit.after < block.first - 1 || hit.after > block.last) ? hit : null;
      };
      /** Show the drop line where the block would land (it moves with scrolling too). */
      const paint = () => {
        if (!dragging) return;
        const hit = boundary();
        if (hit?.after === shown?.after && hit?.y === shown?.y) return;
        shown = hit;
        preview?.line(
          hit && ghostBox
            ? { left: ghostBox.left, top: hit.y, length: ghostBox.width, vertical: false }
            : null,
        );
      };
      let painting = 0;
      const scrolled = () => {
        if (!painting)
          painting = win.requestAnimationFrame(() => {
            painting = 0;
            paint();
          });
      };
      /** The block's rendered lines and widgets, lifted together as the copy. */
      const blockElements = () => {
        const { doc: text } = view.state;
        const from = text.line(block.first).from;
        const to = text.line(block.last).to;
        return [...view.contentDOM.children].filter((el): el is HTMLElement => {
          if (!(el instanceof HTMLElement)) return false;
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
            const left = Math.min(...rects.map((r) => r.left));
            ghostBox = { left, width: Math.max(...rects.map((r) => r.right)) - left };
            preview = startDragPreview(els[0]!, startX, startY, {
              ghostOf: els,
              hideSource: false,
              maxWidth: 640,
              maxHeight: 280,
            });
            widgets = els.filter((el) => !el.classList.contains("cm-line"));
            for (const el of widgets) el.classList.add("cm-block-drag-source");
          }
          view.dispatch({ effects: setDragLook.of({ source: block }) });
        }
        e.preventDefault();
        preview?.move(x, y);
        paint();
      };
      const stop = (dropped = false) => {
        this.stopDrag = undefined;
        win.cancelAnimationFrame(painting);
        view.dom.classList.remove("cm-line-dragging");
        for (const el of widgets) el.classList.remove("cm-block-drag-source");
        widgets = [];
        win.removeEventListener("pointermove", move);
        win.removeEventListener("pointerup", up);
        win.removeEventListener("pointercancel", cancel);
        win.removeEventListener("blur", blur);
        win.removeEventListener("keydown", key, true);
        win.removeEventListener("scroll", scrolled, true);
        // Dropped: the block is already in its new place, so the copy goes at once.
        preview?.end(dropped);
        // Not while the editor is updating (a change to the note ends a drag from there).
        if (view.state.field(dragLookField, false)?.source)
          queueMicrotask(() => view.dispatch({ effects: setDragLook.of(EMPTY_LOOK) }));
      };
      const blur = () => stop();
      const up = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        x = e.clientX;
        y = e.clientY;
        if (!dragging) {
          stop();
          if (handle && view.state.doc === origin)
            openMenu(view, n, handle.querySelector(".cm-line-tool-face") ?? handle);
          return;
        }
        const hit = boundary();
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
        stop(true);
        // Blocks dragged together stay selected together.
        if (together) selectBlockLines(view, landed.first, landed.last);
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
      win.addEventListener("scroll", scrolled, { capture: true, passive: true });
    }
  },
  { decorations: (plugin) => plugin.decorations, provide: () => dragLookField },
);
