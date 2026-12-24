import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { ConvertButton } from "../convert/ConvertMenu";
import { useAppStore } from "../../app/store";
import { readClipboardText } from "../../ipc/clipboard";
import { formatNumber, isErr } from "../../lib/formula/evaluate";
import { colName, refName } from "../../lib/formula/parser";
import {
  type CellStyle,
  computeSheet,
  displayValue,
  effectiveFormat,
  emptyWorkbook,
  NewerGridError,
  parseWorkbook,
  serializeWorkbook,
  rangeName,
  type SheetData,
  sheetLabel,
  shiftSheet,
  type Workbook,
} from "../../lib/formula/sheet";
import { DocBanner } from "../files/DocBanner";
import { STATUS_TEXT, useFileDocument } from "../files/useFileDocument";
import {
  CLIP_MIME,
  type Clip,
  clampPos,
  clearRect,
  clipToBlock,
  copyRect,
  inRect,
  parseTsv,
  pasteBlock,
  type Pos,
  type Rect,
  rectName,
  rectOf,
  type Selection,
  toTsv,
} from "./model";
import { cellCss } from "./cellStyle";
import {
  applyBorders,
  type BorderPreset,
  clearFormats,
  paintStyle,
  setStyle,
  styleOf,
} from "./formatOps";
import { GridMenu } from "./GridMenu";
import { GridToolbar } from "./GridToolbar";
import {
  expandToMerges,
  mergeAt,
  mergeCells,
  mergesOf,
  overlaps,
  stepInto,
  unmergeCells,
} from "./merges";
import "./grid.css";

export const ROW_H = 26;
const ROW_HEAD_W = 48;
const DEFAULT_W = 100;
const MIN_W = 36;
const OVERSCAN = 10;
const HISTORY = 200;

interface Edit {
  /** Cell being edited (fixed when editing starts). */
  at: Pos;
  value: string;
  /** Where the text is typed. */
  from: "cell" | "bar";
  /** Started by typing over the cell: arrow keys commit and move, like Excel. */
  quick: boolean;
}

interface Doc {
  book: Workbook;
  undo: Workbook[];
  redo: Workbook[];
}

function titleOf(path: string) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.replace(/\.axgrid$/i, "");
}

export function Grid({ path }: { path: string }) {
  const [docState, setDocState] = useState<Doc>(() => ({
    book: emptyWorkbook(),
    undo: [],
    redo: [],
  }));
  const { book } = docState;
  // The sheet being shown and edited; the others are kept as they are.
  const [active, setActive] = useState(0);
  const sheetIndex = Math.min(active, book.sheets.length - 1);
  const sheet = book.sheets[sheetIndex]!;
  const [parseError, setParseError] = useState<string | null>(null);
  const [newerFormat, setNewerFormat] = useState(false);
  const file = useFileDocument(path, () => serializeWorkbook(book), parseError === null);
  const { markDirty } = file;

  // Take in the file whenever it is (re)loaded from disk.
  const [seenVersion, setSeenVersion] = useState(0);
  if (file.loadVersion !== seenVersion && file.text !== null) {
    setSeenVersion(file.loadVersion);
    try {
      setDocState({ book: parseWorkbook(file.text), undo: [], redo: [] });
      setParseError(null);
      setNewerFormat(false);
    } catch (e) {
      setParseError(e instanceof Error ? e.message : String(e));
      setNewerFormat(e instanceof NewerGridError);
    }
  }

  const [sel, setSel] = useState<Selection>({ anchor: { c: 0, r: 0 }, focus: { c: 0, r: 0 } });
  const [edit, setEdit] = useState<Edit | null>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  const [resizing, setResizing] = useState<{ col: number; width: number } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLInputElement>(null);
  const draggingSel = useRef(false);
  /** The format painter: the look being copied, until the next selection takes it. */
  const [painter, setPainter] = useState<CellStyle | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const computed = useMemo(() => computeSheet(sheet), [sheet]);
  const merges = useMemo(() => mergesOf(sheet), [sheet]);
  // A selection takes in every merge it touches, like Excel.
  const rect = expandToMerges(rectOf(sel), merges);
  const readOnly = parseError !== null;
  /** More than one cell is selected (a merged cell on its own is one). */
  const multi =
    (rect.c1 !== rect.c2 || rect.r1 !== rect.r2) &&
    !merges.some(
      (m) => m.c1 === rect.c1 && m.r1 === rect.r1 && m.c2 === rect.c2 && m.r2 === rect.r2,
    );

  const width = (c: number) =>
    resizing?.col === c ? resizing.width : (sheet.widths[colName(c)] ?? DEFAULT_W);
  const lefts = useMemo(() => {
    const out = [0];
    for (let c = 0; c < sheet.cols; c++)
      out.push(
        out[c]! + (resizing?.col === c ? resizing.width : (sheet.widths[colName(c)] ?? DEFAULT_W)),
      );
    return out;
  }, [sheet.cols, sheet.widths, resizing]);

  // ---- Mutations (undoable) ----

  const apply = (fn: (s: SheetData) => SheetData) => {
    if (readOnly) return;
    const nextSheet = fn(sheet);
    if (nextSheet === sheet) return;
    const next: Workbook = {
      ...book,
      sheets: book.sheets.map((s, i) => (i === sheetIndex ? nextSheet : s)),
    };
    setDocState({
      book: next,
      undo: [...docState.undo.slice(-HISTORY + 1), book],
      redo: [],
    });
    markDirty(() => serializeWorkbook(next));
  };

  /** Undo covers the whole workbook: go to the sheet it changed, so it can be seen (T-349). */
  const showChanged = (next: Workbook) => {
    const i = next.sheets.findIndex((s, j) => s !== book.sheets[j]);
    if (i < 0 || i === sheetIndex) return;
    setActive(i);
    setSel({ anchor: { c: 0, r: 0 }, focus: { c: 0, r: 0 } });
    bodyRef.current?.scrollTo?.({ top: 0, left: 0 });
  };

  const undo = () => {
    const prev = docState.undo.at(-1);
    if (!prev || readOnly) return;
    showChanged(prev);
    setDocState({ book: prev, undo: docState.undo.slice(0, -1), redo: [...docState.redo, book] });
    markDirty(() => serializeWorkbook(prev));
  };

  const redo = () => {
    const next = docState.redo.at(-1);
    if (!next || readOnly) return;
    showChanged(next);
    setDocState({ book: next, undo: [...docState.undo, book], redo: docState.redo.slice(0, -1) });
    markDirty(() => serializeWorkbook(next));
  };

  const setCell = (at: Pos, value: string) =>
    apply((s) => {
      const addr = refName(at.c, at.r);
      if ((s.cells[addr] ?? "") === value) return s;
      const cells = { ...s.cells };
      if (value === "") delete cells[addr];
      else cells[addr] = value;
      return { ...s, cells };
    });

  /** Make every selected cell show `value` for `key` (undefined: follow what it inherits). */
  const formatSelection = <K extends keyof CellStyle>(key: K, value: CellStyle[K] | undefined) =>
    apply((s) => setStyle(s, rect, key, value));

  const focusFormat = effectiveFormat(sheet, sel.focus.c, sel.focus.r);

  const toggleStyle = (key: "bold" | "italic" | "underline" | "strike") =>
    formatSelection(key, !focusFormat[key]);

  const mergeState: "merge" | "unmerge" | null = merges.some((m) => overlaps(m, rect))
    ? "unmerge"
    : multi
      ? "merge"
      : null;

  const toggleMerge = () => {
    if (mergeState === "unmerge") return apply((s) => unmergeCells(s, rect));
    if (mergeState !== "merge") return;
    let lost = 0;
    for (let r = rect.r1; r <= rect.r2; r++)
      for (let c = rect.c1; c <= rect.c2; c++)
        if ((c !== rect.c1 || r !== rect.r1) && sheet.cells[refName(c, r)]) lost++;
    const top: Rect = { c1: rect.c1, r1: rect.r1, c2: rect.c1, r2: rect.r1 };
    apply((s) => setStyle(mergeCells(s, rect), top, "align", "center"));
    setSel({ anchor: { c: rect.c1, r: rect.r1 }, focus: { c: rect.c1, r: rect.r1 } });
    if (lost)
      useAppStore
        .getState()
        .notify(
          `Merged ${rangeName(rect)}: only the top-left value was kept. Undo (Ctrl+Z) brings the others back.`,
        );
  };

  const togglePainter = () =>
    setPainter((p) => (p ? null : styleOf(sheet, sel.focus.c, sel.focus.r)));

  const clearFormat = () => apply((s) => clearFormats(s, rect));

  const borders = (preset: BorderPreset) => apply((s) => applyBorders(s, rect, preset));

  const switchSheet = (i: number) => {
    if (i === sheetIndex) return;
    if (edit) commitEdit(undefined, false);
    setActive(i);
    setSel({ anchor: { c: 0, r: 0 }, focus: { c: 0, r: 0 } });
    bodyRef.current?.scrollTo?.({ top: 0, left: 0 });
  };

  const insert = (axis: "row" | "col", after: boolean) => {
    const at = axis === "row" ? (after ? rect.r2 + 1 : rect.r1) : after ? rect.c2 + 1 : rect.c1;
    const count = axis === "row" ? rect.r2 - rect.r1 + 1 : rect.c2 - rect.c1 + 1;
    apply((s) => shiftSheet(s, axis, at, count));
    if (!after) {
      // Keep the same content selected (it moved down/right).
      const d = axis === "row" ? { c: 0, r: count } : { c: count, r: 0 };
      setSel({
        anchor: { c: sel.anchor.c + d.c, r: sel.anchor.r + d.r },
        focus: { c: sel.focus.c + d.c, r: sel.focus.r + d.r },
      });
    }
  };

  const remove = (axis: "row" | "col") => {
    const at = axis === "row" ? rect.r1 : rect.c1;
    const count = axis === "row" ? rect.r2 - rect.r1 + 1 : rect.c2 - rect.c1 + 1;
    const total = axis === "row" ? sheet.rows : sheet.cols;
    if (count >= total) return; // keep at least one
    apply((s) => shiftSheet(s, axis, at, -count));
    const p = clampPos(
      { c: axis === "col" ? at : sel.focus.c, r: axis === "row" ? at : sel.focus.r },
      {
        rows: sheet.rows - (axis === "row" ? count : 0),
        cols: sheet.cols - (axis === "col" ? count : 0),
      },
    );
    setSel({ anchor: p, focus: p });
  };

  const addRows = (n: number) => apply((s) => ({ ...s, rows: s.rows + n }));

  // ---- Selection and editing ----

  const moveTo = (p: Pos, extend = false) => {
    // Moving out of a merged cell steps past it; landing in one lands on its top-left cell.
    let q = clampPos(stepInto(merges, sel.focus, p), sheet);
    const m = mergeAt(merges, q.c, q.r);
    if (m) q = { c: m.c1, r: m.r1 };
    setSel((s) => (extend ? { anchor: s.anchor, focus: q } : { anchor: q, focus: q }));
  };

  const beginEdit = (initial?: string, from: Edit["from"] = "cell") => {
    if (readOnly) return;
    setEdit({
      at: sel.focus,
      value: initial ?? sheet.cells[refName(sel.focus.c, sel.focus.r)] ?? "",
      from,
      quick: initial !== undefined,
    });
  };

  /** Commit the edit, optionally moving the selection; returns focus to the grid. */
  const commitEdit = (move?: { dc: number; dr: number }, refocus = true) => {
    if (!edit) return;
    setEdit(null);
    setCell(edit.at, edit.value);
    if (move) moveTo({ c: edit.at.c + move.dc, r: edit.at.r + move.dr });
    if (refocus) bodyRef.current?.focus();
  };

  const cancelEdit = () => {
    setEdit(null);
    bodyRef.current?.focus();
  };

  const onEditKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    const arrows: Record<string, { dc: number; dr: number }> = {
      ArrowUp: { dc: 0, dr: -1 },
      ArrowDown: { dc: 0, dr: 1 },
      ArrowLeft: { dc: -1, dr: 0 },
      ArrowRight: { dc: 1, dr: 0 },
    };
    if (e.key === "Enter") commitEdit({ dc: 0, dr: e.shiftKey ? -1 : 1 });
    else if (e.key === "Tab") commitEdit({ dc: e.shiftKey ? -1 : 1, dr: 0 });
    else if (e.key === "Escape") cancelEdit();
    else if (edit?.quick && edit.from === "cell" && arrows[e.key]) commitEdit(arrows[e.key]);
    else return;
    e.preventDefault();
  };

  const onEditBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const to = e.relatedTarget as Node | null;
    // Moving between the cell input and the formula bar keeps editing.
    if (to && (to === barRef.current || (to as HTMLElement).classList?.contains("grid-input")))
      return;
    commitEdit(undefined, false);
  };

  const pageRows = Math.max(1, Math.floor(viewport.height / ROW_H) - 1);

  function onKeyDown(e: React.KeyboardEvent) {
    if (edit) return;
    const mod = e.ctrlKey || e.metaKey;
    const f = sel.focus;
    const ext = e.shiftKey;
    switch (e.key) {
      case "ArrowUp":
        moveTo({ c: f.c, r: mod ? 0 : f.r - 1 }, ext);
        break;
      case "ArrowDown":
        moveTo({ c: f.c, r: mod ? sheet.rows - 1 : f.r + 1 }, ext);
        break;
      case "ArrowLeft":
        moveTo({ c: mod ? 0 : f.c - 1, r: f.r }, ext);
        break;
      case "ArrowRight":
        moveTo({ c: mod ? sheet.cols - 1 : f.c + 1, r: f.r }, ext);
        break;
      case "PageDown":
        moveTo({ c: f.c, r: f.r + pageRows }, ext);
        break;
      case "PageUp":
        moveTo({ c: f.c, r: f.r - pageRows }, ext);
        break;
      case "Home":
        moveTo({ c: 0, r: mod ? 0 : f.r }, ext);
        break;
      case "End":
        moveTo({ c: sheet.cols - 1, r: mod ? sheet.rows - 1 : f.r }, ext);
        break;
      case "Tab":
        moveTo({ c: f.c + (e.shiftKey ? -1 : 1), r: f.r });
        break;
      case "Enter":
        if (e.shiftKey) moveTo({ c: f.c, r: f.r - 1 });
        else beginEdit();
        break;
      case "F2":
        beginEdit();
        break;
      case "Delete":
      case "Backspace":
        apply((s) => clearRect(s, rect));
        break;
      case "Escape":
        setPainter(null);
        setSel({ anchor: f, focus: f });
        break;
      case "ContextMenu":
        openMenuAtFocus();
        break;
      default:
        if (mod && !e.altKey) {
          const k = e.key.toLowerCase();
          if (k === "b" && !e.shiftKey) toggleStyle("bold");
          else if (k === "i" && !e.shiftKey) toggleStyle("italic");
          else if (k === "u" && !e.shiftKey) toggleStyle("underline");
          else if (k === "5") toggleStyle("strike");
          else if (k === "z") (e.shiftKey ? redo : undo)();
          else if (k === "y") redo();
          else if (k === "a")
            setSel({ anchor: { c: 0, r: 0 }, focus: { c: sheet.cols - 1, r: sheet.rows - 1 } });
          else return;
        } else if (e.key === "F10" && e.shiftKey) {
          openMenuAtFocus();
        } else if (!mod && !e.altKey && e.key.length === 1) {
          beginEdit(e.key);
        } else {
          return;
        }
    }
    e.preventDefault();
  }

  // ---- Mouse ----

  const onCellMouseDown = (e: React.MouseEvent, p: Pos) => {
    if (e.button !== 0) return;
    if (edit) commitEdit(undefined, false);
    draggingSel.current = true;
    moveTo(p, e.shiftKey);
  };

  const onCellContextMenu = (e: React.MouseEvent, p: Pos) => {
    e.preventDefault();
    if (edit) commitEdit(undefined, false);
    // Right-clicking outside the selection selects the cell, as in Excel.
    if (!(p.c >= rect.c1 && p.c <= rect.c2 && p.r >= rect.r1 && p.r <= rect.r2))
      setSel({ anchor: p, focus: p });
    bodyRef.current?.focus();
    setMenu({ x: e.clientX, y: e.clientY });
  };

  function openMenuAtFocus() {
    const cell = bodyRef.current?.querySelector(
      `[data-addr="${refName(sel.focus.c, sel.focus.r)}"]`,
    );
    const box = cell?.getBoundingClientRect();
    setMenu({ x: box ? box.left + 8 : 100, y: box ? box.bottom : 100 });
  }

  const closeMenu = () => {
    setMenu(null);
    bodyRef.current?.focus();
  };

  const onCellMouseEnter = (p: Pos) => {
    if (draggingSel.current) setSel((s) => ({ anchor: s.anchor, focus: p }));
  };

  const selectColumns = (e: React.MouseEvent, c: number) => {
    if (edit) commitEdit(undefined, false);
    const last = sheet.rows - 1;
    setSel((s) =>
      e.shiftKey
        ? { anchor: { c: s.anchor.c, r: 0 }, focus: { c, r: last } }
        : { anchor: { c, r: 0 }, focus: { c, r: last } },
    );
  };

  const selectRows = (e: React.MouseEvent, r: number) => {
    if (edit) commitEdit(undefined, false);
    const last = sheet.cols - 1;
    setSel((s) =>
      e.shiftKey
        ? { anchor: { c: 0, r: s.anchor.r }, focus: { c: last, r } }
        : { anchor: { c: 0, r }, focus: { c: last, r } },
    );
  };

  const startResize = (e: React.MouseEvent, c: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = width(c);
    let latest = startW;
    const onMove = (ev: MouseEvent) => {
      latest = Math.max(MIN_W, Math.round(startW + ev.clientX - startX));
      setResizing({ col: c, width: latest });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setResizing(null);
      if (latest !== startW) commitWidth(c, latest);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  function commitWidth(c: number, w: number | null) {
    apply((s) => {
      const widths = { ...s.widths };
      if (w === null) delete widths[colName(c)];
      else widths[colName(c)] = w;
      return { ...s, widths };
    });
  }

  // The end of a selection drag; with the format painter on, paint what was selected.
  const onMouseUp = useEffectEvent(() => {
    if (!draggingSel.current) return;
    draggingSel.current = false;
    if (painter) {
      const style = painter;
      apply((s) => paintStyle(s, rect, style));
      setPainter(null);
    }
  });

  useEffect(() => {
    const up = () => onMouseUp();
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);

  // ---- Clipboard (document-level: copy/paste events don't target plain divs) ----

  function pasteAt(at: Pos, block: string[][]) {
    if (block.length === 0) return;
    apply((s) => pasteBlock(s, at, block));
    const w = Math.max(...block.map((l) => l.length));
    setSel({ anchor: at, focus: { c: at.c + w - 1, r: at.r + block.length - 1 } });
  }

  function selectionTsv() {
    const rows: string[][] = [];
    for (let r = rect.r1; r <= rect.r2; r++) {
      const line: string[] = [];
      for (let c = rect.c1; c <= rect.c2; c++) line.push(displayValue(computed.get(refName(c, r))));
      rows.push(line);
    }
    return toTsv(rows);
  }

  /** Cut, copy or paste from the right-click menu. */
  const menuClipboard = (kind: "cut" | "copy" | "paste") => {
    const fail = (e: unknown) =>
      useAppStore
        .getState()
        .notify(`Couldn't use the clipboard: ${e instanceof Error ? e.message : String(e)}`);
    if (kind === "paste") {
      const at = { c: rect.c1, r: rect.r1 };
      readClipboardText().then((text) => pasteAt(at, parseTsv(text)), fail);
      return;
    }
    // The copy event handler below writes formulas too; fall back to plain text.
    bodyRef.current?.focus();
    let done: boolean;
    try {
      done = typeof document.execCommand === "function" && document.execCommand(kind);
    } catch {
      done = false;
    }
    if (done) return;
    navigator.clipboard?.writeText(selectionTsv()).then(() => {
      if (kind === "cut") apply((s) => clearRect(s, rect));
    }, fail);
  };

  const onClipboard = useEffectEvent((e: ClipboardEvent) => {
    const body = bodyRef.current;
    if (!body || edit || !body.contains(document.activeElement) || !e.clipboardData) return;
    if (e.type === "paste") {
      if (readOnly) return;
      const at = { c: rect.c1, r: rect.r1 };
      let block: string[][];
      const custom = e.clipboardData.getData(CLIP_MIME);
      try {
        block = custom
          ? clipToBlock(JSON.parse(custom) as Clip, at)
          : parseTsv(e.clipboardData.getData("text/plain"));
      } catch {
        block = parseTsv(e.clipboardData.getData("text/plain"));
      }
      e.preventDefault();
      pasteAt(at, block);
      return;
    }
    e.clipboardData.setData("text/plain", selectionTsv());
    e.clipboardData.setData(CLIP_MIME, JSON.stringify(copyRect(sheet, rect)));
    e.preventDefault();
    if (e.type === "cut") apply((s) => clearRect(s, rect));
  });

  useEffect(() => {
    const handler = (e: ClipboardEvent) => onClipboard(e);
    document.addEventListener("copy", handler);
    document.addEventListener("cut", handler);
    document.addEventListener("paste", handler);
    return () => {
      document.removeEventListener("copy", handler);
      document.removeEventListener("cut", handler);
      document.removeEventListener("paste", handler);
    };
  }, []);

  // ---- Viewport (row virtualization) ----

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() =>
      setViewport((v) => ({ ...v, height: el.clientHeight || v.height })),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the focused cell in view.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    // Scroll offsets are relative to the area under the sticky headers. When the cell is
    // bigger than that area, show its top-left corner.
    const scrollInto = (start: number, end: number, pos: number, view: number) =>
      start < pos || end - start > view ? start : end > pos + view ? end - view : pos;
    const top = sel.focus.r * ROW_H;
    el.scrollTop = scrollInto(top, top + ROW_H, el.scrollTop, el.clientHeight - ROW_H);
    const left = lefts[sel.focus.c]!;
    const right = lefts[sel.focus.c + 1]!;
    el.scrollLeft = scrollInto(left, right, el.scrollLeft, el.clientWidth - ROW_HEAD_W);
  }, [sel.focus, lefts]);

  const first = Math.max(0, Math.floor(viewport.top / ROW_H) - OVERSCAN);
  const last = Math.min(
    sheet.rows - 1,
    Math.ceil((viewport.top + viewport.height) / ROW_H) + OVERSCAN,
  );

  // ---- Derived display ----

  const focusAddr = refName(sel.focus.c, sel.focus.r);
  const barValue = edit ? edit.value : (sheet.cells[focusAddr] ?? "");
  const { c1, r1, c2, r2 } = rect;
  const stats = useMemo(() => {
    if (!multi) return null;
    let sum = 0;
    let count = 0;
    for (let r = r1; r <= r2; r++)
      for (let c = c1; c <= c2; c++) {
        const v = computed.get(refName(c, r));
        if (typeof v === "number") {
          sum += v;
          count++;
        }
      }
    return count > 0 ? { sum, count, avg: sum / count } : null;
  }, [computed, multi, c1, c2, r1, r2]);

  const totalWidth = ROW_HEAD_W + lefts[sheet.cols]!;
  const cols = Array.from({ length: sheet.cols }, (_, c) => c);

  // A merged cell is drawn by its top-left cell, so draw from the top of any merge that
  // reaches into view; cells it covers are left empty.
  const firstDrawn = merges.reduce((f, m) => (m.r1 < f && m.r2 >= f ? m.r1 : f), first);
  const covered = new Map<string, Rect>();
  for (const m of merges) {
    if (m.r2 < firstDrawn || m.r1 > last) continue;
    for (let r = Math.max(m.r1, firstDrawn); r <= Math.min(m.r2, last); r++)
      for (let c = m.c1; c <= Math.min(m.c2, sheet.cols - 1); c++) covered.set(`${c}:${r}`, m);
  }
  const spanWidth = (m: Rect) => lefts[Math.min(m.c2, sheet.cols - 1) + 1]! - lefts[m.c1]!;

  const rows = [];
  for (let r = firstDrawn; r <= last; r++) {
    rows.push(
      <div
        key={r}
        className="grid-row"
        role="row"
        aria-rowindex={r + 2}
        style={{ width: totalWidth }}
      >
        <div
          className={`grid-rowhead${r >= rect.r1 && r <= rect.r2 ? " hl" : ""}`}
          role="rowheader"
          onMouseDown={(e) => selectRows(e, r)}
        >
          {r + 1}
        </div>
        {cols.map((c) => {
          const merge = covered.get(`${c}:${r}`);
          if (merge && (c !== merge.c1 || r !== merge.r1)) {
            if (c !== merge.c1 || r === merge.r1) return null;
            return (
              <div
                key={c}
                className="grid-covered"
                style={{ width: spanWidth(merge) }}
                aria-hidden
              />
            );
          }
          const addr = refName(c, r);
          const v = computed.get(addr);
          const fmt = effectiveFormat(sheet, c, r);
          const tall = merge !== undefined || fmt.valign !== undefined;
          const isFocus = sel.focus.c === c && sel.focus.r === r;
          const editingHere = edit?.from === "cell" && edit.at.c === c && edit.at.r === r;
          const selected = multi && inRect(rect, c, r);
          const align =
            fmt.align ??
            (typeof v === "number" ? "right" : v !== undefined && isErr(v) ? "center" : undefined);
          const classes = [
            "grid-cell",
            isFocus && "focus",
            selected && "selected",
            merge && "merged",
            tall && `tall valign-${fmt.valign ?? "bottom"}`,
            fmt.bold && "bold",
            align && `align-${align}`,
            v !== undefined && isErr(v) && "error",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <div
              key={c}
              className={classes}
              role="gridcell"
              data-addr={addr}
              aria-selected={isFocus || selected}
              title={v !== undefined && isErr(v) && v.detail ? v.detail : undefined}
              style={{
                ...cellCss(fmt),
                width: merge ? spanWidth(merge) : width(c),
                height: merge ? (merge.r2 - merge.r1 + 1) * ROW_H : undefined,
              }}
              onMouseDown={(e) => onCellMouseDown(e, { c, r })}
              onMouseEnter={() => onCellMouseEnter({ c, r })}
              onContextMenu={(e) => onCellContextMenu(e, { c, r })}
              onDoubleClick={() => beginEdit()}
            >
              {editingHere ? (
                <input
                  className="grid-input"
                  aria-label={`Edit ${addr}`}
                  autoFocus
                  value={edit.value}
                  onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                  onKeyDown={onEditKey}
                  onBlur={onEditBlur}
                  onFocus={(e) => {
                    const n = e.currentTarget.value.length;
                    e.currentTarget.setSelectionRange(n, n);
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                />
              ) : tall ? (
                <span className="grid-text">
                  {edit?.from === "bar" && edit.at.c === c && edit.at.r === r
                    ? edit.value
                    : displayValue(v)}
                </span>
              ) : edit?.from === "bar" && edit.at.c === c && edit.at.r === r ? (
                edit.value
              ) : (
                displayValue(v)
              )}
            </div>
          );
        })}
      </div>,
    );
  }

  return (
    <div className="grid-view">
      <header className="editor-header grid-header">
        <h1 className="editor-title">{titleOf(path)}</h1>
        <ConvertButton path={path} />
        <span className={`editor-status status-${file.status}`} role="status" aria-live="polite">
          {STATUS_TEXT[file.status]}
        </span>
      </header>
      <DocBanner doc={file} noun="grid" />
      {parseError && (
        <div className="editor-banner" role="alert">
          <span>
            {newerFormat
              ? "This grid was saved by a newer version of AXISNotes. Update AXISNotes to see and edit it; this version won't change the file."
              : `This grid file could not be read (${parseError}). It is shown read-only and will not be saved.`}
          </span>
        </div>
      )}

      <GridToolbar
        fmt={focusFormat}
        readOnly={readOnly}
        canUndo={docState.undo.length > 0}
        canRedo={docState.redo.length > 0}
        undo={undo}
        redo={redo}
        setStyle={formatSelection}
        borders={borders}
        merge={mergeState}
        toggleMerge={toggleMerge}
        painting={painter !== null}
        togglePainter={togglePainter}
        clearFormat={clearFormat}
        insert={insert}
        remove={remove}
        refocus={() => bodyRef.current?.focus()}
      />

      <div className="grid-formula-bar">
        <span className="grid-addr" aria-label="Selected range">
          {multi ? rectName(rect) : refName(rect.c1, rect.r1)}
        </span>
        <span className="grid-fx">fx</span>
        <input
          ref={barRef}
          className="grid-bar-input"
          aria-label="Formula bar"
          value={barValue}
          readOnly={readOnly}
          onFocus={() => {
            if (!edit) beginEdit(undefined, "bar");
            else if (edit.from === "cell") setEdit({ ...edit, from: "bar" });
          }}
          onChange={(e) => edit && setEdit({ ...edit, value: e.target.value })}
          onKeyDown={onEditKey}
          onBlur={onEditBlur}
        />
      </div>

      <div
        ref={bodyRef}
        className={`grid-body${painter ? " painting" : ""}`}
        role="grid"
        aria-label={`Grid ${titleOf(path)}`}
        aria-rowcount={sheet.rows + 1}
        aria-colcount={sheet.cols + 1}
        aria-readonly={readOnly || undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          const el = e.currentTarget;
          setViewport({ top: el.scrollTop, height: el.clientHeight || viewport.height });
        }}
      >
        <div
          className="grid-row grid-headrow"
          role="row"
          aria-rowindex={1}
          style={{ width: totalWidth }}
        >
          <div
            className="grid-corner"
            role="columnheader"
            aria-label="Select all"
            onMouseDown={() =>
              setSel({ anchor: { c: 0, r: 0 }, focus: { c: sheet.cols - 1, r: sheet.rows - 1 } })
            }
          />
          {cols.map((c) => (
            <div
              key={c}
              className={`grid-colhead${c >= rect.c1 && c <= rect.c2 ? " hl" : ""}`}
              role="columnheader"
              style={{ width: width(c) }}
              onMouseDown={(e) => selectColumns(e, c)}
            >
              {colName(c)}
              <span
                className="grid-resize"
                aria-hidden
                onMouseDown={(e) => startResize(e, c)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  commitWidth(c, null);
                }}
              />
            </div>
          ))}
        </div>
        <div style={{ height: firstDrawn * ROW_H }} aria-hidden />
        {rows}
        <div style={{ height: (sheet.rows - 1 - last) * ROW_H }} aria-hidden />
        <div className="grid-more">
          <button onClick={() => addRows(100)} disabled={readOnly}>
            Add 100 rows
          </button>
        </div>
      </div>

      <footer className="grid-footer">
        {book.sheets.length > 1 && (
          <div className="grid-sheets" role="tablist" aria-label="Sheets">
            {book.sheets.map((s, i) => (
              <button
                key={i}
                role="tab"
                className={`grid-sheet${i === sheetIndex ? " active" : ""}`}
                aria-selected={i === sheetIndex}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => switchSheet(i)}
              >
                {sheetLabel(s, i)}
              </button>
            ))}
          </div>
        )}
        <span>
          {sheet.rows} × {sheet.cols}
        </span>
        {stats && (
          <span className="grid-stats">
            Sum {formatNumber(stats.sum)} · Average {formatNumber(stats.avg)} · Count {stats.count}
          </span>
        )}
      </footer>
      {menu && (
        <GridMenu
          x={menu.x}
          y={menu.y}
          readOnly={readOnly}
          onClose={closeMenu}
          actions={{
            clipboard: menuClipboard,
            insert,
            remove,
            merge: mergeState,
            toggleMerge,
            clearContents: () => apply((s) => clearRect(s, rect)),
            clearFormat,
            startPainter: () => setPainter(styleOf(sheet, sel.focus.c, sel.focus.r)),
          }}
        />
      )}
    </div>
  );
}
