import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Grid3x3,
  Hand,
  ImagePlus,
  LocateFixed,
  Redo2,
  RectangleHorizontal,
  Table2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { backend, isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { attachmentDir, isWebUrl, pastedFileName } from "../../lib/attachments";
import {
  addItem,
  type Board as BoardData,
  type BoardItem,
  type ButtonItem,
  buttonWidth,
  CELL,
  cellName,
  clearRect,
  emptyBoard,
  type ImageItem,
  key,
  newId,
  newTable,
  NewerBoardError,
  parseBoard,
  parseKey,
  parseTsv,
  pasteRows,
  type Pos,
  rectOf,
  rectToTsv,
  removeItem,
  serializeBoard,
  setCell,
  setTableCell,
  type TableItem,
  tableColAt,
  tableColLeft,
  updateItem,
} from "../../lib/board";
import { PATH_MIME } from "../../lib/fileKinds";
import { droppedPaths } from "../filetree/treeDrop";
import { isImagePath } from "../../lib/attachments";
import { AnswerText } from "../ai/AnswerText";
import { allCommands } from "../commands/registry";
import { followLink } from "../commands/actions";
import { DocBanner } from "../files/DocBanner";
import { STATUS_TEXT, useFileDocument } from "../files/useFileDocument";
import { currentVault } from "../files/unsavedWork";
import { ItemPanel } from "./ItemPanel";
import "../ai/ai.css";
import "./board.css";

const HISTORY = 200;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
/** How far text runs into empty cells on its right, like a spreadsheet's overflow. */
const MAX_SPAN = 40;
/** Pointer travel (px) before a press on an item becomes a drag. */
const DRAG_SLOP = 4;

interface Doc {
  board: BoardData;
  undo: BoardData[];
  redo: BoardData[];
  /** The field being typed in, and when it last changed. */
  typing?: { field: string; at: number };
}

/** What the keyboard acts on: a range of board cells, or an item (with a table cell). */
type Selection =
  | { kind: "cells"; anchor: Pos; focus: Pos }
  | { kind: "item"; id: string; row?: number; col?: number };

/** Text being typed into a board cell or a table cell. */
interface Edit {
  cell?: Pos;
  table?: { id: string; row: number; col: number };
  value: string;
  /** Started by typing over the cell: arrow keys commit and move, like a spreadsheet. */
  quick: boolean;
  from: "cell" | "bar";
}

/** The board's top-left corner on screen is board pixel (`x`, `y`) at 100% zoom. */
interface View {
  x: number;
  y: number;
  zoom: number;
}

type Gesture =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "select" }
  | {
      kind: "move";
      id: string;
      sx: number;
      sy: number;
      moved: boolean;
      /** A button runs when it was pressed without being dragged. */
      runOnClick: boolean;
    }
  | { kind: "resize"; id: string; sx: number; sy: number; w: number; h: number };

const titleOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.axboard$/i, "");
/** Where the board was scrolled to, per vault and file. */
const viewKey = (path: string) => `axis.board.view:${currentVault() ?? ""}:${path}`;
const describe = (e: unknown) => (isBackendError(e) ? e.message : String(e));

function loadView(path: string): View {
  try {
    const v = JSON.parse(localStorage.getItem(viewKey(path)) ?? "null") as View | null;
    if (v && [v.x, v.y, v.zoom].every(Number.isFinite)) return v;
  } catch {
    // Fall through to the default.
  }
  return { x: -CELL, y: -CELL, zoom: 1 };
}

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));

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

  const [view, setView] = useState<View>(() => loadView(path));
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [sel, setSel] = useState<Selection>({
    kind: "cells",
    anchor: { c: 0, r: 0 },
    focus: { c: 0, r: 0 },
  });
  const [edit, setEdit] = useState<Edit | null>(null);
  const [showGrid, setShowGrid] = useState(false);
  const [hand, setHand] = useState(false);
  /** Live offset (in cells) or size of an item being dragged or resized. */
  const [drag, setDrag] = useState<{
    id: string;
    dc: number;
    dr: number;
    w?: number;
    h?: number;
  }>();
  /** The item whose settings panel is open. */
  const [panelFor, setPanelFor] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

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

  // Wheel pans in every direction; Ctrl+wheel zooms around the pointer. (Not passive, so
  // the page itself never scrolls.)
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoomAt(
          clampZoom(v.zoom * Math.exp(-e.deltaY / 400)),
          e.clientX - r.left,
          e.clientY - r.top,
        );
        return;
      }
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      setView({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // ---- Coordinates ----

  const cellAt = (clientX: number, clientY: number): Pos => {
    const r = bodyRef.current!.getBoundingClientRect();
    return {
      c: Math.floor((view.x + (clientX - r.left) / view.zoom) / CELL),
      r: Math.floor((view.y + (clientY - r.top) / view.zoom) / CELL),
    };
  };

  function zoomAt(zoom: number, sx: number, sy: number) {
    const v = viewRef.current;
    // Keep the board point under (sx, sy) where it is.
    const bx = v.x + sx / v.zoom;
    const by = v.y + sy / v.zoom;
    setView({ zoom, x: bx - sx / zoom, y: by - sy / zoom });
  }

  /** Scroll just enough to show cells c0..c1 × r0..r1. */
  const reveal = (c0: number, r0: number, c1 = c0, r1 = r0) => {
    const w = size.w / view.zoom;
    const h = size.h / view.zoom;
    let { x, y } = view;
    if (c0 * CELL < x) x = c0 * CELL - CELL;
    else if ((c1 + 1) * CELL > x + w) x = Math.min(c0 * CELL - CELL, (c1 + 2) * CELL - w);
    if (r0 * CELL < y) y = r0 * CELL - CELL;
    else if ((r1 + 1) * CELL > y + h) y = Math.min(r0 * CELL - CELL, (r1 + 2) * CELL - h);
    if (x !== view.x || y !== view.y) setView({ ...view, x, y });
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

  const itemById = (id: string) => board.items.find((i) => i.id === id);
  const selItem = sel.kind === "item" ? itemById(sel.id) : undefined;
  const focusCell: Pos =
    sel.kind === "cells" ? sel.focus : selItem ? { c: selItem.c, r: selItem.r } : { c: 0, r: 0 };

  // ---- Editing text ----

  const rawOf = (e: Pick<Edit, "cell" | "table">) => {
    if (e.cell) return board.cells[key(e.cell.c, e.cell.r)] ?? "";
    const t = e.table && itemById(e.table.id);
    return t?.kind === "table" ? (t.cells[e.table!.row]?.[e.table!.col] ?? "") : "";
  };

  /** The cell (or table cell) the keyboard is on, as an edit target. */
  const target = (): Pick<Edit, "cell" | "table"> | null => {
    if (sel.kind === "cells") return { cell: sel.focus };
    if (selItem?.kind === "table" && sel.row !== undefined && sel.col !== undefined)
      return { table: { id: selItem.id, row: sel.row, col: sel.col } };
    return null;
  };

  const beginEdit = (initial?: string, from: Edit["from"] = "cell") => {
    if (readOnly) return;
    const t = target();
    if (!t) return;
    setEdit({ ...t, value: initial ?? rawOf(t), quick: initial !== undefined, from });
  };

  const commitEdit = (e = edit) => {
    if (!e) return;
    setEdit(null);
    if (e.value === rawOf(e)) return;
    if (e.cell) apply((b) => setCell(b, e.cell!, e.value));
    else if (e.table) {
      const { id, row, col } = e.table;
      apply((b) => {
        const t = b.items.find((i) => i.id === id);
        return t?.kind === "table" ? updateItem(b, id, setTableCell(t, row, col, e.value)) : b;
      });
    }
  };

  const focusBody = () => bodyRef.current?.focus({ preventScroll: true });

  // ---- Selection movement ----

  const moveCells = (dc: number, dr: number, extend: boolean) => {
    if (sel.kind !== "cells") return;
    const focus = { c: sel.focus.c + dc, r: sel.focus.r + dr };
    setSel({ kind: "cells", anchor: extend ? sel.anchor : focus, focus });
    reveal(focus.c, focus.r);
  };

  /** Move within a table; stepping off its edge goes back to the board's cells. */
  const moveInTable = (t: TableItem, row: number, col: number, dc: number, dr: number) => {
    const nr = row + dr;
    const nc = col + dc;
    if (nr >= 0 && nr < t.cells.length && nc >= 0 && nc < t.widths.length) {
      setSel({ kind: "item", id: t.id, row: nr, col: nc });
      return;
    }
    const left = t.c + tableColLeft(t, Math.min(Math.max(nc, 0), t.widths.length - 1));
    const out =
      dc < 0
        ? { c: t.c - 1, r: t.r + row }
        : dc > 0
          ? { c: t.c + t.w, r: t.r + row }
          : dr < 0
            ? { c: left, r: t.r - 1 }
            : { c: left, r: t.r + t.h };
    setSel({ kind: "cells", anchor: out, focus: out });
    reveal(out.c, out.r);
  };

  const step = (dc: number, dr: number, extend = false) => {
    if (sel.kind === "cells") return moveCells(dc, dr, extend);
    if (selItem?.kind === "table" && sel.row !== undefined && sel.col !== undefined)
      return moveInTable(selItem, sel.row, sel.col, dc, dr);
    if (selItem && !readOnly && !extend)
      apply((b) => updateItem(b, selItem.id, { c: selItem.c + dc, r: selItem.r + dr }));
  };

  // ---- Items ----

  const place = (w: number, h: number): Pos => {
    const at = sel.kind === "cells" ? sel.focus : { c: focusCell.c, r: focusCell.r + 1 };
    const visible =
      at.c * CELL >= view.x &&
      at.r * CELL >= view.y &&
      (at.c + w) * CELL <= view.x + size.w / view.zoom &&
      (at.r + h) * CELL <= view.y + size.h / view.zoom;
    if (visible) return at;
    return {
      c: Math.floor((view.x + size.w / view.zoom / 2) / CELL - w / 2),
      r: Math.floor((view.y + size.h / view.zoom / 2) / CELL - h / 2),
    };
  };

  const insert = (item: BoardItem, openPanel = false) => {
    if (readOnly) return;
    apply((b) => addItem(b, item));
    setSel(
      item.kind === "table"
        ? { kind: "item", id: item.id, row: 0, col: 0 }
        : { kind: "item", id: item.id },
    );
    if (openPanel) setPanelFor(item.id);
    focusBody();
  };

  const insertButton = (label = "Button", target?: string) => {
    const at = place(4, 1);
    const item: ButtonItem = {
      id: newId(),
      kind: "button",
      ...at,
      w: buttonWidth(label),
      h: 1,
      label,
      color: "accent",
      action: target ? { type: "open", target } : { type: "none" },
    };
    insert(item, !target);
  };

  const insertTable = () => insert(newTable(place(12, 3)));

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

  const deleteSelected = () => {
    if (readOnly) return;
    if (sel.kind === "cells") {
      apply((b) => clearRect(b, rectOf(sel.anchor, sel.focus)));
    } else if (selItem?.kind === "table" && sel.row !== undefined && sel.col !== undefined) {
      const { row, col } = sel;
      apply((b) => updateItem(b, selItem.id, setTableCell(selItem, row, col, "")));
    } else if (selItem) {
      apply((b) => removeItem(b, selItem.id));
      setSel({ kind: "cells", anchor: focusCell, focus: focusCell });
      setPanelFor(null);
    }
  };

  // ---- Pointer ----

  const onBodyPointerDown = (e: ReactPointerEvent) => {
    if (e.target instanceof HTMLElement && e.target.closest(".board-panel, .board-edit")) return;
    if (edit) commitEdit();
    setPanelFor(null);
    focusBody();
    if (e.button === 1 || hand) {
      e.preventDefault();
      gesture.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const p = cellAt(e.clientX, e.clientY);
    if (e.shiftKey && sel.kind === "cells") setSel({ ...sel, focus: p });
    else setSel({ kind: "cells", anchor: p, focus: p });
    gesture.current = { kind: "select" };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onItemPointerDown = (e: ReactPointerEvent, item: BoardItem) => {
    if (e.button === 1 || hand) return; // the body pans
    e.stopPropagation();
    if (edit) commitEdit();
    focusBody();
    if (e.button !== 0) return;
    if (item.kind === "table" && !(e.target as HTMLElement).closest(".board-table-grip")) {
      const p = cellAt(e.clientX, e.clientY);
      const row = Math.min(item.h - 1, Math.max(0, p.r - item.r));
      const col = tableColAt(item, p.c - item.c);
      setSel({ kind: "item", id: item.id, row, col });
      if (panelFor !== item.id) setPanelFor(null);
      return;
    }
    setSel({ kind: "item", id: item.id });
    if (panelFor !== item.id) setPanelFor(null);
    if (readOnly) {
      if (item.kind === "button") runButton(item);
      return;
    }
    gesture.current = {
      kind: "move",
      id: item.id,
      sx: e.clientX,
      sy: e.clientY,
      moved: false,
      runOnClick: item.kind === "button" && !e.ctrlKey && !e.metaKey && !e.altKey,
    };
    bodyRef.current?.setPointerCapture?.(e.pointerId);
  };

  const onResizePointerDown = (e: ReactPointerEvent, item: BoardItem) => {
    e.stopPropagation();
    if (readOnly || e.button !== 0) return;
    setSel({ kind: "item", id: item.id });
    gesture.current = {
      kind: "resize",
      id: item.id,
      sx: e.clientX,
      sy: e.clientY,
      w: item.w,
      h: item.h,
    };
    bodyRef.current?.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pan") {
      setView({
        ...view,
        x: g.vx - (e.clientX - g.sx) / view.zoom,
        y: g.vy - (e.clientY - g.sy) / view.zoom,
      });
    } else if (g.kind === "select") {
      if (sel.kind !== "cells") return;
      const p = cellAt(e.clientX, e.clientY);
      if (p.c !== sel.focus.c || p.r !== sel.focus.r) setSel({ ...sel, focus: p });
    } else if (g.kind === "move") {
      const dx = e.clientX - g.sx;
      const dy = e.clientY - g.sy;
      if (!g.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
      g.moved = true;
      setDrag({
        id: g.id,
        dc: Math.round(dx / view.zoom / CELL),
        dr: Math.round(dy / view.zoom / CELL),
      });
    } else {
      const item = itemById(g.id);
      const keepRatio = item?.kind === "image" && !e.shiftKey;
      const w = Math.max(1, g.w + Math.round((e.clientX - g.sx) / view.zoom / CELL));
      const h = keepRatio
        ? Math.max(1, Math.round((w * g.h) / g.w))
        : Math.max(1, g.h + Math.round((e.clientY - g.sy) / view.zoom / CELL));
      setDrag({ id: g.id, dc: 0, dr: 0, w, h });
    }
  };

  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.kind === "move") {
      const item = itemById(g.id);
      if (item && drag && drag.id === g.id && (drag.dc || drag.dr))
        apply((b) => updateItem(b, g.id, { c: item.c + drag.dc, r: item.r + drag.dr }));
      else if (item?.kind === "button" && !g.moved && g.runOnClick) runButton(item);
    } else if (g.kind === "resize") {
      if (drag?.id === g.id && drag.w !== undefined && drag.h !== undefined) {
        const { w, h } = drag;
        apply((b) => updateItem(b, g.id, { w, h }));
      }
    }
    setDrag(undefined);
  };

  // ---- Keyboard ----

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (edit) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && (e.key === "=" || e.key === "+" || e.key === "-" || e.key === "0")) {
      e.preventDefault();
      const z = e.key === "0" ? 1 : clampZoom(view.zoom * (e.key === "-" ? 1 / 1.2 : 1.2));
      zoomAt(z, size.w / 2, size.h / 2);
      return;
    }
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    const arrow = arrows[e.key];
    if (arrow) {
      e.preventDefault();
      step(arrow[0], arrow[1], e.shiftKey);
      return;
    }
    switch (e.key) {
      case "Enter":
        e.preventDefault();
        if (selItem?.kind === "button" && sel.kind === "item") {
          if (e.altKey) setPanelFor(selItem.id);
          else runButton(selItem);
        } else if (selItem && sel.kind === "item" && sel.row === undefined) setPanelFor(selItem.id);
        else if (e.shiftKey) step(0, -1);
        else beginEdit();
        return;
      case "F2":
        e.preventDefault();
        if (selItem && sel.kind === "item" && sel.row === undefined) setPanelFor(selItem.id);
        else beginEdit();
        return;
      case "Tab":
        e.preventDefault();
        step(e.shiftKey ? -1 : 1, 0);
        return;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        deleteSelected();
        return;
      case "Escape":
        if (panelFor) setPanelFor(null);
        else if (sel.kind === "item") {
          setSel({ kind: "cells", anchor: focusCell, focus: focusCell });
        } else setSel({ kind: "cells", anchor: sel.focus, focus: sel.focus });
        return;
    }
    if (!mod && !e.altKey && e.key.length === 1 && target()) {
      e.preventDefault();
      beginEdit(e.key);
    }
  };

  // ---- Clipboard ----

  const onCopy = (e: React.ClipboardEvent, cut = false) => {
    if (edit || sel.kind !== "cells") return;
    e.preventDefault();
    const rect = rectOf(sel.anchor, sel.focus);
    e.clipboardData.setData("text/plain", rectToTsv(board, rect));
    if (cut) apply((b) => clearRect(b, rect));
  };

  const onPaste = (e: React.ClipboardEvent) => {
    if (edit || readOnly) return;
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      e.preventDefault();
      void pasteImages(files);
      return;
    }
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const t = target();
    if (t?.table) {
      const { id, row, col } = t.table;
      const value = text.replace(/\r?\n$/, "");
      apply((b) => {
        const it = b.items.find((i) => i.id === id);
        return it?.kind === "table" ? updateItem(b, id, setTableCell(it, row, col, value)) : b;
      });
      return;
    }
    if (sel.kind !== "cells") return;
    const at = { c: Math.min(sel.anchor.c, sel.focus.c), r: Math.min(sel.anchor.r, sel.focus.r) };
    const rows = parseTsv(text);
    apply((b) => pasteRows(b, at, rows));
    const end = { c: at.c + Math.max(...rows.map((r) => r.length)) - 1, r: at.r + rows.length - 1 };
    setSel({ kind: "cells", anchor: at, focus: end });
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
      const at = { c: start.c, r: start.r + i };
      const name = dropped.slice(dropped.lastIndexOf("/") + 1).replace(/\.md$/i, "");
      setSel({ kind: "cells", anchor: at, focus: at });
      const item: ButtonItem = {
        id: newId(),
        kind: "button",
        ...at,
        w: buttonWidth(name),
        h: 1,
        label: name,
        color: "accent",
        action: { type: "open", target: dropped },
      };
      insert(item);
    }
  };

  // ---- Rendering ----

  const visible = {
    c0: Math.floor(view.x / CELL) - 1,
    r0: Math.floor(view.y / CELL) - 1,
    c1: Math.ceil((view.x + size.w / view.zoom) / CELL) + 1,
    r1: Math.ceil((view.y + size.h / view.zoom) / CELL) + 1,
  };

  const shownCells = useMemo(() => {
    const out: { c: number; r: number; text: string; span: number }[] = [];
    const filled = board.cells;
    for (const [k, text] of Object.entries(filled)) {
      const p = parseKey(k);
      if (!p || p.r < visible.r0 - 4 || p.r > visible.r1) continue;
      if (p.c < visible.c0 - MAX_SPAN || p.c > visible.c1) continue;
      // Stops at the next filled cell or item, like spreadsheet overflow.
      const blocked = (c: number) =>
        filled[key(c, p.r)] !== undefined ||
        board.items.some((i) => c >= i.c && c < i.c + i.w && p.r >= i.r && p.r < i.r + i.h);
      let span = 1;
      while (span < MAX_SPAN && !blocked(p.c + span)) span++;
      out.push({ ...p, text, span });
    }
    return out;
  }, [board.cells, board.items, visible.c0, visible.c1, visible.r0, visible.r1]);

  const editingCell = edit?.cell;
  const range = sel.kind === "cells" ? rectOf(sel.anchor, sel.focus) : null;

  const plane: CSSProperties = {
    transform: `scale(${view.zoom}) translate(${-view.x}px, ${-view.y}px)`,
  };
  const gridStyle: CSSProperties | undefined = showGrid
    ? {
        backgroundSize: `${CELL * view.zoom}px ${CELL * view.zoom}px`,
        backgroundPosition: `${-view.x * view.zoom}px ${-view.y * view.zoom}px`,
      }
    : undefined;

  const box = (c: number, r: number, w = 1, h = 1): CSSProperties => ({
    left: c * CELL,
    top: r * CELL,
    width: w * CELL,
    height: h * CELL,
  });

  const panelItem = panelFor ? itemById(panelFor) : undefined;
  const barTarget = target();
  const barValue = edit ? edit.value : barTarget ? rawOf(barTarget) : "";
  const address =
    sel.kind === "cells"
      ? range && (range.c0 !== range.c1 || range.r0 !== range.r1)
        ? `${cellName({ c: range.c0, r: range.r0 })}:${cellName({ c: range.c1, r: range.r1 })}`
        : cellName(sel.focus)
      : selItem?.kind === "table" && sel.row !== undefined
        ? `Table ${sel.row + 1}:${(sel.col ?? 0) + 1}`
        : selItem
          ? selItem.kind[0]!.toUpperCase() + selItem.kind.slice(1)
          : "";

  return (
    <div className="board-view">
      <header className="editor-header board-header">
        <h1 className="editor-title">{titleOf(path)}</h1>
        <span className={`editor-status status-${file.status}`} role="status" aria-live="polite">
          {STATUS_TEXT[file.status]}
        </span>
      </header>
      <DocBanner doc={file} noun="board" />
      {parseError && (
        <div className="editor-banner" role="alert">
          <span>
            {newerFormat
              ? "This board was saved by a newer version of AXISNotes. Update AXISNotes to see and edit it; this version won't change the file."
              : `This board file could not be read (${parseError}). It is shown read-only and will not be saved.`}
          </span>
        </div>
      )}

      <div className="board-toolbar" role="toolbar" aria-label="Board tools">
        <Tool label="Undo (Ctrl+Z)" onClick={undo} disabled={!docState.undo.length}>
          <Undo2 size={16} />
        </Tool>
        <Tool label="Redo (Ctrl+Y)" onClick={redo} disabled={!docState.redo.length}>
          <Redo2 size={16} />
        </Tool>
        <span className="board-sep" />
        <Tool label="Add a button" onClick={() => insertButton()} disabled={readOnly} text="Button">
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
        <span className="board-sep" />
        <Tool
          label="Pan tool (or drag with the middle button, or scroll)"
          onClick={() => setHand(!hand)}
          pressed={hand}
        >
          <Hand size={16} />
        </Tool>
        <Tool
          label="Show cell lines while arranging"
          onClick={() => setShowGrid(!showGrid)}
          pressed={showGrid}
        >
          <Grid3x3 size={16} />
        </Tool>
        <Tool
          label="Zoom out (Ctrl+-)"
          onClick={() => zoomAt(clampZoom(view.zoom / 1.2), size.w / 2, size.h / 2)}
        >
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
        <Tool
          label="Zoom in (Ctrl+=)"
          onClick={() => zoomAt(clampZoom(view.zoom * 1.2), size.w / 2, size.h / 2)}
        >
          <ZoomIn size={16} />
        </Tool>
        <Tool
          label="Back to the start (A1)"
          onClick={() => {
            setView({ ...view, x: -CELL, y: -CELL });
            setSel({ kind: "cells", anchor: { c: 0, r: 0 }, focus: { c: 0, r: 0 } });
          }}
        >
          <LocateFixed size={16} />
        </Tool>
      </div>

      <div className="board-bar">
        <span className="board-addr" aria-label="Selected cell">
          {address}
        </span>
        <input
          className="board-bar-input"
          aria-label="Cell text"
          placeholder={barTarget ? "Type Markdown…" : ""}
          value={barValue}
          readOnly={readOnly || !barTarget}
          onFocus={() => {
            if (!edit) beginEdit(undefined, "bar");
          }}
          onChange={(e) => edit && setEdit({ ...edit, value: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitEdit();
              focusBody();
            } else if (e.key === "Escape") {
              setEdit(null);
              focusBody();
            }
          }}
          onBlur={() => edit?.from === "bar" && commitEdit()}
        />
      </div>

      <div
        ref={bodyRef}
        className={`board-body${showGrid ? " show-grid" : ""}${hand ? " panning" : ""}`}
        style={gridStyle}
        tabIndex={0}
        role="application"
        aria-label={`Board ${titleOf(path)}`}
        onPointerDown={onBodyPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest(".board-item:not(.board-table), .board-panel"))
            return;
          beginEdit();
        }}
        onKeyDown={onKeyDown}
        onCopy={(e) => onCopy(e)}
        onCut={(e) => onCopy(e, true)}
        onPaste={onPaste}
        onDragOver={(e) => {
          if ([...e.dataTransfer.types].includes(PATH_MIME)) e.preventDefault();
        }}
        onDrop={onDrop}
      >
        <div className="board-plane" style={plane}>
          {shownCells.map(({ c, r, text, span }) =>
            editingCell && editingCell.c === c && editingCell.r === r ? null : (
              <div
                key={`${c},${r}`}
                className="board-cell"
                data-cell={`${c},${r}`}
                style={{ left: c * CELL, top: r * CELL, maxWidth: span * CELL }}
              >
                <AnswerText text={text} from={path} />
              </div>
            ),
          )}

          {range && (
            <div
              className="board-range"
              style={box(range.c0, range.r0, range.c1 - range.c0 + 1, range.r1 - range.r0 + 1)}
            >
              <div
                className="board-focus"
                style={box(
                  sel.kind === "cells" ? sel.focus.c - range.c0 : 0,
                  sel.kind === "cells" ? sel.focus.r - range.r0 : 0,
                )}
              />
            </div>
          )}

          {board.items.map((item) => {
            const d = drag?.id === item.id ? drag : undefined;
            const c = item.c + (d?.dc ?? 0);
            const r = item.r + (d?.dr ?? 0);
            const w = d?.w ?? item.w;
            const h = d?.h ?? item.h;
            const selected = sel.kind === "item" && sel.id === item.id;
            return (
              <div
                key={item.id}
                className={`board-item board-${item.kind}${selected ? " selected" : ""}${d ? " dragging" : ""}`}
                style={box(c, r, w, h)}
                data-item={item.id}
                onPointerDown={(e) => onItemPointerDown(e, item)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (item.kind === "table")
                    setSel({
                      kind: "item",
                      id: item.id,
                      row: sel.kind === "item" && sel.id === item.id ? sel.row : 0,
                      col: sel.kind === "item" && sel.id === item.id ? sel.col : 0,
                    });
                  else setSel({ kind: "item", id: item.id });
                  setPanelFor(item.id);
                }}
                onDoubleClick={(e) => {
                  if (item.kind === "table") return;
                  e.stopPropagation();
                  setPanelFor(item.id);
                }}
              >
                {item.kind === "button" && (
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`board-button-face color-${item.color}`}
                    title={buttonTitle(item)}
                  >
                    {item.label || "Button"}
                  </button>
                )}
                {item.kind === "image" && <BoardImage item={item} />}
                {item.kind === "table" && (
                  <TableView
                    table={item}
                    path={path}
                    active={selected && sel.kind === "item" ? sel : null}
                    edit={edit?.table?.id === item.id ? edit : null}
                    onEdit={(value) => edit && setEdit({ ...edit, value })}
                    onEditKey={onEditKey}
                    onEditBlur={() => commitEdit()}
                  />
                )}
                {selected && item.kind !== "table" && !readOnly && (
                  <div
                    className="board-resize"
                    aria-label="Resize"
                    onPointerDown={(e) => onResizePointerDown(e, item)}
                  />
                )}
              </div>
            );
          })}

          {editingCell && edit && (
            <textarea
              className="board-edit"
              aria-label={`Edit ${cellName(editingCell)}`}
              autoFocus={edit.from === "cell"}
              value={edit.value}
              rows={Math.max(1, edit.value.split("\n").length)}
              style={{
                left: editingCell.c * CELL,
                top: editingCell.r * CELL,
                width: `max(${CELL * 4}px, ${Math.max(...edit.value.split("\n").map((l) => l.length)) + 3}ch)`,
              }}
              onChange={(e) => setEdit({ ...edit, value: e.target.value })}
              onKeyDown={onEditKey}
              onBlur={() => edit.from === "cell" && commitEdit()}
              onFocus={(e) => {
                const n = e.currentTarget.value.length;
                e.currentTarget.setSelectionRange(n, n);
              }}
              onPointerDown={(e) => e.stopPropagation()}
            />
          )}
        </div>

        {panelItem && !readOnly && (
          <ItemPanel
            item={panelItem}
            path={path}
            tableCell={sel.kind === "item" && sel.id === panelItem.id ? sel : undefined}
            style={panelPosition(panelItem, view, size)}
            onChange={(patch) =>
              apply(
                (b) => updateItem(b, panelItem.id, patch),
                `${panelItem.id} ${Object.keys(patch).join()}`,
              )
            }
            onReplace={(next) => apply((b) => updateItem(b, panelItem.id, next))}
            onDelete={() => {
              apply((b) => removeItem(b, panelItem.id));
              setPanelFor(null);
              setSel({
                kind: "cells",
                anchor: { c: panelItem.c, r: panelItem.r },
                focus: { c: panelItem.c, r: panelItem.r },
              });
              focusBody();
            }}
            onFront={(front) =>
              apply((b) => {
                const rest = b.items.filter((i) => i.id !== panelItem.id);
                return { ...b, items: front ? [...rest, panelItem] : [panelItem, ...rest] };
              })
            }
            onRun={panelItem.kind === "button" ? () => runButton(panelItem) : undefined}
            onClose={() => {
              setPanelFor(null);
              focusBody();
            }}
            onSelectCell={(row, col) => setSel({ kind: "item", id: panelItem.id, row, col })}
          />
        )}
      </div>
    </div>
  );

  function onEditKey(e: ReactKeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) {
    if (!edit) return;
    const done = (dc: number, dr: number) => {
      e.preventDefault();
      commitEdit();
      step(dc, dr);
      focusBody();
    };
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) return done(0, 1);
    if (e.key === "Enter") {
      // Shift/Alt+Enter: a new line in the cell.
      if (e.altKey) {
        e.preventDefault();
        const el = e.currentTarget;
        const at = el.selectionStart ?? edit.value.length;
        setEdit({
          ...edit,
          value: `${edit.value.slice(0, at)}\n${edit.value.slice(el.selectionEnd ?? at)}`,
        });
      }
      return;
    }
    if (e.key === "Tab") return done(e.shiftKey ? -1 : 1, 0);
    if (e.key === "Escape") {
      e.preventDefault();
      setEdit(null);
      focusBody();
      return;
    }
    if (edit.quick) {
      const arrows: Record<string, [number, number]> = {
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
      };
      const a = arrows[e.key];
      if (a) done(a[0], a[1]);
    }
  }
}

function Tool(props: {
  label: string;
  onClick(): void;
  disabled?: boolean;
  pressed?: boolean;
  text?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`icon-btn board-tool${props.text ? " with-text" : ""}`}
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
      {props.text && <span>{props.text}</span>}
    </button>
  );
}

function buttonTitle(b: ButtonItem): string {
  const a = b.action;
  const what =
    a.type === "open"
      ? `Opens ${a.target || "…"}`
      : a.type === "url"
        ? `Opens ${a.url || "…"}`
        : a.type === "command"
          ? `Runs “${allCommands().find((c) => c.id === a.id)?.label ?? a.id}”`
          : "Does nothing yet";
  return `${what}. Drag to move; right-click to edit.`;
}

function BoardImage({ item }: { item: ImageItem }) {
  const url = !item.src ? null : isWebUrl(item.src) ? item.src : backend.fileUrl(item.src);
  if (!url)
    return (
      <div className="board-image-missing">
        {item.src ? "Images show in the desktop app" : "No image"}
      </div>
    );
  return <img src={url} alt={item.alt || item.src} draggable={false} />;
}

function TableView({
  table,
  path,
  active,
  edit,
  onEdit,
  onEditKey,
  onEditBlur,
}: {
  table: TableItem;
  path: string;
  active: { row?: number; col?: number } | null;
  edit: Edit | null;
  onEdit(value: string): void;
  onEditKey(e: ReactKeyboardEvent<HTMLTextAreaElement>): void;
  onEditBlur(): void;
}) {
  return (
    <>
      <div className="board-table-grip" title="Drag to move the table; right-click for options" />
      <table className={`${table.lines ? "lines" : ""}${table.header ? " header" : ""}`}>
        <colgroup>
          {table.widths.map((w, i) => (
            <col key={i} style={{ width: w * CELL }} />
          ))}
        </colgroup>
        <tbody>
          {table.cells.map((row, r) => (
            <tr key={r}>
              {row.map((text, c) => {
                const isActive = active?.row === r && active.col === c;
                const editing = edit?.table?.row === r && edit.table.col === c;
                return (
                  <td
                    key={c}
                    className={isActive ? "active" : undefined}
                    data-table-cell={`${r},${c}`}
                  >
                    {editing ? (
                      <textarea
                        className="board-edit in-table"
                        aria-label={`Edit table cell ${r + 1}, ${c + 1}`}
                        autoFocus={edit.from === "cell"}
                        value={edit.value}
                        rows={1}
                        onChange={(e) => onEdit(e.target.value)}
                        onKeyDown={onEditKey}
                        onBlur={() => edit.from === "cell" && onEditBlur()}
                        onFocus={(e) => {
                          const n = e.currentTarget.value.length;
                          e.currentTarget.setSelectionRange(n, n);
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                      />
                    ) : (
                      text && <AnswerText text={text} from={path} />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </>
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
    ? { left: x, bottom: size.h - top + 8 }
    : { left: x, top: Math.min(bottom + 8, size.h - 40) };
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
