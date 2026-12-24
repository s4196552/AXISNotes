import {
  memo,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useMemo,
} from "react";
import { Plus } from "lucide-react";
import { backend } from "../../ipc";
import { isWebUrl } from "../../lib/attachments";
import {
  type Board,
  type BoardItem,
  type ButtonItem,
  CELL,
  type CellIndex,
  type ImageItem,
  inRect,
  isInside,
  type Pos,
  type Rect,
  shownCells,
  type TableItem,
  tableColLeft,
} from "../../lib/board";
import { type ControlItem, progressOf, taskProgress } from "../../lib/boardControls";
import { AnswerText } from "../ai/AnswerText";
import { allCommands } from "../commands/registry";
import CellEditor from "./CellEditor";
import { ControlView } from "./ControlView";
import type { ElementId } from "./elements";
import { box, isPlain } from "./drawing";
import { RichCell } from "./RichCell";
import { BLOCK_WIDTH, isBlock } from "./richText";

// What a freeform draws (T-354). Each layer, cell, item and table row is memoized and gets
// only what it shows, so scrolling, selecting, dragging and typing redraw the few things
// that changed instead of the whole board. Only what is on screen (and a little around it)
// is in the page at all, including the rows and columns of a big table.

/** Text being typed into a board cell, a table cell or a sticky note. */
export interface Edit {
  cell?: Pos;
  /** The sticky note's id. */
  sticky?: string;
  table?: { id: string; row: number; col: number };
  value: string;
  /** Started by typing over the cell: arrow keys commit and move, like a spreadsheet. */
  quick: boolean;
  from: "cell" | "bar";
  /** Counts the changes made outside the cell's own editor (the bar, the toolbar). */
  rev?: number;
  /** Start with the command menu open. */
  menu?: boolean;
}

export type Corner = "nw" | "ne" | "sw" | "se";
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

/** What the items call back; the object stays the same for the life of the board. */
export interface ItemEvents {
  down(e: ReactPointerEvent, id: string): void;
  menu(e: ReactMouseEvent, id: string): void;
  settings(id: string): void;
  /** Type in a sticky note. */
  write(id: string): void;
  control(id: string, patch: Partial<ControlItem>): void;
  resize(e: ReactPointerEvent, id: string, corner: Corner): void;
  resizeColumn(e: ReactPointerEvent, id: string, col: number): void;
  addRow(id: string): void;
  addColumn(id: string): void;
  editText(value: string, settled: boolean): void;
  editKey(e: KeyboardEvent, text: string): boolean;
  editLeave(text: string, forGood: boolean): void;
  editCommand(id: string, text: string): void;
  editFiles(files: File[]): void;
  insertItem(kind: "table" | "image" | ElementId): void;
  insertImages(files: File[]): void;
}

const shift = (dx: number, dy: number) => (dx || dy ? `translate(${dx}px, ${dy}px)` : undefined);

/** A cell's Markdown. Most cells are a few plain words, which need no parsing. */
const CellText = memo(function CellText(props: {
  text: string;
  from: string;
  /** In a table, whose rows are one line high: diagrams and the like stay as text. */
  inTable?: boolean;
}) {
  const { text, from } = props;
  if (!props.inTable && isBlock(text)) return <RichCell text={text} from={from} />;
  if (!isPlain(text)) return <AnswerText text={text} from={from} />;
  return (
    <div className="answer-text">
      <p>{text}</p>
    </div>
  );
});

/** How wide a diagram, card or embed is: the room there is, but neither tiny nor huge. */
const blockSpan = (span: number) => Math.max(6, Math.min(span, BLOCK_WIDTH));

const CellView = memo(function CellView(props: {
  c: number;
  r: number;
  text: string;
  span: number;
  from: string;
  focused: boolean;
}) {
  const { c, r } = props;
  const block = isBlock(props.text);
  return (
    <div
      className={`board-cell${block ? " block" : props.text.includes("\n") ? " lines" : ""}${props.focused ? " focused" : ""}`}
      data-cell={`${c},${r}`}
      style={{
        left: c * CELL,
        top: r * CELL,
        ...(block ? { width: blockSpan(props.span) * CELL } : { maxWidth: props.span * CELL }),
      }}
    >
      <CellText text={props.text} from={props.from} />
    </div>
  );
});

/** The text on screen. `skip` leaves out a cell being edited, `lifted` the ones being
 *  dragged (which `only` then draws in the layer that follows the pointer). */
export const CellsLayer = memo(function CellsLayer(props: {
  index: CellIndex;
  items: BoardItem[];
  visible: Rect;
  path: string;
  /** "c,r" of the one selected cell. */
  focus: string | null;
  skip: string | null;
  lifted?: Rect | null;
  only?: Rect | null;
  /** Only diagrams, cards and embeds: the rest is painted (FarText). */
  blocksOnly?: boolean;
}) {
  const { index, items, visible, lifted, only } = props;
  const cells = useMemo(() => shownCells(index, items, visible), [index, items, visible]);
  return (
    <>
      {cells.map((cell) => {
        const k = `${cell.c},${cell.r}`;
        if (k === props.skip) return null;
        if (props.blocksOnly && !isBlock(cell.text)) return null;
        if (lifted && inRect(cell, lifted)) return null;
        if (only && !inRect(cell, only)) return null;
        return <CellView key={k} {...cell} from={props.path} focused={k === props.focus} />;
      })}
    </>
  );
});

export type ItemSelection = { id: string; row?: number; col?: number };

/** An item in motion: moved by pixels, or shown with a size it doesn't have yet. */
export interface Moving {
  id?: string;
  /** Items wholly inside this area move together. */
  rect?: Rect;
  dx: number;
  dy: number;
  /** The item as it would be when let go (resizing). */
  as?: BoardItem;
}

/** What a progress bar shows: how full it is, and in words. */
function progress(board: Board, item: BoardItem): { progress?: number; progressLabel?: string } {
  if (item.kind !== "control" || item.control !== "progress") return {};
  const percent = progressOf(board, item);
  if (!item.auto) return { progress: percent, progressLabel: `${percent}%` };
  const { done, total } = taskProgress(board, item);
  return { progress: percent, progressLabel: `${done}/${total}` };
}

export const ItemsLayer = memo(function ItemsLayer(props: {
  board: Board;
  visible: Rect;
  path: string;
  readOnly: boolean;
  selected: ItemSelection | null;
  /** The selected area, when it is more than one cell: items inside it are picked too. */
  area: Rect | null;
  moving: Moving | null;
  edit: Edit | null;
  /** Zoomed so far out that a table's text is painted (FarText), not drawn here. */
  far: boolean;
  on: ItemEvents;
}) {
  const { visible: v, selected, area, moving, edit } = props;
  return (
    <>
      {props.board.items.map((stored) => {
        const moves =
          moving !== null &&
          (moving.id === stored.id || (!!moving.rect && isInside(stored, moving.rect)));
        const item = moves && moving.as ? moving.as : stored;
        const sel = selected?.id === item.id ? selected : null;
        const onScreen =
          item.c <= v.c1 && item.c + item.w > v.c0 && item.r <= v.r1 && item.r + item.h > v.r0;
        if (!onScreen && !moves && !sel) return null;
        return (
          <ItemView
            key={item.id}
            item={item}
            path={props.path}
            readOnly={props.readOnly}
            selected={sel !== null}
            picked={!!area && isInside(stored, area)}
            row={sel?.row}
            col={sel?.col}
            moves={moves}
            dx={moves ? moving.dx : 0}
            dy={moves ? moving.dy : 0}
            edit={(edit?.table?.id ?? edit?.sticky) === item.id ? edit : null}
            on={props.on}
            far={props.far && item.kind === "table"}
            {...progress(props.board, item)}
            {...(item.kind === "table" && !props.far ? tableWindow(item, v) : WHOLE)}
          />
        );
      })}
    </>
  );
});

const WHOLE = { r0: 0, r1: 0, c0: 0, c1: 0 };
/** Tables up to this many cells are always drawn whole. */
const SMALL_TABLE = 200;

/** The rows and columns of a big table that are on screen (from, and up to but without). */
function tableWindow(t: TableItem, v: Rect) {
  const rows = t.cells.length;
  const cols = t.widths.length;
  if (rows * cols <= SMALL_TABLE) return { r0: 0, r1: rows, c0: 0, c1: cols };
  const r0 = Math.max(0, Math.min(rows - 1, v.r0 - t.r));
  const r1 = Math.max(r0 + 1, Math.min(rows, v.r1 - t.r + 1));
  let c0 = 0;
  let x = t.c;
  while (c0 < cols - 1 && x + t.widths[c0]! <= v.c0) x += t.widths[c0++]!;
  let c1 = c0;
  while (c1 < cols && x <= v.c1) x += t.widths[c1++]!;
  return { r0, r1, c0, c1: Math.max(c0 + 1, c1) };
}

const ItemView = memo(function ItemView(props: {
  item: BoardItem;
  path: string;
  readOnly: boolean;
  selected: boolean;
  picked: boolean;
  row?: number;
  col?: number;
  moves: boolean;
  dx: number;
  dy: number;
  edit: Edit | null;
  far: boolean;
  progress?: number;
  progressLabel?: string;
  r0: number;
  r1: number;
  c0: number;
  c1: number;
  on: ItemEvents;
}) {
  const { item, on, selected, edit } = props;
  const whole = selected && item.kind === "table" && props.row === undefined;
  const cls = `board-item board-${item.kind}${selected ? " selected" : ""}${whole ? " whole" : ""}${props.picked ? " picked" : ""}${props.moves ? " dragging" : ""}`;
  const at = box(item.c, item.r, item.w, item.h);
  // While it is typed in, a sticky note grows with its text.
  const size = item.kind === "sticky" && edit ? { height: "auto", minHeight: at.height } : null;
  return (
    <div
      className={cls}
      style={{ ...at, ...size, transform: shift(props.dx, props.dy) }}
      data-item={item.id}
      onPointerDown={(e) => on.down(e, item.id)}
      onContextMenu={(e) => on.menu(e, item.id)}
      onDoubleClick={(e) => {
        if (item.kind === "table") return;
        e.stopPropagation();
        if ((e.target as Element).closest(".board-live, .board-edit")) return;
        if (item.kind === "sticky") on.write(item.id);
        else on.settings(item.id);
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
      {item.kind === "sticky" && (
        <div className={`board-sticky-face color-${item.color}`}>
          {edit ? (
            <CellEditor
              className="board-edit in-sticky"
              label="Edit sticky note"
              path={props.path}
              cellId={item.id}
              value={edit.value}
              rev={edit.rev ?? 0}
              autoFocus={edit.from === "cell"}
              menu={edit.menu}
              wraps
              onChange={on.editText}
              onKey={on.editKey}
              onLeave={(text, forGood) => edit.from === "cell" && on.editLeave(text, forGood)}
              onCommand={on.editCommand}
              onPasteFiles={on.editFiles}
            />
          ) : (
            item.text && <CellText text={item.text} from={props.path} />
          )}
        </div>
      )}
      {item.kind === "section" && (
        <div className={`board-section-face color-${item.color}`}>
          <div className="board-section-title" title="Drag to move the section and what is in it">
            {item.label || "Section"}
          </div>
        </div>
      )}
      {item.kind === "line" && (
        <div
          className={`board-line-face color-${item.color}${item.dashed ? " dashed" : ""}${item.h > item.w ? " down" : ""}`}
        />
      )}
      {item.kind === "control" && (
        <ControlView
          item={item}
          path={props.path}
          readOnly={props.readOnly}
          progress={props.progress}
          progressLabel={props.progressLabel}
          onChange={(patch) => on.control(item.id, patch)}
        />
      )}
      {props.far && <div className="board-far-table" />}
      {item.kind === "table" && !props.far && (
        <TableView
          table={item}
          path={props.path}
          readOnly={props.readOnly}
          selected={selected}
          row={props.row}
          col={props.col}
          edit={props.edit}
          r0={props.r0}
          r1={props.r1}
          c0={props.c0}
          c1={props.c1}
          on={on}
        />
      )}
      {selected &&
        item.kind !== "table" &&
        !props.readOnly &&
        CORNERS.map((corner) => (
          <div
            key={corner}
            className={`board-resize ${corner}`}
            aria-label="Resize"
            onPointerDown={(e) => on.resize(e, item.id, corner)}
          />
        ))}
    </div>
  );
});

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

const BoardImage = memo(function BoardImage({ item }: { item: ImageItem }) {
  const url = !item.src ? null : isWebUrl(item.src) ? item.src : backend.fileUrl(item.src);
  if (!url)
    return (
      <div className="board-image-missing">
        {item.src ? "Images show in the desktop app" : "No image"}
      </div>
    );
  return <img src={url} alt={item.alt || item.src} draggable={false} decoding="async" />;
});

function TableView(props: {
  table: TableItem;
  path: string;
  readOnly: boolean;
  selected: boolean;
  row?: number;
  col?: number;
  edit: Edit | null;
  r0: number;
  r1: number;
  c0: number;
  c1: number;
  on: ItemEvents;
}) {
  const { table: t, r0, r1, c0, c1, edit, on } = props;
  const cols = t.widths.length;
  const gap = (rows: number) =>
    rows > 0 && (
      <tr className="board-table-gap" aria-hidden>
        <td colSpan={cols} style={{ height: rows * CELL }} />
      </tr>
    );
  return (
    <>
      <div
        className="board-table-grip"
        title="Drag to move the table (from any cell too); right-click for options"
      />
      <table
        className={`${t.lines ? "lines" : ""}${t.header ? " header" : ""}`}
        aria-rowcount={t.cells.length}
      >
        <colgroup>
          {t.widths.map((w, i) => (
            <col key={i} style={{ width: w * CELL }} />
          ))}
        </colgroup>
        <tbody>
          {gap(r0)}
          {t.cells.slice(r0, r1).map((cells, i) => {
            const r = r0 + i;
            return (
              <TableRow
                key={r}
                r={r}
                cells={cells}
                c0={c0}
                c1={c1}
                path={props.path}
                active={props.row === r ? props.col : undefined}
                edit={edit?.table?.row === r ? edit : null}
                on={on}
              />
            );
          })}
          {gap(t.cells.length - r1)}
        </tbody>
      </table>
      {props.selected && !props.readOnly && (
        <>
          {t.widths.slice(c0, c1).map((w, i) => {
            const col = c0 + i;
            return (
              <div
                key={col}
                className="board-col-edge"
                title="Drag to change the column's width"
                style={{ left: (tableColLeft(t, col) + w) * CELL - 4 }}
                onPointerDown={(e) => on.resizeColumn(e, t.id, col)}
              />
            );
          })}
          <AddEdge side="bottom" label="Add a row" onClick={() => on.addRow(t.id)} />
          <AddEdge side="right" label="Add a column" onClick={() => on.addColumn(t.id)} />
        </>
      )}
    </>
  );
}

function AddEdge(props: { side: "bottom" | "right"; label: string; onClick(): void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`board-table-add ${props.side}`}
      title={props.label}
      aria-label={props.label}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={props.onClick}
    >
      <Plus size={12} />
    </button>
  );
}

const TableRow = memo(function TableRow(props: {
  r: number;
  cells: string[];
  c0: number;
  c1: number;
  path: string;
  /** The column the keyboard is on, in this row. */
  active?: number;
  edit: Edit | null;
  on: ItemEvents;
}) {
  const { r, c0, c1, edit, on } = props;
  return (
    <tr className={r === 0 ? "first" : undefined}>
      {c0 > 0 && <td colSpan={c0} aria-hidden />}
      {props.cells.slice(c0, c1).map((text, i) => {
        const c = c0 + i;
        return (
          <td
            key={c}
            className={props.active === c ? "active" : undefined}
            data-table-cell={`${r},${c}`}
          >
            {edit?.table?.col === c ? (
              <CellEditor
                className="board-edit in-table"
                label={`Edit table cell ${r + 1}, ${c + 1}`}
                path={props.path}
                cellId={`${edit.table.id}/${r},${c}`}
                value={edit.value}
                rev={edit.rev ?? 0}
                autoFocus={edit.from === "cell"}
                menu={edit.menu}
                inTable
                onChange={on.editText}
                onKey={on.editKey}
                onLeave={(text, forGood) => edit.from === "cell" && on.editLeave(text, forGood)}
                onCommand={on.editCommand}
                onPasteFiles={on.editFiles}
              />
            ) : (
              text && <CellText text={text} from={props.path} inTable />
            )}
          </td>
        );
      })}
      {c1 < props.cells.length && <td colSpan={props.cells.length - c1} aria-hidden />}
    </tr>
  );
});
