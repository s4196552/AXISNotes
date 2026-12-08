// The expression language of Obsidian Bases (`.base` files), enough for filters, formulas
// and sorting (T-321):
//   literals     12  1.5  "text"  'text'  true  false  null  [1, "a"]
//   names        status  note.status  note["my prop"]  file.name  formula.total  this
//   operators    ! - * / % + - < <= > >= == != && ||   (and ( ) for grouping)
//   calls        if(c, a, b)  now()  today()  date("2026-12-08")  number(x)  string(x)
//                list(x)  link(x)  min(…)  max(…)  duration("1d")
//   methods      x.contains("a")  x.startsWith  endsWith  lower()  upper()  trim()
//                isEmpty()  length  join(", ")  containsAll  containsAny  toFixed(2)
//                round()  abs()  format("YYYY-MM-DD")  year month day  replace  split
//                file.hasTag("a", "b")  file.inFolder("x")  file.hasLink("x")
//                file.hasProperty("x")
// Values: string, number, boolean, null, Date, list (array) and Link.
// Errors never throw out of `evaluate`: a bad expression is a ParseError from `parse`, and
// a value that doesn't fit an operation gives null.

export class Link {
  constructor(
    readonly target: string,
    readonly display = target,
  ) {}
  toString() {
    return this.display;
  }
}

export type Value = string | number | boolean | null | Date | Link | Value[] | FileValue;

/** What `file.*` reads. */
export interface FileValue {
  readonly kind: "file";
  path: string;
  mtimeMs: number;
  tags: string[];
  links: string[];
  props: Record<string, unknown>;
}

export interface Scope {
  file: FileValue;
  /** `formula.x`, computed on demand (cycles give null). */
  formula(name: string): Value;
  /** `this`: the file the base is shown in. */
  self?: FileValue;
  now: Date;
}

export class ParseError extends Error {}

type Node =
  | { t: "lit"; v: Value }
  | { t: "list"; items: Node[] }
  | { t: "name"; name: string }
  | { t: "get"; obj: Node; key: string }
  | { t: "index"; obj: Node; key: Node }
  | { t: "call"; fn: Node; args: Node[] }
  | { t: "un"; op: string; a: Node }
  | { t: "bin"; op: string; a: Node; b: Node };

// ---- Tokens ----

type Tok =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "id"; v: string }
  | { k: "op"; v: string };

const OPS = [
  "&&",
  "||",
  "==",
  "!=",
  "<=",
  ">=",
  "!",
  "<",
  ">",
  "+",
  "-",
  "*",
  "/",
  "%",
  "(",
  ")",
  "[",
  "]",
  ",",
  ".",
];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      let s = "";
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === "\\" && i + 1 < src.length) {
          const n = src[++i]!;
          s += n === "n" ? "\n" : n === "t" ? "\t" : n;
        } else s += src[i];
        i++;
      }
      if (i >= src.length) throw new ParseError("A text value is missing its closing quote.");
      i++;
      out.push({ k: "str", v: s });
      continue;
    }
    const num = /^\d+(?:\.\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ k: "num", v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    // Names with spaces or dashes are written note["my-prop"], as in Obsidian.
    const id = /^[\p{L}_$][\p{L}\p{N}_$]*/u.exec(src.slice(i));
    if (id) {
      out.push({ k: "id", v: id[0] });
      i += id[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new ParseError(`Unexpected "${c}".`);
    out.push({ k: "op", v: op });
    i += op.length;
  }
  return out;
}

// ---- Parser (precedence climbing) ----

const BINARY: Record<string, number> = {
  "||": 1,
  "&&": 2,
  "==": 3,
  "!=": 3,
  "<": 4,
  "<=": 4,
  ">": 4,
  ">=": 4,
  "+": 5,
  "-": 5,
  "*": 6,
  "/": 6,
  "%": 6,
};

export function parse(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.k === "op" && peek()!.v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new ParseError(`Expected "${v}".`);
    p++;
  };

  function primary(): Node {
    const t = toks[p++];
    if (!t) throw new ParseError("The expression ends too soon.");
    if (t.k === "num" || t.k === "str") return { t: "lit", v: t.v };
    if (t.k === "id") {
      if (t.v === "true" || t.v === "false") return { t: "lit", v: t.v === "true" };
      if (t.v === "null") return { t: "lit", v: null };
      return { t: "name", name: t.v };
    }
    if (t.v === "(") {
      const e = expr(0);
      expect(")");
      return e;
    }
    if (t.v === "[") {
      const items: Node[] = [];
      while (!isOp("]")) {
        items.push(expr(0));
        if (!isOp("]")) expect(",");
      }
      p++;
      return { t: "list", items };
    }
    if (t.v === "!" || t.v === "-") return { t: "un", op: t.v, a: postfix(primary()) };
    throw new ParseError(`Unexpected "${t.v}".`);
  }

  function postfix(node: Node): Node {
    for (;;) {
      if (isOp(".")) {
        p++;
        const t = toks[p++];
        if (t?.k !== "id") throw new ParseError('Expected a name after ".".');
        node = { t: "get", obj: node, key: t.v };
      } else if (isOp("[")) {
        p++;
        const key = expr(0);
        expect("]");
        node = { t: "index", obj: node, key };
      } else if (isOp("(")) {
        p++;
        const args: Node[] = [];
        while (!isOp(")")) {
          args.push(expr(0));
          if (!isOp(")")) expect(",");
        }
        p++;
        node = { t: "call", fn: node, args };
      } else return node;
    }
  }

  function expr(min: number): Node {
    let left = postfix(primary());
    for (;;) {
      const t = peek();
      const prec = t?.k === "op" ? BINARY[t.v] : undefined;
      if (prec === undefined || prec < min) return left;
      p++;
      left = { t: "bin", op: String(t!.v), a: left, b: expr(prec + 1) };
    }
  }

  const tree = expr(0);
  if (p < toks.length) throw new ParseError(`Unexpected "${String(toks[p]!.v)}".`);
  return tree;
}

// ---- Values ----

const DAY = 86_400_000;

export function isEmpty(v: Value): boolean {
  return v === null || v === "" || (Array.isArray(v) && v.length === 0);
}

export function truthy(v: Value): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (v instanceof Date) return !Number.isNaN(v.getTime());
  return Boolean(v) && v !== "false";
}

/** Text as people read it (lists joined with ", "). */
export function display(v: Value): string {
  if (v === null) return "";
  if (Array.isArray(v)) return v.map(display).join(", ");
  if (v instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, "0");
    const day = `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    return v.getHours() || v.getMinutes()
      ? `${day} ${pad(v.getHours())}:${pad(v.getMinutes())}`
      : day;
  }
  if (typeof v === "object" && "kind" in v) return v.path;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(4)));
  return String(v);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/;

/** A property value as an expression value: dates become Dates, `[[x]]` Links. */
export function fromProp(v: unknown): Value {
  if (v === undefined || v === null) return null;
  if (Array.isArray(v)) return v.map(fromProp);
  if (v instanceof Date) return v;
  if (typeof v === "string") {
    if (DATE_RE.test(v)) return toDate(v);
    const link = /^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]$/.exec(v.trim());
    if (link) return new Link(link[1]!.trim(), (link[2] ?? link[1]!).trim());
    return v;
  }
  if (typeof v === "number" || typeof v === "boolean") return v;
  return String(JSON.stringify(v));
}

function toDate(v: Value): Date | null {
  if (v instanceof Date) return v;
  if (typeof v === "number") return new Date(v);
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(v.trim());
  if (!m) return null;
  return new Date(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
}

/** "1d", "2 weeks", "-3h" as milliseconds; months and years as calendar steps. */
function durationOf(s: string): { ms: number; months: number } | null {
  const m = /^\s*([+-]?\d+(?:\.\d+)?)\s*([a-z]+)\s*$/i.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  const u = m[2]!.toLowerCase();
  if (/^(y|yr|yrs|years?)$/.test(u)) return { ms: 0, months: 12 * n };
  if (/^(m|mo|months?)$/.test(u) && u !== "m") return { ms: 0, months: n };
  if (u === "m" || /^(min|mins|minutes?)$/.test(u)) return { ms: n * 60_000, months: 0 };
  if (/^(w|wk|wks|weeks?)$/.test(u)) return { ms: n * 7 * DAY, months: 0 };
  if (/^(d|days?)$/.test(u)) return { ms: n * DAY, months: 0 };
  if (/^(h|hr|hrs|hours?)$/.test(u)) return { ms: n * 3_600_000, months: 0 };
  if (/^(s|secs?|seconds?)$/.test(u)) return { ms: n * 1000, months: 0 };
  return null;
}

function shiftDate(d: Date, dur: { ms: number; months: number }, sign: number): Date {
  const out = new Date(d.getTime() + sign * dur.ms);
  if (dur.months) out.setMonth(out.getMonth() + sign * dur.months);
  return out;
}

function compare(a: Value, b: Value): number | null {
  if (a === null || b === null) return null;
  const da = a instanceof Date ? a : null;
  const db = b instanceof Date ? b : null;
  if (da || db) {
    const x = da ?? toDate(a);
    const y = db ?? toDate(b);
    return x && y ? x.getTime() - y.getTime() : null;
  }
  if (typeof a === "number" && typeof b === "number") return a - b;
  const na = typeof a === "number" ? a : Number(a);
  const nb = typeof b === "number" ? b : Number(b);
  if ((typeof a === "number" || typeof b === "number") && !Number.isNaN(na) && !Number.isNaN(nb))
    return na - nb;
  return display(a).localeCompare(display(b), undefined, { numeric: true, sensitivity: "base" });
}

export function equals(a: Value, b: Value): boolean {
  if (a === null || b === null) return isEmpty(a) && isEmpty(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = Array.isArray(a) ? a : [a];
    const y = Array.isArray(b) ? b : [b];
    return x.length === y.length && x.every((v, i) => equals(v, y[i]!));
  }
  if (a instanceof Link || b instanceof Link) {
    const t = (v: Value) => (v instanceof Link ? v.target : display(v)).toLowerCase();
    return t(a) === t(b);
  }
  if (typeof a === "boolean" || typeof b === "boolean") return truthy(a) === truthy(b);
  return compare(a, b) === 0;
}

/** Sort order for any two values; empty values go last. */
export function sortCompare(a: Value, b: Value): number {
  const ea = isEmpty(a);
  const eb = isEmpty(b);
  if (ea || eb) return Number(ea) - Number(eb);
  return compare(a, b) ?? 0;
}

// ---- Evaluation ----

const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const stem = (path: string) => baseName(path).replace(/\.[^.]+$/, "");

function fileProp(f: FileValue, key: string): Value | undefined {
  switch (key) {
    case "name":
      return baseName(f.path);
    case "basename":
      return stem(f.path);
    case "path":
      return f.path;
    case "folder":
      return folderOf(f.path);
    case "ext":
      return baseName(f.path).includes(".") ? baseName(f.path).replace(/^.*\./, "") : "";
    case "mtime":
      return new Date(f.mtimeMs);
    case "tags":
      return f.tags.map((t) => `#${t}`);
    case "links":
      return f.links.map((l) => new Link(l));
    case "properties":
      return null;
  }
  return undefined;
}

function hasTag(f: FileValue, tags: Value[]): boolean {
  return tags.some((t) => {
    const want = display(t).replace(/^#/, "").toLowerCase();
    return f.tags.some((have) => have === want || have.startsWith(`${want}/`));
  });
}

function linkName(target: string): string {
  return stem(target.replace(/#.*$/, "")).toLowerCase();
}

function fileMethod(f: FileValue, name: string, args: Value[]): Value | undefined {
  switch (name) {
    case "hasTag":
      return hasTag(f, args);
    case "inFolder": {
      const want = display(args[0] ?? "")
        .replace(/^\/+|\/+$/g, "")
        .toLowerCase();
      const dir = folderOf(f.path).toLowerCase();
      return want === "" || dir === want || dir.startsWith(`${want}/`);
    }
    case "hasLink": {
      const a = args[0] ?? null;
      const want =
        a instanceof Link
          ? a.target
          : a && typeof a === "object" && "kind" in a
            ? a.path
            : display(a);
      return f.links.some((l) => linkName(l) === linkName(want));
    }
    case "hasProperty":
      return Object.prototype.hasOwnProperty.call(f.props, display(args[0] ?? ""));
  }
  return undefined;
}

function method(obj: Value, name: string, args: Value[]): Value {
  if (obj !== null && typeof obj === "object" && !Array.isArray(obj) && "kind" in obj) {
    const r = fileMethod(obj, name, args);
    if (r !== undefined) return r;
  }
  const a0 = args[0] ?? null;
  if (name === "isEmpty") return isEmpty(obj);
  if (name === "toString") return display(obj);
  if (Array.isArray(obj)) {
    const has = (v: Value) => obj.some((x) => equals(x, v));
    switch (name) {
      case "contains":
        return has(a0);
      case "containsAll":
        return args.every(has);
      case "containsAny":
        return args.some(has);
      case "join":
        return obj.map(display).join(a0 === null ? ", " : display(a0));
      case "first":
        return obj[0] ?? null;
      case "last":
        return obj.at(-1) ?? null;
      case "sort":
        return [...obj].sort(sortCompare);
      case "unique":
        return obj.filter((v, i) => obj.findIndex((x) => equals(x, v)) === i);
    }
    return null;
  }
  if (obj instanceof Date) {
    if (name === "format") return formatWith(obj, display(a0 ?? "YYYY-MM-DD"));
    if (name === "date") return new Date(obj.getFullYear(), obj.getMonth(), obj.getDate());
    return null;
  }
  if (typeof obj === "number") {
    switch (name) {
      case "toFixed":
        return obj.toFixed(Math.max(0, Math.min(10, Number(a0 ?? 0))));
      case "round":
        return Math.round(obj);
      case "floor":
        return Math.floor(obj);
      case "ceil":
        return Math.ceil(obj);
      case "abs":
        return Math.abs(obj);
    }
    return null;
  }
  if (obj === null) return name === "contains" ? false : null;
  const s = display(obj);
  switch (name) {
    case "contains":
      return s.toLowerCase().includes(display(a0).toLowerCase());
    case "containsAll":
      return args.every((x) => s.toLowerCase().includes(display(x).toLowerCase()));
    case "containsAny":
      return args.some((x) => s.toLowerCase().includes(display(x).toLowerCase()));
    case "startsWith":
      return s.toLowerCase().startsWith(display(a0).toLowerCase());
    case "endsWith":
      return s.toLowerCase().endsWith(display(a0).toLowerCase());
    case "lower":
      return s.toLowerCase();
    case "upper":
      return s.toUpperCase();
    case "title":
      return s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    case "trim":
      return s.trim();
    case "replace":
      return s.split(display(a0)).join(display(args[1] ?? ""));
    case "split":
      return s.split(display(a0 ?? ","));
    case "slice":
      return s.slice(Number(a0 ?? 0), args[1] === undefined ? undefined : Number(args[1]));
  }
  return null;
}

function formatWith(d: Date, fmt: string): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const map: Record<string, string> = {
    YYYY: String(d.getFullYear()),
    MM: pad(d.getMonth() + 1),
    DD: pad(d.getDate()),
    HH: pad(d.getHours()),
    mm: pad(d.getMinutes()),
    M: String(d.getMonth() + 1),
    D: String(d.getDate()),
  };
  return fmt.replace(/YYYY|MM|DD|HH|mm|M|D/g, (t) => map[t]!);
}

function property(obj: Value, key: string): Value {
  if (obj === null) return null;
  if (typeof obj === "object" && !Array.isArray(obj) && "kind" in obj) {
    const r = fileProp(obj, key);
    return r === undefined ? fromProp(obj.props[key]) : r;
  }
  if (key === "length") return Array.isArray(obj) ? obj.length : display(obj).length;
  if (obj instanceof Date) {
    if (key === "year") return obj.getFullYear();
    if (key === "month") return obj.getMonth() + 1;
    if (key === "day") return obj.getDate();
    if (key === "hour") return obj.getHours();
    if (key === "minute") return obj.getMinutes();
  }
  if (obj instanceof Link) {
    if (key === "target") return obj.target;
    if (key === "display") return obj.display;
  }
  return null;
}

const FUNCTIONS: Record<string, (args: Value[], scope: Scope) => Value> = {
  if: ([c, a, b]) => (truthy(c ?? null) ? (a ?? null) : (b ?? null)),
  now: (_a, s) => new Date(s.now.getTime()),
  today: (_a, s) => new Date(s.now.getFullYear(), s.now.getMonth(), s.now.getDate()),
  date: ([v]) => toDate(v ?? null),
  number: ([v]) => {
    if (v instanceof Date) return v.getTime();
    if (typeof v === "boolean") return Number(v);
    const n = Number(display(v ?? null));
    return v === null || v === undefined || display(v) === "" || Number.isNaN(n) ? null : n;
  },
  string: ([v]) => display(v ?? null),
  list: ([v]) => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]),
  link: ([v, d]) => new Link(display(v ?? null), d === undefined ? undefined : display(d)),
  min: (args) =>
    args.flat().reduce<Value>((m, v) => (m === null || sortCompare(v, m) < 0 ? v : m), null),
  max: (args) =>
    args.flat().reduce<Value>((m, v) => (m === null || sortCompare(v, m) > 0 ? v : m), null),
  duration: ([v]) => {
    const d = durationOf(display(v ?? null));
    return d ? d.ms + d.months * 30 * DAY : null;
  },
};

function arith(op: string, a: Value, b: Value): Value {
  if (
    op === "+" &&
    (typeof a === "string" || typeof b === "string") &&
    !(a instanceof Date) &&
    !(b instanceof Date)
  ) {
    const dur = typeof b === "string" ? durationOf(b) : null;
    if (!dur || !(toDate(a) instanceof Date)) return display(a) + display(b);
  }
  // Dates: date ± "1d", date - date (in milliseconds).
  const da = a instanceof Date ? a : null;
  if (da && (op === "+" || op === "-")) {
    if (typeof b === "string") {
      const dur = durationOf(b);
      return dur ? shiftDate(da, dur, op === "+" ? 1 : -1) : null;
    }
    if (typeof b === "number") return new Date(da.getTime() + (op === "+" ? b : -b));
    const db = b instanceof Date ? b : toDate(b);
    return op === "-" && db ? da.getTime() - db.getTime() : null;
  }
  const x = typeof a === "number" ? a : Number(display(a));
  const y = typeof b === "number" ? b : Number(display(b));
  if (a === null || b === null || Number.isNaN(x) || Number.isNaN(y)) return null;
  switch (op) {
    case "+":
      return x + y;
    case "-":
      return x - y;
    case "*":
      return x * y;
    case "/":
      return y === 0 ? null : x / y;
    case "%":
      return y === 0 ? null : x % y;
  }
  return null;
}

function evalNode(n: Node, s: Scope): Value {
  switch (n.t) {
    case "lit":
      return n.v;
    case "list":
      return n.items.map((i) => evalNode(i, s));
    case "name": {
      if (n.name === "file") return s.file;
      if (n.name === "this") return s.self ?? null;
      if (n.name === "note" || n.name === "formula") return null;
      return fromProp(s.file.props[n.name]);
    }
    case "get": {
      if (n.obj.t === "name" && n.obj.name === "note") return fromProp(s.file.props[n.key]);
      if (n.obj.t === "name" && n.obj.name === "formula") return s.formula(n.key);
      return property(evalNode(n.obj, s), n.key);
    }
    case "index": {
      const key = display(evalNode(n.key, s));
      if (n.obj.t === "name" && n.obj.name === "note") return fromProp(s.file.props[key]);
      if (n.obj.t === "name" && n.obj.name === "formula") return s.formula(key);
      const obj = evalNode(n.obj, s);
      if (Array.isArray(obj)) return obj[Number(key)] ?? null;
      return property(obj, key);
    }
    case "call": {
      const args = n.args.map((a) => evalNode(a, s));
      if (n.fn.t === "name") {
        const f = FUNCTIONS[n.fn.name];
        return f ? f(args, s) : null;
      }
      if (n.fn.t === "get") return method(evalNode(n.fn.obj, s), n.fn.key, args);
      return null;
    }
    case "un": {
      const a = evalNode(n.a, s);
      if (n.op === "!") return !truthy(a);
      return arith("-", 0, a);
    }
    case "bin": {
      if (n.op === "&&") return truthy(evalNode(n.a, s)) && truthy(evalNode(n.b, s));
      if (n.op === "||") return truthy(evalNode(n.a, s)) || truthy(evalNode(n.b, s));
      const a = evalNode(n.a, s);
      const b = evalNode(n.b, s);
      switch (n.op) {
        case "==":
          return equals(a, b);
        case "!=":
          return !equals(a, b);
        case "<":
        case "<=":
        case ">":
        case ">=": {
          const c = compare(a, b);
          if (c === null) return false;
          return n.op === "<" ? c < 0 : n.op === "<=" ? c <= 0 : n.op === ">" ? c > 0 : c >= 0;
        }
      }
      return arith(n.op, a, b);
    }
  }
}

export type Compiled = (scope: Scope) => Value;

const cache = new Map<string, Compiled | ParseError>();

/** Compile once; a bad expression returns its ParseError. */
export function compile(src: string): Compiled | ParseError {
  let c = cache.get(src);
  if (!c) {
    try {
      const tree = parse(src);
      c = (scope: Scope) => {
        try {
          return evalNode(tree, scope);
        } catch {
          return null;
        }
      };
    } catch (e) {
      c = e instanceof ParseError ? e : new ParseError(String(e));
    }
    if (cache.size > 500) cache.clear();
    cache.set(src, c);
  }
  return c;
}

export function evaluate(src: string, scope: Scope): Value {
  const c = compile(src);
  return c instanceof ParseError ? null : c(scope);
}
