import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import {
  Bold,
  Grid3x3,
  Hand,
  Heading,
  House,
  ImagePlus,
  Italic,
  ListChecks,
  Maximize,
  PaintBucket,
  Shapes,
  StickyNote,
  Redo2,
  RectangleHorizontal,
  Table2,
  Undo2,
  SquareSlash,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { backend, isBackendError } from "../../ipc";
import { readClipboardText } from "../../ipc/clipboard";
import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { attachmentDir, isImagePath, isWebUrl, pastedFileName } from "../../lib/attachments";
import {
  addAll,
  addItem,
  type Board as BoardData,
  type BoardItem,
  type ButtonItem,
  buttonWidth,
  CELL,
  cellName,
  changeTable,
  clearDrop,
  type Clip,
  clipAt,
  contentBounds,
  copyClip,
  deleteRect,
  emptyBoard,
  freeSpot,
  type ImageItem,
  indexCells,
  inRect,
  insertTableCol,
  insertTableRow,
  isInside,
  itemsIn,
  itemText,
  key,
  moveRect,
  newId,
  newTable,
  NewerBoardError,
  parseBoard,
  parseClip,
  parseKey,
  parseTsv,
  pasteRows,
  type Pos,
  type Rect,
  rectOf,
  rectToTsv,
  removeItem,
  reorderItem,
  serializeBoard,
  setBackground,
  setCell,
  setPattern,
  setTableCell,
  setTableColWidth,
  type SectionItem,
  type TableItem,
  tableColAt,
  tableColLeft,
  textOver,
  updateItem,
} from "../../lib/board";
import { type ControlItem, rectOfItem } from "../../lib/boardControls";
import { PATH_MIME } from "../../lib/fileKinds";
import { droppedPaths } from "../filetree/treeDrop";
import { allCommands, shortcutLabel } from "../commands/registry";
import { followLink } from "../commands/actions";
import { ConvertButton } from "../convert/ConvertMenu";
import { DocBanner } from "../files/DocBanner";
import { STATUS_TEXT, useFileDocument } from "../files/useFileDocument";
import { currentVault } from "../files/unsavedWork";
import { COMMAND_MENU_EVENT, getCellEditor } from "../editor/activeEditor";
import { openCommandMenu } from "../editor/quickCommands";
import { PopupMenu } from "../filetree/PopupMenu";
import { backdrop, Scheme, schemeOf, useBackgroundStyle } from "./background";
import { BackgroundPicker } from "./BackgroundPicker";
import { BoardMenu } from "./BoardMenu";
import CellEditor from "./CellEditor";
import { blockSize, linesOf, isBlock } from "./richText";
import { ItemPanel } from "./ItemPanel";
import { box } from "./drawing";
import { ElementItems } from "./ElementItems";
import { type ElementId, elementLabel, elementSize, newElement } from "./elements";
import { FarText } from "./FarText";
import {
  CellsLayer,
  type Corner,
  type Edit,
  type ItemEvents,
  type ItemSelection,
  ItemsLayer,
  type Moving,
} from "./layers";
import { checkTask, cycleHeading, headingLevel, toggleMark, toggleTasks } from "./textFormat";
import { keepTimers, timerKey, toggleTimer } from "./timers";
import "../ai/ai.css";
import "./board.css";

// Freeform (T-345, called Board until T-354): an endless sheet of invisible square cells.
// Click anywhere and type; drag text and items about; buttons, images and tables snap to
// the cells. The drawing itself is in layers.tsx.

const HISTORY = 200;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 3;
/** Pointer travel (px) before a press becomes a drag. */
const DRAG_SLOP = 4;
/** What is drawn grows by whole blocks of this many cells, so most scroll steps only move
 *  what is already there. */
const BLOCK = 8;
/** Below this zoom, text is too small to read and is painted as a picture. */
const FAR = 0.4;
/** Dragging this near an edge (px) scrolls, at most this fast (px per frame). */
const EDGE = 32;
const EDGE_SPEED = 14;
/** Copied text and items, for pasting into this or another freeform. */
const CLIP_MIME = "application/x-axis-freeform";
const LINES_KEY = "axis.board.lines";

/** The last copy, for "Paste" in the menu: only plain text can be read back there. */
let lastCopy: { text: string; clip: Clip } | null = null;

interface Doc {
  board: BoardData;
  undo: BoardData[];
  redo: BoardData[];
  /** The field being typed in, and when it last changed. */
  typing?: { field: string; at: number };
}

/** What the keyboard acts on: a range of cells, or an item (with a table cell). */
type Selection = { kind: "cells"; anchor: Pos; focus: Pos } | ({ kind: "item" } & ItemSelection);

/** The top-left corner on screen is board pixel (`x`, `y`) at 100% zoom. */
interface View {
  x: number;
  y: number;
  zoom: number;
}

/** Where a press started, on screen and on the board (which may scroll meanwhile). */
interface Press {
  sx: number;
  sy: number;
  bx: number;
  by: number;
  moved: boolean;
}

type Gesture =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | (Press & { kind: "select" })
  /** Moving text, or everything in the selected area; `item` is the one pressed, if any. */
  | (Press & {
      kind: "area";
      rect: Rect;
      at: Pos;
      item?: string;
      run?: boolean;
      /** The item itself is dragged, and stays selected: a section. */
      keep?: boolean;
    })
  /** `cell`: a table held by one of its cells, which a press without a drag picks. */
  | (Press & { kind: "item"; id: string; run: boolean; cell?: boolean })
  | (Press & { kind: "size"; item: BoardItem; corner: Corner })
  | (Press & { kind: "column"; table: TableItem; col: number });

/** What a drag shows until it is let go. */
interface Drag extends Moving {
  /** Whole cells it would move by. */
  dc: number;
  dr: number;
  /** The cells under the pointer: text settles further down when those are taken. */
  at?: Pos;
}

const titleOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.axboard$/i, "");
/** Where the board was scrolled to, per vault and file. */
const viewKey = (path: string) => `axis.board.view:${currentVault() ?? ""}:${path}`;
const describe = (e: unknown) => (isBackendError(e) ? e.message : String(e));
const HOME: View = { x: -CELL, y: -CELL, zoom: 1 };
const cellSel = (p: Pos, focus = p): Selection => ({ kind: "cells", anchor: p, focus });
const isArea = (x: Rect) => x.c0 !== x.c1 || x.r0 !== x.r1;

function loadView(path: string): View {
  try {
    const v = JSON.parse(localStorage.getItem(viewKey(path)) ?? "null") as View | null;
    if (v && [v.x, v.y, v.zoom].every(Number.isFinite)) return v;
  } catch {
    // Fall through to the default.
  }
  return HOME;
}

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** The same callbacks for the life of the component, always running the latest ones. */
function useStable<T extends object>(latest: T): T {
  const ref = useRef(latest);
  useLayoutEffect(() => {
    ref.current = latest;
  });
  // The callbacks read the ref when they run, not while rendering.
  const [stable] = useState(
    // eslint-disable-next-line react-hooks/refs
    () =>
      Object.fromEntries(
        Object.keys(latest).map((k) => [
          k,
          (...args: unknown[]) =>
            (ref.current as Record<string, (...a: unknown[]) => unknown>)[k]!(...args),
        ]),
      ) as T,
  );
  return stable;
}

/** Which of the checkboxes in `el` the pointer is on, or -1. */
function checkboxAt(el: Element | null, x: number, y: number): number {
  // A quiz in the cell has checkboxes of its own.
  const boxes = [
    ...(el?.querySelectorAll("input[type=checkbox]:not(.board-rich *), .cm-lp-task") ?? []),
  ];
  return boxes.findIndex((b) => {
    const r = b.getBoundingClientRect();
    return (
      r.width > 0 && x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3
    );
  });
}

const onLink = (t: Element) => t.closest("a, .inline-wikilink, .inline-weblink") !== null;

export function Board({ path }: { path: string }) {
  const [docState, setDocState] = useState<Doc>(() => ({
    board: emptyBoard(),
    undo: [],
    redo: [],
  }));
  const { board } = docState;
  const [parseError, setParseError] = useState<string | null>(null);
  const [newerFormat, setNewerFormat] = useState(false);
  const file = useFileDocument(path, () => serializeBoard(board), parseError === null);
  const { markDirty } = file;
  const readOnly = parseError !== null;

  const [seenVersion, setSeenVersion] = useState(0);
  if (file.loadVersion !== seenVersion && file.text !== null) {
    setSeenVersion(file.loadVersion);
    try {
      setDocState({ board: parseBoard(file.text), undo: [], redo: [] });
      setParseError(null);
      setNewerFormat(false);
    } catch (e) {
      setParseError(e instanceof Error ? e.message : String(e));
      setNewerFormat(e instanceof NewerBoardError);
    }
  }

  const [view, setViewState] = useState<View>(() => loadView(path));
  const viewRef = useRef(view);
  const setView = (v: View) => {
    viewRef.current = v;
    setViewState(v);
  };
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [sel, setSel] = useState<Selection>(() => cellSel({ c: 0, r: 0 }));
  const [edit, setEdit] = useState<Edit | null>(null);
  /** False from the moment an edit ends, saved or cancelled. */
  const typing = useRef(false);
  const [showLines, setShowLines] = useState(() => localStorage.getItem(LINES_KEY) === "1");
  const [hand, setHand] = useState(false);
  /** Space is held: the pointer pans, as with the hand tool. */
  const [space, setSpace] = useState(false);
  const panning = hand || space;
  const [drag, setDragState] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDrag = (d: Drag | null) => {
    dragRef.current = d;
    setDragState(d);
  };
  /** The item whose settings panel is open. */
  const [panelFor, setPanelFor] = useState<string | null>(null);
  /** Counts up each time the keyboard goes to the panel's first field; 0 when it stays. */
  const [panelFocus, setPanelFocus] = useState(0);
  const openPanel = (id: string, keys: boolean) => {
    setPanelFor(id);
    setPanelFocus((n) => (keys ? n + 1 : 0));
  };
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [elementMenu, setElementMenu] = useState<{ x: number; y: number } | null>(null);
  const elementButton = useRef<HTMLSpanElement>(null);
  const [pickingBackground, setPickingBackground] = useState(false);
  const backgroundStyle = useBackgroundStyle(board.background);
  const bodyRef = useRef<HTMLDivElement>(null);
  const hoverRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointer = useRef({ x: 0, y: 0, shift: false });
  const frame = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => localStorage.setItem(viewKey(path), JSON.stringify(view)), 300);
    return () => clearTimeout(t);
  }, [path, view]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth || 800, h: el.clientHeight || 600 });
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // A timer that is deleted, or set to another length, stops.
  const loaded = file.text !== null && !readOnly;
  useEffect(() => {
    if (!loaded) return;
    const timers = board.items.filter((i) => i.kind === "control" && i.control === "timer");
    keepTimers(timerKey(path, ""), new Map(timers.map((i) => [i.id, (i as ControlItem).value])));
  }, [loaded, path, board.items]);

  useEffect(() => {
    if (!space) return;
    const end = () => setSpace(false);
    const up = (e: KeyboardEvent) => e.key === " " && end();
    window.addEventListener("keyup", up);
    window.addEventListener("blur", end);
    return () => {
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", end);
    };
  }, [space]);

  // Wheel pans in every direction; Ctrl+wheel (or a pinch) zooms around the pointer. (Not
  // passive, so the page itself never scrolls.)
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        // A pinch sends many small steps, a mouse wheel few big ones.
        const d = Math.max(-120, Math.min(120, e.deltaY));
        const z = clampZoom(v.zoom * Math.exp(-d / (Math.abs(d) < 40 ? 100 : 400)));
        zoomAt(z, e.clientX - r.left, e.clientY - r.top);
        return;
      }
      if (e.target instanceof Element && e.target.closest(".board-panel")) return;
      e.preventDefault();
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      setView({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // zoomAt works from refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Coordinates ----

  /** The board pixel under a point on screen. */
  const pointAt = (clientX: number, clientY: number) => {
    const r = bodyRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: v.x + (clientX - r.left) / v.zoom, y: v.y + (clientY - r.top) / v.zoom };
  };
  const cellAt = (clientX: number, clientY: number): Pos => {
    const p = pointAt(clientX, clientY);
    return { c: Math.floor(p.x / CELL), r: Math.floor(p.y / CELL) };
  };

  function zoomAt(zoom: number, sx: number, sy: number) {
    const v = viewRef.current;
    // Keep the board point under (sx, sy) where it is.
    const bx = v.x + sx / v.zoom;
    const by = v.y + sy / v.zoom;
    setView({ zoom, x: bx - sx / zoom, y: by - sy / zoom });
  }
  const zoomStep = (dir: 1 | -1) =>
    zoomAt(
      clampZoom(Math.round(viewRef.current.zoom * (dir > 0 ? 1.2 : 1 / 1.2) * 100) / 100),
      size.w / 2,
      size.h / 2,
    );

  /** Scroll just enough to show cells c0..c1 × r0..r1. */
  const reveal = (c0: number, r0: number, c1 = c0, r1 = r0) => {
    const v = viewRef.current;
    const w = size.w / v.zoom;
    const h = size.h / v.zoom;
    let { x, y } = v;
    if (c0 * CELL < x) x = c0 * CELL - CELL;
    else if ((c1 + 1) * CELL > x + w) x = Math.min(c0 * CELL - CELL, (c1 + 2) * CELL - w);
    if (r0 * CELL < y) y = r0 * CELL - CELL;
    else if ((r1 + 1) * CELL > y + h) y = Math.min(r0 * CELL - CELL, (r1 + 2) * CELL - h);
    if (x !== v.x || y !== v.y) setView({ ...v, x, y });
  };

  /** Zoom and scroll so that everything is on screen (never closer than 100%). */
  const showAll = () => {
    const b = contentBounds(board, true, blockSize);
    if (!b) return setView(HOME);
    const w = (b.c1 - b.c0 + 3) * CELL;
    const h = (b.r1 - b.r0 + 3) * CELL;
    const zoom = clampZoom(Math.min(1, size.w / w, size.h / h));
    setView({
      zoom,
      x: (b.c0 - 1) * CELL - Math.max(0, (size.w / zoom - w) / 2),
      y: (b.r0 - 1) * CELL - Math.max(0, (size.h / zoom - h) / 2),
    });
  };

  // ---- Mutations (undoable) ----

  /** Change the board. Changes to the same `field` within a second of each other (typing a
   *  button's name) are one undo step. */
  const apply = (fn: (b: BoardData) => BoardData, field?: string) => {
    if (readOnly) return;
    const now = Date.now();
    setDocState((d) => {
      const next = fn(d.board);
      if (next === d.board) return d;
      markDirty(() => serializeBoard(next));
      const typing = !!field && d.typing?.field === field && now - d.typing.at < 1000;
      return {
        board: next,
        undo: typing ? d.undo : [...d.undo.slice(-HISTORY + 1), d.board],
        redo: [],
        typing: field ? { field, at: now } : undefined,
      };
    });
  };

  /** Change one table, however it looks by then. */
  const applyTable = (id: string, fn: (t: TableItem) => TableItem) =>
    apply((b) => changeTable(b, id, fn));

  const undo = () =>
    setDocState((d) => {
      const prev = d.undo.at(-1);
      if (!prev || readOnly) return d;
      markDirty(() => serializeBoard(prev));
      return { board: prev, undo: d.undo.slice(0, -1), redo: [...d.redo, d.board] };
    });
  const redo = () =>
    setDocState((d) => {
      const next = d.redo.at(-1);
      if (!next || readOnly) return d;
      markDirty(() => serializeBoard(next));
      return { board: next, undo: [...d.undo, d.board], redo: d.redo.slice(0, -1) };
    });

  const index = useMemo(() => indexCells(board.cells, linesOf), [board.cells]);
  const blocks = useMemo(() => index.tall.filter((t) => isBlock(t.text)).length, [index]);
  const itemById = (id: string) => board.items.find((i) => i.id === id);
  const selItem = sel.kind === "item" ? itemById(sel.id) : undefined;
  const focusCell: Pos =
    sel.kind === "cells" ? sel.focus : selItem ? { c: selItem.c, r: selItem.r } : { c: 0, r: 0 };
  const range = useMemo(() => (sel.kind === "cells" ? rectOf(sel.anchor, sel.focus) : null), [sel]);
  /** The selected area when it is more than one cell. */
  const area = range && isArea(range) ? range : null;

  // ---- Editing text ----

  const rawOf = (e: Pick<Edit, "cell" | "table" | "sticky">) => {
    if (e.cell) return board.cells[key(e.cell.c, e.cell.r)] ?? "";
    if (e.sticky) {
      const i = itemById(e.sticky);
      return i?.kind === "sticky" ? i.text : "";
    }
    const t = e.table && itemById(e.table.id);
    return t?.kind === "table" ? (t.cells[e.table!.row]?.[e.table!.col] ?? "") : "";
  };

  /** The cell (or table cell, or sticky note) the keyboard is on, as an edit target. */
  const target = (): Pick<Edit, "cell" | "table" | "sticky"> | null => {
    if (sel.kind === "cells") return { cell: sel.focus };
    if (selItem?.kind === "sticky") return { sticky: selItem.id };
    if (selItem?.kind === "table" && sel.row !== undefined && sel.col !== undefined)
      return { table: { id: selItem.id, row: sel.row, col: sel.col } };
    return null;
  };

  const beginEdit = (
    initial?: string,
    from: Edit["from"] = "cell",
    quick = initial !== undefined,
    menu = false,
  ) => {
    if (readOnly) return;
    const t = target();
    if (!t) return;
    if (t.cell) {
      setSel(cellSel(t.cell));
      if (from === "cell") reveal(t.cell.c, t.cell.r);
    }
    typing.current = true;
    setEdit({ ...t, value: initial ?? rawOf(t), quick, from, menu });
  };

  /** Put the text in its cell (or table cell), still being edited or not. */
  const keepText = (e: Edit, value: string) => {
    if (value === rawOf(e)) return;
    if (e.cell) apply((b) => setCell(b, e.cell!, value));
    else if (e.sticky) writeSticky(e.sticky, () => value);
    else if (e.table) {
      const { id, row, col } = e.table;
      applyTable(id, (t) => setTableCell(t, row, col, value));
    }
  };

  /** Change a sticky note's text; it gets taller when the text being typed is. */
  const writeSticky = (id: string, fn: (text: string) => string) => {
    const typed = bodyRef.current?.querySelector(".board-edit.in-sticky .cm-content");
    const rows = typed ? Math.ceil((typed.scrollHeight + STICKY_PADDING) / CELL) : 0;
    apply((b) => {
      const i = b.items.find((x) => x.id === id);
      return i?.kind === "sticky"
        ? updateItem(b, id, { text: fn(i.text), h: Math.max(i.h, Math.min(rows, 500)) })
        : b;
    });
  };

  const commitEdit = (e = edit) => {
    // Moving the focus on also ends an edit, before the view has caught up.
    if (!e || !typing.current) return;
    typing.current = false;
    setEdit(null);
    keepText(e, e.value);
  };

  const cancelEdit = () => {
    typing.current = false;
    setEdit(null);
  };

  /** Change the text being edited from outside its editor. */
  const rewrite = (value: string) =>
    setEdit((e) => e && { ...e, value, quick: false, rev: (e.rev ?? 0) + 1 });

  const focusBody = () => bodyRef.current?.focus({ preventScroll: true });

  /** The filled cells in the selection, as their text. */
  const selectedText = (): string[] => {
    const t = target();
    if (t?.table || t?.sticky) return [rawOf(t)].filter(Boolean);
    if (!range) return [];
    if (!area) return [rawOf(t!)].filter(Boolean);
    return Object.entries(board.cells)
      .filter(([k]) => inRect(parseKey(k)!, area))
      .map(([, text]) => text);
  };

  /** Style the text being typed, or all the selected text; on an empty cell, start typing
   *  with `empty`. */
  const format = (fn: (text: string) => string, empty?: string) => {
    if (readOnly) return;
    if (edit) return rewrite(fn(edit.value) || (empty ?? ""));
    const t = target();
    if (t && !selectedText().length) {
      if (empty) beginEdit(empty, "cell", false);
      return;
    }
    if (t?.sticky) return writeSticky(t.sticky, fn);
    if (t?.table) {
      const { id, row, col } = t.table;
      applyTable(id, (x) => setTableCell(x, row, col, fn(x.cells[row]?.[col] ?? "")));
    } else if (range)
      apply((b) => {
        const cells = { ...b.cells };
        for (const [k, text] of Object.entries(b.cells))
          if (inRect(parseKey(k)!, range)) cells[k] = fn(text);
        return { ...b, cells };
      });
  };
  const bold = () => format((s) => toggleMark(s, "**"));
  const italic = () => format((s) => toggleMark(s, "*"));
  const heading = () => format(cycleHeading, "# ");
  const checkbox = () => format(toggleTasks, "- [ ] ");

  // ---- Selection movement ----

  const moveCells = (dc: number, dr: number, extend: boolean) => {
    if (sel.kind !== "cells") return;
    const focus = { c: sel.focus.c + dc, r: sel.focus.r + dr };
    setSel(cellSel(extend ? sel.anchor : focus, focus));
    reveal(focus.c, focus.r);
  };

  const selectInTable = (t: TableItem, row: number, col: number) => {
    setSel({ kind: "item", id: t.id, row, col });
    const c = t.c + tableColLeft(t, col);
    reveal(c, t.r + row, c + (t.widths[col] ?? 1) - 1);
  };

  /** Move within a table; stepping off its edge goes back to the board's cells. */
  const moveInTable = (t: TableItem, row: number, col: number, dc: number, dr: number) => {
    const nr = row + dr;
    const nc = col + dc;
    if (nr >= 0 && nr < t.cells.length && nc >= 0 && nc < t.widths.length)
      return selectInTable(t, nr, nc);
    const left = t.c + tableColLeft(t, Math.min(Math.max(nc, 0), t.widths.length - 1));
    const out =
      dc < 0
        ? { c: t.c - 1, r: t.r + row }
        : dc > 0
          ? { c: t.c + t.w, r: t.r + row }
          : dr < 0
            ? { c: left, r: t.r - 1 }
            : { c: left, r: t.r + t.h };
    setSel(cellSel(out));
    reveal(out.c, out.r);
  };

  const step = (dc: number, dr: number, extend = false) => {
    if (sel.kind === "cells") return moveCells(dc, dr, extend);
    if (selItem?.kind === "table" && sel.row !== undefined && sel.col !== undefined)
      return moveInTable(selItem, sel.row, sel.col, dc, dr);
    if (selItem?.kind === "section" && !readOnly && !extend) {
      const x = rectOfItem(selItem);
      apply((b) => (clearDrop(b, x, dc, dr) === dr ? moveRect(b, x, dc, dr) : b));
      reveal(selItem.c + dc, selItem.r + dr);
      return;
    }
    if (selItem && !readOnly && !extend) {
      apply((b) => updateItem(b, selItem.id, { c: selItem.c + dc, r: selItem.r + dr }));
      reveal(selItem.c + dc, selItem.r + dr, selItem.c + dc + selItem.w - 1, selItem.r + dr);
    }
  };

  /** Tab: the next cell. In a table it goes on to the next row, and adds one at the end. */
  const tab = (dir: 1 | -1) => {
    if (selItem?.kind !== "table" || sel.kind !== "item" || sel.row === undefined)
      return step(dir, 0);
    const cols = selItem.widths.length;
    const at = sel.row * cols + (sel.col ?? 0) + dir;
    if (at < 0) return step(-1, 0);
    const row = Math.floor(at / cols);
    if (row >= selItem.cells.length) {
      if (readOnly || selItem.cells.length >= 500) return step(1, 0);
      applyTable(selItem.id, (t) => insertTableRow(t, t.cells.length));
    }
    selectInTable(selItem, row, at % cols);
  };

  // ---- Items ----

  /** Where a new `w`×`h` thing goes: by the selection if that's on screen, else the middle;
   *  below anything already there. */
  const place = (w: number, h: number): Pos => {
    const v = viewRef.current;
    const at = sel.kind === "cells" ? sel.focus : { c: focusCell.c, r: focusCell.r };
    const visible =
      at.c * CELL >= v.x - 1 &&
      at.r * CELL >= v.y - 1 &&
      (at.c + 1) * CELL <= v.x + size.w / v.zoom &&
      (at.r + 1) * CELL <= v.y + size.h / v.zoom;
    const from = visible
      ? at
      : {
          c: Math.floor((v.x + size.w / v.zoom / 2) / CELL - w / 2),
          r: Math.floor((v.y + size.h / v.zoom / 2) / CELL - h / 2),
        };
    return freeSpot(board, from, w, h);
  };

  /** `panel`: open its settings. The keyboard stays on the item, so Backspace deletes it. */
  const insert = (item: BoardItem, panel = false) => {
    if (readOnly) return;
    apply((b) => addItem(b, item));
    setSel(
      item.kind === "table"
        ? { kind: "item", id: item.id, row: 0, col: 0 }
        : { kind: "item", id: item.id },
    );
    reveal(item.c, item.r, item.c + item.w - 1, item.r + item.h - 1);
    if (panel) openPanel(item.id, false);
    focusBody();
  };

  const newButton = (label: string, at: Pos, target?: string): ButtonItem => ({
    id: newId(),
    kind: "button",
    ...at,
    w: buttonWidth(label),
    h: 1,
    label,
    color: "accent",
    action: target ? { type: "open", target } : { type: "none" },
  });

  const insertButton = () => insert(newButton("Button", place(buttonWidth("Button"), 1)), true);
  const insertTable = () => insert(newTable(place(12, 3)));

  const insertElement = (id: ElementId) => {
    if (readOnly) return;
    const { w, h } = elementSize(id);
    const item = newElement(id, place(w, h));
    insert(item, id !== "sticky" && id !== "line");
    if (item.kind !== "sticky") return;
    typing.current = true;
    setEdit({ sticky: item.id, value: "", quick: false, from: "cell" });
  };

  /** A section around the selected area, its title in the row above. */
  const sectionAround = (x: Rect) =>
    insert(
      {
        ...(newElement("section", { c: x.c0, r: x.r0 - 1 }) as SectionItem),
        w: x.c1 - x.c0 + 1,
        h: x.r1 - x.r0 + 2,
      },
      true,
    );

  /** An image item for vault file `src`, sized from the picture (at most 10 cells wide). */
  const insertImage = async (src: string, at?: Pos) => {
    const dims = await imageSize(isWebUrl(src) ? src : backend.fileUrl(src));
    const w = Math.max(2, Math.min(10, Math.round((dims?.w ?? 256) / CELL)));
    const h = Math.max(1, Math.round((w * (dims ? dims.h / dims.w : 0.75) * CELL) / CELL));
    const item: ImageItem = {
      id: newId(),
      kind: "image",
      ...(at ?? place(w, h)),
      w,
      h,
      src,
      alt: "",
    };
    insert(item);
  };

  const attachmentsDir = () => attachmentDir(useConfig.getState().config.attachments.folder, path);

  const pickImages = async () => {
    try {
      const vault = currentVault() ?? undefined;
      const { paths, failed } = await backend.pickAttachments(attachmentsDir(), vault);
      if (paths.length) await useAppStore.getState().refreshTree();
      for (const p of paths.filter(isImagePath)) await insertImage(p);
      if (failed.length)
        useAppStore
          .getState()
          .setError(`Couldn't add: ${failed.map((f) => `${f.name} (${f.error})`).join(", ")}`);
    } catch (e) {
      useAppStore.getState().setError(`Couldn't add the image: ${describe(e)}`);
    }
  };

  const pasteImages = async (files: File[]) => {
    try {
      const vault = currentVault() ?? undefined;
      for (const f of files) {
        const name = pastedFileName(f);
        if (!name) continue;
        const bytes = new Uint8Array(await f.arrayBuffer());
        const saved = await backend.saveAttachment(attachmentsDir(), name, bytes, vault);
        await insertImage(saved);
      }
      await useAppStore.getState().refreshTree();
    } catch (e) {
      useAppStore.getState().setError(`Couldn't paste the image: ${describe(e)}`);
    }
  };

  const runButton = (b: ButtonItem) => {
    const a = b.action;
    if (a.type === "open" && a.target.trim()) void followLink(a.target.trim(), path);
    else if (a.type === "url" && a.url.trim()) {
      const url = /^[a-z][\w+.-]*:/i.test(a.url.trim()) ? a.url.trim() : `https://${a.url.trim()}`;
      backend.openWebLink(url).catch((e: unknown) => useAppStore.getState().setError(describe(e)));
    } else if (a.type === "command")
      allCommands()
        .find((c) => c.id === a.id)
        ?.run();
  };

  const changeControl = (id: string, patch: Partial<ControlItem>) =>
    apply((b) => updateItem(b, id, patch), `${id} ${Object.keys(patch).join()}`);

  /** Enter on a selected item: use it, type in it, or open its settings. */
  const activate = (item: BoardItem) => {
    if (item.kind === "button") runButton(item);
    else if (item.kind === "sticky") beginEdit();
    else if (item.kind === "control" && item.control === "switch")
      changeControl(item.id, { value: 1 - item.value });
    else if (item.kind === "control" && item.control === "timer")
      toggleTimer(timerKey(path, item.id), item.value, item.label);
    else openPanel(item.id, true);
  };

  /** A table picked by its bar or a resize, not by one of its cells. */
  const wholeItem = selItem && sel.kind === "item" && sel.row === undefined ? selItem : null;

  /** `cut`: a section goes with what is in it, as it was copied. Deleted, it leaves that. */
  const deleteSelected = (cut = false) => {
    if (readOnly) return;
    if (range) apply((b) => deleteRect(b, range));
    else if (cut && selItem?.kind === "section") {
      apply((b) => deleteRect(b, rectOfItem(selItem)));
      setSel(cellSel(focusCell));
      setPanelFor(null);
    } else if (selItem?.kind === "table" && sel.kind === "item" && sel.row !== undefined) {
      const { row, col = 0 } = sel;
      applyTable(selItem.id, (t) => setTableCell(t, row, col, ""));
    } else if (selItem) {
      apply((b) => removeItem(b, selItem.id));
      setSel(cellSel(focusCell));
      setPanelFor(null);
    }
  };

  /** Backspace or Delete. In a table it empties the cell; when there is nothing in it, the
   *  whole table is selected, to be deleted by the next press (an empty table at once). */
  const eraseSelected = (held: boolean) => {
    const t = target();
    const table = t?.table && selItem?.kind === "table" ? selItem : null;
    // Held down, it doesn't go on to what is selected next.
    if (held) return;
    if (readOnly || !table || rawOf(t!)) return deleteSelected();
    if (table.cells.some((row) => row.some((text) => text.trim())))
      return setSel({ kind: "item", id: table.id });
    apply((b) => removeItem(b, table.id));
    setSel(cellSel({ c: table.c, r: table.r }));
    setPanelFor(null);
  };

  /** Add a clip's contents with its corner at `at`, and select them. */
  const addClip = (clip: Clip, at: Pos) => {
    const more = clipAt(clip, at);
    apply((b) => addAll(b, more));
    const only = more.items.length === 1 && !Object.keys(more.cells).length ? more.items[0]! : null;
    setSel(
      only
        ? { kind: "item", id: only.id }
        : cellSel(at, { c: at.c + clip.w - 1, r: at.r + clip.h - 1 }),
    );
    reveal(at.c, at.r, at.c + clip.w - 1, at.r + clip.h - 1);
  };

  /** A copy of the selection, in the first free space below it. */
  const duplicate = (item = selItem) => {
    if (readOnly) return;
    const clip = copyClip(board, item ?? range ?? rectOf(focusCell, focusCell));
    if (!clip.items.length && !Object.keys(clip.cells).length) return;
    const from = item ?? { c: range!.c0, r: range!.r0 };
    addClip(clip, freeSpot(board, { c: from.c, r: from.r + clip.h }, clip.w, clip.h));
    setPanelFor(null);
  };

  // ---- Pointer ----

  const press = (e: ReactPointerEvent): Press => {
    const p = pointAt(e.clientX, e.clientY);
    return { sx: e.clientX, sy: e.clientY, bx: p.x, by: p.y, moved: false };
  };

  /** The cell whose text is under the pointer; painted text has no element to ask. */
  const textCell = (drawn: HTMLElement | null, under: Pos): Pos | null =>
    drawn
      ? parseKey(drawn.dataset.cell ?? "")
      : viewRef.current.zoom < FAR
        ? textOver(index, under)
        : null;

  const onBodyPointerDown = (e: ReactPointerEvent) => {
    const hit = e.target as Element;
    if (hit.closest(".board-panel, .board-edit")) return;
    if (edit) commitEdit();
    if (hit.closest(".board-rich")) return; // a button, link or player in the cell
    setPanelFor(null);
    focusBody();
    hideHover();
    if (e.button === 1 || (e.button === 0 && panning)) {
      e.preventDefault();
      const v = viewRef.current;
      gesture.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: v.x, vy: v.y };
      bodyRef.current?.setPointerCapture?.(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const drawn = hit.closest<HTMLElement>(".board-cell");
    const under = cellAt(e.clientX, e.clientY);
    // Text runs over the cells beside it: a press on it is a press on the cell it is in.
    const p = textCell(drawn, under) ?? under;
    if (e.shiftKey && sel.kind === "cells") {
      setSel(cellSel(sel.anchor, p));
      gesture.current = { kind: "select", ...press(e) };
      return;
    }
    if (drawn && !readOnly) {
      const n = checkboxAt(drawn, e.clientX, e.clientY);
      if (n >= 0) {
        setSel(cellSel(p));
        apply((b) => setCell(b, p, checkTask(b.cells[key(p.c, p.r)] ?? "", n)));
        return;
      }
    }
    if (area && inRect(under, area) && !readOnly) {
      gesture.current = { kind: "area", rect: area, at: p, ...press(e) };
      return;
    }
    setSel(cellSel(p));
    if (drawn && onLink(hit)) return; // its click opens it
    gesture.current =
      textCell(drawn, under) && !readOnly
        ? { kind: "area", rect: rectOf(p, p), at: p, ...press(e) }
        : { kind: "select", ...press(e) };
  };

  const onItemDown = (e: ReactPointerEvent, id: string) => {
    if (e.button === 1 || panning) return; // the body pans
    const item = itemById(id);
    if (!item) return;
    e.stopPropagation();
    if (edit) commitEdit();
    const hit = e.target as Element;
    if (hit.closest(".board-rich")) return;
    focusBody();
    hideHover();
    if (e.button !== 0) return;
    if (hit.closest(".board-live")) {
      // The control takes the press itself.
      if (panelFor !== id) setPanelFor(null);
      setSel({ kind: "item", id });
      return;
    }
    if (panelFor !== id) setPanelFor(null);
    const runs = item.kind === "button" && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (area && isInside(item, area) && !readOnly) {
      const at = { c: item.c, r: item.r };
      gesture.current = { kind: "area", rect: area, at, item: id, run: runs, ...press(e) };
      return;
    }
    if (item.kind === "table" && !hit.closest(".board-table-grip")) {
      const { row, col } = tableCellAt(item, e.clientX, e.clientY);
      setSel({ kind: "item", id, row, col });
      const n = readOnly ? -1 : checkboxAt(hit.closest("td"), e.clientX, e.clientY);
      if (n >= 0)
        applyTable(id, (t) => setTableCell(t, row, col, checkTask(t.cells[row]?.[col] ?? "", n)));
      else if (!readOnly)
        gesture.current = { kind: "item", id, run: false, cell: true, ...press(e) };
      return;
    }
    setSel({ kind: "item", id });
    if (readOnly) {
      if (item.kind === "button") runButton(item);
      return;
    }
    if (item.kind === "sticky") {
      const n = checkboxAt(hit.closest(".board-sticky-face"), e.clientX, e.clientY);
      if (n >= 0) return writeSticky(id, (text) => checkTask(text, n));
    }
    if (item.kind === "section") {
      const at = { c: item.c, r: item.r };
      const rect = rectOfItem(item);
      gesture.current = { kind: "area", rect, at, item: id, keep: true, ...press(e) };
      return;
    }
    gesture.current = { kind: "item", id, run: runs, ...press(e) };
  };

  const tableCellAt = (t: TableItem, x: number, y: number) => {
    const p = cellAt(x, y);
    return {
      row: Math.min(t.cells.length - 1, Math.max(0, p.r - t.r)),
      col: tableColAt(t, Math.max(0, p.c - t.c)),
    };
  };

  const on = useStable<ItemEvents>({
    down: onItemDown,
    menu(e, id) {
      const item = itemById(id);
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      setSel(
        item.kind === "table"
          ? { kind: "item", id, ...tableCellAt(item, e.clientX, e.clientY) }
          : { kind: "item", id },
      );
      openPanel(id, false);
    },
    settings: (id) => openPanel(id, true),
    write(id) {
      const item = itemById(id);
      if (item?.kind !== "sticky" || readOnly) return;
      typing.current = true;
      setEdit({ sticky: id, value: item.text, quick: false, from: "cell" });
    },
    control: (id, patch) => changeControl(id, patch),
    resize(e, id, corner) {
      const item = itemById(id);
      e.stopPropagation();
      if (!item || readOnly || e.button !== 0) return;
      gesture.current = { kind: "size", item, corner, ...press(e) };
    },
    resizeColumn(e, id, col) {
      const table = itemById(id);
      e.stopPropagation();
      if (table?.kind !== "table" || readOnly || e.button !== 0) return;
      gesture.current = { kind: "column", table, col, ...press(e) };
    },
    addRow(id) {
      const t = itemById(id);
      if (t?.kind !== "table") return;
      applyTable(id, (x) => insertTableRow(x, x.cells.length));
      if (t.cells.length < 500) setSel({ kind: "item", id, row: t.cells.length, col: 0 });
      focusBody();
    },
    addColumn(id) {
      const t = itemById(id);
      if (t?.kind !== "table") return;
      applyTable(id, (x) => insertTableCol(x, x.widths.length));
      if (t.widths.length < 200) setSel({ kind: "item", id, row: 0, col: t.widths.length });
      focusBody();
    },
    editText: (value, settled) => setEdit((e) => e && { ...e, value, quick: e.quick && !settled }),
    editKey: onEditKey,
    editLeave(text, forGood) {
      if (!edit || !typing.current) return;
      if (forGood) commitEdit({ ...edit, value: text });
      else keepText(edit, text);
    },
    editCommand(id, text) {
      if (!edit) return;
      commitEdit({ ...edit, value: text });
      // Once the cell's text is in, so the new item goes beside it.
      const kind = id === "media" || id === "image-row" ? "image" : (id as "table" | ElementId);
      setTimeout(() => on.insertItem(kind));
    },
    editFiles(files) {
      if (!edit) return;
      commitEdit();
      setTimeout(() => on.insertImages(files));
    },
    insertItem(kind) {
      if (kind === "table") insertTable();
      else if (kind === "image") void pickImages();
      else insertElement(kind);
    },
    insertImages: (files) => void pasteImages(files),
  });

  /** Follow the pointer; also called while the board scrolls under a still pointer. */
  const track = () => {
    const g = gesture.current;
    if (!g) return;
    const { x, y, shift } = pointer.current;
    if (g.kind === "pan") {
      const v = viewRef.current;
      setView({ ...v, x: g.vx - (x - g.sx) / v.zoom, y: g.vy - (y - g.sy) / v.zoom });
      return;
    }
    if (g.kind === "select") {
      const p = cellAt(x, y);
      setSel((s) =>
        s.kind !== "cells" || (p.c === s.focus.c && p.r === s.focus.r) ? s : cellSel(s.anchor, p),
      );
      return;
    }
    const at = pointAt(x, y);
    const dx = at.x - g.bx;
    const dy = at.y - g.by;
    const dc = Math.round(dx / CELL);
    const dr = Math.round(dy / CELL);
    if (g.kind === "area") {
      const was = dragRef.current;
      if (was?.at?.c === dc && was.at.r === dr) return setDrag({ ...was, dx, dy });
      const down = clearDrop(board, g.rect, dc, dr);
      const to = down === null ? { dc: 0, dr: 0 } : { dc, dr: down };
      setDrag({ rect: g.rect, dx, dy, ...to, at: { c: dc, r: dr } });
    } else if (g.kind === "item") setDrag({ id: g.id, dx, dy, dc, dr });
    else {
      const as =
        g.kind === "size"
          ? resized(g.item, g.corner, dc, dr, g.item.kind === "image" && !shift)
          : setTableColWidth(g.table, g.col, g.table.widths[g.col]! + dc);
      const was = dragRef.current?.as;
      if (!was || was.w !== as.w || was.h !== as.h || was.c !== as.c || was.r !== as.r)
        setDrag({ id: as.id, dx: 0, dy: 0, dc: 0, dr: 0, as });
    }
  };
  const trackRef = useRef(track);
  useLayoutEffect(() => {
    trackRef.current = track;
  });

  /** While something is dragged near an edge, scroll that way. */
  const scrollAtEdges = () => {
    if (frame.current) return;
    const tick = () => {
      const g = gesture.current;
      const el = bodyRef.current;
      frame.current = 0;
      if (!g || g.kind === "pan" || !el) return;
      const r = el.getBoundingClientRect();
      const { x, y } = pointer.current;
      const push = (from: number, to: number) =>
        Math.max(-1, Math.min(0, (from - EDGE) / EDGE)) +
        Math.max(0, Math.min(1, (EDGE - to) / EDGE));
      const dx = push(x - r.left, r.right - x) * EDGE_SPEED;
      const dy = push(y - r.top, r.bottom - y) * EDGE_SPEED;
      if (dx || dy) {
        const v = viewRef.current;
        setView({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom });
        trackRef.current();
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };

  const hideHover = () => {
    if (hoverRef.current) hoverRef.current.style.display = "none";
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    pointer.current = { x: e.clientX, y: e.clientY, shift: e.shiftKey };
    const g = gesture.current;
    if (!g) {
      // The cell a click would pick, moved about without redrawing anything.
      const el = hoverRef.current;
      if (!el) return;
      const free = e.target === e.currentTarget || (e.target as Element).closest(".board-range");
      if (!free || panning) return hideHover();
      const p = cellAt(e.clientX, e.clientY);
      el.style.display = "block";
      el.style.transform = `translate(${p.c * CELL}px, ${p.r * CELL}px)`;
      return;
    }
    if (g.kind !== "pan" && !g.moved) {
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < DRAG_SLOP) return;
      g.moved = true;
      if (g.kind === "item" && g.cell) setSel({ kind: "item", id: g.id });
      // Not before it is a drag: a captured pointer's click would miss the link under it.
      bodyRef.current?.setPointerCapture?.(e.pointerId);
      scrollAtEdges();
    }
    track();
  };

  const endGesture = () => {
    gesture.current = null;
    if (dragRef.current) setDrag(null);
  };

  const onPointerUp = (e: ReactPointerEvent) => {
    const g = gesture.current;
    const d = dragRef.current;
    endGesture();
    if (!g || g.kind === "pan" || g.kind === "select") return;
    if (!g.moved) {
      if (g.kind !== "area" && g.kind !== "item") return;
      const id = g.kind === "item" ? g.id : g.item;
      const item = id ? itemById(id) : undefined;
      if (item?.kind === "table" && (g.kind === "area" || g.cell))
        setSel({ kind: "item", id: item.id, ...tableCellAt(item, e.clientX, e.clientY) });
      else if (item) {
        setSel({ kind: "item", id: item.id });
        if (item.kind === "button" && g.run) runButton(item);
      } else if (g.kind === "area") setSel(cellSel(g.at));
      return;
    }
    if (!d) return;
    if (d.as) {
      const as = d.as;
      if (as.kind === "table") applyTable(as.id, () => as);
      else apply((b) => updateItem(b, as.id, as));
      return;
    }
    const { c: dc, r: dr } = d.at ?? { c: d.dc, r: d.dr };
    if (!dc && !dr) return;
    const copy = e.ctrlKey || e.metaKey;
    if (g.kind === "area") {
      const x = g.rect;
      const down = clearDrop(board, x, dc, dr, copy);
      if (down === null) return; // no room near there: it stays where it was
      apply((b) => moveRect(b, x, dc, down, copy));
      if (g.keep && !copy) return; // a section stays selected
      setSel(cellSel({ c: x.c0 + dc, r: x.r0 + down }, { c: x.c1 + dc, r: x.r1 + down }));
    } else if (g.kind === "item") {
      const item = itemById(g.id);
      if (!item) return;
      if (copy) addClip(copyClip(board, item), { c: item.c + dc, r: item.r + dr });
      else apply((b) => updateItem(b, g.id, { c: item.c + dc, r: item.r + dr }));
    }
  };

  const onContextMenu = (e: ReactMouseEvent) => {
    const hit = e.target as Element;
    if (hit.closest(".board-panel, .board-edit")) return; // text fields keep the usual menu
    e.preventDefault();
    const drawn = hit.closest<HTMLElement>(".board-cell");
    const under = cellAt(e.clientX, e.clientY);
    const p = textCell(drawn, under) ?? under;
    if (!(area && inRect(under, area))) setSel(cellSel(p));
    setMenu({ x: e.clientX, y: e.clientY });
  };

  // ---- Keyboard ----

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (edit || (e.target as Element).closest(".board-rich, .board-panel")) return;
    const mod = e.ctrlKey || e.metaKey;
    const erases = e.key === "Delete" || e.key === "Backspace";
    // A slider, dropdown or date being used keeps its own keys.
    if ((e.target as Element).closest(".board-live") && !mod) {
      if (e.key === "Escape") focusBody();
      else if (erases && !(e.target as Element).matches("[type=date]")) focusBody();
      else return;
    }
    const letter = e.key.toLowerCase();
    const shortcuts: Record<string, () => void> = {
      z: e.shiftKey ? redo : undo,
      y: redo,
      b: bold,
      i: italic,
      d: () => duplicate(),
      a: () => {
        const all = contentBounds(board);
        if (all) setSel(cellSel({ c: all.c0, r: all.r0 }, { c: all.c1, r: all.r1 }));
      },
      "=": () => zoomStep(1),
      "+": () => zoomStep(1),
      "-": () => zoomStep(-1),
      "0": () => zoomAt(1, size.w / 2, size.h / 2),
    };
    if (mod && !e.altKey && shortcuts[letter] && (!e.shiftKey || "z+".includes(letter))) {
      e.preventDefault();
      shortcuts[letter]();
      return;
    }
    const arrow = ARROWS[e.key];
    if (arrow) {
      e.preventDefault();
      step(arrow[0], arrow[1], e.shiftKey);
      return;
    }
    switch (e.key) {
      case "Enter":
        e.preventDefault();
        if (wholeItem && !e.altKey) activate(wholeItem);
        else if (wholeItem) openPanel(wholeItem.id, true);
        else if (e.shiftKey) step(0, -1);
        else beginEdit();
        return;
      case "F2":
        e.preventDefault();
        if (wholeItem && wholeItem.kind !== "sticky") openPanel(wholeItem.id, true);
        else beginEdit();
        return;
      case "Tab":
        e.preventDefault();
        tab(e.shiftKey ? -1 : 1);
        return;
      case "Home":
        e.preventDefault();
        goHome();
        return;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        eraseSelected(e.repeat);
        return;
      case "Escape":
        if (gesture.current) endGesture();
        else if (panelFor) setPanelFor(null);
        else setSel(cellSel(focusCell));
        return;
      case " ":
        // Held, it pans; it never starts a cell with a space.
        if (mod || e.altKey) return;
        e.preventDefault();
        hideHover();
        if (!e.repeat) setSpace(true);
        return;
    }
    const types = !mod && !e.altKey && e.key.length === 1;
    const t = types && target();
    // Typing on something with a label names it: the key goes to the panel's label field.
    if (types && !t && !readOnly && wholeItem && "label" in wholeItem)
      flushSync(() => openPanel(wholeItem.id, true));
    if (t) {
      e.preventDefault();
      // Typing goes on at the end of a sticky note, and replaces a cell's text.
      if (t.sticky) beginEdit(rawOf(t) + e.key, "cell", false);
      else beginEdit(e.key);
    }
  };

  const closeBackground = useCallback(() => setPickingBackground(false), []);
  const closeElements = useCallback(() => setElementMenu(null), []);

  const openCommands = () => beginEdit(undefined, "cell", false, true);

  const goHome = () => {
    setView({ ...HOME, zoom: viewRef.current.zoom });
    setSel(cellSel({ c: 0, r: 0 }));
  };

  // ---- Clipboard ----

  /** The selection as text and, unless it is a single table cell, as text and items. */
  const copied = (): { text: string; clip: Clip | null } | null => {
    if (range) return { text: rectToTsv(board, range), clip: copyClip(board, range) };
    if (!wholeItem) return selItem ? { text: rawOf(target()!), clip: null } : null;
    return { text: itemText(wholeItem, board), clip: copyClip(board, wholeItem) };
  };

  const pasteText = (text: string) => {
    const t = target();
    if (t?.table) {
      const { id, row, col } = t.table;
      const value = text.replace(/\r?\n$/, "");
      applyTable(id, (x) => setTableCell(x, row, col, value));
      return;
    }
    if (t?.sticky) return writeSticky(t.sticky, (s) => (s ? `${s}\n${text}` : text));
    const at = range ? { c: range.c0, r: range.r0 } : focusCell;
    const rows = parseTsv(text);
    apply((b) => pasteRows(b, at, rows));
    const end = { c: at.c + Math.max(...rows.map((r) => r.length)) - 1, r: at.r + rows.length - 1 };
    setSel(cellSel(at, end));
  };

  const pasteClip = (clip: Clip) => {
    if (range) addClip(clip, { c: range.c0, r: range.r0 });
    else {
      const below = { c: focusCell.c, r: focusCell.r + (selItem?.h ?? 1) };
      addClip(clip, freeSpot(board, below, clip.w, clip.h));
    }
  };

  // On the document: with no text selected, copy and paste events go to the page's body.
  const onClipboard = useEffectEvent((e: ClipboardEvent) => {
    const body = bodyRef.current;
    const data = e.clipboardData;
    if (!body || !data || edit) return;
    const here = [document.activeElement, e.target].some(
      (el) =>
        el instanceof Element && body.contains(el) && !el.closest(".board-panel, .board-rich"),
    );
    if (!here) return;
    if (e.type !== "paste") {
      const c = copied();
      if (!c) return;
      e.preventDefault();
      data.setData("text/plain", c.text);
      if (c.clip) {
        const { w, h, ...content } = c.clip;
        data.setData(CLIP_MIME, JSON.stringify({ type: "axboard", version: 1, ...content, w, h }));
        lastCopy = { text: c.text, clip: c.clip };
      }
      if (e.type === "cut") deleteSelected(true);
      return;
    }
    if (readOnly) return;
    const files = [...data.files].filter((f) => f.type.startsWith("image/"));
    const custom = data.getData(CLIP_MIME);
    const clip = custom && !target()?.table ? parseClip(custom) : null;
    const text = data.getData("text/plain");
    if (!clip && !files.length && !text) return;
    e.preventDefault();
    if (clip) pasteClip(clip);
    else if (files.length) void pasteImages(files);
    else pasteText(text);
  });

  useEffect(() => {
    const handler = (e: ClipboardEvent) => onClipboard(e);
    const kinds = ["copy", "cut", "paste"] as const;
    for (const k of kinds) document.addEventListener(k, handler);
    return () => {
      for (const k of kinds) document.removeEventListener(k, handler);
    };
  }, []);

  // Ctrl+/ on the selected cell (commands/registry.ts).
  const onCommandMenu = useEffectEvent(openCommands);
  useEffect(() => {
    const body = bodyRef.current;
    const handler = () => onCommandMenu();
    body?.addEventListener(COMMAND_MENU_EVENT, handler);
    return () => body?.removeEventListener(COMMAND_MENU_EVENT, handler);
  }, []);

  /** Cut, copy or paste from the right-click menu. */
  const menuClipboard = (kind: "cut" | "copy" | "paste") => {
    focusBody();
    if (kind !== "paste") {
      // Runs the copy event above.
      document.execCommand?.(kind);
      return;
    }
    readClipboardText().then(
      (text) => {
        const same = (s: string) => s.replace(/\r\n/g, "\n");
        if (lastCopy && same(lastCopy.text) === same(text)) pasteClip(lastCopy.clip);
        else if (text) pasteText(text);
      },
      (e: unknown) =>
        useAppStore
          .getState()
          .notify(`Couldn't use the clipboard: ${e instanceof Error ? e.message : String(e)}`),
    );
  };

  // ---- Drops from the file tree ----

  const onDrop = (e: React.DragEvent) => {
    const paths = droppedPaths(e.dataTransfer);
    if (!paths.length || readOnly) return;
    e.preventDefault();
    const start = cellAt(e.clientX, e.clientY);
    // The first image goes where it was dropped, the rest in the free space after it.
    const images = paths.filter(isImagePath);
    void (async () => {
      for (const [i, src] of images.entries()) await insertImage(src, i === 0 ? start : undefined);
    })();
    for (const [i, dropped] of paths.filter((p) => !isImagePath(p)).entries()) {
      const name = dropped.slice(dropped.lastIndexOf("/") + 1).replace(/\.md$/i, "");
      insert(newButton(name, { c: start.c, r: start.r + i }, dropped));
    }
  };

  // ---- Rendering ----

  const c0 = Math.floor(view.x / CELL / BLOCK) * BLOCK;
  const r0 = Math.floor(view.y / CELL / BLOCK) * BLOCK;
  const c1 = Math.ceil((view.x + size.w / view.zoom) / CELL / BLOCK) * BLOCK;
  const r1 = Math.ceil((view.y + size.h / view.zoom) / CELL / BLOCK) * BLOCK;
  const visible = useMemo<Rect>(() => ({ c0, r0, c1, r1 }), [c0, r0, c1, r1]);

  const plane: CSSProperties = {
    transform: `scale(${view.zoom}) translate(${-view.x}px, ${-view.y}px)`,
  };
  // The cells' lines help while something is being placed.
  const lines = (showLines || drag !== null) && view.zoom >= 0.3;
  const bodyStyle: CSSProperties = {
    ...backgroundStyle,
    ...backdrop(board.pattern, lines, view),
  };

  const far = view.zoom < FAR;
  /** Zoomed out, a few diagrams and cards are still drawn; many would be slow. */
  const farBlocks = far && blocks > 0 && blocks <= MAX_FAR_BLOCKS;
  const editingCell = edit?.cell;
  const editingKey = editingCell ? key(editingCell.c, editingCell.r) : null;
  const focusKey = range && !area ? key(range.c0, range.r0) : null;
  const focusHasText = focusKey !== null && board.cells[focusKey] !== undefined;
  const lifted = drag?.rect ?? null;
  const moving = drag && (drag.id || (drag.rect && isArea(drag.rect))) ? drag : null;
  const dragged = drag?.id && !drag.as ? itemById(drag.id) : undefined;
  const landing =
    drag && !drag.as
      ? lifted
        ? box(
            lifted.c0 + drag.dc,
            lifted.r0 + drag.dr,
            lifted.c1 - lifted.c0 + 1,
            lifted.r1 - lifted.r0 + 1,
          )
        : dragged && box(dragged.c + drag.dc, dragged.r + drag.dr, dragged.w, dragged.h)
      : null;

  const panelItem = panelFor ? itemById(panelFor) : undefined;
  const barTarget = target();
  const barValue = edit ? edit.value : barTarget ? rawOf(barTarget) : "";
  const barLines = barValue.includes("\n");
  const isEmpty = !board.items.length && !Object.keys(board.cells).length;
  const address = area
    ? `${cellName({ c: area.c0, r: area.r0 })}:${cellName({ c: area.c1, r: area.r1 })}`
    : sel.kind === "cells"
      ? cellName(sel.focus)
      : selItem?.kind === "table" && sel.row !== undefined
        ? `Table ${sel.row + 1}:${(sel.col ?? 0) + 1}`
        : selItem
          ? itemName(selItem)
          : "";
  const styled = edit ? edit.value : barValue;

  return (
    <div className="board-view">
      <header className="editor-header board-header">
        <h1 className="editor-title">{titleOf(path)}</h1>
        <span className={`editor-status status-${file.status}`} role="status" aria-live="polite">
          {STATUS_TEXT[file.status]}
        </span>
        <ConvertButton path={path} />
      </header>
      <DocBanner doc={file} noun="freeform" />
      {parseError && (
        <div className="editor-banner" role="alert">
          <span>
            {newerFormat
              ? "This freeform was saved by a newer version of AXISNotes. Update AXISNotes to see and edit it; this version won't change the file."
              : `This freeform file could not be read (${parseError}). It is shown read-only and will not be saved.`}
          </span>
        </div>
      )}

      <div className="board-toolbar" role="toolbar" aria-label="Freeform tools">
        <Tool label="Undo (Ctrl+Z)" onClick={undo} disabled={!docState.undo.length}>
          <Undo2 size={16} />
        </Tool>
        <Tool label="Redo (Ctrl+Y)" onClick={redo} disabled={!docState.redo.length}>
          <Redo2 size={16} />
        </Tool>
        <span className="board-sep" />
        <Tool label="Add a button" onClick={insertButton} disabled={readOnly} text="Button">
          <RectangleHorizontal size={16} />
        </Tool>
        <Tool
          label="Add an image"
          onClick={() => void pickImages()}
          disabled={readOnly}
          text="Image"
        >
          <ImagePlus size={16} />
        </Tool>
        <Tool label="Add a table" onClick={insertTable} disabled={readOnly} text="Table">
          <Table2 size={16} />
        </Tool>
        <Tool
          label="Add a sticky note"
          onClick={() => insertElement("sticky")}
          disabled={readOnly}
          text="Sticky note"
        >
          <StickyNote size={16} />
        </Tool>
        <span ref={elementButton}>
          <Tool
            label="Add a section, slider, switch, progress bar, dropdown, timer and more"
            onClick={() => {
              const r = elementButton.current!.getBoundingClientRect();
              setElementMenu(elementMenu ? null : { x: r.left, y: r.bottom + 4 });
            }}
            disabled={readOnly}
            pressed={elementMenu !== null}
            text="Elements"
          >
            <Shapes size={16} />
          </Tool>
        </span>
        <span className="board-sep" />
        <Tool
          label="Heading (click again for a smaller one)"
          onClick={heading}
          disabled={readOnly || !barTarget}
          pressed={headingLevel(styled) > 0}
          keepFocus
        >
          <Heading size={16} />
        </Tool>
        <Tool label="Bold (Ctrl+B)" onClick={bold} disabled={readOnly || !barTarget} keepFocus>
          <Bold size={16} />
        </Tool>
        <Tool label="Italic (Ctrl+I)" onClick={italic} disabled={readOnly || !barTarget} keepFocus>
          <Italic size={16} />
        </Tool>
        <Tool label="Checkbox" onClick={checkbox} disabled={readOnly || !barTarget} keepFocus>
          <ListChecks size={16} />
        </Tool>
        <Tool
          label={commandsLabel()}
          onClick={() => {
            const cell = getCellEditor();
            if (cell) openCommandMenu(cell.view);
            else openCommands();
          }}
          disabled={readOnly || !barTarget}
          keepFocus
        >
          <SquareSlash size={16} />
        </Tool>
        <span className="board-sep" />
        <span className="board-addr" aria-label="Selected cell">
          {address}
        </span>
        <input
          className="board-bar-input"
          aria-label="Cell text"
          placeholder={barTarget ? "Type Markdown…" : ""}
          // One line can't hold several: those are edited in their cell.
          value={barLines ? barValue.replace(/\n/g, " ↵ ") : barValue}
          readOnly={readOnly || !barTarget || barLines}
          onFocus={() => {
            if (!edit && !barLines) beginEdit(undefined, "bar", false);
          }}
          onChange={(e) => rewrite(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitEdit();
              focusBody();
            } else if (e.key === "Escape") {
              cancelEdit();
              focusBody();
            }
          }}
          onBlur={() => edit?.from === "bar" && commitEdit()}
        />
      </div>

      <div className="board-stage">
        <div
          ref={bodyRef}
          className={`board-body${lines ? " show-grid" : ""}${panning ? " panning" : ""}${drag ? " in-drag" : ""}`}
          style={bodyStyle}
          tabIndex={0}
          role="application"
          aria-label={`Freeform ${titleOf(path)}`}
          onPointerDown={onBodyPointerDown}
          // The browser's own drag of a link or picture would end ours.
          onDragStart={(e) => (e.target as Element).closest?.("a, img") && e.preventDefault()}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={endGesture}
          onPointerLeave={hideHover}
          onContextMenu={onContextMenu}
          onDoubleClick={(e) => {
            const hit = e.target as Element;
            if (
              panning ||
              hit.closest(".board-item:not(.board-table), .board-panel, .board-edit, .board-rich")
            )
              return;
            beginEdit();
          }}
          onKeyDown={onKeyDown}
          onDragOver={(e) => {
            if ([...e.dataTransfer.types].includes(PATH_MIME)) e.preventDefault();
          }}
          onDrop={onDrop}
          onScroll={(e) => {
            // The page scrolls this to show the caret while typing past the edge: move the
            // board instead.
            const el = e.currentTarget;
            const { scrollLeft: x, scrollTop: y } = el;
            if (e.target !== el || (!x && !y)) return;
            el.scrollLeft = 0;
            el.scrollTop = 0;
            const v = viewRef.current;
            setView({ ...v, x: v.x + x / v.zoom, y: v.y + y / v.zoom });
          }}
        >
          {far && (
            <FarText
              index={index}
              items={board.items}
              visible={visible}
              view={view}
              size={size}
              skip={editingKey}
              lifted={lifted}
              background={board.background}
              skipBlocks={farBlocks}
            />
          )}
          <Scheme value={schemeOf(board.background)}>
            <div className={`board-plane${far ? " far" : ""}`} style={plane}>
              <div ref={hoverRef} className="board-hover" aria-hidden />
              {(!far || farBlocks) && (
                <CellsLayer
                  blocksOnly={far}
                  index={index}
                  items={board.items}
                  visible={visible}
                  path={path}
                  focus={focusKey}
                  skip={editingKey}
                  lifted={lifted}
                />
              )}

              {range && !drag && (far || !focusHasText) && !editingKey && (
                <div
                  className={`board-range${area ? " area" : ""}`}
                  style={box(range.c0, range.r0, range.c1 - range.c0 + 1, range.r1 - range.r0 + 1)}
                >
                  <div
                    className="board-focus"
                    style={box(
                      sel.kind === "cells" ? sel.anchor.c - range.c0 : 0,
                      sel.kind === "cells" ? sel.anchor.r - range.r0 : 0,
                    )}
                  />
                </div>
              )}

              <ItemsLayer
                board={board}
                visible={visible}
                path={path}
                readOnly={readOnly}
                selected={sel.kind === "item" ? sel : null}
                far={far}
                area={area}
                moving={moving}
                edit={edit?.table || edit?.sticky ? edit : null}
                on={on}
              />

              {landing && <div className="board-landing" style={landing} />}
              {drag && lifted && (
                <div
                  className="board-lifted"
                  style={{ transform: `translate(${drag.dx}px, ${drag.dy}px)` }}
                >
                  <CellsLayer
                    index={index}
                    items={board.items}
                    visible={visible}
                    path={path}
                    focus={focusKey}
                    skip={null}
                    only={lifted}
                  />
                </div>
              )}

              {editingCell && edit && (
                <div
                  className="board-edit-at"
                  style={{ left: editingCell.c * CELL, top: editingCell.r * CELL }}
                >
                  <CellEditor
                    key={editingKey}
                    className={`board-edit h${headingLevel(edit.value)}`}
                    label={`Edit ${cellName(editingCell)}`}
                    path={path}
                    cellId={editingKey!}
                    value={edit.value}
                    rev={edit.rev ?? 0}
                    autoFocus={edit.from === "cell"}
                    menu={edit.menu}
                    onChange={on.editText}
                    onKey={on.editKey}
                    onLeave={(text, forGood) => edit.from === "cell" && on.editLeave(text, forGood)}
                    onCommand={on.editCommand}
                    onPasteFiles={on.editFiles}
                  />
                </div>
              )}
            </div>
          </Scheme>

          {isEmpty && !edit && file.text !== null && !readOnly && (
            <div className="board-empty">
              <strong>Click anywhere and type</strong>
              <span>
                Drag text to move it, or drag notes and pictures in from the file list. Sticky
                notes, tables, sliders and more are in the bar above.
              </span>
            </div>
          )}

          {panelItem && !readOnly && !drag && (
            <ItemPanel
              item={panelItem}
              path={path}
              focus={panelFocus}
              tableCell={sel.kind === "item" && sel.id === panelItem.id ? sel : undefined}
              style={panelPosition(panelItem, view, size)}
              onChange={(patch) =>
                apply(
                  (b) => updateItem(b, panelItem.id, patch),
                  `${panelItem.id} ${Object.keys(patch).join()}`,
                )
              }
              onReplace={(next) =>
                applyTable(panelItem.id, (t) => (next.kind === "table" ? next : t))
              }
              onDelete={() => {
                apply((b) => removeItem(b, panelItem.id));
                setPanelFor(null);
                setSel(cellSel({ c: panelItem.c, r: panelItem.r }));
                focusBody();
              }}
              onDuplicate={() => {
                duplicate(panelItem);
                focusBody();
              }}
              onFront={(front) => apply((b) => reorderItem(b, panelItem.id, front))}
              onRun={panelItem.kind === "button" ? () => runButton(panelItem) : undefined}
              onClose={() => {
                setPanelFor(null);
                focusBody();
              }}
              onSelectCell={(row, col) => setSel({ kind: "item", id: panelItem.id, row, col })}
            />
          )}
        </div>

        {pickingBackground && !readOnly && (
          <BackgroundPicker
            value={board.background}
            pattern={board.pattern}
            onChange={(color, live) =>
              apply((b) => setBackground(b, color), live ? "background" : undefined)
            }
            onPattern={(pattern) => apply((b) => setPattern(b, pattern))}
            onPage={(color, pattern) => apply((b) => setPattern(setBackground(b, color), pattern))}
            onClose={closeBackground}
          />
        )}

        <div className="board-view-tools" role="toolbar" aria-label="View">
          <Tool
            label="Pan (or hold Space and drag, use the middle button, or scroll)"
            onClick={() => setHand(!hand)}
            pressed={hand}
          >
            <Hand size={16} />
          </Tool>
          <Tool
            label="Show cell lines"
            onClick={() => {
              localStorage.setItem(LINES_KEY, showLines ? "0" : "1");
              setShowLines(!showLines);
            }}
            pressed={showLines}
          >
            <Grid3x3 size={16} />
          </Tool>
          <Tool
            label="Background: colors, chalkboard, lined paper and more"
            onClick={() => setPickingBackground(!pickingBackground)}
            pressed={pickingBackground}
            disabled={readOnly}
            opensBackground
            text="Background"
          >
            <PaintBucket size={16} />
          </Tool>
          <span className="board-sep" />
          <Tool label="Zoom out (Ctrl+-)" onClick={() => zoomStep(-1)}>
            <ZoomOut size={16} />
          </Tool>
          <button
            type="button"
            className="board-zoom"
            title="Reset zoom (Ctrl+0)"
            onClick={() => zoomAt(1, size.w / 2, size.h / 2)}
          >
            {Math.round(view.zoom * 100)}%
          </button>
          <Tool label="Zoom in (Ctrl+=)" onClick={() => zoomStep(1)}>
            <ZoomIn size={16} />
          </Tool>
          <span className="board-sep" />
          <Tool label="Show everything" onClick={showAll}>
            <Maximize size={16} />
          </Tool>
          <Tool label="Back to the start (Home)" onClick={goHome}>
            <House size={16} />
          </Tool>
        </div>
      </div>

      {menu && (
        <BoardMenu
          key={`${menu.x},${menu.y}`}
          x={menu.x}
          y={menu.y}
          path={path}
          readOnly={readOnly}
          filled={selectedText().length > 0 || (!!area && itemsIn(board, area).length > 0)}
          hasText={selectedText().length > 0}
          onClose={() => {
            setMenu(null);
            focusBody();
          }}
          actions={{
            clipboard: menuClipboard,
            edit: area ? null : () => beginEdit(),
            commands: area || !barTarget ? null : openCommands,
            duplicate: () => duplicate(),
            remove: () => deleteSelected(),
            heading,
            bold,
            italic,
            checkbox,
            button: insertButton,
            image: () => void pickImages(),
            table: insertTable,
            element: insertElement,
            section: area ? () => sectionAround(area) : null,
            background: () => setPickingBackground(true),
          }}
        />
      )}
      {elementMenu && (
        <PopupMenu {...elementMenu} label="Elements" opener={elementButton} close={closeElements}>
          <ElementItems onPick={insertElement} />
        </PopupMenu>
      )}
    </div>
  );

  /** A key in the cell being typed in; true when it did something here. */
  function onEditKey(e: KeyboardEvent, text: string): boolean {
    if (!edit) return false;
    const done = (move: () => void) => {
      commitEdit({ ...edit, value: text });
      move();
      focusBody();
      return true;
    };
    if (edit.sticky) {
      // Enter is a new line here; Escape, Tab and Ctrl+Enter are done, and keep the text.
      const end = e.key === "Escape" || e.key === "Tab" || (e.key === "Enter" && e.ctrlKey);
      return end && done(() => {});
    }
    if (e.ctrlKey || e.metaKey) return false;
    // A diagram or card reaches over the cells below it, so the selection stays on it.
    if (e.key === "Enter") return done(() => (edit.cell && isBlock(text) ? undefined : step(0, 1)));
    if (e.key === "Tab") return done(() => tab(e.shiftKey ? -1 : 1));
    if (e.key === "Escape") {
      cancelEdit();
      focusBody();
      return true;
    }
    const a = edit.quick && !e.shiftKey && !e.altKey && ARROWS[e.key];
    return a ? done(() => step(a[0], a[1])) : false;
  }
}

function commandsLabel() {
  const keys = shortcutLabel("command-menu");
  return keys ? `Commands (${keys})` : "Commands";
}

const itemName = (i: BoardItem) =>
  i.kind === "control" || i.kind === "sticky" || i.kind === "section" || i.kind === "line"
    ? elementLabel(i.kind === "control" ? i.control : i.kind)
    : i.kind[0]!.toUpperCase() + i.kind.slice(1);

/** Around a sticky note's text, top and bottom together (board.css). */
const STICKY_PADDING = 20;

/** Zoomed far out, this many diagrams and cards are still drawn. */
const MAX_FAR_BLOCKS = 40;

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

/** `item` with one corner moved by whole cells; the opposite corner stays where it is. */
function resized(
  item: BoardItem,
  corner: Corner,
  dc: number,
  dr: number,
  keepRatio: boolean,
): BoardItem {
  const west = corner.endsWith("w");
  const north = corner.startsWith("n");
  const w = Math.max(1, item.w + (west ? -dc : dc));
  const h = keepRatio
    ? Math.max(1, Math.round((w * item.h) / item.w))
    : Math.max(1, item.h + (north ? -dr : dr));
  return {
    ...item,
    w,
    h,
    c: west ? item.c + item.w - w : item.c,
    r: north ? item.r + item.h - h : item.r,
  };
}

function Tool(props: {
  label: string;
  onClick(): void;
  disabled?: boolean;
  pressed?: boolean;
  text?: string;
  /** Leave the text being typed open. */
  keepFocus?: boolean;
  /** Presses on it open and close the background colours. */
  opensBackground?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`icon-btn board-tool${props.text ? " with-text" : ""}`}
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.pressed}
      data-opens-background={props.opensBackground || undefined}
      disabled={props.disabled}
      onMouseDown={props.keepFocus ? (e) => e.preventDefault() : undefined}
      onClick={props.onClick}
    >
      {props.children}
      {props.text && <span>{props.text}</span>}
    </button>
  );
}

/** Where an item's settings panel goes: above the item on screen, or below when there's no
 *  room, kept inside the board. */
function panelPosition(item: BoardItem, view: View, size: { w: number; h: number }): CSSProperties {
  const left = (item.c * CELL - view.x) * view.zoom;
  const top = (item.r * CELL - view.y) * view.zoom;
  const bottom = ((item.r + item.h) * CELL - view.y) * view.zoom;
  const x = Math.max(8, Math.min(left, size.w - 300));
  return top > 230
    ? { left: x, bottom: Math.max(8, size.h - top + 8) }
    : { left: x, top: Math.max(8, Math.min(bottom + 8, size.h - 260)) };
}

/** A picture's natural size, or null when it can't be loaded (e.g. in tests). */
function imageSize(url: string | null): Promise<{ w: number; h: number } | null> {
  if (!url || typeof Image === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 3000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}
