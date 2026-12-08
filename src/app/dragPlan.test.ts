import { describe, expect, it } from "vitest";
import { type Box, flowOf, lineBeside, staysPut } from "./dragPlan";

const row = (widths: number[], gap = 4, top = 0): Box[] => {
  let left = 0;
  return widths.map((width) => {
    const b = { left, top, width, height: 30 };
    left += width + gap;
    return b;
  });
};
const column = (heights: number[], gap = 2): Box[] => {
  let top = 0;
  return heights.map((height) => {
    const b = { left: 0, top, width: 200, height };
    top += height + gap;
    return b;
  });
};
const grid: Box[] = [
  { left: 0, top: 0, width: 100, height: 60 },
  { left: 110, top: 0, width: 100, height: 60 },
  { left: 0, top: 70, width: 100, height: 60 },
  { left: 110, top: 70, width: 100, height: 60 },
];

describe("flowOf", () => {
  it("tells a row, a column and a grid apart", () => {
    expect(flowOf(row([50, 80, 60]))).toBe("x");
    expect(flowOf(column([20, 20, 40]))).toBe("y");
    expect(flowOf(grid)).toBe("grid");
  });

  it("treats a lone full-width row as a column", () => {
    expect(flowOf([{ left: 0, top: 0, width: 300, height: 24 }])).toBe("y");
    expect(flowOf([{ left: 0, top: 0, width: 60, height: 30 }])).toBe("x");
  });
});

describe("lineBeside", () => {
  it("runs across a column, in the middle of the space between two rows", () => {
    const list = column([20, 20, 20], 4);
    // After row 0 and before row 1 are the same place.
    expect(lineBeside(list, 0, true)).toEqual({ left: 0, top: 22, length: 200, vertical: false });
    expect(lineBeside(list, 1, false)).toEqual({ left: 0, top: 22, length: 200, vertical: false });
  });

  it("hugs the first and last rows' outer edges", () => {
    const list = column([20, 20], 4);
    expect(lineBeside(list, 0, false).top).toBe(0);
    expect(lineBeside(list, 1, true).top).toBe(44);
  });

  it("stands upright beside an item of a row (tabs, the ribbon)", () => {
    const list = row([100, 40, 60], 6);
    expect(lineBeside(list, 1, false)).toEqual({ left: 103, top: 0, length: 30, vertical: true });
    expect(lineBeside(list, 2, true)).toEqual({ left: 212, top: 0, length: 30, vertical: true });
  });

  it("stands beside a grid item, splitting only with a neighbour on the same row", () => {
    expect(lineBeside(grid, 0, true)).toEqual({ left: 105, top: 0, length: 60, vertical: true });
    // Item 1's next neighbour starts the next row: the line hugs item 1's right edge.
    expect(lineBeside(grid, 1, true)).toEqual({ left: 210, top: 0, length: 60, vertical: true });
  });

  it("does not split a wide space between neighbours", () => {
    const list = column([20, 20], 60);
    expect(lineBeside(list, 0, true).top).toBe(20);
  });
});

describe("staysPut", () => {
  it("knows a drop right beside where the item already is", () => {
    expect(staysPut(2, 2, false)).toBe(true);
    expect(staysPut(2, 1, true)).toBe(true);
    expect(staysPut(2, 3, false)).toBe(true);
    expect(staysPut(2, 3, true)).toBe(false);
    expect(staysPut(2, 0, true)).toBe(false);
    expect(staysPut(-1, 0, true)).toBe(false);
  });
});
