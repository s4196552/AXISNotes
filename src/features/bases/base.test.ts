// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { NoteRecord } from "../../ipc";
import { display, evaluate, Link, parse, ParseError, type Scope } from "./expr";
import {
  addView,
  cellText,
  columnLabel,
  fileOf,
  normalizeId,
  parseBase,
  parseCell,
  removeView,
  runView,
  scopeFor,
  updateView,
} from "./base";

const now = new Date(2026, 11, 9, 10, 0);
const rec = (
  path: string,
  props: Record<string, unknown> = {},
  tags: string[] = [],
  links: string[] = [],
): NoteRecord => ({
  path,
  mtimeMs: new Date(2026, 11, 1).getTime(),
  props,
  tags,
  links,
});

const records = [
  rec(
    "Books/Dune.md",
    {
      status: "reading",
      rating: 5,
      price: 12,
      qty: 2,
      started: "2026-11-01",
      authors: ["Herbert"],
    },
    ["book", "scifi/classic"],
    ["Herbert"],
  ),
  rec("Books/Emma.md", { status: "done", rating: 4, price: 8, qty: 1, started: "2025-01-10" }, [
    "book",
  ]),
  rec("Books/Notes/Plan.md", { status: "todo" }, [], ["Dune"]),
  rec("Daily/2026-12-09.md", {}, ["daily"]),
];

const scope = (r: NoteRecord, formulas: Record<string, string> = {}): Scope =>
  scopeFor(fileOf(r), { formulas, properties: {}, views: [] }, now);
const ev = (src: string, r = records[0]!, formulas?: Record<string, string>) =>
  evaluate(src, scope(r, formulas));

describe("Bases expressions", () => {
  it("reads properties, file fields and literals", () => {
    expect(ev("status")).toBe("reading");
    expect(ev("note.rating")).toBe(5);
    expect(ev('note["rating"] + 1')).toBe(6);
    expect(ev("file.name")).toBe("Dune.md");
    expect(ev("file.basename")).toBe("Dune");
    expect(ev("file.folder")).toBe("Books");
    expect(ev("file.ext")).toBe("md");
    expect(ev("missing")).toBeNull();
    expect(ev("[1, 'a', true]")).toEqual([1, "a", true]);
  });

  it("does arithmetic, comparisons and logic with precedence", () => {
    expect(ev("price * qty + 1")).toBe(25);
    expect(ev("(price + 1) * qty")).toBe(26);
    expect(ev("price / 0")).toBeNull();
    expect(ev('rating >= 5 && status == "reading"')).toBe(true);
    expect(ev('!(status == "done") || false')).toBe(true);
    expect(ev("-price")).toBe(-12);
    expect(ev('"a" + 1')).toBe("a1");
  });

  it("handles dates and durations", () => {
    expect(ev("started")).toEqual(new Date(2026, 10, 1));
    expect(ev('started < date("2026-12-01")')).toBe(true);
    expect(display(ev('started + "1 week"'))).toBe("2026-11-08");
    expect(display(ev('date("2026-01-31") + "1 month"'))).toBe("2026-03-03");
    expect(ev('started.format("DD/MM/YYYY")')).toBe("01/11/2026");
    expect(ev("started.year")).toBe(2026);
    expect(display(ev("today()"))).toBe("2026-12-09");
    expect(ev('(today() - started) / duration("1d")')).toBe(38);
    expect(ev('file.mtime > now() - "30d"')).toBe(true);
  });

  it("calls file, text and list methods", () => {
    expect(ev('file.hasTag("book")')).toBe(true);
    expect(ev('file.hasTag("scifi")')).toBe(true);
    expect(ev('file.hasTag("sci")')).toBe(false);
    expect(ev('file.hasTag("x", "#BOOK")')).toBe(true);
    expect(ev('file.inFolder("books")')).toBe(true);
    expect(ev('file.inFolder("Books/Notes")', records[2])).toBe(true);
    expect(ev('file.inFolder("Books/Notes")')).toBe(false);
    expect(ev('file.hasLink("Herbert")')).toBe(true);
    expect(ev('file.hasProperty("qty")')).toBe(true);
    expect(ev('status.contains("READ")')).toBe(true);
    expect(ev('status.upper().startsWith("RE")')).toBe(true);
    expect(ev("status.length")).toBe(7);
    expect(ev('authors.contains("Herbert")')).toBe(true);
    expect(ev('authors.join(" & ")')).toBe("Herbert");
    expect(ev("file.tags")).toEqual(["#book", "#scifi/classic"]);
    expect(ev("(price / 7).toFixed(2)")).toBe("1.71");
    expect(ev('if(rating > 4, "great", "ok")')).toBe("great");
    expect(ev("missing.isEmpty()")).toBe(true);
  });

  it("computes formulas, including formulas using formulas, and stops cycles", () => {
    const f = {
      total: "price * qty",
      label: 'string(formula.total) + " €"',
      a: "formula.b",
      b: "formula.a",
    };
    expect(ev("formula.total", records[0], f)).toBe(24);
    expect(ev("formula.label", records[0], f)).toBe("24 €");
    expect(ev("formula.a", records[0], f)).toBeNull();
  });

  it("reports bad expressions without throwing", () => {
    expect(() => parse("price *")).toThrow(ParseError);
    expect(() => parse('"open')).toThrow(ParseError);
    expect(() => parse("a b")).toThrow(ParseError);
    expect(ev("price *")).toBeNull();
    expect(ev("nosuch(1)")).toBeNull();
  });

  it("links compare by target", () => {
    const r = rec("x.md", { up: "[[Books/Dune|The book]]" });
    expect(ev("up", r)).toEqual(new Link("Books/Dune", "The book"));
    expect(ev('up == "books/dune"', r)).toBe(true);
    expect(display(ev("up", r))).toBe("The book");
  });
});

const BASE = `# My reading list
filters:
  and:
    - file.inFolder("Books")
    - 'file.ext == "md"'
formulas:
  total: price * qty
properties:
  formula.total:
    displayName: Total cost
views:
  - type: table
    name: All
    order: [file.name, status, formula.total]
    sort:
      - property: rating
        direction: DESC
  - type: cards
    name: Open
    filters:
      not:
        - status == "done"
    groupBy:
      property: status
    limit: 1
`;

describe(".base files", () => {
  it("reads filters, formulas, names and views", () => {
    const { config, error } = parseBase(BASE);
    expect(error).toBeNull();
    expect(config.formulas).toEqual({ total: "price * qty" });
    expect(config.views.map((v) => [v.type, v.name])).toEqual([
      ["table", "All"],
      ["cards", "Open"],
    ]);
    expect(config.views[0]!.order).toEqual(["file.name", "note.status", "formula.total"]);
    expect(config.views[0]!.sort).toEqual([{ property: "note.rating", direction: "DESC" }]);
    expect(columnLabel("formula.total", config)).toBe("Total cost");
    expect(columnLabel("note.status", config)).toBe("status");
    expect(columnLabel("file.mtime", config)).toBe("Modified");
    expect(parseBase("views: [").error).toBeTruthy();
    expect(parseBase("").config.views).toEqual([]);
    expect(normalizeId("status")).toBe("note.status");
  });

  it("filters, sorts, limits and groups rows", () => {
    const { config } = parseBase(BASE);
    const all = runView(config, config.views[0]!, records, now);
    expect(all.rows.map((r) => r.path)).toEqual([
      "Books/Dune.md",
      "Books/Emma.md",
      "Books/Notes/Plan.md",
    ]);
    expect(all.total).toBe(3);
    const open = runView(config, config.views[1]!, records, now);
    expect(open.total).toBe(2);
    expect(open.rows.map((r) => r.path)).toEqual(["Books/Dune.md"]);
    expect(open.groups!.map((g) => g.key)).toEqual(["reading"]);
    // Without `order`, the name and the most used properties.
    expect(open.columns[0]).toBe("file.name");
    expect(open.columns).toContain("note.status");
  });

  it("collects unreadable filters instead of failing", () => {
    const { config } = parseBase('filters: "price *"\nviews:\n  - type: table\n    name: T\n');
    const r = runView(config, config.views[0]!, records, now);
    expect(r.rows).toHaveLength(4);
    expect(r.errors[0]).toMatch(/price \*/);
  });

  it("edits views and keeps comments", () => {
    let text = updateView(BASE, 0, {
      sort: [{ property: "file.name", direction: "ASC" }],
      limit: 5,
    });
    expect(text).toContain("# My reading list");
    let { config } = parseBase(text);
    expect(config.views[0]!.sort).toEqual([{ property: "file.name", direction: "ASC" }]);
    expect(config.views[0]!.limit).toBe(5);
    text = updateView(text, 0, { limit: undefined, type: "kanban" });
    ({ config } = parseBase(text));
    expect(config.views[0]!.limit).toBeUndefined();
    expect(config.views[0]!.type).toBe("kanban");
    text = addView(text, { type: "list", name: "Names" });
    expect(parseBase(text).config.views.map((v) => v.name)).toEqual(["All", "Open", "Names"]);
    text = removeView(text, 1);
    expect(parseBase(text).config.views.map((v) => v.name)).toEqual(["All", "Names"]);
  });

  it("turns typed cell text into property values", () => {
    expect(parseCell(" 7 ", 3)).toBe(7);
    expect(parseCell("7", undefined)).toBe(7);
    expect(parseCell("7", "x")).toBe("7");
    expect(parseCell("a, b", ["x"])).toEqual(["a", "b"]);
    expect(parseCell("true", false)).toBe(true);
    expect(parseCell("  ", "x")).toBeUndefined();
    expect(cellText(["a", "b"])).toBe("a, b");
    expect(cellText("2026-12-09")).toBe("2026-12-09");
  });
});
