import { describe, expect, it } from "vitest";
import { emptySheet, type SheetData } from "../../lib/formula/sheet";
import { cellCss, parseBorder, readableOn, safeColor } from "./cellStyle";
import { applyBorders, clearFormats, paintStyle, setStyle, styleOf } from "./formatOps";
import { expandToMerges, mergeCells, mergesOf, stepInto, unmergeCells } from "./merges";

const rect = (c1: number, r1: number, c2: number, r2: number) => ({ c1, r1, c2, r2 });
const sheet = (over: Partial<SheetData> = {}): SheetData => ({ ...emptySheet(), ...over });

describe("cell styles (T-343)", () => {
  it("draws fonts, colours, wrap and borders as inline style", () => {
    const css = cellCss({
      italic: true,
      underline: true,
      strike: true,
      color: "#FF0000",
      fill: "#FFFF00",
      fontSize: 14,
      font: "Calibri",
      wrap: true,
      border: { b: "medium #0000FF", r: "thin", t: "thin #00FF00" },
    });
    expect(css).toMatchObject({
      fontStyle: "italic",
      textDecorationLine: "underline line-through",
      color: "#FF0000",
      background: "#FFFF00",
      fontSize: "14pt",
      fontFamily: "Calibri",
      whiteSpace: "normal",
      borderBottom: "2px solid #0000FF",
      borderRight: "1px solid var(--fg)",
      boxShadow: "inset 0 1px 0 #00FF00",
    });
  });

  it("only uses plain colours and font names from files", () => {
    expect(safeColor("url(https://example.com/x.png)")).toBeUndefined();
    expect(safeColor("#abc")).toBe("#abc");
    const css = cellCss({ fill: "url(https://example.com/x)", font: "x;}body{display:none" });
    expect(css.background).toBeUndefined();
    expect(css.fontFamily).toBeUndefined();
    expect(parseBorder("thick red")).toEqual({ width: 3, style: "solid", color: undefined });
  });

  it("picks readable text on a fill without a text colour", () => {
    expect(readableOn("#FFFF00")).toBe("#000000");
    expect(readableOn("#002060")).toBe("#FFFFFF");
    expect(cellCss({ fill: "#FFF2CC" }).color).toBe("#000000");
  });
});

describe("formatting ranges (T-343)", () => {
  it("sets a style on every cell and removes it again", () => {
    let s = setStyle(sheet(), rect(0, 0, 1, 1), "italic", true);
    expect(Object.keys(s.formats).sort()).toEqual(["A1", "A2", "B1", "B2"]);
    s = setStyle(s, rect(0, 0, 1, 1), "italic", false);
    expect(s.formats).toEqual({});
  });

  it("clears a cell's own formatting but keeps column formats", () => {
    const s = sheet({
      formats: { A1: { bold: true, fill: "#FF0000" } },
      colFormats: { A: { italic: true } },
    });
    const out = clearFormats(s, rect(0, 0, 0, 0));
    expect(out.formats).toEqual({});
    expect(out.colFormats).toEqual({ A: { italic: true } });
  });

  it("applies border presets like Excel's borders menu", () => {
    const out = applyBorders(sheet(), rect(0, 0, 1, 1), "outside");
    expect(out.formats.A1?.border).toEqual({ t: "thin", l: "thin" });
    expect(out.formats.B2?.border).toEqual({ r: "thin", b: "thin" });
    const all = applyBorders(sheet(), rect(0, 0, 0, 0), "thick");
    expect(all.formats.A1?.border).toEqual({ t: "medium", r: "medium", b: "medium", l: "medium" });
    expect(applyBorders(all, rect(0, 0, 0, 0), "none").formats).toEqual({});
  });

  it("paints one cell's look onto others and turns off what they inherit", () => {
    const s = sheet({
      formats: { A1: { italic: true, fill: "#FFFF00" }, C1: { future: 1 } },
      rowFormats: { "1": { bold: true } },
    });
    const look = styleOf(s, 0, 0);
    expect(look).toEqual({ bold: true, italic: true, fill: "#FFFF00" });
    const plain = styleOf(s, 0, 4);
    const out = paintStyle(s, rect(1, 0, 2, 0), look);
    expect(out.formats.B1).toEqual({ italic: true, fill: "#FFFF00" });
    // Unknown keys are kept.
    expect(out.formats.C1).toEqual({ future: 1, italic: true, fill: "#FFFF00" });
    expect(paintStyle(s, rect(0, 0, 0, 0), plain).formats.A1).toEqual({ bold: false });
  });
});

describe("merged cells (T-343)", () => {
  it("merges, keeping the top-left value, and unmerges", () => {
    const s = sheet({ cells: { A1: "Title", B1: "x", A2: "y", C3: "z" }, merges: ["B2:C3"] });
    const merged = mergeCells(s, rect(0, 0, 1, 1));
    expect(merged.cells).toEqual({ A1: "Title", C3: "z" });
    // The overlapping merge B2:C3 is replaced.
    expect(merged.merges).toEqual(["A1:B2"]);
    expect(unmergeCells(merged, rect(1, 1, 1, 1)).merges).toBeUndefined();
    expect(unmergeCells(merged, rect(4, 4, 4, 4))).toBe(merged);
  });

  it("grows a selection to whole merges and steps over them", () => {
    const merges = mergesOf({ merges: ["B2:C3", "D3:D5", "bad"] });
    expect(merges).toHaveLength(2);
    expect(expandToMerges(rect(0, 0, 1, 1), merges)).toEqual(rect(0, 0, 2, 2));
    // Expanding through a chain of merges.
    expect(expandToMerges(rect(2, 2, 3, 2), merges)).toEqual(rect(1, 1, 3, 4));
    // Right from B2 lands past the merge; into it lands on its top-left cell.
    expect(stepInto(merges, { c: 1, r: 1 }, { c: 2, r: 1 })).toEqual({ c: 3, r: 1 });
    expect(stepInto(merges, { c: 1, r: 1 }, { c: 1, r: 2 })).toEqual({ c: 1, r: 3 });
    expect(stepInto(merges, { c: 0, r: 2 }, { c: 1, r: 2 })).toEqual({ c: 1, r: 1 });
  });
});
