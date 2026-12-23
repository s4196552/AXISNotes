import {
  EditorState,
  type Line,
  MapMode,
  Prec,
  StateEffect,
  StateField,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import {
  ArrowLeft,
  ArrowRight,
  Columns2,
  Copy,
  Crop,
  ExternalLink,
  type LucideIcon,
  RotateCcw,
  Rows2,
  SquarePen,
  Trash2,
} from "lucide-react";
import {
  DEFAULT_IMAGE_LAYOUT,
  readImageLayout,
  validCrop,
  writeImageLayout,
  type ImageLayout,
} from "../../lib/imageLayout";
import {
  type CellSize,
  fitSizes,
  joinRow,
  mediaCells,
  resizeEmbed,
  type RowCell,
  rowCells,
} from "../../lib/imageRow";
import { lucideSvg } from "./lucideSvg";

// Images in a note (T-154): click once to select (an outline; the cursor stays where it
// was), double-click to open, press and drag to put the embed on another line (Ctrl or
// Alt copies it), drag the handles on its corners and sides to resize. The size is
// written back as Obsidian's `|width`. Right-click has the rest: edit the link, copy,
// crop and exact size, reset, delete. Dragging uses pointer events: the desktop webview
// swallows HTML drag and drop on Windows (as in the file tree).
//
// Images side by side (T-349) share one line of the note (lib/imageRow.ts). Dropped on the
// middle of another image, an image goes beside it; near its top or bottom edge, on a line
// of its own above or below. Everything else works on each image of a row by itself.

// ---- Which image is selected ----

const selectImage = StateEffect.define<number | null>();

/** Where the selected image's embed starts, or null. Moving the cursor clears it. */
export const imageSelection = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(selectImage)) return e.value;
    if (value === null || tr.selection) return null;
    return tr.docChanged ? tr.changes.mapPos(value, 1, MapMode.TrackDel) : value;
  },
});

/** An embed in the note: a whole line, or (with `cell`) one of the embeds of a row. */
export interface FoundEmbed {
  from: number;
  to: number;
  text: string;
  line: Line;
  /** Its place in the row, or -1 when it has the line to itself. */
  cell: number;
  cells: RowCell[] | null;
}

function embedOn(line: Line, cell: number): FoundEmbed | null {
  const cells = rowCells(line.text);
  if (!cells)
    return cell > 0
      ? null
      : { from: line.from, to: line.to, text: line.text, line, cell: -1, cells };
  const c = cells[cell];
  return c
    ? { from: line.from + c.from, to: line.from + c.to, text: c.text, line, cell, cells }
    : null;
}

/** The embed that starts at `at`, as the note is now (null if it's gone). */
export function embedAt(state: EditorState, at: number): FoundEmbed | null {
  if (at > state.doc.length) return null;
  const line = state.doc.lineAt(at);
  const cells = rowCells(line.text);
  const found = embedOn(line, cells ? cells.findIndex((c) => line.from + c.from === at) : -1);
  return found?.from === at ? found : null;
}

/** The embed an image element of the note stands for (its line, and its place in a row). */
const located = new WeakMap<HTMLElement, () => FoundEmbed | null>();

/** The line number of a widget of the note (an image, a row). */
const lineOf = (view: EditorView, widget: HTMLElement) =>
  view.state.doc.lineAt(view.posAtDOM(widget)).number;

/** The image widgets of this editor (not those inside an embedded note's editor). */
const imageWraps = (view: EditorView) =>
  [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-image-embed[data-kind="image"]')].filter(
    (wrap) => wrap.closest(".cm-editor") === view.dom,
  );

/** Outline the selected image, and hide the text cursor while one is selected. */
const showSelection = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {
      this.schedule();
    }
    update(u: { docChanged: boolean; viewportChanged: boolean; startState: EditorState }) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.startState.field(imageSelection, false) !== this.view.state.field(imageSelection, false)
      )
        this.schedule();
    }
    schedule() {
      // After CodeMirror has drawn: a moved image's widget is new.
      this.view.requestMeasure({ key: this, read: () => null, write: () => this.sync() });
    }
    sync() {
      const at = this.view.state.field(imageSelection, false) ?? null;
      this.view.dom.classList.toggle("cm-image-selecting", at !== null);
      for (const wrap of imageWraps(this.view))
        wrap.classList.toggle(
          "cm-image-selected",
          at !== null && located.get(wrap)?.()?.from === at,
        );
    }
  },
);

/** Changes that take line `n` out of the note. With blank lines on both sides, one of
 *  them goes too, so moving an image doesn't leave a gap behind. */
function removeLine(state: EditorState, n: number, keepNext = false) {
  const doc = state.doc;
  const line = doc.line(n);
  const blank = (k: number) => k >= 1 && k <= doc.lines && doc.line(k).text.trim() === "";
  if (!keepNext && blank(n - 1) && blank(n + 1))
    return { from: line.from, to: Math.min(doc.line(n + 1).to + 1, doc.length) };
  if (n < doc.lines) return { from: line.from, to: line.to + 1 };
  if (n > 1) return { from: doc.line(n - 1).to, to: line.to };
  return { from: 0, to: doc.length };
}

/** Changes that take an embed out: its line, or its place in a row and the space by it. */
function removeEmbed(state: EditorState, found: FoundEmbed, keepNext = false) {
  const { cell, cells, line } = found;
  if (!cells) return removeLine(state, line.number, keepNext);
  return cell < cells.length - 1
    ? { from: found.from, to: line.from + cells[cell + 1]!.from }
    : { from: line.from + cells[cell - 1]!.to, to: found.to };
}

/** Delete the embed starting at `at`. */
export function deleteEmbed(view: EditorView, at: number) {
  const found = embedAt(view.state, at);
  if (!found || view.state.readOnly) return;
  view.dispatch({
    changes: removeEmbed(view.state, found),
    effects: selectImage.of(null),
    userEvent: "delete",
  });
}

/**
 * Put embed line `src` (or, with `cell`, that one of its row) after line `after` (0: at the
 * top), moving it or, with `copy`, copying it. Null when that changes nothing. The image
 * stays selected in its new place, and the cursor stays off its line (a line with the
 * cursor shows its text instead).
 */
export function relocateEmbed(
  state: EditorState,
  src: number,
  after: number,
  copy: boolean,
  cell = -1,
): TransactionSpec | null {
  const doc = state.doc;
  if (src < 1 || src > doc.lines || after < 0 || after > doc.lines) return null;
  const inRow = cell >= 0;
  if (!copy && !inRow && (after === src || after === src - 1)) return null;
  const found = inRow ? embedOn(doc.line(src), cell) : null;
  if (inRow && !found?.cells) return null;
  const text = found?.text ?? doc.line(src).text;
  // A blank line between the image and text next to it, so it stays its own paragraph
  // (the line it leaves behind is tidied the same way).
  const isText = (k: number) =>
    k >= 1 && k <= doc.lines && (copy || inRow || k !== src) && doc.line(k).text.trim() !== "";
  const padAbove = isText(after) ? "\n" : "";
  const padBelow = isText(after + 1) ? "\n" : "";
  const insertAt = after === 0 ? 0 : doc.line(after).to;
  const insert = after === 0 ? text + "\n" + padBelow : "\n" + padAbove + text + padBelow;
  const specs = [{ from: insertAt, insert }];
  const gone = copy
    ? null
    : found
      ? removeEmbed(state, found)
      : removeLine(state, src, after === src + 1);
  if (gone) specs.push({ ...gone, insert: "" });
  const changes = state.changes(specs);
  // Counted, not mapped: a mapped position lands after the text when both changes touch.
  const before = gone ? Math.max(0, Math.min(gone.to, insertAt) - gone.from) : 0;
  const at = insertAt - before + (after === 0 ? 0 : 1 + padAbove.length);
  const assoc = after === 0 ? 1 : -1;
  return {
    changes,
    selection: state.selection.map(changes, assoc),
    effects: selectImage.of(at),
    userEvent: copy ? "input.copy" : "move.drop",
    scrollIntoView: false,
  };
}

/**
 * Put the embed starting at `src` beside those on line `row`, as number `index` of them,
 * moving it or, with `copy`, copying it. `sizes` (one for each embed of the new row) makes
 * them fit together. Null when that changes nothing, or line `row` isn't only media.
 */
export function placeBeside(
  state: EditorState,
  src: number,
  row: number,
  index: number,
  copy: boolean,
  sizes: { width: number; height: number }[] | null = null,
): TransactionSpec | null {
  const found = embedAt(state, src);
  if (!found || row < 1 || row > state.doc.lines) return null;
  const line = state.doc.line(row);
  const texts = mediaCells(line.text)?.map((c) => c.text);
  if (!texts || index < 0 || index > texts.length) return null;
  const own = found.line.number === row && !copy ? Math.max(0, found.cell) : null;
  let at = index;
  if (own !== null) {
    if (index === own || index === own + 1) return null;
    texts.splice(own, 1);
    if (index > own) at--;
  }
  texts.splice(at, 0, found.text.trim());
  const fitted =
    own === null && sizes?.length === texts.length
      ? texts.map((text, i) => resizeEmbed(text, sizes[i]!))
      : texts;
  const joined = joinRow(fitted);
  const gone = copy || own !== null ? null : removeEmbed(state, found);
  const changes = state.changes([
    { from: line.from, to: line.to, insert: joined.line },
    ...(gone ? [gone] : []),
  ]);
  const start = line.from - (gone && gone.from < line.from ? gone.to - gone.from : 0);
  return {
    changes,
    selection: state.selection.map(changes),
    effects: selectImage.of(start + joined.starts[at]!),
    userEvent: copy ? "input.copy" : "move.drop",
    scrollIntoView: false,
  };
}

/** Add embeds (new files) to the row, or the single image, on line `row`. */
export function addBeside(
  state: EditorState,
  row: number,
  index: number,
  added: readonly string[],
): TransactionSpec | null {
  if (row < 1 || row > state.doc.lines || !added.length) return null;
  const line = state.doc.line(row);
  const texts = mediaCells(line.text)?.map((c) => c.text);
  if (!texts) return null;
  texts.splice(Math.max(0, Math.min(index, texts.length)), 0, ...added);
  return {
    changes: { from: line.from, to: line.to, insert: joinRow(texts).line },
    userEvent: "input.paste",
  };
}

// ---- Keys and the clipboard while an image is selected ----

const selectionKeys = Prec.highest(
  EditorView.domEventHandlers({
    keydown(e, view) {
      const at = view.state.field(imageSelection, false) ?? null;
      if (at === null || e.target !== view.contentDOM) return false;
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return false;
      // The browser sends keydown before copy/cut: keep the image selected until
      // those handlers copy its embed, rather than acting on the old text cursor.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[cx]$/i.test(e.key)) return false;
      const embed = embedAt(view.state, at);
      if (embed && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        deleteEmbed(view, at);
        return true;
      }
      if (embed && e.key === "Enter") {
        e.preventDefault();
        view.dispatch({ selection: { anchor: embed.to }, effects: selectImage.of(null) });
        return true;
      }
      // Anything else (Escape, arrows, typing) lets go of the image, then goes ahead.
      view.dispatch({ effects: selectImage.of(null) });
      if (e.key === "Escape") {
        e.preventDefault();
        return true;
      }
      return false;
    },
    copy: (e, view) => copyOrCut(e, view, false),
    cut: (e, view) => copyOrCut(e, view, true),
    mousedown(_e, view) {
      // A click in the text lets go of the image (an image's own clicks don't get here).
      if (view.state.field(imageSelection, false) !== null)
        view.dispatch({ effects: selectImage.of(null) });
      return false;
    },
  }),
);

/** Ctrl+C / Ctrl+X on a selected image copy its embed, which pastes back as the image. */
function copyOrCut(e: ClipboardEvent, view: EditorView, cut: boolean) {
  const at = view.state.field(imageSelection, false) ?? null;
  const embed = at === null ? null : embedAt(view.state, at);
  if (!embed || !e.clipboardData) return false;
  e.preventDefault();
  e.clipboardData.setData("text/plain", embed.text);
  if (cut) deleteEmbed(view, embed.from);
  return true;
}

/** Selecting, the outline and the keys for images; part of `embeds()`. */
export const imageSelecting = [imageSelection, showSelection, selectionKeys];

// ---- The right-click menu ----

let closeOpenMenu: (() => void) | null = null;

interface MenuItem {
  label: string;
  icon: LucideIcon;
  run: () => void;
  danger?: boolean;
}

function openMenu(x: number, y: number, items: MenuItem[]) {
  closeOpenMenu?.();
  const menu = document.createElement("div");
  menu.className = "filetree-menu cm-image-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Image");
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  for (const item of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    if (item.danger) b.className = "danger";
    const icon = lucideSvg(item.icon);
    icon.classList.add("menu-icon");
    b.append(icon, item.label);
    b.addEventListener("click", () => {
      close();
      item.run();
    });
    menu.append(b);
  }
  // Clicking the menu keeps the editor focused.
  menu.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  const close = () => {
    menu.remove();
    window.removeEventListener("mousedown", close);
    window.removeEventListener("blur", close);
    window.removeEventListener("scroll", close, true);
    window.removeEventListener("keydown", onKey, true);
    if (closeOpenMenu === close) closeOpenMenu = null;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  window.addEventListener("mousedown", close);
  window.addEventListener("blur", close);
  window.addEventListener("scroll", close, true);
  window.addEventListener("keydown", onKey, true);
  closeOpenMenu = close;
  document.body.append(menu);
  // Keep it in the window.
  const r = menu.getBoundingClientRect();
  if (r.right > window.innerWidth) menu.style.left = `${Math.max(0, x - r.width)}px`;
  if (r.bottom > window.innerHeight) menu.style.top = `${Math.max(0, y - r.height)}px`;
}

// ---- Dragging an image to another line ----

/** Where dropping at (x, y) puts the image: after line `after`, drawn at `y`. */
export function dropTarget(view: EditorView, x: number, y: number) {
  const r = view.dom.getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  const doc = view.state.doc;
  // Measure the line or block (a table, an embed) under the pointer as drawn: the editor's
  // height map leaves out a block widget's margins, which put every drop below a table a
  // little off (T-314).
  const el = renderedBlockAt(view, y);
  if (el) {
    try {
      const block = view.lineBlockAt(view.posAtDOM(el, 0));
      const box = el.getBoundingClientRect();
      return y < box.top + box.height / 2
        ? { after: doc.lineAt(block.from).number - 1, y: box.top }
        : { after: doc.lineAt(block.to).number, y: box.bottom };
    } catch {
      // Not a block of the note: fall back to the height map.
    }
  }
  const top = view.documentTop;
  const block = view.lineBlockAtHeight(y - top);
  return y < top + block.top + block.height / 2
    ? { after: doc.lineAt(block.from).number - 1, y: top + block.top }
    : { after: doc.lineAt(block.to).number, y: top + block.bottom };
}

/** The drawn line or block widget of the note at `y` (the nearer one when `y` is in the
 *  space between two), found by halving; null where nothing of the note is drawn. */
function renderedBlockAt(view: EditorView, y: number): HTMLElement | null {
  const kids = [...view.contentDOM.children].filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.getClientRects().length > 0,
  );
  let lo = 0;
  let hi = kids.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const box = kids[mid]!.getBoundingClientRect();
    if (y < box.top) hi = mid - 1;
    else if (y >= box.bottom) lo = mid + 1;
    else return kids[mid]!.classList.contains("cm-gap") ? null : kids[mid]!;
  }
  const above = kids[hi];
  const below = kids[lo];
  const el =
    above && below
      ? y - above.getBoundingClientRect().bottom < below.getBoundingClientRect().top - y
        ? above
        : below
      : (above ?? below);
  return el && !el.classList.contains("cm-gap") ? el : null;
}

/** Beside an image: number `index` of the media on line `row`, the drop line drawn there. */
export interface BesideSpot {
  row: number;
  index: number;
  x: number;
  top: number;
  height: number;
}

/** Images and players of the note that have a line of their own, and rows of them. */
const MEDIA_BLOCK = ".cm-image-embed, .cm-image-row";

/** What is drawn of each media embed in a block: the image itself, not the room by it. */
const mediaBoxes = (block: HTMLElement) =>
  (block.matches(".cm-image-row") ? [...block.children] : [block]).map((el) =>
    (
      el.querySelector(".cm-image-frame, video, audio, iframe, .cm-image-missing") ?? el
    ).getBoundingClientRect(),
  );

/** Where dropping at (x, y) puts media beside other media: over the middle of an image (or
 *  the room to its side). Null near its top and bottom edges, and everywhere else. */
export function besideTarget(view: EditorView, x: number, y: number): BesideSpot | null {
  const r = view.dom.getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  const block = renderedBlockAt(view, y);
  if (!block?.matches(MEDIA_BLOCK)) return null;
  const boxes = mediaBoxes(block);
  const top = Math.min(...boxes.map((b) => b.top));
  const height = Math.max(...boxes.map((b) => b.bottom)) - top;
  const edge = height * 0.2;
  if (!(height > 0) || y < top + edge || y > top + height - edge) return null;
  const index = boxes.filter((b) => x > b.left + b.width / 2).length;
  const left = boxes[index - 1];
  const right = boxes[index];
  return {
    row: lineOf(view, block),
    index,
    x: left && right ? (left.right + right.left) / 2 : left ? left.right + 5 : right!.left - 5,
    top,
    height,
  };
}

/** Sizes that fit an image drawn as `added` into the media on line `row` (see fitSizes). */
function sizesBeside(view: EditorView, row: number, index: number, added: CellSize) {
  const block = [...view.contentDOM.children].find(
    (el): el is HTMLElement =>
      el instanceof HTMLElement && el.matches(MEDIA_BLOCK) && lineOf(view, el) === row,
  );
  if (!block) return null;
  const images = block.matches(".cm-image-row") ? [...block.children] : [block];
  return fitSizes(
    images.map((el) => drawnSize(view, el.querySelector(".cm-image-frame"))),
    added,
    index,
    block.clientWidth,
    ROW_GAP,
  );
}

/** An image's size on screen, in the note's own pixels. */
function drawnSize(view: EditorView, frame: Element | null): CellSize {
  const r = frame?.getBoundingClientRect();
  return r?.width ? { width: r.width / view.scaleX, height: r.height / view.scaleY } : null;
}

/** The nearest element that scrolls the note up and down. */
function scrollerOf(view: EditorView): HTMLElement {
  for (let el: HTMLElement | null = view.scrollDOM; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))
      return el;
  }
  return view.scrollDOM;
}

const DRAG_START = 5;
const MIN_WIDTH = 24;

/** Space between the images of a row (`gap` of .cm-image-row in editor.css). */
export const ROW_GAP = 12;

/** The images' own sizes, kept so one drawn again (moved, resized) is right at once. */
const naturalSizes = new Map<string, readonly [width: number, height: number]>();

interface RowImage {
  layout(): ImageLayout;
  ratio(): number;
  naturalHeight(): number;
  refresh(): void;
}

/** The images of one row: those with no size of their own are as tall as the others. */
export class ImageRow {
  private readonly images: RowImage[] = [];

  add(image: RowImage) {
    this.images.push(image);
  }

  /** How tall images without a size are: as the smallest that has one, or the smallest. */
  height(): number {
    const sized = this.images.flatMap((image) => {
      const { width, height } = image.layout();
      return height ?? (width ? [width / image.ratio()] : []);
    });
    return Math.min(...(sized.length ? sized : this.images.map((image) => image.naturalHeight())));
  }

  /** `image` has a new size: the others follow. */
  changed(image: RowImage) {
    for (const other of this.images) if (other !== image) other.refresh();
  }
}

export interface ImageActions {
  /** Show the embed's text for editing. */
  editLink(): void;
  /** Open the image itself (in a new tab with Ctrl). */
  open(newTab: boolean): void;
}

/** All transforms belong to this occurrence in the note; the source image is untouched. In
 *  a row, `root` is the row's element and `cell` the image's place in it. */
export function imageTools(
  view: EditorView,
  wrap: HTMLElement,
  img: HTMLImageElement,
  source: string,
  actions: ImageActions,
  place?: { row: ImageRow; root: HTMLElement; cell: number },
): () => void {
  const original = readImageLayout(source).layout;
  let current = structuredClone(original);
  let closed = false;
  const readOnly = view.state.readOnly;
  const box = document.createElement("div");
  box.className = "cm-image-box";
  const frame = document.createElement("div");
  frame.className = "cm-image-frame";
  img.draggable = false;
  frame.append(img);
  box.append(frame);
  const natural = () =>
    img.naturalWidth && img.naturalHeight
      ? ([img.naturalWidth, img.naturalHeight] as const)
      : (naturalSizes.get(img.src) ?? ([400, 300] as const));
  const ratio = (layout: ImageLayout) => {
    const [left, top, right, bottom] = layout.crop;
    const [w, h] = natural();
    return (w * (100 - left - right)) / (h * (100 - top - bottom));
  };
  let shown = current;
  const draw = (layout: ImageLayout) => {
    shown = layout;
    const [left, top, right, bottom] = layout.crop;
    const x = 100 - left - right,
      y = 100 - top - bottom;
    const naturalWidth = place ? place.row.height() * ratio(layout) : (natural()[0] * x) / 100;
    const width = layout.width ?? (layout.height ? layout.height * ratio(layout) : naturalWidth);
    if (place) wrap.style.flexBasis = `${width}px`;
    frame.style.width = `${width}px`;
    frame.style.aspectRatio = String(layout.height ? width / layout.height : ratio(layout));
    img.style.width = `${10000 / x}%`;
    img.style.height = `${10000 / y}%`;
    img.style.left = `${(-100 * left) / x}%`;
    img.style.top = `${(-100 * top) / y}%`;
    if (layout.width) img.width = layout.width;
    else img.removeAttribute("width");
    if (layout.height) img.height = layout.height;
    else img.removeAttribute("height");
    view.requestMeasure();
  };
  const inRow: RowImage = {
    layout: () => shown,
    ratio: () => ratio(shown),
    naturalHeight: () => (natural()[1] * (100 - shown.crop[1] - shown.crop[3])) / 100,
    refresh: () => draw(shown),
  };
  place?.row.add(inRow);
  const preview = (layout: ImageLayout) => {
    draw(layout);
    place?.row.changed(inRow);
  };
  const onLoad = () => {
    if (closed) return;
    if (img.naturalWidth && img.naturalHeight)
      naturalSizes.set(img.src, [img.naturalWidth, img.naturalHeight]);
    preview(current);
  };
  img.addEventListener("load", onLoad);
  /** This image's embed in the note, if it is still what was drawn. */
  const ownEmbed = () => {
    if (closed || !wrap.isConnected) return null;
    const line = view.state.doc.lineAt(view.posAtDOM(place?.root ?? wrap));
    const found = embedOn(line, place?.cell ?? -1);
    return found?.text === source ? found : null;
  };
  located.set(wrap, ownEmbed);
  const commit = (layout: ImageLayout) => {
    if (view.state.readOnly) return false;
    const embed = ownEmbed();
    if (!embed) return false;
    const insert = writeImageLayout(source, layout);
    // The embed is rewritten, so a selected image is selected again on it.
    const selected = view.state.field(imageSelection, false) === embed.from;
    if (insert !== source)
      view.dispatch({
        changes: { from: embed.from, to: embed.to, insert },
        effects: selected ? selectImage.of(embed.from) : [],
      });
    return true;
  };
  const select = () => {
    const embed = ownEmbed();
    if (embed) view.dispatch({ effects: selectImage.of(embed.from) });
  };

  // ---- Crop and exact size (from the right-click menu) ----
  const editor = document.createElement("form");
  editor.className = "cm-image-controls";
  editor.hidden = true;
  editor.setAttribute("aria-label", "Image size and crop");
  const fields: HTMLInputElement[] = [];
  const field = (label: string, initial: number | null, maximum: number, parent: HTMLElement) => {
    const container = document.createElement("label");
    container.textContent = label;
    const input = document.createElement("input");
    input.type = "number";
    input.min = maximum === 9999 ? "1" : "0";
    input.max = String(maximum);
    input.step = maximum === 9999 ? "1" : "0.1";
    input.value = initial === null ? "" : String(initial);
    input.setAttribute("aria-label", label);
    container.append(input);
    parent.append(container);
    fields.push(input);
    return input;
  };
  const button = (label: string, run: () => void, parent: HTMLElement) => {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.addEventListener("click", run);
    parent.append(el);
    return el;
  };
  const dimensions = document.createElement("div");
  dimensions.className = "cm-image-dimensions";
  const width = field("Width (px)", original.width, 9999, dimensions);
  const height = field("Height (px)", original.height, 9999, dimensions);
  const lockLabel = document.createElement("label");
  const lock = document.createElement("input");
  lock.type = "checkbox";
  lock.checked = original.height === null;
  lockLabel.append(lock, document.createTextNode("Keep proportions"));
  const cropFields = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = "Crop edges (%)";
  cropFields.append(legend);
  const crop = ["Left", "Top", "Right", "Bottom"].map((label, i) =>
    field(`${label} crop (%)`, original.crop[i]!, 99.9, cropFields),
  );
  const message = document.createElement("p");
  message.className = "cm-image-message";
  message.setAttribute("role", "status");
  const read = (): ImageLayout | null => {
    if (!fields.every((input) => input.checkValidity())) return null;
    const values = crop.map((input) => (input.value === "" ? NaN : input.valueAsNumber));
    if (!validCrop(values)) return null;
    return {
      width: width.value === "" ? null : width.valueAsNumber,
      height: height.value === "" ? null : height.valueAsNumber,
      crop: values,
    };
  };
  const update = () => {
    const next = read();
    message.textContent = next
      ? "Changes apply to this image in this note. The original stays intact."
      : "Use dimensions from 1–9999 px and leave some image visible on both axes.";
    if (next) {
      current = next;
      preview(next);
    }
  };
  width.addEventListener("input", () => {
    // A width alone already preserves the original cropped proportions.
    if (lock.checked) height.value = "";
    update();
  });
  height.addEventListener("input", () => {
    if (lock.checked && height.value && height.checkValidity())
      width.value = String(
        Math.max(1, Math.min(9999, Math.round(height.valueAsNumber * ratio(current)))),
      );
    update();
  });
  lock.addEventListener("change", () => {
    if (lock.checked) height.value = "";
    update();
  });
  crop.forEach((input) => input.addEventListener("input", update));
  const formActions = document.createElement("div");
  formActions.className = "cm-image-tools";
  button(
    "Reset size and crop",
    () => {
      width.value = height.value = "";
      crop.forEach((input) => {
        input.value = "0";
      });
      lock.checked = true;
      update();
    },
    formActions,
  );
  const cancel = () => {
    current = structuredClone(original);
    preview(current);
    editor.hidden = true;
    view.focus();
    view.requestMeasure();
  };
  button("Cancel", cancel, formActions);
  const apply = document.createElement("button");
  apply.type = "submit";
  apply.textContent = "Apply image changes";
  formActions.append(apply);
  editor.append(dimensions, lockLabel, cropFields, message, formActions);
  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    const next = read();
    if (!next) {
      update();
      return;
    }
    if (!commit(next))
      message.textContent = "The image link changed. Reopen its controls and try again.";
    else {
      editor.hidden = true;
      view.requestMeasure();
    }
  });
  editor.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  });
  const openControls = () => {
    width.value = original.width === null ? "" : String(original.width);
    height.value = original.height === null ? "" : String(original.height);
    crop.forEach((input, i) => {
      input.value = String(original.crop[i]);
    });
    lock.checked = original.height === null;
    editor.hidden = false;
    update();
    width.focus();
    view.requestMeasure();
  };

  // ---- Resizing by the handles ----
  const badge = document.createElement("div");
  badge.className = "cm-image-size";
  badge.hidden = true;
  let resizing: { stop: () => void } | null = null;
  const startResize = (e: PointerEvent, handle: string) => {
    const startWidth =
      frame.getBoundingClientRect().width || current.width || img.naturalWidth || 400;
    const startHeight = frame.getBoundingClientRect().height || current.height || 0;
    const shape = current.height && current.width ? current.height / current.width : null;
    const dirX = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
    const dirY = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
    const proportion = startHeight > 0 ? startWidth / startHeight : ratio(current);
    // Not wider than the text column (it would only show that wide), less the row's others.
    let column = view.contentDOM.clientWidth;
    if (place && column > 0) {
      column = place.root.clientWidth;
      for (const other of place.root.children)
        if (other !== wrap) column -= other.getBoundingClientRect().width / view.scaleX + ROW_GAP;
      column = Math.max(column, startWidth);
    }
    const max = Math.min(9999, column > 0 ? column : 9999);
    let next: ImageLayout | null = null;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      ev.preventDefault();
      const dx = (ev.clientX - e.clientX) * dirX;
      const dy = (ev.clientY - e.clientY) * dirY * proportion;
      const grow = dirY === 0 ? dx : dirX === 0 ? dy : Math.abs(dx) >= Math.abs(dy) ? dx : dy;
      const w = Math.round(Math.max(MIN_WIDTH, Math.min(max, startWidth + grow)));
      next = { ...current, width: w, height: shape ? Math.max(1, Math.round(w * shape)) : null };
      preview(next);
      badge.hidden = false;
      badge.textContent = `${w} × ${Math.round(next.height ?? w / ratio(next))}`;
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", abort);
      window.removeEventListener("keydown", onKey, true);
      wrap.classList.remove("cm-image-resizing");
      badge.hidden = true;
      resizing = null;
    };
    const abort = () => {
      stop();
      preview(current);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      stop();
      if (!next || next.width === original.width) return preview(current);
      if (commit(next)) current = next;
      else preview(current);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      abort();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", abort);
    window.addEventListener("keydown", onKey, true);
    wrap.classList.add("cm-image-resizing");
    resizing = { stop: abort };
  };
  if (!readOnly) {
    for (const handle of ["nw", "ne", "sw", "se", "w", "e"]) {
      const el = document.createElement("div");
      el.className = "cm-image-handle";
      el.dataset.handle = handle;
      el.setAttribute("aria-hidden", "true");
      el.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || resizing) return;
        e.preventDefault();
        e.stopPropagation();
        view.focus();
        select();
        startResize(e, handle);
      });
      box.append(el);
    }
    box.append(badge);
  }

  // ---- Selecting, opening and dragging the image ----
  let dragging: { stop: () => void } | null = null;
  const startDrag = (e: PointerEvent) => {
    let started = false;
    let x = e.clientX,
      y = e.clientY,
      copy = false,
      frameId: number | undefined;
    const marker = document.createElement("div");
    marker.className = "cm-image-drop-line";
    const ghost = document.createElement("img");
    ghost.className = "cm-image-ghost";
    ghost.src = img.src;
    ghost.alt = "";
    const scroller = scrollerOf(view);
    /** Where the image would go now, or null where that changes nothing. */
    const target = () => {
      const src = ownEmbed();
      if (!src) return null;
      const n = src.line.number;
      const beside = besideTarget(view, x, y);
      if (beside) {
        const own = Math.max(0, src.cell);
        const still = beside.row === n && (beside.index === own || beside.index === own + 1);
        return still && !copy ? null : { src, beside, line: null };
      }
      const line = dropTarget(view, x, y);
      if (!line) return null;
      const still = src.cell < 0 && (line.after === n || line.after === n - 1);
      return still && !copy ? null : { src, beside: null, line };
    };
    const show = () => {
      const to = target();
      marker.hidden = !to;
      marker.classList.toggle("beside", !!to?.beside);
      if (to?.beside) {
        marker.style.left = `${to.beside.x - 1}px`;
        marker.style.width = "";
        marker.style.top = `${to.beside.top}px`;
        marker.style.height = `${to.beside.height}px`;
      } else if (to) {
        const r = view.contentDOM.getBoundingClientRect();
        marker.style.left = `${r.left}px`;
        marker.style.width = `${r.width}px`;
        marker.style.top = `${to.line.y - 1}px`;
        marker.style.height = "";
      }
      ghost.style.left = `${x + 12}px`;
      ghost.style.top = `${y + 12}px`;
      ghost.classList.toggle("copy", copy);
      document.body.classList.toggle("cm-image-drag-copy", copy);
    };
    // Scroll while held near the top or bottom of the note.
    const tick = () => {
      const r = scroller.getBoundingClientRect();
      const edge = Math.min(40, r.height / 4);
      const step = y < r.top + edge ? -12 : y > r.bottom - edge ? 12 : 0;
      if (step) {
        scroller.scrollTop += step;
        show();
      }
      frameId = requestAnimationFrame(tick);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      if (ev.pointerType === "mouse" && (ev.buttons & 1) === 0) return stop();
      x = ev.clientX;
      y = ev.clientY;
      copy = ev.ctrlKey || ev.altKey || ev.metaKey;
      if (!started) {
        if (Math.hypot(x - e.clientX, y - e.clientY) < DRAG_START) return;
        started = true;
        wrap.classList.add("cm-image-dragging");
        document.body.classList.add("cm-image-drag-active");
        document.body.append(marker, ghost);
        frameId = requestAnimationFrame(tick);
      }
      ev.preventDefault();
      show();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const wasDragging = started;
      x = ev.clientX;
      y = ev.clientY;
      copy = ev.ctrlKey || ev.altKey || ev.metaKey;
      const to = wasDragging ? target() : null;
      const drawn = drawnSize(view, frame);
      stop();
      if (!to || view.state.readOnly) return;
      const { src, beside } = to;
      const spec = beside
        ? placeBeside(
            view.state,
            src.from,
            beside.row,
            beside.index,
            copy,
            sizesBeside(view, beside.row, beside.index, drawn),
          )
        : relocateEmbed(view.state, src.line.number, to.line.after, copy, src.cell);
      if (spec) view.dispatch(spec);
      view.focus();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        stop();
      } else if (started && ["Control", "Alt", "Meta"].includes(ev.key)) {
        copy = ev.type === "keydown";
        show();
      }
    };
    const stop = () => {
      if (frameId !== undefined) cancelAnimationFrame(frameId);
      marker.remove();
      ghost.remove();
      wrap.classList.remove("cm-image-dragging");
      document.body.classList.remove("cm-image-drag-active", "cm-image-drag-copy");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", stop);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      dragging = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    dragging = { stop };
  };
  frame.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    // Keep the click off CodeMirror (no cursor into the embed's text) and the webview's
    // own image dragging; the editor keeps the keyboard for Delete, Enter and Ctrl+C.
    e.preventDefault();
    view.focus();
    select();
    if (!view.state.readOnly && !dragging && !resizing) startDrag(e);
  });
  /** The menu's ways to lay images out together, without dragging. */
  const layoutItems = (): MenuItem[] => {
    const embed = ownEmbed();
    if (!embed) return [];
    const run = (make: (src: FoundEmbed) => TransactionSpec | null) => () => {
      const src = ownEmbed();
      const spec = src && make(src);
      if (spec) view.dispatch(spec);
      view.focus();
    };
    const { cell, cells, line } = embed;
    if (cells) {
      const beside = (index: number) =>
        run((src) => placeBeside(view.state, src.from, src.line.number, index, false));
      return [
        ...(cell > 0 ? [{ label: "Move left", icon: ArrowLeft, run: beside(cell - 1) }] : []),
        ...(cell < cells.length - 1
          ? [{ label: "Move right", icon: ArrowRight, run: beside(cell + 2) }]
          : []),
        {
          label: "Move to its own line",
          icon: Rows2,
          run: run((src) =>
            relocateEmbed(view.state, src.line.number, src.line.number, false, src.cell),
          ),
        },
      ];
    }
    let above = line.number - 1;
    while (above > 0 && !view.state.doc.line(above).text.trim()) above--;
    const count = above > 0 ? mediaCells(view.state.doc.line(above).text)?.length : 0;
    if (!count) return [];
    return [
      {
        label: "Place beside image above",
        icon: Columns2,
        run: run((src) =>
          placeBeside(
            view.state,
            src.from,
            above,
            count,
            false,
            sizesBeside(view, above, count, drawnSize(view, frame)),
          ),
        ),
      },
    ];
  };
  frame.addEventListener("dblclick", (e) => {
    e.preventDefault();
    actions.open(e.ctrlKey || e.metaKey);
  });
  frame.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    view.focus();
    select();
    const editable = !view.state.readOnly;
    const sized =
      original.width !== null ||
      original.height !== null ||
      original.crop.some((n, i) => n !== DEFAULT_IMAGE_LAYOUT.crop[i]);
    const items: MenuItem[] = [
      { label: "Open image", icon: ExternalLink, run: () => actions.open(false) },
      { label: "Edit link", icon: SquarePen, run: actions.editLink },
      {
        label: "Copy embed",
        icon: Copy,
        run: () => void navigator.clipboard?.writeText(source).catch(() => {}),
      },
    ];
    if (editable) {
      items.push(...layoutItems());
      items.push({ label: "Crop and exact size…", icon: Crop, run: openControls });
      if (sized)
        items.push({
          label: "Reset size and crop",
          icon: RotateCcw,
          run: () => void commit(DEFAULT_IMAGE_LAYOUT),
        });
      items.push({
        label: "Delete image",
        icon: Trash2,
        danger: true,
        run: () => {
          const embed = ownEmbed();
          if (embed) deleteEmbed(view, embed.from);
        },
      });
    }
    openMenu(e.clientX, e.clientY, items);
  });
  wrap.replaceChildren(box, editor);
  wrap.classList.toggle("cm-image-editable", !readOnly);
  // Controls are outside CodeMirror's editable text and keep native input events.
  wrap.contentEditable = "false";
  preview(current);
  return () => {
    closed = true;
    dragging?.stop();
    resizing?.stop();
    img.removeEventListener("load", onLoad);
  };
}
