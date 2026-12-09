import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Baseline,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Bold,
  ChevronDown,
  Columns3,
  Grid2x2,
  Italic,
  PaintBucket,
  Paintbrush,
  Redo2,
  RemoveFormatting,
  Rows3,
  Square,
  SquareDashed,
  Strikethrough,
  TableCellsMerge,
  TableCellsSplit,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  Underline,
  Undo2,
  WrapText,
} from "lucide-react";
import type { CellStyle } from "../../lib/formula/sheet";
import { FONT_SIZES, PALETTE, safeColor } from "./cellStyle";
import type { BorderPreset } from "./formatOps";

// The grid's formatting toolbar (T-343). It only shows state and calls back: the grid
// owns the sheet, the selection and undo.

export interface GridToolbarProps {
  fmt: CellStyle;
  readOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undo(): void;
  redo(): void;
  setStyle<K extends keyof CellStyle>(key: K, value: CellStyle[K] | undefined): void;
  borders(preset: BorderPreset): void;
  /** The selection holds a merge (the button splits it) or several cells (it merges). */
  merge: "merge" | "unmerge" | null;
  toggleMerge(): void;
  painting: boolean;
  togglePainter(): void;
  clearFormat(): void;
  insert(axis: "row" | "col", after: boolean): void;
  remove(axis: "row" | "col"): void;
  /** Give focus back to the grid after using a list or picker. */
  refocus(): void;
}

export function GridToolbar(p: GridToolbarProps) {
  const { fmt } = p;
  const off = p.readOnly;
  const toggle = (key: "bold" | "italic" | "underline" | "strike" | "wrap") =>
    p.setStyle(key, !fmt[key]);
  const align = (a: CellStyle["align"]) => p.setStyle("align", fmt.align === a ? undefined : a);
  const valign = (a: CellStyle["valign"]) => p.setStyle("valign", fmt.valign === a ? undefined : a);
  return (
    <div className="grid-toolbar" role="toolbar" aria-label="Grid tools">
      <ToolButton label="Undo (Ctrl+Z)" onClick={p.undo} disabled={!p.canUndo}>
        <Undo2 size={15} />
      </ToolButton>
      <ToolButton label="Redo (Ctrl+Y)" onClick={p.redo} disabled={!p.canRedo}>
        <Redo2 size={15} />
      </ToolButton>
      <ToolButton
        label="Format painter: copy this cell's look to the next cells you select"
        onClick={p.togglePainter}
        pressed={p.painting}
        disabled={off}
      >
        <Paintbrush size={15} />
      </ToolButton>
      <span className="grid-sep" />
      <select
        className="grid-size"
        aria-label="Font size"
        title="Font size"
        disabled={off}
        value={fmt.fontSize ?? ""}
        onChange={(e) => {
          p.setStyle("fontSize", e.target.value ? Number(e.target.value) : undefined);
          p.refocus();
        }}
      >
        <option value="">Size</option>
        {fmt.fontSize !== undefined && !FONT_SIZES.includes(fmt.fontSize) && (
          <option value={fmt.fontSize}>{fmt.fontSize}</option>
        )}
        {FONT_SIZES.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <ToolButton
        label="Bold (Ctrl+B)"
        onClick={() => toggle("bold")}
        pressed={!!fmt.bold}
        disabled={off}
      >
        <Bold size={15} />
      </ToolButton>
      <ToolButton
        label="Italic (Ctrl+I)"
        onClick={() => toggle("italic")}
        pressed={!!fmt.italic}
        disabled={off}
      >
        <Italic size={15} />
      </ToolButton>
      <ToolButton
        label="Underline (Ctrl+U)"
        onClick={() => toggle("underline")}
        pressed={!!fmt.underline}
        disabled={off}
      >
        <Underline size={15} />
      </ToolButton>
      <ToolButton
        label="Strikethrough (Ctrl+5)"
        onClick={() => toggle("strike")}
        pressed={!!fmt.strike}
        disabled={off}
      >
        <Strikethrough size={15} />
      </ToolButton>
      <ColorPicker
        label="Text colour"
        icon={<Baseline size={15} />}
        none="Automatic"
        value={safeColor(fmt.color)}
        disabled={off}
        onPick={(c) => p.setStyle("color", c)}
        refocus={p.refocus}
      />
      <ColorPicker
        label="Fill colour"
        icon={<PaintBucket size={15} />}
        none="No fill"
        value={safeColor(fmt.fill)}
        disabled={off}
        onPick={(c) => p.setStyle("fill", c)}
        refocus={p.refocus}
      />
      <BordersMenu disabled={off} onPick={p.borders} refocus={p.refocus} />
      <span className="grid-sep" />
      <ToolButton
        label="Align left"
        onClick={() => align("left")}
        pressed={fmt.align === "left"}
        disabled={off}
      >
        <TextAlignStart size={15} />
      </ToolButton>
      <ToolButton
        label="Align center"
        onClick={() => align("center")}
        pressed={fmt.align === "center"}
        disabled={off}
      >
        <TextAlignCenter size={15} />
      </ToolButton>
      <ToolButton
        label="Align right"
        onClick={() => align("right")}
        pressed={fmt.align === "right"}
        disabled={off}
      >
        <TextAlignEnd size={15} />
      </ToolButton>
      <ToolButton
        label="Align top"
        onClick={() => valign("top")}
        pressed={fmt.valign === "top"}
        disabled={off}
      >
        <AlignVerticalJustifyStart size={15} />
      </ToolButton>
      <ToolButton
        label="Align middle"
        onClick={() => valign("middle")}
        pressed={fmt.valign === "middle"}
        disabled={off}
      >
        <AlignVerticalJustifyCenter size={15} />
      </ToolButton>
      <ToolButton
        label="Align bottom"
        onClick={() => valign("bottom")}
        pressed={fmt.valign === "bottom"}
        disabled={off}
      >
        <AlignVerticalJustifyEnd size={15} />
      </ToolButton>
      <ToolButton
        label="Wrap text"
        onClick={() => toggle("wrap")}
        pressed={!!fmt.wrap}
        disabled={off}
      >
        <WrapText size={15} />
      </ToolButton>
      <ToolButton
        label={p.merge === "unmerge" ? "Unmerge cells" : "Merge and center"}
        onClick={p.toggleMerge}
        pressed={p.merge === "unmerge"}
        disabled={off || p.merge === null}
      >
        {p.merge === "unmerge" ? <TableCellsSplit size={15} /> : <TableCellsMerge size={15} />}
      </ToolButton>
      <ToolButton label="Clear formatting" onClick={p.clearFormat} disabled={off}>
        <RemoveFormatting size={15} />
      </ToolButton>
      <span className="grid-sep" />
      <ToolButton label="Insert row above" onClick={() => p.insert("row", false)} disabled={off}>
        <BetweenHorizontalStart size={15} />
      </ToolButton>
      <ToolButton label="Insert row below" onClick={() => p.insert("row", true)} disabled={off}>
        <BetweenHorizontalEnd size={15} />
      </ToolButton>
      <ToolButton label="Delete rows" onClick={() => p.remove("row")} disabled={off}>
        <Rows3 size={15} />
      </ToolButton>
      <ToolButton label="Insert column left" onClick={() => p.insert("col", false)} disabled={off}>
        <BetweenVerticalStart size={15} />
      </ToolButton>
      <ToolButton label="Insert column right" onClick={() => p.insert("col", true)} disabled={off}>
        <BetweenVerticalEnd size={15} />
      </ToolButton>
      <ToolButton label="Delete columns" onClick={() => p.remove("col")} disabled={off}>
        <Columns3 size={15} />
      </ToolButton>
    </div>
  );
}

export function ToolButton(props: {
  label: string;
  onClick(): void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      className={`editor-tool grid-tool${props.pressed ? " active" : ""}`}
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      // Keep focus (and the selection) in the grid.
      onMouseDown={(e) => e.preventDefault()}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

/** A toolbar button that opens a small panel below it; closes on Escape or outside click. */
function Popover(props: {
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  /** A strip under the icon showing the current colour. */
  swatch?: string;
  refocus(): void;
  children(close: () => void): ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // Open towards the left when the panel would run past the window's right edge.
  useLayoutEffect(() => {
    const pop = popRef.current;
    if (pop && pop.getBoundingClientRect().right > window.innerWidth - 8) pop.classList.add("flip");
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);
  const close = () => {
    setOpen(false);
    props.refocus();
  };
  return (
    <div
      ref={ref}
      className="grid-pop-anchor"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        className={`editor-tool grid-tool grid-pop-button${open ? " active" : ""}`}
        aria-label={props.label}
        title={props.label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={props.disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="grid-pop-icon">
          {props.icon}
          {props.swatch !== undefined && (
            <span
              className="grid-swatch-bar"
              style={{ background: props.swatch || "transparent" }}
            />
          )}
        </span>
        <ChevronDown size={11} aria-hidden />
      </button>
      {open && (
        <div ref={popRef} className="grid-pop" role="dialog" aria-label={props.label}>
          {props.children(close)}
        </div>
      )}
    </div>
  );
}

function ColorPicker(props: {
  label: string;
  icon: ReactNode;
  none: string;
  value: string | undefined;
  disabled?: boolean;
  onPick(color: string | undefined): void;
  refocus(): void;
}) {
  // The last colour picked stays on the strip, like Office, so it can be applied again.
  const [custom, setCustom] = useState(props.value ?? "#FFFF00");
  return (
    <Popover
      label={props.label}
      icon={props.icon}
      swatch={props.value ?? ""}
      disabled={props.disabled}
      refocus={props.refocus}
    >
      {(close) => (
        <>
          <button
            className="grid-pop-item"
            onClick={() => {
              props.onPick(undefined);
              close();
            }}
          >
            {props.none}
          </button>
          <div className="grid-palette">
            {PALETTE.flat().map((c, i) => (
              <button
                // Excel's palette lists gold twice (theme and standard colours).
                key={i}
                className={`grid-color${props.value?.toUpperCase() === c ? " active" : ""}`}
                style={{ background: c }}
                aria-label={c}
                title={c}
                onClick={() => {
                  props.onPick(c);
                  close();
                }}
              />
            ))}
          </div>
          <label className="grid-pop-item grid-custom">
            Custom…
            <input
              type="color"
              aria-label={`Custom ${props.label.toLowerCase()}`}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
            />
            <button
              onClick={() => {
                props.onPick(custom.toUpperCase());
                close();
              }}
            >
              Apply
            </button>
          </label>
        </>
      )}
    </Popover>
  );
}

const BORDER_ITEMS: { preset: BorderPreset; label: string }[] = [
  { preset: "all", label: "All borders" },
  { preset: "outside", label: "Outside borders" },
  { preset: "thick", label: "Thick outside borders" },
  { preset: "top", label: "Top border" },
  { preset: "bottom", label: "Bottom border" },
  { preset: "left", label: "Left border" },
  { preset: "right", label: "Right border" },
  { preset: "none", label: "No border" },
];

function BordersMenu(props: {
  disabled?: boolean;
  onPick(p: BorderPreset): void;
  refocus(): void;
}) {
  return (
    <Popover
      label="Borders"
      icon={<Grid2x2 size={15} />}
      disabled={props.disabled}
      refocus={props.refocus}
    >
      {(close) =>
        BORDER_ITEMS.map(({ preset, label }) => (
          <button
            key={preset}
            className="grid-pop-item"
            onClick={() => {
              props.onPick(preset);
              close();
            }}
          >
            {preset === "none" ? (
              <SquareDashed size={14} aria-hidden />
            ) : preset === "all" ? (
              <Grid2x2 size={14} aria-hidden />
            ) : (
              <Square size={14} aria-hidden strokeWidth={preset === "thick" ? 3 : 2} />
            )}
            {label}
          </button>
        ))
      }
    </Popover>
  );
}
