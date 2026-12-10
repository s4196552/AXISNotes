import { beforeAll, describe, expect, it } from "vitest";
import {
  cellLook,
  DEFAULT_W,
  gridLayout,
  loadFunctions,
  parseWorkbook,
  ROW_H,
  visibleCells,
} from "./gridView";

beforeAll(async () => {
  await loadFunctions();
});

const BOOK = JSON.stringify({
  version: 1,
  rows: 100,
  cols: 26,
  cells: {
    A1: "Item",
    B1: "Cost",
    A2: "Tea",
    B2: "4.5",
    A3: "Cake",
    B3: "3",
    B4: "=SUM(B2:B3)",
    D6: "x",
    A5: "=1/0",
  },
  widths: { A: 140 },
  heights: { "2": 40 },
  formats: {
    A1: { bold: true, fill: "#1F4E79" },
    B1: { s: "head" },
    D6: { border: { b: "thick #ff0000" } },
  },
  styles: { head: { italic: true, align: "center" } },
  merges: ["A7:C8"],
  hidden: { cols: ["C"] },
});

describe("phone grid view", () => {
  const sheet = parseWorkbook(BOOK).sheets[0]!;

  it("lays out only the used area, with widths, heights and hidden columns", () => {
    const l = gridLayout(sheet);
    expect([l.cols, l.rows]).toEqual([4, 8]); // D6 and the merge to C8
    expect(l.x).toEqual([0, 140, 140 + DEFAULT_W, 140 + DEFAULT_W, 140 + 2 * DEFAULT_W]);
    expect(l.y.slice(0, 4)).toEqual([0, ROW_H, ROW_H + 40, 2 * ROW_H + 40]);
  });

  it("computes values with the desktop's formula engine", () => {
    const l = gridLayout(sheet);
    expect(cellLook(sheet, l, 1, 3).text).toBe("7.5");
    expect(cellLook(sheet, l, 0, 4)).toMatchObject({
      text: "#DIV/0!",
      error: true,
      align: "center",
    });
  });

  it("draws formats like the desktop: styles, readable text on fills, borders", () => {
    const l = gridLayout(sheet);
    expect(cellLook(sheet, l, 0, 0)).toMatchObject({
      bold: true,
      fill: "#1F4E79",
      color: "#FFFFFF",
    });
    expect(cellLook(sheet, l, 1, 0)).toMatchObject({ italic: true, align: "center" });
    expect(cellLook(sheet, l, 1, 1).align).toBe("right"); // numbers
    expect(cellLook(sheet, l, 3, 5).border.b).toEqual({
      width: 3,
      style: "solid",
      color: "#ff0000",
    });
  });

  it("windows the cells and draws a merge once, even from off screen", () => {
    const l = gridLayout(sheet);
    const all = visibleCells(l, { x: 0, y: 0, w: 1000, h: 1000 });
    const merge = all.filter((p) => p.merged);
    expect(merge).toHaveLength(1);
    expect(merge[0]).toMatchObject({ addr: "A7", w: 140 + DEFAULT_W, h: 2 * ROW_H });
    expect(all.some((p) => p.addr === "B7" || p.addr === "A8")).toBe(false);
    expect(all.some((p) => p.addr.startsWith("C"))).toBe(false); // hidden
    // Scrolled so only the merge's second row shows: still drawn from A7.
    const lower = visibleCells(l, { x: 0, y: l.y[7]! + 1, w: 50, h: 5 });
    expect(lower.map((p) => p.addr)).toEqual(["A7"]);
  });
});
