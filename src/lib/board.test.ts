import { describe, expect, it } from "vitest";
import {
  addItem,
  boardText,
  cellName,
  clearRect,
  emptyBoard,
  insertTableCol,
  insertTableRow,
  itemAt,
  newTable,
  NewerBoardError,
  parseBoard,
  parseTsv,
  pasteRows,
  rectOf,
  rectToTsv,
  removeTableCol,
  removeTableRow,
  serializeBoard,
  setCell,
  setTableCell,
  setTableColWidth,
  tableColAt,
  tableColLeft,
  type Board,
  type ButtonItem,
} from "./board";

const button = (over: Partial<ButtonItem> = {}): ButtonItem => ({
  id: "b1",
  kind: "button",
  c: -3,
  r: -2,
  w: 4,
  h: 1,
  label: "Open plan",
  action: { type: "open", target: "School/Plan.md" },
  color: "accent",
  ...over,
});

describe("board file", () => {
  it("round-trips cells (negative too), buttons, images and tables", () => {
    let b: Board = emptyBoard();
    b = setCell(b, { c: 0, r: 0 }, "**Hello**");
    b = setCell(b, { c: -5, r: -7 }, "far up-left");
    b = addItem(b, button());
    b = addItem(b, {
      id: "i1",
      kind: "image",
      c: 2,
      r: 3,
      w: 6,
      h: 4,
      src: "Attachments/cat.png",
      alt: "Cat",
    });
    b = addItem(b, { ...newTable({ c: 10, r: -1 }, 2, 2), id: "t1" });
    const text = serializeBoard(b);
    expect(parseBoard(text)).toEqual(b);
    expect(serializeBoard(parseBoard(text))).toBe(text);
    expect(JSON.parse(text)).toMatchObject({ type: "axboard", version: 1 });
  });

  it("writes cells in row, then column order", () => {
    let b = emptyBoard();
    b = setCell(b, { c: 5, r: 1 }, "c");
    b = setCell(b, { c: -1, r: 1 }, "b");
    b = setCell(b, { c: 9, r: -4 }, "a");
    expect(Object.keys(JSON.parse(serializeBoard(b)).cells)).toEqual(["9,-4", "-1,1", "5,1"]);
  });

  it("reads an empty file as an empty board and refuses newer versions", () => {
    expect(parseBoard("")).toEqual(emptyBoard());
    expect(() => parseBoard('{"version": 9}')).toThrow(NewerBoardError);
    expect(() => parseBoard("[1]")).toThrow();
  });

  it("is lenient with bad items and values", () => {
    const b = parseBoard(
      JSON.stringify({
        cells: { "1,1": "ok", bad: "x", "2,2": 5, "3,3": "" },
        items: [
          { kind: "nope" },
          { kind: "button", id: "x", c: 1.6, r: "2", w: 0, label: 3, action: { type: "url" } },
          { kind: "button", id: "x", label: "dup" },
          { kind: "table", cells: [["a", "b", "c"], ["d"]], widths: [2] },
        ],
      }),
    );
    expect(b.cells).toEqual({ "1,1": "ok" });
    expect(b.items).toHaveLength(3);
    expect(b.items[0]).toMatchObject({
      c: 2,
      r: 0,
      w: 1,
      h: 1,
      label: "",
      action: { type: "none" },
    });
    expect(b.items[1]!.id).not.toBe("x");
    expect(b.items[2]).toMatchObject({
      widths: [2, 4, 4],
      cells: [
        ["a", "b", "c"],
        ["d", "", ""],
      ],
      w: 10,
      h: 2,
      lines: true,
    });
  });
});

describe("board edits", () => {
  it("sets and clears cells, keeping the board when nothing changes", () => {
    const b = setCell(emptyBoard(), { c: 1, r: 2 }, "x");
    expect(setCell(b, { c: 1, r: 2 }, "x")).toBe(b);
    expect(setCell(b, { c: 1, r: 2 }, "").cells).toEqual({});
  });

  it("copies, clears and pastes ranges as tab-separated text", () => {
    let b = emptyBoard();
    b = setCell(b, { c: -1, r: 0 }, "a");
    b = setCell(b, { c: 0, r: 0 }, "two\tparts");
    b = setCell(b, { c: 0, r: 1 }, 'say "hi"\nthere');
    const rect = rectOf({ c: 0, r: 1 }, { c: -1, r: 0 });
    const tsv = rectToTsv(b, rect);
    expect(parseTsv(tsv)).toEqual([
      ["a", "two\tparts"],
      ["", 'say "hi"\nthere'],
    ]);
    const cleared = clearRect(b, rect);
    expect(cleared.cells).toEqual({});
    expect(pasteRows(cleared, { c: -1, r: 0 }, parseTsv(tsv)).cells).toEqual(b.cells);
  });

  it("finds the topmost item on a cell", () => {
    let b = addItem(emptyBoard(), button({ id: "under", c: 0, r: 0, w: 3, h: 3 }));
    b = addItem(b, button({ id: "over", c: 2, r: 2, w: 2, h: 2 }));
    expect(itemAt(b, { c: 2, r: 2 })?.id).toBe("over");
    expect(itemAt(b, { c: 0, r: 0 })?.id).toBe("under");
    expect(itemAt(b, { c: 5, r: 5 })).toBeUndefined();
  });

  it("reshapes tables and keeps their size in step", () => {
    let t = newTable({ c: 0, r: 0 }, 2, 2);
    expect([t.w, t.h]).toEqual([8, 2]);
    t = setTableCell(t, 1, 1, "x");
    t = insertTableRow(t, 0);
    expect(t.cells[2]![1]).toBe("x");
    expect(t.h).toBe(3);
    t = insertTableCol(t, 1);
    expect(t.cells[2]).toEqual(["", "", "x"]);
    expect(t.w).toBe(12);
    t = setTableColWidth(t, 0, 2);
    expect(t.w).toBe(10);
    expect(tableColAt(t, 0)).toBe(0);
    expect(tableColAt(t, 2)).toBe(1);
    expect(tableColLeft(t, 2)).toBe(6);
    t = removeTableCol(removeTableRow(t, 0), 0);
    expect(t.cells).toEqual([
      ["", ""],
      ["", "x"],
    ]);
    expect([t.w, t.h]).toEqual([8, 2]);
  });
});

describe("helpers", () => {
  it("names cells on both sides of the origin", () => {
    expect(cellName({ c: 0, r: 0 })).toBe("A1");
    expect(cellName({ c: 27, r: 9 })).toBe("AB10");
    expect(cellName({ c: -2, r: -3 })).toBe("-B-3");
    expect(cellName({ c: -1, r: -1 })).toBe("-A-1");
  });

  it("collects the board's text for search", () => {
    let b = setCell(emptyBoard(), { c: 0, r: 0 }, "cell");
    b = addItem(b, button({ label: "Go" }));
    b = addItem(b, setTableCell(newTable({ c: 0, r: 5 }, 1, 1), 0, 0, "in table"));
    expect(boardText(b).split("\n")).toEqual(["cell", "Go", "in table"]);
  });
});
