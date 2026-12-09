import { useConfig, type AxisConfig, type RibbonFolder } from "../../app/config";
import { cssString, slotBeside, usePointerDrag } from "../../app/usePointerDrag";
import {
  addDivider,
  folderName,
  groupWith,
  isDivider,
  isFolder,
  moveBeside,
  removeDivider,
  ribbonEntries,
  shownLayout,
  ungroup,
  updateFolder,
  type RibbonEntry,
  type RibbonLayout,
} from "./layout";
import { useRibbonItems, type RibbonItem } from "./registry";

// The ribbon's layout and drag and drop, shared by the ribbon and its list in Settings
// (kept out of Ribbon.tsx so that file only exports components, T-284).

/** The ribbon's entries in the user's order, and the ways to change them (saved in the config). */
export function useRibbon() {
  const config = useConfig((s) => s.config);
  const all = useRibbonItems();
  const entries = ribbonEntries(all, config.ribbon, config);
  /** Change the layout as it is shown now, and save it. */
  const change = (fn: (layout: RibbonLayout, entries: RibbonEntry[]) => RibbonLayout) =>
    void useConfig.getState().update((c: AxisConfig) => {
      const now = ribbonEntries(all, c.ribbon, c);
      const next = fn(shownLayout(now, c.ribbon), now);
      return { ...c, ribbon: { ...c.ribbon, order: next.order, folders: next.folders } };
    });
  const itemOf = (es: RibbonEntry[], id: string): RibbonItem | undefined => {
    for (const e of es) {
      if (e.kind === "item" && e.id === id) return e.item;
      if (e.kind === "folder") {
        const found = e.items.find((i) => i.id === id);
        if (found) return found;
      }
    }
    return undefined;
  };
  const setHidden = (fn: (hidden: string[]) => string[]) =>
    void useConfig
      .getState()
      .update((c) => ({ ...c, ribbon: { ...c.ribbon, hidden: fn(c.ribbon.hidden) } }));
  return {
    entries,
    hidden: config.ribbon.hidden,
    /** Put `id` just before or after `target`, in the target's list (the ribbon or a folder). */
    moveBeside: (id: string, target: string, after: boolean) =>
      change((l) => moveBeside(l, id, target, after)),
    /** Drop button `id` onto `target`: a folder, or a button to make a new folder with. */
    group: (id: string, target: string) =>
      change((l, es) => {
        const items = [itemOf(es, id), itemOf(es, target)].filter((i) => i !== undefined);
        return groupWith(l, id, target, folderName(items, l));
      }),
    /** A divider before `before` (null: at the end of the ribbon). */
    addDivider: (before: string | null) => change((l) => addDivider(l, before)),
    /** A divider just after `after`. */
    addDividerAfter: (after: string) =>
      change((l) => {
        const next = l.order[l.order.indexOf(after) + 1] ?? null;
        return addDivider(l, next);
      }),
    removeDivider: (id: string) => change((l) => removeDivider(l, id)),
    ungroup: (fid: string) => change((l) => ungroup(l, fid)),
    updateFolder: (fid: string, patch: Partial<Omit<RibbonFolder, "items">>) =>
      change((l) => updateFolder(l, fid, patch)),
    hide: (id: string) => setHidden((h) => [...h.filter((x) => x !== id), id]),
    show: (id: string) => setHidden((h) => h.filter((x) => x !== id)),
  };
}

export type RibbonActions = ReturnType<typeof useRibbon>;

/** Where a dragged entry would land: beside an entry, or into it (a folder, or a button to
 *  make a folder with). */
export interface RibbonDrop {
  id: string;
  zone: "before" | "after" | "into";
}

/** Only buttons go into folders, as on Discord and iOS. */
const isButton = (id: string) => !isDivider(id) && !isFolder(id);

/**
 * Which part of `el` (an entry, `data-ribbon-id`) the pointer at y is over. Over a button
 * in the ribbon or a closed folder, the middle half drops into it and the ends beside it;
 * over an open folder's head, the lower half drops in as its first button. Dividers,
 * folders and buttons already in a folder split in halves.
 */
export function dropZone(el: HTMLElement, y: number, dragged: string): RibbonDrop | null {
  const id = el.dataset.ribbonId!;
  const kind = el.dataset.ribbonKind;
  const button = isButton(dragged);
  // A folder's own buttons aren't places for a divider or folder.
  if (!button && el.dataset.ribbonFolder) return null;
  const head = kind === "folder" ? el.querySelector<HTMLElement>("[data-ribbon-head]") : null;
  const r = (head ?? el).getBoundingClientRect();
  const f = r.height > 0 ? (y - r.top) / r.height : 0.5;
  if (kind === "folder" && el.dataset.open !== undefined) {
    if (f < 0.5) return { id, zone: "before" };
    if (!button) return { id, zone: "after" };
    const first = el.querySelector<HTMLElement>("[data-ribbon-folder]");
    // Below the head: in the folder, as its first button (or at its end, past them all).
    if (f <= 1 && first?.dataset.ribbonId) return { id: first.dataset.ribbonId, zone: "before" };
    return { id, zone: "into" };
  }
  const groupable = button && kind !== "divider" && !el.dataset.ribbonFolder;
  if (groupable && f >= 0.25 && f <= 0.75) return { id, zone: "into" };
  return { id, zone: f > 0.5 ? "after" : "before" };
}

/**
 * Dragging entries within a list (the ribbon, or its list in Settings), with pointer
 * events like the app's other drags (the desktop webview swallows HTML drag and drop).
 * Entries carry `data-ribbon-id` (and `data-ribbon-kind`, and `data-ribbon-folder` inside
 * a folder); see `dropZone` for where a drop goes.
 */
export function useRibbonDrag(
  root: React.RefObject<HTMLElement | null>,
  actions: Pick<RibbonActions, "moveBeside" | "group">,
) {
  const { press, dragging, target } = usePointerDrag<string, RibbonDrop>(
    (x, y, dragged) => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-ribbon-id]");
      if (!el || !root.current?.contains(el)) return null;
      // Not onto itself, nor (for a folder) onto its own buttons.
      if (el.closest(`[data-ribbon-id="${cssString(dragged)}"]`)) return null;
      return dropZone(el, y, dragged);
    },
    (dragged, at) => {
      if (at.zone === "into") actions.group(dragged, at.id);
      else actions.moveBeside(dragged, at.id, at.zone === "after");
    },
    {
      item: "[data-ribbon-id]",
      slot: (at) =>
        at.zone === "into"
          ? null
          : slotBeside(root.current, "data-ribbon-id", {
              target: at.id,
              after: at.zone === "after",
            }),
    },
  );
  /** Props for each entry: start a drag on press, and show where it would land. */
  return (id: string) => ({
    "data-ribbon-id": id,
    "data-dragging": dragging === id ? "" : undefined,
    "data-drop": target?.id === id ? target.zone : undefined,
    onPointerDown: (e: React.PointerEvent) => {
      // A press on a folder's button starts that button's drag, not the folder's.
      if (e.target instanceof Element && e.target.closest("[data-ribbon-id]") !== e.currentTarget)
        return;
      press(e, id);
    },
    onDragStart: (e: React.DragEvent) => e.preventDefault(),
  });
}
