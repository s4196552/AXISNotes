// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import { evaluateSource, FormulaError, type Scalar, type Value } from "./evaluate";
import { colIndex, colName, parseFormula } from "./parser";
import {
  computeSheet,
  offsetFormula,
  displayValue,
  emptySheet,
  literal,
  effectiveFormat,
  NewerGridError,
  parseSheet,
  parseWorkbook,
  serializeSheet,
  serializeWorkbook,
  type SheetData,
  shiftSheet,
  withFormat,
} from "./sheet";
import { loadFunctions } from "./functions";

// Formula functions load lazily in the app; these tests evaluate formulas (T-284).
beforeAll(() => loadFunctions());

const noRefs = { cell: (): Scalar => null, name: () => undefined };
const ev = (src: string, names: Record<string, Value> = {}) =>
  evaluateSource(src, { cell: () => null, name: (n) => names[n] });
const err = (v: Value) => (v instanceof FormulaError ? v.code : v);

describe("parser", () => {
  it("converts column names", () => {
    expect([colIndex("A"), colIndex("Z"), colIndex("AA"), colIndex("AZ")]).toEqual([0, 25, 26, 51]);
    expect([colName(0), colName(25), colName(26), colName(701), colName(702)]).toEqual([
      "A",
      "Z",
      "AA",
      "ZZ",
      "AAA",
    ]);
  });

  it("parses refs, ranges, names, calls and precedence", () => {
    expect(parseFormula("$A$1")).toEqual({ type: "ref", col: 0, row: 0 });
    expect(parseFormula("A1:B2")).toMatchObject({ type: "range", to: { col: 1, row: 1 } });
    expect(parseFormula("price")).toEqual({ type: "name", name: "price" });
    expect(parseFormula("beta.dist(1,2,3,TRUE)")).toMatchObject({
      type: "call",
      name: "BETA.DIST",
    });
    expect(() => parseFormula("1 +")).toThrow();
    expect(() => parseFormula('"open')).toThrow();
  });
});

describe("evaluation", () => {
  it("follows Excel precedence and operators", () => {
    expect(ev("1+2*3")).toBe(7);
    expect(ev("(1+2)*3")).toBe(9);
    expect(ev("2^3^2")).toBe(512); // right-associative
    expect(ev("-2^2")).toBe(4); // unary binds tighter than ^, like Excel
    expect(ev("50%")).toBe(0.5);
    expect(ev('"a"&1&TRUE')).toBe("a1TRUE");
    expect(ev("1+1=2")).toBe(true);
    expect(ev('"B">"a"')).toBe(true);
    expect(ev("0.1+0.2")).toBeCloseTo(0.3);
  });

  it("returns Excel errors", () => {
    expect(err(ev("1/0"))).toBe("#DIV/0!");
    expect(err(ev('"x"*2'))).toBe("#VALUE!");
    expect(err(ev("NOPE(1)"))).toBe("#NAME?");
    expect(err(ev("missing+1"))).toBe("#NAME?");
    expect(err(ev("1+"))).toBe("#ERROR!");
    expect(err(ev("SQRT(-1)"))).toBe("#NUM!");
  });

  it("calls formula.js functions with ranges and names", () => {
    expect(ev("SUM(1,2,3)")).toBe(6);
    expect(ev('IF(1>2,1/0,"ok")')).toBe("ok"); // lazy IF
    expect(ev("IFERROR(1/0, 7)")).toBe(7);
    expect(ev("ROUND(price*qty, 1)", { price: 2.25, qty: 3 })).toBe(6.8);
    expect(ev('CONCATENATE("a","b")')).toBe("ab");
    expect(ev("UPPER(name)", { name: "ada" })).toBe("ADA");
    expect(ev("AVERAGE(list)", { list: [[1, 2, 3]] })).toBe(2);
    expect(evaluateSource("MAX(A1:B1)", { ...noRefs, cell: (c) => (c === 0 ? 3 : 9) })).toBe(9);
  });
});

describe("sheet", () => {
  const sheet = (cells: Record<string, string>) => ({ ...emptySheet(), cells });

  it("computes dependent formulas and detects cycles", () => {
    const values = computeSheet(
      sheet({
        A1: "2",
        A2: "3",
        A3: "=A1*A2",
        B1: "=SUM(A1:A3)",
        C1: "=C2",
        C2: "=C1",
        D1: "hi",
        D2: '=D1&"!"',
      }),
    );
    expect(values.get("A3")).toBe(6);
    expect(values.get("B1")).toBe(11);
    expect(displayValue(values.get("C1"))).toBe("#CIRC!");
    expect(values.get("D2")).toBe("hi!");
  });

  it("reads literals like a spreadsheet", () => {
    expect([
      literal("42"),
      literal("-1.5e2"),
      literal("25%"),
      literal("true"),
      literal("x 1"),
      literal(""),
    ]).toEqual([42, -150, 0.25, true, "x 1", null]);
  });

  it("round-trips the file format in a stable order", () => {
    const s = parseSheet(
      '{"rows":5,"cols":3,"cells":{"b2":"x","A10":"1","A2":"=A10","C1":""},"widths":{"A":90}}',
    );
    expect(s.rows).toBe(5);
    const json = serializeSheet(s);
    expect(Object.keys(JSON.parse(json).cells)).toEqual(["A2", "B2", "A10"]);
    expect(parseSheet(json)).toEqual({ ...s, cells: { A2: "=A10", B2: "x", A10: "1" } });
    expect(parseSheet("")).toEqual(emptySheet());
  });

  it("keeps keys and format properties it doesn't know when saving (T-331)", () => {
    const file = {
      version: 1,
      rows: 5,
      cols: 3,
      cells: { A1: "x" },
      widths: {},
      formats: { A1: { bold: true, fill: "#FFF2CC", border: { b: "thin" } }, B1: { numFmt: "0%" } },
      charts: [{ type: "bar", range: "A1:C1" }],
      future: { rows: 1 },
    };
    const s = parseSheet(JSON.stringify(file));
    expect(s.extra).toEqual({ charts: [{ type: "bar", range: "A1:C1" }], future: { rows: 1 } });
    expect(JSON.parse(serializeSheet(s))).toEqual(file);
    // Structural edits carry the unknown format properties along.
    const moved = shiftSheet(s, "row", 0, 1);
    expect(moved.formats.A2).toEqual(file.formats.A1);
    expect(JSON.parse(serializeSheet(moved)).charts).toEqual(file.charts);
    // A plain v1 file gains nothing.
    expect(parseSheet('{"version":1,"cells":{}}').extra).toBeUndefined();
  });

  it("never lets kept keys replace the ones it knows", () => {
    const s = { ...emptySheet(), cells: { A1: "real" }, extra: { cells: { A1: "fake" }, note: 1 } };
    const out = JSON.parse(serializeSheet(s));
    expect(out.cells).toEqual({ A1: "real" });
    expect(out.note).toBe(1);
  });

  it("refuses files from a newer format version and files that aren't grids", () => {
    expect(() => parseSheet('{"version":3,"sheets":[]}')).toThrow(NewerGridError);
    expect(() => parseSheet("[1,2]")).toThrow(/not a grid file/);
    expect(() => parseSheet("null")).toThrow(/not a grid file/);
    expect(parseSheet('{"version":1}').rows).toBe(emptySheet().rows);
  });

  it("shifts cells and formula references when inserting or deleting", () => {
    const s = sheet({ A1: "1", A2: "2", A3: "=SUM(A1:A2)", B3: '="A2"&A2' });
    const inserted = shiftSheet(s, "row", 1, 1); // new row 2
    expect(inserted.cells).toEqual({ A1: "1", A3: "2", A4: "=SUM(A1:A3)", B4: '="A2"&A3' });
    const deleted = shiftSheet(s, "row", 0, -1); // delete row 1
    expect(deleted.cells).toEqual({ A1: "2", A2: "=SUM(#REF!:A1)", B2: '="A2"&A1' });
    const col = shiftSheet(sheet({ A1: "1", B1: "=A1*2" }), "col", 0, 1);
    expect(col.cells).toEqual({ B1: "1", C1: "=B1*2" });
  });

  it("offsets relative references when formulas are copied", () => {
    expect(offsetFormula("=A1+$B$2+C$3+$D4", 1, 2)).toBe("=B3+$B$2+D$3+$D6");
    expect(offsetFormula('=LOG10(a1)&"A1"', 0, 1)).toBe('=LOG10(A2)&"A1"');
    expect(offsetFormula("=A1", -1, 0)).toBe("=#REF!");
    expect(offsetFormula("plain A1", 3, 3)).toBe("plain A1");
  });
});

describe("workbook format (T-342)", () => {
  const sheet = (more: Partial<SheetData>): SheetData => ({ ...emptySheet(), ...more });

  it("writes a one-sheet grid in the version 1 layout, new keys only when used", () => {
    const v1 = serializeSheet(sheet({ cells: { A1: "x" } }));
    const book = parseWorkbook(v1);
    expect(book.sheets).toHaveLength(1);
    expect(serializeWorkbook(book)).toBe(v1);
    expect(Object.keys(JSON.parse(v1))).toEqual([
      "version",
      "rows",
      "cols",
      "cells",
      "widths",
      "formats",
    ]);

    const rich = sheet({
      name: "Budget",
      cells: { A1: "Title" },
      formats: { A1: { s: "title", fill: "#FFF2CC" } },
      styles: { title: { bold: true, fontSize: 14 } },
      colFormats: { C: { numFmt: "0%" }, B: { align: "right" } },
      rowFormats: { "10": { italic: true }, "2": { bold: true } },
      heights: { "1": 28 },
      merges: ["A1:C1"],
      freeze: { rows: 1, cols: 0 },
      hidden: { cols: ["D"] },
    });
    const text = serializeWorkbook({ sheets: [rich], names: {} });
    const out = JSON.parse(text);
    expect(out.version).toBe(1);
    expect(Object.keys(out.colFormats)).toEqual(["B", "C"]);
    expect(Object.keys(out.rowFormats)).toEqual(["2", "10"]);
    expect(parseWorkbook(text).sheets[0]).toEqual(rich);
    expect(serializeWorkbook(parseWorkbook(text))).toBe(text);
  });

  it("writes several sheets, or defined names, as version 2", () => {
    const book = {
      sheets: [
        sheet({ name: "Income", cells: { A1: "Salary" } }),
        sheet({ cells: { A1: "Rent" }, extra: { future: true } }),
      ],
      names: { Rate: "Income!$B$1" },
    };
    const text = serializeWorkbook(book);
    const out = JSON.parse(text);
    expect(out.version).toBe(2);
    expect(out.sheets[0].version).toBeUndefined();
    expect(out.sheets[1].future).toBe(true);
    expect(out.names).toEqual({ Rate: "Income!$B$1" });
    expect(parseWorkbook(text)).toEqual(book);

    // One sheet and nothing else that needs version 2: back to the version 1 layout.
    const single = parseWorkbook('{"version":2,"sheets":[{"cells":{"A1":"1"}}]}');
    expect(JSON.parse(serializeWorkbook(single)).version).toBe(1);
    // File-level keys it doesn't know keep it in version 2.
    const kept = parseWorkbook('{"version":2,"sheets":[{}],"theme":"x"}');
    expect(JSON.parse(serializeWorkbook(kept))).toMatchObject({ version: 2, theme: "x" });
    // A sheet key named like a version 2 key can't flip a version 1 file.
    const odd = { sheets: [sheet({ extra: { sheets: "not mine" } })], names: {} };
    expect(parseWorkbook(serializeWorkbook(odd))).toEqual(odd);
  });

  it("drops malformed values of known keys", () => {
    const s = parseSheet(
      JSON.stringify({
        merges: ["A1:B2", "nope", 3, "c3:d4"],
        heights: { "0": 10, "2": -1, "3": 30, x: 5 },
        colFormats: { a: { bold: true }, A1: { bold: true } },
        freeze: { rows: 0, cols: 0 },
        hidden: { rows: [0, 2, "3"], cols: ["b", "1"] },
      }),
    );
    expect(s.merges).toEqual(["A1:B2", "C3:D4"]);
    expect(s.heights).toEqual({ "3": 30 });
    expect(s.colFormats).toEqual({ A: { bold: true } });
    expect(s.freeze).toBeUndefined();
    expect(s.hidden).toEqual({ rows: [2], cols: ["B"] });
  });

  it("resolves formats: column, then row, then named style, then the cell's own", () => {
    const s = sheet({
      styles: { head: { bold: true, fill: "#111111", align: "center" } },
      colFormats: { A: { fill: "#AAAAAA", italic: true } },
      rowFormats: { "1": { fill: "#BBBBBB", color: "#222222" } },
      formats: { A1: { s: "head", align: "left" } },
    });
    expect(effectiveFormat(s, 0, 0)).toEqual({
      fill: "#111111",
      italic: true,
      color: "#222222",
      bold: true,
      align: "left",
    });
    expect(effectiveFormat(s, 0, 1)).toEqual({ fill: "#AAAAAA", italic: true });
    expect(effectiveFormat(s, 1, 1)).toEqual({});

    // Turning bold off on a styled cell overrides the style; on again follows it.
    expect(withFormat(s, 0, 0, "bold", false)).toEqual({ s: "head", align: "left", bold: false });
    expect(withFormat(s, 0, 0, "bold", true)).toEqual({ s: "head", align: "left" });
    // Matching what it inherits removes the cell's own property.
    expect(withFormat(s, 0, 0, "align", "center")).toEqual({ s: "head" });
    expect(withFormat(s, 1, 1, "bold", false)).toEqual({});
    expect(withFormat(s, 1, 1, "bold", true)).toEqual({ bold: true });
  });

  it("moves merges, sizes, formats, hidden and frozen rows with inserts and deletes", () => {
    const s = sheet({
      rows: 20,
      merges: ["A1:C1", "B3:B6", "D8:E8"],
      heights: { "1": 30, "4": 40, "9": 50 },
      rowFormats: { "4": { bold: true } },
      hidden: { rows: [5, 9], cols: ["C"] },
      freeze: { rows: 2, cols: 1 },
      widths: { A: 80, C: 120 },
    });
    // Insert two rows at row 4 (index 3): inside B3:B6, below the freeze.
    const ins = shiftSheet(s, "row", 3, 2);
    expect(ins.merges).toEqual(["A1:C1", "B3:B8", "D10:E10"]);
    expect(ins.heights).toEqual({ "1": 30, "6": 40, "11": 50 });
    expect(ins.rowFormats).toEqual({ "6": { bold: true } });
    expect(ins.hidden).toEqual({ rows: [7, 11], cols: ["C"] });
    expect(ins.freeze).toEqual({ rows: 2, cols: 1 });
    expect(ins.widths).toEqual(s.widths);

    // Delete rows 1–4 (indexes 0–3): A1:C1 goes, B3:B6 shrinks to B5:B6 → B1:B2.
    const del = shiftSheet(s, "row", 0, -4);
    expect(del.merges).toEqual(["B1:B2", "D4:E4"]);
    expect(del.heights).toEqual({ "5": 50 });
    expect(del.rowFormats).toBeUndefined();
    expect(del.hidden).toEqual({ rows: [1, 5], cols: ["C"] });
    expect(del.freeze).toEqual({ rows: 0, cols: 1 });

    // A merge squeezed to one cell is dropped; columns move widths and hidden columns.
    const cols = shiftSheet(s, "col", 1, -2); // delete B:C
    expect(cols.merges).toEqual(["B8:C8"]);
    expect(cols.widths).toEqual({ A: 80 });
    expect(cols.hidden).toEqual({ rows: [5, 9] });
    expect(cols.freeze).toEqual({ rows: 2, cols: 1 });
    expect(shiftSheet(s, "col", 0, 1).freeze).toEqual({ rows: 2, cols: 2 });
  });
});
