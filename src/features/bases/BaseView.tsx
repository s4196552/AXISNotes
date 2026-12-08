import { type DragEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Code,
  Database,
  Plus,
  X,
} from "lucide-react";
import { backend, isBackendError, type NoteRecord } from "../../ipc";
import { useAppStore } from "../../app/store";
import { splitFrontmatter, withFrontmatter } from "../../lib/markdown";
import { resolveMedia } from "../../lib/attachments";
import { openOnClick } from "../../lib/openClick";
import { DocBanner } from "../files/DocBanner";
import { STATUS_TEXT, useFileDocument } from "../files/useFileDocument";
import { editNote } from "../files/editNote";
import { display, isEmpty, Link, sortCompare, type Value } from "./expr";
import {
  addView,
  type BaseConfig,
  type BaseView as View,
  cellText,
  columnLabel,
  parseBase,
  parseCell,
  removeView,
  type Row,
  runView,
  updateView,
  VIEW_TYPES,
  type ViewResult,
  valueOf,
} from "./base";
// The shared view header (title chip, toolbar row), as the graph and tasks views use it.
import "../graph/graph.css";
import "../tabs/viewHeader.css";
import "./bases.css";

// A `.base` file shown as a database (T-321): the vault's notes filtered, sorted and grouped
// as the file says, in a table, cards, a list, a kanban board or a calendar. Changing the
// view's settings here edits the file (comments kept); editing a cell writes that note's
// property.

const stem = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");

async function setProperty(path: string, key: string, value: unknown): Promise<void> {
  try {
    await editNote(path, (text) => {
      const props = { ...splitFrontmatter(text).props };
      if (value === undefined) delete props[key];
      else props[key] = value;
      return withFrontmatter(text, props);
    });
  } catch (e) {
    useAppStore.getState().setError(isBackendError(e) ? e.message : String(e));
  }
}

function openNote(path: string, newTab: boolean) {
  void useAppStore.getState().openFile(path, undefined, { newTab });
}

function NoteLink({ path }: { path: string }) {
  return (
    <button className="base-note" title={path} {...openOnClick((t) => openNote(path, t))}>
      {stem(path)}
    </button>
  );
}

/** A value as people read it; links open their note. */
function ValueView({ value }: { value: Value }) {
  if (value === null || value === "") return null;
  if (Array.isArray(value))
    return (
      <span className="base-list">
        {value.map((v, i) => (
          <span key={i} className="base-chip">
            <ValueView value={v} />
          </span>
        ))}
      </span>
    );
  if (value instanceof Link)
    return (
      <button
        className="base-link"
        {...openOnClick((newTab) => useAppStore.getState().openLink(value.target, "", { newTab }))}
      >
        {value.display}
      </button>
    );
  if (typeof value === "boolean") return <span>{value ? "✓" : "✗"}</span>;
  return <>{display(value)}</>;
}

/** One cell; a `note.*` property can be edited (Enter saves, Escape cancels). */
function Cell({ id, row }: { id: string; row: Row }) {
  const [editing, setEditing] = useState(false);
  const value = valueOf(id, row.scope);
  if (id === "file.name" || id === "file.basename") return <NoteLink path={row.path} />;
  if (!id.startsWith("note.")) return <ValueView value={value} />;
  const key = id.slice(5);
  const raw = row.scope.file.props[key];
  if (typeof raw === "boolean")
    return (
      <input
        type="checkbox"
        aria-label={`${key} of ${stem(row.path)}`}
        checked={raw}
        onChange={(e) => void setProperty(row.path, key, e.target.checked)}
      />
    );
  if (editing)
    return (
      <input
        className="base-cell-input"
        autoFocus
        aria-label={`${key} of ${stem(row.path)}`}
        defaultValue={cellText(raw)}
        onBlur={(e) => {
          setEditing(false);
          if (e.target.value !== cellText(raw))
            void setProperty(row.path, key, parseCell(e.target.value, raw));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.currentTarget.value = cellText(raw);
            e.currentTarget.blur();
          }
        }}
      />
    );
  return (
    <div
      className="base-cell"
      role="button"
      tabIndex={0}
      title="Click to edit"
      aria-label={`Edit ${key} of ${stem(row.path)}`}
      onClick={() => setEditing(true)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === "F2") && setEditing(true)}
    >
      <ValueView value={value} />
    </div>
  );
}

function TableView({
  result,
  config,
  view,
  onSort,
}: {
  result: ViewResult;
  config: BaseConfig;
  view: View;
  onSort(id: string): void;
}) {
  const sort = view.sort?.[0];
  const body = (rows: Row[]) =>
    rows.map((row) => (
      <tr key={row.path}>
        {result.columns.map((c) => (
          <td key={c}>
            <Cell id={c} row={row} />
          </td>
        ))}
      </tr>
    ));
  return (
    <table className="base-table">
      <thead>
        <tr>
          {result.columns.map((c) => (
            <th
              key={c}
              aria-sort={
                sort?.property === c
                  ? sort.direction === "ASC"
                    ? "ascending"
                    : "descending"
                  : undefined
              }
            >
              <button onClick={() => onSort(c)} title="Sort by this column">
                {columnLabel(c, config)}
                {sort?.property === c &&
                  (sort.direction === "ASC" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      {result.groups ? (
        result.groups.map((g) => (
          <tbody key={display(g.key)}>
            <tr className="base-group">
              <th colSpan={result.columns.length}>
                {isEmpty(g.key) ? "No value" : display(g.key)}{" "}
                <span className="muted">{g.rows.length}</span>
              </th>
            </tr>
            {body(g.rows)}
          </tbody>
        ))
      ) : (
        <tbody>{body(result.rows)}</tbody>
      )}
    </table>
  );
}

function imageUrl(value: Value, from: string): string | null {
  const v = Array.isArray(value) ? (value[0] ?? null) : value;
  if (v === null) return null;
  const target = v instanceof Link ? v.target : display(v).replace(/^!?\[\[|\]\]$/g, "");
  if (/^https?:\/\//i.test(target)) return target;
  const path = resolveMedia(target, from, useAppStore.getState().tree);
  return path ? backend.fileUrl(path) : null;
}

function CardsView({
  result,
  config,
  view,
}: {
  result: ViewResult;
  config: BaseConfig;
  view: View;
}) {
  const fields = result.columns.filter((c) => c !== "file.name" && c !== view.image);
  return (
    <div className="base-cards">
      {result.rows.map((row) => {
        const src = view.image ? imageUrl(valueOf(view.image, row.scope), row.path) : null;
        return (
          <article key={row.path} className="base-card">
            {view.image && (
              <div className="base-card-image">{src ? <img src={src} alt="" /> : null}</div>
            )}
            <NoteLink path={row.path} />
            <dl>
              {fields.map((c) => (
                <div key={c}>
                  <dt>{columnLabel(c, config)}</dt>
                  <dd>
                    <Cell id={c} row={row} />
                  </dd>
                </div>
              ))}
            </dl>
          </article>
        );
      })}
    </div>
  );
}

function ListView({ result }: { result: ViewResult }) {
  const fields = result.columns.filter((c) => c !== "file.name");
  return (
    <ul className="base-items">
      {result.rows.map((row) => (
        <li key={row.path}>
          <NoteLink path={row.path} />
          {fields.map((c) => {
            const v = valueOf(c, row.scope);
            return isEmpty(v) ? null : (
              <span key={c} className="muted">
                <ValueView value={v} />
              </span>
            );
          })}
        </li>
      ))}
    </ul>
  );
}

/** Kanban (AXIS): one column per value of the group property; dropping a card sets it. */
function KanbanView({
  result,
  config,
  by,
}: {
  result: ViewResult;
  config: BaseConfig;
  by: string;
}) {
  const editable = by.startsWith("note.");
  const columns = useMemo(() => {
    const map = new Map<string, { key: Value; rows: Row[] }>();
    for (const row of result.rows) {
      const key = valueOf(by, row.scope);
      const id = display(key);
      if (!map.has(id)) map.set(id, { key, rows: [] });
      map.get(id)!.rows.push(row);
    }
    if (!map.has("")) map.set("", { key: null, rows: [] });
    return [...map.entries()].sort((a, b) => sortCompare(a[1].key, b[1].key));
  }, [result.rows, by]);
  const [over, setOver] = useState<string | null>(null);
  const fields = result.columns.filter((c) => c !== "file.name" && c !== by);

  const drop = (e: DragEvent, id: string) => {
    e.preventDefault();
    setOver(null);
    const path = e.dataTransfer.getData("text/x-axis-base-row");
    if (!path || !editable) return;
    const key = by.slice(5);
    const row = result.rows.find((r) => r.path === path);
    if (!row || display(valueOf(by, row.scope)) === id) return;
    void setProperty(path, key, id === "" ? undefined : parseCell(id, row.scope.file.props[key]));
  };

  return (
    <div className="base-kanban">
      {columns.map(([id, col]) => (
        <section
          key={id}
          className={`base-lane${over === id ? " over" : ""}`}
          aria-label={id === "" ? "No value" : id}
          onDragOver={(e) => {
            if (!editable) return;
            e.preventDefault();
            setOver(id);
          }}
          onDragLeave={() => setOver((o) => (o === id ? null : o))}
          onDrop={(e) => drop(e, id)}
        >
          <h3>
            {id === "" ? "No value" : id} <span className="muted">{col.rows.length}</span>
          </h3>
          {col.rows.map((row) => (
            <article
              key={row.path}
              className="base-card"
              draggable={editable}
              onDragStart={(e) => {
                e.dataTransfer.setData("text/x-axis-base-row", row.path);
                e.dataTransfer.effectAllowed = "move";
              }}
            >
              <NoteLink path={row.path} />
              {fields.map((c) => {
                const v = valueOf(c, row.scope);
                return isEmpty(v) ? null : (
                  <div key={c} className="base-card-field">
                    <span className="muted">{columnLabel(c, config)}</span> <ValueView value={v} />
                  </div>
                );
              })}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Calendar (AXIS): each row on the day its date property names. */
function CalendarGrid({ result, by, now }: { result: ViewResult; by: string; now: Date }) {
  const [month, setMonth] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const byDay = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const row of result.rows) {
      const v = valueOf(by, row.scope);
      const d = v instanceof Date ? v : null;
      if (!d) continue;
      const k = dayKey(d);
      map.set(k, [...(map.get(k) ?? []), row]);
    }
    return map;
  }, [result.rows, by]);
  const first = new Date(month);
  first.setDate(1 - ((month.getDay() + 6) % 7));
  const days = Array.from(
    { length: 42 },
    (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + i),
  );
  const title = month.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const undated = result.rows.length - [...byDay.values()].reduce((n, r) => n + r.length, 0);
  return (
    <div className="base-calendar">
      <div className="base-calendar-nav">
        <button
          className="icon-button"
          aria-label="Previous month"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
        >
          <ChevronLeft size={16} />
        </button>
        <h3>{title}</h3>
        <button
          className="icon-button"
          aria-label="Next month"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
        >
          <ChevronRight size={16} />
        </button>
        {undated > 0 && <span className="muted">{undated} without a date</span>}
      </div>
      <div className="base-calendar-grid">
        {WEEKDAYS.map((d) => (
          <div key={d} className="base-calendar-head">
            {d}
          </div>
        ))}
        {days.map((d) => {
          const k = dayKey(d);
          const rows = byDay.get(k) ?? [];
          return (
            <div
              key={k}
              className={`base-day${d.getMonth() !== month.getMonth() ? " other" : ""}${k === dayKey(now) ? " today" : ""}`}
              aria-label={k}
            >
              <span className="base-day-number">{d.getDate()}</span>
              {rows.map((r) => (
                <NoteLink key={r.path} path={r.path} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The property a calendar uses: the view's `date`, else the first column holding dates. */
function dateColumn(view: View, result: ViewResult): string {
  if (view.date) return view.date;
  return (
    result.columns.find((c) => result.rows.some((r) => valueOf(c, r.scope) instanceof Date)) ??
    "file.mtime"
  );
}

export function BaseView({ path }: { path: string }) {
  const structureVersion = useAppStore((s) => s.structureVersion);
  const [text, setText] = useState("");
  const textRef = useRef(text);
  const file = useFileDocument(path, () => textRef.current);
  const { markDirty } = file;
  const [seen, setSeen] = useState(-1);
  if (file.loadVersion !== seen && file.text !== null) {
    setSeen(file.loadVersion);
    setText(file.text);
  }
  useEffect(() => {
    textRef.current = text;
  }, [text]);

  const [records, setRecords] = useState<NoteRecord[] | null>(null);
  const [viewIndex, setViewIndex] = useState(0);
  const [yaml, setYaml] = useState<string | null>(null);
  const [now] = useState(() => new Date());

  useEffect(() => {
    let cancelled = false;
    backend.noteRecords().then(
      (r) => !cancelled && setRecords(r),
      (e: unknown) =>
        !cancelled && useAppStore.getState().setError(isBackendError(e) ? e.message : String(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [structureVersion]);

  const { config, error } = useMemo(() => parseBase(text), [text]);
  const views: View[] = config.views.length > 0 ? config.views : [{ type: "table", name: "Table" }];
  const index = Math.min(viewIndex, views.length - 1);
  const view = views[index]!;
  const result = useMemo(
    () => (records ? runView(config, view, records, now) : null),
    [config, view, records, now],
  );

  /** Change the file's text (saved after the usual autosave delay). */
  const change = (next: string) => {
    textRef.current = next;
    setText(next);
    markDirty(() => next);
  };
  const ensureView = (t: string) =>
    config.views.length > 0 ? t : addView(t, { type: "table", name: "Table" });
  const patchView = (patch: Record<string, unknown>) =>
    change(updateView(ensureView(text), index, patch));

  const sortBy = (id: string) => {
    const cur = view.sort?.[0];
    const next =
      cur?.property !== id
        ? [{ property: id, direction: "ASC" }]
        : cur.direction === "ASC"
          ? [{ property: id, direction: "DESC" }]
          : undefined;
    patchView({ sort: next });
  };

  const type = (VIEW_TYPES as string[]).includes(view.type) ? view.type : "table";
  const groupProp =
    view.groupBy?.property ?? result?.columns.find((c) => c.startsWith("note.")) ?? "note.status";

  return (
    <div className="base-view">
      <header className="graph-toolbar view-header">
        <span className="view-header-title">
          <span className="view-header-icon" aria-hidden="true">
            <Database size={15} />
          </span>
          <h1>{stem(path)}</h1>
        </span>
        <div className="base-tabs" role="tablist" aria-label="Views">
          {views.map((v, i) => (
            <span key={i} className="base-tab">
              <button role="tab" aria-selected={i === index} onClick={() => setViewIndex(i)}>
                {v.name}
              </button>
              {i === index && config.views.length > 1 && (
                <button
                  className="icon-button"
                  aria-label={`Remove view ${v.name}`}
                  onClick={() => {
                    change(removeView(text, i));
                    setViewIndex(Math.max(0, i - 1));
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </span>
          ))}
          <button
            className="icon-button"
            aria-label="Add a view"
            onClick={() => {
              change(
                addView(ensureView(text), { type: "table", name: `View ${views.length + 1}` }),
              );
              setViewIndex(config.views.length > 0 ? views.length : 1);
            }}
          >
            <Plus size={14} />
          </button>
        </div>
        <select
          aria-label="View type"
          value={type}
          onChange={(e) => patchView({ type: e.target.value })}
        >
          {VIEW_TYPES.map((t) => (
            <option key={t} value={t}>
              {t[0]!.toUpperCase() + t.slice(1)}
            </option>
          ))}
        </select>
        <span className="graph-count muted" aria-live="polite">
          {result ? `${result.total} ${result.total === 1 ? "result" : "results"}` : "Loading…"}
        </span>
        <div className="view-header-actions">
          <span className="muted base-status">{STATUS_TEXT[file.status]}</span>
          <button
            className="icon-button"
            aria-pressed={yaml !== null}
            aria-label="Edit the base's settings"
            title="Edit the base's settings (YAML)"
            onClick={() => setYaml((y) => (y === null ? text : null))}
          >
            <Code size={15} />
          </button>
        </div>
      </header>
      <DocBanner doc={file} noun="base" />
      {yaml !== null && (
        <div className="base-yaml">
          <textarea
            aria-label="Base settings"
            spellCheck={false}
            value={yaml}
            onChange={(e) => setYaml(e.target.value)}
          />
          <div className="prompt-actions">
            <button onClick={() => setYaml(null)}>Cancel</button>
            <button
              className="primary"
              onClick={() => {
                change(yaml);
                setYaml(null);
              }}
            >
              Apply
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="editor-banner" role="alert">
          This base's settings can't be read: {error}
        </p>
      )}
      {result && result.errors.length > 0 && (
        <p className="editor-banner" role="alert">
          Some filters can't be read and were skipped: {result.errors.join("; ")}
        </p>
      )}
      {!(VIEW_TYPES as string[]).includes(view.type) && (
        <p className="muted base-note-line">
          “{view.type}” views aren't available here; showing a table.
        </p>
      )}
      <div className="base-body">
        {result &&
          (result.rows.length === 0 ? (
            <p className="muted base-empty">No notes match this view's filters.</p>
          ) : type === "cards" ? (
            <CardsView result={result} config={config} view={view} />
          ) : type === "list" ? (
            <ListView result={result} />
          ) : type === "kanban" ? (
            <KanbanView result={result} config={config} by={groupProp} />
          ) : type === "calendar" ? (
            <CalendarGrid result={result} by={dateColumn(view, result)} now={now} />
          ) : (
            <TableView result={result} config={config} view={view} onSort={sortBy} />
          ))}
      </div>
    </div>
  );
}
