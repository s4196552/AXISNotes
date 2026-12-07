import { describe, expect, it } from "vitest";
import { type Box, flowOf, gapOf, planShift } from "./dragPlan";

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

describe("flowOf", () => {
  it("tells a row, a column and a grid apart", () => {
    expect(flowOf(row([50, 80, 60]))).toBe("x");
    expect(flowOf(column([20, 20, 40]))).toBe("y");
    expect(
      flowOf([
        { left: 0, top: 0, width: 100, height: 60 },
        { left: 110, top: 0, width: 100, height: 60 },
        { left: 0, top: 70, width: 100, height: 60 },
      ]),
    ).toBe("grid");
  });

  it("treats a lone full-width row as a column", () => {
    expect(flowOf([{ left: 0, top: 0, width: 300, height: 24 }])).toBe("y");
    expect(flowOf([{ left: 0, top: 0, width: 60, height: 30 }])).toBe("x");
  });
});

describe("gapOf", () => {
  it("is the usual space between neighbours", () => {
    expect(gapOf(row([50, 50, 50], 6), "x")).toBe(6);
    expect(gapOf(column([20, 20], 0), "y")).toBe(0);
  });
});

describe("planShift", () => {
  it("slides the rows between up when one moves down a column", () => {
    const list = column([20, 20, 20, 20]);
    // Row 0 goes after row 2 (insert 2 among the other three).
    const plan = planShift(list, 0, null, 2);
    expect(plan.from.map((s) => s.dy)).toEqual([44, -22, -22, 0]);
    expect(plan.landing.top).toBe(44);
  });

  it("slides the rows between down when one moves up", () => {
    const list = column([20, 20, 20, 20]);
    const plan = planShift(list, 3, null, 0);
    expect(plan.from.map((s) => s.dy)).toEqual([22, 22, 22, -66]);
    expect(plan.landing.top).toBe(0);
  });

  it("uses each item's own size in a row of different widths", () => {
    const list = row([100, 40, 60]);
    // The wide first tab moves to the end.
    const plan = planShift(list, 0, null, 2);
    expect(plan.from.map((s) => s.dx)).toEqual([108, -104, -104]);
    expect(plan.landing).toEqual({ left: 108, top: 0, width: 100, height: 30 });
  });

  it("leaves everything in place for a drop back where it was", () => {
    const list = column([20, 30, 20]);
    const plan = planShift(list, 1, null, 1);
    expect(plan.from.every((s) => s.dx === 0 && s.dy === 0)).toBe(true);
    expect(plan.landing).toEqual(list[1]);
  });

  it("moves through a grid's places", () => {
    const g: Box[] = [
      { left: 0, top: 0, width: 100, height: 60 },
      { left: 110, top: 0, width: 100, height: 60 },
      { left: 0, top: 70, width: 100, height: 60 },
      { left: 110, top: 70, width: 100, height: 60 },
    ];
    const plan = planShift(g, 0, null, 3);
    expect(plan.from[1]).toEqual({ dx: -110, dy: 0 });
    expect(plan.from[2]).toEqual({ dx: 110, dy: -70 });
    expect(plan.from[3]).toEqual({ dx: -110, dy: 0 });
    expect(plan.landing).toMatchObject({ left: 110, top: 70 });
  });

  it("closes one list and opens the other for a move between them", () => {
    const from = row([50, 50, 50]);
    const into = row([60, 60], 4, 100);
    const plan = planShift(from, 0, into, 1);
    expect(plan.from.map((s) => s.dx)).toEqual([0, -54, -54]);
    expect(plan.into.map((s) => s.dx)).toEqual([0, 54]);
    expect(plan.landing).toEqual({ left: 64, top: 100, width: 50, height: 30 });
  });
});
