import { type CSSProperties, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Columns3,
  CopyPlus,
  Play,
  Rows3,
  Trash2,
  X,
} from "lucide-react";
import type { VaultEntry } from "../../ipc";
import { useAppStore } from "../../app/store";
import {
  type BoardItem,
  BUTTON_COLORS,
  buttonWidth,
  type ButtonAction,
  type ButtonColor,
  type ButtonItem,
  type ImageItem,
  insertTableCol,
  insertTableRow,
  removeTableCol,
  removeTableRow,
  setTableColWidth,
  type TableItem,
} from "../../lib/board";
import { type ControlItem, controlValue, MAX_MINUTES, MAX_STARS } from "../../lib/boardControls";
import { allCommands } from "../commands/registry";
import { elementLabel } from "./elements";

// The settings of the board item the user right-clicked (or pressed Enter on): a
// button's label, colour and what it does; an image's description; a table's rows,
// columns and lines; a control's limits and options.

interface Props {
  item: BoardItem;
  path: string;
  /** The table cell the keyboard is on, for row/column actions. */
  tableCell?: { row?: number; col?: number };
  style: CSSProperties;
  onChange(patch: Partial<BoardItem>): void;
  /** Replace the item (a table with rows or columns added or removed). */
  onReplace(next: BoardItem): void;
  onDelete(): void;
  onDuplicate(): void;
  onFront(front: boolean): void;
  onRun?(): void;
  onClose(): void;
  /** Changes, to something other than 0, when the keyboard is to go to the first field. */
  focus: number;
  onSelectCell(row: number, col: number): void;
}

export function ItemPanel(props: Props) {
  const { item, focus } = props;
  const title = panelTitle(item);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!focus) return;
    const field = ref.current?.querySelector<HTMLElement>("input, textarea, select");
    field?.focus();
    if (field instanceof HTMLInputElement) field.select();
  }, [focus]);
  return (
    <div
      className="board-panel"
      role="dialog"
      aria-label={`${title} settings`}
      ref={ref}
      style={props.style}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") props.onClose();
        // On a colour, checkbox or button there is no text to erase.
        const types = "input:not([type=checkbox]), textarea, select";
        if (e.key !== "Backspace" && e.key !== "Delete") return;
        if (!e.repeat && !(e.target as Element).matches(types)) props.onDelete();
      }}
    >
      <div className="board-panel-head">
        <strong>{title}</strong>
        <button type="button" className="icon-btn" aria-label="Close" onClick={props.onClose}>
          <X size={14} />
        </button>
      </div>
      {item.kind === "button" && <ButtonFields {...props} item={item} />}
      {item.kind === "image" && <ImageFields {...props} item={item} />}
      {item.kind === "table" && <TableFields {...props} item={item} />}
      {item.kind === "section" && <LabelField {...props} label={item.label} />}
      {item.kind === "control" && <ControlFields {...props} item={item} />}
      {item.kind === "line" && (
        <label className="board-panel-check">
          <input
            type="checkbox"
            checked={item.dashed}
            onChange={(e) => props.onChange({ dashed: e.target.checked })}
          />
          Dashed
        </label>
      )}
      {"color" in item && (
        <Colors value={item.color} onChange={(color) => props.onChange({ color })} />
      )}
      <div className="board-panel-row board-panel-actions">
        {props.onRun && (
          <button type="button" onClick={props.onRun}>
            <Play size={14} /> Run
          </button>
        )}
        <button
          type="button"
          title="Bring to front"
          aria-label="Bring to front"
          onClick={() => props.onFront(true)}
        >
          <ArrowUpToLine size={14} />
        </button>
        <button
          type="button"
          title="Send to back"
          aria-label="Send to back"
          onClick={() => props.onFront(false)}
        >
          <ArrowDownToLine size={14} />
        </button>
        <button
          type="button"
          title="Duplicate (Ctrl+D)"
          aria-label="Duplicate"
          onClick={props.onDuplicate}
        >
          <CopyPlus size={14} />
        </button>
        <span className="board-panel-gap" />
        <button type="button" className="danger" onClick={props.onDelete}>
          <Trash2 size={14} /> Delete
        </button>
      </div>
    </div>
  );
}

const NAMES = {
  button: "Button",
  image: "Image",
  table: "Table",
  sticky: "Sticky note",
  section: "Section",
  line: "Divider",
};
const panelTitle = (i: BoardItem) =>
  i.kind === "control" ? elementLabel(i.control) : NAMES[i.kind];

function Colors(props: { value: ButtonColor; onChange(color: ButtonColor): void }) {
  return (
    <div className="board-panel-row" role="radiogroup" aria-label="Colour">
      <span>Colour</span>
      <div className="board-swatches">
        {BUTTON_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={props.value === c}
            aria-label={c}
            title={c}
            className={`board-swatch color-${c}`}
            onClick={() => props.onChange(c)}
          />
        ))}
      </div>
    </div>
  );
}

function LabelField(props: { label: string; onChange(patch: { label: string }): void }) {
  return (
    <label className="board-panel-row">
      <span>Label</span>
      <input value={props.label} onChange={(e) => props.onChange({ label: e.target.value })} />
    </label>
  );
}

/** A number that takes effect when it is finished (Enter, or leaving the field). */
function NumberField(props: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange(value: number): void;
}) {
  const { value, min = -Infinity, max = Infinity } = props;
  const done = (el: HTMLInputElement) => {
    const n = el.valueAsNumber;
    if (Number.isFinite(n) && n !== value) props.onChange(Math.max(min, Math.min(max, n)));
    else el.value = String(value);
  };
  return (
    <label className="board-panel-row">
      <span>{props.label}</span>
      <input
        key={value}
        type="number"
        step="any"
        className="board-number"
        defaultValue={value}
        onBlur={(e) => done(e.target)}
        onKeyDown={(e) => e.key === "Enter" && done(e.currentTarget)}
      />
    </label>
  );
}

function ControlFields({ item, onChange }: Props & { item: ControlItem }) {
  /** With the value still within its limits. */
  const set = (patch: Partial<ControlItem>) => {
    const next = { ...item, ...patch };
    onChange({ ...patch, value: controlValue(next, next.value) });
  };
  return (
    <>
      <LabelField label={item.label} onChange={onChange} />
      {item.control === "slider" && (
        <>
          <NumberField
            label="From"
            value={item.min}
            onChange={(min) => set({ min, max: Math.max(min + item.step, item.max) })}
          />
          <NumberField
            label="To"
            value={item.max}
            onChange={(max) => set({ max, min: Math.min(max - item.step, item.min) })}
          />
        </>
      )}
      {(item.control === "slider" || item.control === "counter") && (
        <NumberField
          label="Step"
          value={item.step}
          onChange={(n) => n && set({ step: Math.abs(n) })}
        />
      )}
      {item.control === "progress" && (
        <>
          <label className="board-panel-check">
            <input
              type="checkbox"
              checked={item.auto}
              onChange={(e) => onChange({ auto: e.target.checked })}
            />
            Count ticked checkboxes and switches
          </label>
          {item.auto ? (
            <p className="board-panel-hint">
              Counts the ones in the same section, or on the whole page outside a section.
            </p>
          ) : (
            <NumberField
              label="Percent"
              value={item.value}
              min={0}
              max={100}
              onChange={(value) => set({ value })}
            />
          )}
        </>
      )}
      {item.control === "rating" && (
        <NumberField
          label="Stars"
          value={item.max}
          min={1}
          max={MAX_STARS}
          onChange={(max) => set({ max: Math.round(max) })}
        />
      )}
      {item.control === "timer" && (
        <NumberField
          label="Minutes"
          value={item.value}
          min={1}
          max={MAX_MINUTES}
          onChange={(value) => set({ value })}
        />
      )}
      {item.control === "choice" && <OptionsField item={item} onChange={onChange} />}
    </>
  );
}

function OptionsField(props: { item: ControlItem; onChange(patch: Partial<ControlItem>): void }) {
  // As typed: an empty line at the end is one about to be filled in.
  const [text, setText] = useState(props.item.options.join("\n"));
  return (
    <label className="board-panel-row">
      <span>Options</span>
      <textarea
        rows={4}
        value={text}
        placeholder="One on each line"
        onChange={(e) => {
          setText(e.target.value);
          const lines = e.target.value.split("\n").map((l) => l.trim());
          props.onChange({ options: [...new Set(lines.filter(Boolean))] });
        }}
      />
    </label>
  );
}

function vaultFiles(entry: VaultEntry | null, out: string[] = []): string[] {
  for (const child of entry?.children ?? []) {
    if (child.kind === "dir") vaultFiles(child, out);
    else out.push(child.path);
  }
  return out;
}

function ButtonFields({ item, onChange }: Props & { item: ButtonItem }) {
  const id = useId();
  const tree = useAppStore((s) => s.tree);
  const files = useMemo(() => vaultFiles(tree), [tree]);
  const commands = allCommands();
  const a = item.action;
  const setAction = (action: ButtonAction) => onChange({ action });
  return (
    <>
      <label className="board-panel-row">
        <span>Label</span>
        <input
          value={item.label}
          onChange={(e) =>
            onChange({ label: e.target.value, w: Math.max(item.w, buttonWidth(e.target.value)) })
          }
          placeholder="Button"
        />
      </label>
      <label className="board-panel-row">
        <span>When clicked</span>
        <select
          value={a.type}
          onChange={(e) => {
            const t = e.target.value as ButtonAction["type"];
            setAction(
              t === "open"
                ? { type: "open", target: "" }
                : t === "url"
                  ? { type: "url", url: "" }
                  : t === "command"
                    ? { type: "command", id: commands[0]?.id ?? "" }
                    : { type: "none" },
            );
          }}
        >
          <option value="none">Do nothing</option>
          <option value="open">Open a note or file</option>
          <option value="url">Open a web link</option>
          <option value="command">Run a command</option>
        </select>
      </label>
      {a.type === "open" && (
        <label className="board-panel-row">
          <span>File</span>
          <input
            list={`${id}-files`}
            value={a.target}
            placeholder="Note name or path"
            onChange={(e) => setAction({ type: "open", target: e.target.value })}
          />
          <datalist id={`${id}-files`}>
            {files.slice(0, 2000).map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </label>
      )}
      {a.type === "url" && (
        <label className="board-panel-row">
          <span>Link</span>
          <input
            value={a.url}
            placeholder="https://…"
            onChange={(e) => setAction({ type: "url", url: e.target.value })}
          />
        </label>
      )}
      {a.type === "command" && (
        <label className="board-panel-row">
          <span>Command</span>
          <select value={a.id} onChange={(e) => setAction({ type: "command", id: e.target.value })}>
            {!commands.some((c) => c.id === a.id) && <option value={a.id}>{a.id || "—"}</option>}
            {commands.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

function ImageFields({ item, onChange }: Props & { item: ImageItem }) {
  return (
    <>
      <div className="board-panel-row">
        <span>File</span>
        <code className="board-panel-path" title={item.src}>
          {item.src || "—"}
        </code>
      </div>
      <label className="board-panel-row">
        <span>Description</span>
        <input
          value={item.alt}
          placeholder="What the picture shows"
          onChange={(e) => onChange({ alt: e.target.value })}
        />
      </label>
      <p className="board-panel-hint">Drag the corner to resize (Shift: free shape).</p>
    </>
  );
}

function TableFields({
  item,
  tableCell,
  onChange,
  onReplace,
  onSelectCell,
}: Props & { item: TableItem }) {
  const row = Math.min(tableCell?.row ?? 0, item.cells.length - 1);
  const col = Math.min(tableCell?.col ?? 0, item.widths.length - 1);
  const replace = (next: TableItem, r = row, c = col) => {
    onReplace(next);
    onSelectCell(Math.min(r, next.cells.length - 1), Math.min(c, next.widths.length - 1));
  };
  return (
    <>
      <div className="board-panel-row board-panel-icons" aria-label="Rows">
        <span>Row {row + 1}</span>
        <IconAction
          label="Insert row above"
          onClick={() => replace(insertTableRow(item, row), row + 1)}
        >
          <BetweenHorizontalStart size={14} />
        </IconAction>
        <IconAction label="Insert row below" onClick={() => replace(insertTableRow(item, row + 1))}>
          <BetweenHorizontalEnd size={14} />
        </IconAction>
        <IconAction
          label="Delete row"
          disabled={item.cells.length <= 1}
          onClick={() => replace(removeTableRow(item, row))}
        >
          <Rows3 size={14} />
        </IconAction>
      </div>
      <div className="board-panel-row board-panel-icons" aria-label="Columns">
        <span>Column {col + 1}</span>
        <IconAction
          label="Insert column left"
          onClick={() => replace(insertTableCol(item, col), row, col + 1)}
        >
          <BetweenVerticalStart size={14} />
        </IconAction>
        <IconAction
          label="Insert column right"
          onClick={() => replace(insertTableCol(item, col + 1))}
        >
          <BetweenVerticalEnd size={14} />
        </IconAction>
        <IconAction
          label="Delete column"
          disabled={item.widths.length <= 1}
          onClick={() => replace(removeTableCol(item, col))}
        >
          <Columns3 size={14} />
        </IconAction>
        <IconAction
          label="Narrower column"
          disabled={item.widths[col]! <= 1}
          onClick={() => replace(setTableColWidth(item, col, item.widths[col]! - 1))}
        >
          −
        </IconAction>
        <IconAction
          label="Wider column"
          onClick={() => replace(setTableColWidth(item, col, item.widths[col]! + 1))}
        >
          +
        </IconAction>
      </div>
      <label className="board-panel-check">
        <input
          type="checkbox"
          checked={item.lines}
          onChange={(e) => onChange({ lines: e.target.checked })}
        />
        Show lines
      </label>
      <label className="board-panel-check">
        <input
          type="checkbox"
          checked={item.header}
          onChange={(e) => onChange({ header: e.target.checked })}
        />
        First row is a header
      </label>
    </>
  );
}

function IconAction(props: {
  label: string;
  onClick(): void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="icon-btn"
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}
