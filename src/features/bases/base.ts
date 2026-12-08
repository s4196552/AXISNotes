import { isMap, isSeq, parseDocument } from "yaml";
import type { NoteRecord } from "../../ipc";
import {
  compile,
  display,
  type FileValue,
  fromProp,
  isEmpty,
  ParseError,
  type Scope,
  sortCompare,
  truthy,
  type Value,
} from "./expr";

// A `.base` file (Obsidian Bases, T-321): YAML with global `filters`, `formulas`, property
// `displayName`s and a list of `views`. Rows are the vault's notes; columns are `file.*`,
// `note.*` (a property) or `formula.*`. View types: table, cards and list are Obsidian's;
// kanban and calendar are AXIS's own (other apps show them as unsupported views).

export type Filter = string | { and?: Filter[]; or?: Filter[]; not?: Filter[] };

export type ViewType = "table" | "cards" | "list" | "kanban" | "calendar";
export const VIEW_TYPES: ViewType[] = ["table", "cards", "list", "kanban", "calendar"];

export interface SortRule {
  property: string;
  direction: "ASC" | "DESC";
}

export interface BaseView {
  type: string;
  name: string;
  filters?: Filter;
  order?: string[];
  sort?: SortRule[];
  groupBy?: SortRule;
  limit?: number;
  /** Cards: the property holding each card's image. */
  image?: string;
  /** Calendar: the property holding each item's date. */
  date?: string;
}

export interface BaseConfig {
  filters?: Filter;
  formulas: Record<string, string>;
  properties: Record<string, { displayName?: string }>;
  views: BaseView[];
}

export const NEW_BASE = `filters:
  and:
    - file.ext == "md"
views:
  - type: table
    name: Table
    order:
      - file.name
      - file.mtime
`;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function readFilter(v: unknown): Filter | undefined {
  if (typeof v === "string") return v;
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (!isObj(v)) return undefined;
  const out: { and?: Filter[]; or?: Filter[]; not?: Filter[] } = {};
  for (const k of ["and", "or", "not"] as const) {
    if (Array.isArray(v[k]))
      out[k] = (v[k] as unknown[]).map(readFilter).filter((f) => f !== undefined);
  }
  return out;
}

function readSort(v: unknown): SortRule | null {
  if (typeof v === "string") return { property: normalizeId(v), direction: "ASC" };
  if (!isObj(v) || typeof v.property !== "string") return null;
  return {
    property: normalizeId(v.property),
    direction: String(v.direction).toUpperCase() === "DESC" ? "DESC" : "ASC",
  };
}

/** `status` and `note.status` are the same column. */
export function normalizeId(id: string): string {
  const s = id.trim();
  return /^(file|note|formula)\./.test(s) ? s : `note.${s}`;
}

/** Read a `.base` file. A file that isn't valid YAML gives an error and one empty view. */
export function parseBase(text: string): { config: BaseConfig; error: string | null } {
  const empty: BaseConfig = { formulas: {}, properties: {}, views: [] };
  let raw: unknown;
  try {
    const doc = parseDocument(text);
    if (doc.errors.length) return { config: empty, error: doc.errors[0]!.message };
    raw = doc.toJS();
  } catch (e) {
    return { config: empty, error: String(e) };
  }
  if (raw === null || raw === undefined) raw = {};
  if (!isObj(raw))
    return { config: empty, error: "A base file holds settings like filters: and views:." };
  const formulas: Record<string, string> = {};
  if (isObj(raw.formulas))
    for (const [k, v] of Object.entries(raw.formulas)) if (v !== null) formulas[k] = String(v);
  const properties: BaseConfig["properties"] = {};
  if (isObj(raw.properties))
    for (const [k, v] of Object.entries(raw.properties))
      if (isObj(v) && typeof v.displayName === "string")
        properties[normalizeId(k)] = { displayName: v.displayName };
  const views: BaseView[] = [];
  if (Array.isArray(raw.views))
    for (const [i, v] of raw.views.entries()) {
      if (!isObj(v)) continue;
      const view: BaseView = {
        type: typeof v.type === "string" ? v.type : "table",
        name: typeof v.name === "string" && v.name.trim() ? v.name : `View ${i + 1}`,
      };
      const f = readFilter(v.filters);
      if (f !== undefined) view.filters = f;
      if (Array.isArray(v.order))
        view.order = v.order.filter((x) => typeof x === "string").map(normalizeId);
      if (Array.isArray(v.sort)) view.sort = v.sort.map(readSort).filter((s): s is SortRule => !!s);
      const g = readSort(v.groupBy);
      if (g) view.groupBy = g;
      if (typeof v.limit === "number" && v.limit > 0) view.limit = Math.floor(v.limit);
      if (typeof v.image === "string") view.image = normalizeId(v.image);
      if (typeof v.date === "string") view.date = normalizeId(v.date);
      views.push(view);
    }
  const config: BaseConfig = { formulas, properties, views };
  const f = readFilter(raw.filters);
  if (f !== undefined) config.filters = f;
  return { config, error: null };
}

// ---- Rows ----

export function fileOf(r: NoteRecord): FileValue {
  return {
    kind: "file",
    path: r.path,
    mtimeMs: r.mtimeMs,
    tags: r.tags,
    links: r.links,
    props: r.props,
  };
}

/** The scope one row's expressions run in, with formulas computed once each. */
export function scopeFor(file: FileValue, config: BaseConfig, now: Date, self?: FileValue): Scope {
  const done = new Map<string, Value>();
  const running = new Set<string>();
  const scope: Scope = {
    file,
    now,
    self,
    formula(name) {
      if (done.has(name)) return done.get(name)!;
      const src = config.formulas[name];
      if (src === undefined || running.has(name)) return null;
      running.add(name);
      const c = compile(src);
      const v = c instanceof ParseError ? null : c(scope);
      running.delete(name);
      done.set(name, v);
      return v;
    },
  };
  return scope;
}

export function valueOf(id: string, scope: Scope): Value {
  const c = compile(id.startsWith("note.") ? `note[${JSON.stringify(id.slice(5))}]` : id);
  return c instanceof ParseError ? null : c(scope);
}

/** Whether a row passes `filter`. Unreadable expressions are collected in `errors`. */
export function passes(filter: Filter | undefined, scope: Scope, errors?: Set<string>): boolean {
  if (filter === undefined) return true;
  if (typeof filter === "string") {
    const c = compile(filter);
    if (c instanceof ParseError) {
      errors?.add(`${filter}: ${c.message}`);
      return true;
    }
    return truthy(c(scope));
  }
  if (filter.and && !filter.and.every((f) => passes(f, scope, errors))) return false;
  if (filter.or && filter.or.length > 0 && !filter.or.some((f) => passes(f, scope, errors)))
    return false;
  if (filter.not && filter.not.some((f) => passes(f, scope, errors))) return false;
  return true;
}

export interface Row {
  path: string;
  scope: Scope;
}

export interface ViewResult {
  columns: string[];
  rows: Row[];
  groups: { key: Value; rows: Row[] }[] | null;
  /** Rows that passed the filters, before `limit`. */
  total: number;
  errors: string[];
}

/** The properties the shown notes use, most common first (for default columns). */
export function usedProperties(records: NoteRecord[], max = 6): string[] {
  const count = new Map<string, number>();
  for (const r of records)
    for (const k of Object.keys(r.props))
      if (k !== "tags" && k !== "aliases" && k !== "position")
        count.set(k, (count.get(k) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([k]) => `note.${k}`);
}

export function runView(
  config: BaseConfig,
  view: BaseView,
  records: NoteRecord[],
  now: Date,
  self?: FileValue,
): ViewResult {
  const errors = new Set<string>();
  const rows: Row[] = [];
  for (const r of records) {
    const scope = scopeFor(fileOf(r), config, now, self);
    if (passes(config.filters, scope, errors) && passes(view.filters, scope, errors))
      rows.push({ path: r.path, scope });
  }
  const sort = view.sort ?? [];
  const keyed = rows.map((row) => ({ row, keys: sort.map((s) => valueOf(s.property, row.scope)) }));
  keyed.sort((a, b) => {
    for (const [i, s] of sort.entries()) {
      const x = a.keys[i]!;
      const y = b.keys[i]!;
      // Empty values go last whichever way the column is sorted.
      const empty = Number(isEmpty(x)) - Number(isEmpty(y));
      if (empty) return empty;
      const c = sortCompare(x, y);
      if (c) return s.direction === "DESC" ? -c : c;
    }
    return a.row.path.localeCompare(b.row.path);
  });
  const total = keyed.length;
  const shown = keyed.slice(0, view.limit ?? keyed.length).map((k) => k.row);
  const columns =
    view.order && view.order.length > 0
      ? view.order
      : [
          "file.name",
          ...usedProperties(records.filter((r) => shown.some((s) => s.path === r.path))),
        ];
  let groups: ViewResult["groups"] = null;
  if (view.groupBy) {
    const by = view.groupBy;
    const map = new Map<string, { key: Value; rows: Row[] }>();
    for (const row of shown) {
      const key = valueOf(by.property, row.scope);
      const id = display(key);
      if (!map.has(id)) map.set(id, { key, rows: [] });
      map.get(id)!.rows.push(row);
    }
    groups = [...map.values()].sort((a, b) => {
      const c = sortCompare(a.key, b.key);
      return by.direction === "DESC" ? -c : c;
    });
  }
  return { columns, rows: shown, groups, total, errors: [...errors] };
}

const TITLES: Record<string, string> = {
  "file.name": "Name",
  "file.basename": "Name",
  "file.path": "Path",
  "file.folder": "Folder",
  "file.ext": "Extension",
  "file.mtime": "Modified",
  "file.tags": "Tags",
  "file.links": "Links",
};

export function columnLabel(id: string, config: BaseConfig): string {
  return config.properties[id]?.displayName ?? TITLES[id] ?? id.replace(/^(note|formula)\./, "");
}

// ---- Editing the file (keeps comments and key order) ----

/** `text` with `views[index]` changed: each key set, or removed when undefined. */
export function updateView(text: string, index: number, patch: Record<string, unknown>): string {
  const doc = parseDocument(text);
  if (!isSeq(doc.get("views"))) doc.set("views", doc.createNode([]));
  const views = doc.get("views");
  if (!isSeq(views) || !isMap(views.get(index))) return text;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) doc.deleteIn(["views", index, k]);
    else doc.setIn(["views", index, k], doc.createNode(v));
  }
  return doc.toString();
}

/** `text` with a new view at the end. */
export function addView(
  text: string,
  view: { type: string; name: string; [k: string]: unknown },
): string {
  const doc = parseDocument(text);
  if (!isSeq(doc.get("views"))) doc.set("views", doc.createNode([]));
  doc.addIn(["views"], doc.createNode(view));
  return doc.toString();
}

/** `text` without `views[index]`. */
export function removeView(text: string, index: number): string {
  const doc = parseDocument(text);
  doc.deleteIn(["views", index]);
  return doc.toString();
}

/**
 * What typing `input` into a property cell stores: a number, true/false, a list (when the
 * property was a list, split on commas) or text; empty removes the property.
 */
export function parseCell(input: string, before: unknown): unknown {
  const s = input.trim();
  if (s === "") return undefined;
  if (Array.isArray(before))
    return s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
  if (typeof before === "number" || (before === undefined && /^-?\d+(\.\d+)?$/.test(s))) {
    const n = Number(s);
    if (!Number.isNaN(n)) return n;
  }
  if (typeof before === "boolean" || before === undefined) {
    if (s === "true") return true;
    if (s === "false") return false;
  }
  return s;
}

/** A property value as the text to edit. */
export function cellText(v: unknown): string {
  if (Array.isArray(v)) return v.map((x) => display(fromProp(x))).join(", ");
  return display(fromProp(v));
}
