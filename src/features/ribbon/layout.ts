import type { AxisConfig, RibbonFolder } from "../../app/config";
import { arrange, type RibbonItem } from "./registry";

// Dividers and folders in the ribbon (T-330), after Discord's server folders and iOS's app
// folders: drop a button onto another to put both in a new folder, onto a folder to add it,
// and drag it out again to take it out. A folder left with one button goes away, leaving
// the button in its place. Right-click adds and removes dividers. All of it is saved in the
// vault's config: dividers and folders sit in `ribbon.order` by id; a folder's buttons are
// listed in `ribbon.folders`, not in `order`. These functions are pure, for the hook and
// the tests.

export type RibbonEntry =
  | { kind: "item"; id: string; item: RibbonItem }
  | { kind: "divider"; id: string }
  | { kind: "folder"; id: string; folder: RibbonFolder; items: RibbonItem[] };

/** The saved shape the changes below work on. */
export interface RibbonLayout {
  order: string[];
  folders: Record<string, RibbonFolder>;
}

/** Where an entry goes: into the ribbon itself (`folder` null) or a folder, before `before`
 *  (null: at the end). */
export interface RibbonPlace {
  folder: string | null;
  before: string | null;
}

export const isDivider = (id: string) => id.startsWith("divider:");
export const isFolder = (id: string) => id.startsWith("folder:");

/** A new id with `prefix` not in use in `layout`. */
export function newId(prefix: "divider" | "folder", layout: RibbonLayout): string {
  for (;;) {
    const id = `${prefix}:${Math.random().toString(36).slice(2, 8)}`;
    if (!layout.order.includes(id) && !(id in layout.folders)) return id;
  }
}

/** The folders that are in the ribbon (a folder missing from `order` is ignored). */
function liveFolders(layout: RibbonLayout): string[] {
  return layout.order.filter((id) => isFolder(id) && id in layout.folders);
}

/**
 * The ribbon's entries in the user's order: buttons, dividers and folders (with their
 * available buttons). Buttons not saved anywhere yet follow, as `arrange` puts them. A
 * folder whose buttons are all unavailable is still listed (the view leaves it out).
 */
export function ribbonEntries(
  all: readonly RibbonItem[],
  layout: RibbonLayout,
  config: AxisConfig,
): RibbonEntry[] {
  const usable = arrange(all, layout.order, config);
  const byId = new Map(usable.map((i) => [i.id, i]));
  const placed = new Set<string>();
  const folderItems = new Map<string, RibbonItem[]>();
  for (const fid of liveFolders(layout)) {
    const items: RibbonItem[] = [];
    for (const id of layout.folders[fid]!.items) {
      const item = byId.get(id);
      if (!item || placed.has(id)) continue;
      placed.add(id);
      items.push(item);
    }
    folderItems.set(fid, items);
  }
  const out: RibbonEntry[] = [];
  const seen = new Set<string>();
  for (const id of layout.order) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (isDivider(id)) out.push({ kind: "divider", id });
    else if (folderItems.has(id))
      out.push({ kind: "folder", id, folder: layout.folders[id]!, items: folderItems.get(id)! });
    else {
      const item = byId.get(id);
      if (item && !placed.has(id)) out.push({ kind: "item", id, item });
    }
  }
  for (const item of usable)
    if (!seen.has(item.id) && !placed.has(item.id)) out.push({ kind: "item", id: item.id, item });
  return out;
}

/**
 * The layout as shown, ready to change: `order` is the entries in their shown order, then
 * saved ids not shown (an unavailable plugin's buttons), which keep their place after them.
 */
export function shownLayout(entries: readonly RibbonEntry[], saved: RibbonLayout): RibbonLayout {
  const order = entries.map((e) => e.id);
  const folders = Object.fromEntries(
    order.filter((id) => id in saved.folders).map((id) => [id, saved.folders[id]!]),
  );
  return { order: [...order, ...saved.order.filter((x) => !order.includes(x))], folders };
}

/** `id` taken out of wherever it is. */
function detach(layout: RibbonLayout, id: string): RibbonLayout {
  return {
    order: layout.order.filter((x) => x !== id),
    folders: Object.fromEntries(
      Object.entries(layout.folders).map(([fid, f]) => [
        fid,
        f.items.includes(id) ? { ...f, items: f.items.filter((x) => x !== id) } : f,
      ]),
    ),
  };
}

function insertAt(list: readonly string[], id: string, before: string | null): string[] {
  const next = [...list];
  const at = before === null ? -1 : next.indexOf(before);
  next.splice(at === -1 ? next.length : at, 0, id);
  return next;
}

/** Folders left with one button or none go: that button takes the folder's place. */
function dissolve(layout: RibbonLayout): RibbonLayout {
  let { order } = layout;
  const folders = { ...layout.folders };
  for (const fid of Object.keys(folders)) {
    const f = folders[fid]!;
    if (f.items.length > 1) continue;
    delete folders[fid];
    order = order.flatMap((x) => (x === fid ? f.items : [x]));
  }
  return { order, folders };
}

/**
 * The layout after moving `id` (a button, divider or folder) to `place`. Only buttons go
 * into folders; a divider or folder asked to go into one goes before that folder instead.
 */
export function moveEntry(layout: RibbonLayout, id: string, place: RibbonPlace): RibbonLayout {
  let to = place;
  if (to.folder !== null && (isDivider(id) || isFolder(id)))
    to = { folder: null, before: to.folder };
  if (to.before === id || to.folder === id) return layout;
  if (to.folder !== null && !(to.folder in layout.folders)) return layout;
  const out = detach(layout, id);
  if (to.folder === null) return dissolve({ ...out, order: insertAt(out.order, id, to.before) });
  const f = out.folders[to.folder]!;
  return dissolve({
    ...out,
    folders: { ...out.folders, [to.folder]: { ...f, items: insertAt(f.items, id, to.before) } },
  });
}

/** The layout after dropping `id` just before or after `target`, in the target's list. */
export function moveBeside(
  layout: RibbonLayout,
  id: string,
  target: string,
  after: boolean,
): RibbonLayout {
  if (id === target) return layout;
  const parent = folderOf(layout, target);
  const list = (parent === null ? layout.order : layout.folders[parent]!.items).filter(
    (x) => x !== id,
  );
  const before = after ? (list[list.indexOf(target) + 1] ?? null) : target;
  return moveEntry(layout, id, { folder: parent, before });
}

/** The folder `id` is in, or null. */
export function folderOf(layout: RibbonLayout, id: string): string | null {
  return liveFolders(layout).find((fid) => layout.folders[fid]!.items.includes(id)) ?? null;
}

/**
 * Drop button `id` onto `target`, as on Discord or iOS: onto a folder, it goes in at the
 * end; onto a button in a folder, it goes in after that button; onto a button in the
 * ribbon, both go into a new folder named `name` in the target's place.
 */
export function groupWith(
  layout: RibbonLayout,
  id: string,
  target: string,
  name: string,
): RibbonLayout {
  if (id === target || isDivider(id) || isFolder(id) || isDivider(target)) return layout;
  if (isFolder(target)) return moveEntry(layout, id, { folder: target, before: null });
  const parent = folderOf(layout, target);
  if (parent !== null) {
    const items = layout.folders[parent]!.items.filter((x) => x !== id);
    const next = items[items.indexOf(target) + 1] ?? null;
    return moveEntry(layout, id, { folder: parent, before: next });
  }
  const fid = newId("folder", layout);
  const out = detach(layout, id);
  return dissolve({
    order: out.order.map((x) => (x === target ? fid : x)),
    folders: { ...out.folders, [fid]: { name, items: [target, id], color: "", open: false } },
  });
}

/** A new divider at `before` in the ribbon (null: at the end). */
export function addDivider(layout: RibbonLayout, before: string | null): RibbonLayout {
  return { ...layout, order: insertAt(layout.order, newId("divider", layout), before) };
}

/** A divider taken out. */
export function removeDivider(layout: RibbonLayout, id: string): RibbonLayout {
  return { ...layout, order: layout.order.filter((x) => x !== id) };
}

/** A folder taken apart: its buttons take its place, in its order. */
export function ungroup(layout: RibbonLayout, fid: string): RibbonLayout {
  const f = layout.folders[fid];
  if (!f) return layout;
  const folders = { ...layout.folders };
  delete folders[fid];
  return { order: layout.order.flatMap((x) => (x === fid ? f.items : [x])), folders };
}

/** A folder's name, colour or open state changed. */
export function updateFolder(
  layout: RibbonLayout,
  fid: string,
  patch: Partial<Omit<RibbonFolder, "items">>,
): RibbonLayout {
  const f = layout.folders[fid];
  if (!f) return layout;
  return { ...layout, folders: { ...layout.folders, [fid]: { ...f, ...patch } } };
}

/**
 * A new folder's name, like iOS's: the plugin's name when all its buttons come from one
 * plugin, else "Folder" (numbered when that name is taken).
 */
export function folderName(items: readonly RibbonItem[], layout: RibbonLayout): string {
  const sources = new Set(items.map((i) => i.source));
  const [only] = sources;
  if (sources.size === 1 && only !== undefined && only !== "AXISNotes") return only;
  const taken = new Set(liveFolders(layout).map((fid) => layout.folders[fid]!.name));
  if (!taken.has("Folder")) return "Folder";
  for (let n = 2; ; n++) if (!taken.has(`Folder ${n}`)) return `Folder ${n}`;
}

/**
 * The entries to draw, after hiding buttons: folders with no button to show go, and a
 * divider right after another (once the buttons between them are hidden) shows once.
 */
export function visibleEntries(
  entries: readonly RibbonEntry[],
  hidden: readonly string[],
): RibbonEntry[] {
  const out: RibbonEntry[] = [];
  for (const e of entries) {
    if (e.kind === "item") {
      if (!hidden.includes(e.id)) out.push(e);
    } else if (e.kind === "folder") {
      const items = e.items.filter((i) => !hidden.includes(i.id));
      if (items.length > 0) out.push({ ...e, items });
    } else if (out[out.length - 1]?.kind !== "divider") out.push(e);
  }
  return out;
}
