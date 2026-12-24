import { describe, expect, it } from "vitest";
import { type ControlItem, type ControlType, newControl, taskProgress } from "./boardControls";
import {
  addAll,
  addItem,
  type BoardItem,
  boardText,
  cellName,
  changeTable,
  clearDrop,
  clearRect,
  clipAt,
  contentBounds,
  copyClip,
  deleteRect,
  emptyBoard,
  freeSpot,
  indexCells,
  insertTableCol,
  insertTableRow,
  itemAt,
  MAX_SPAN,
  moveRect,
  NewerBoardError,
  newTable,
  parseBoard,
  parseClip,
  parseTsv,
  pasteRows,
  rectOf,
  rectToTsv,
  removeTableCol,
  removeTableRow,
  serializeBoard,
  setBackground,
  setCell,
  setPattern,
  setTableCell,
  setTableColWidth,
  shownCells,
  tableColAt,
  tableColLeft,
  textOver,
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

describe("background (T-356)", () => {
  it("is saved only when set, and anything that isn't a color is ignored", () => {
    const plain = setCell(emptyBoard(), { c: 0, r: 0 }, "Hi");
    expect(serializeBoard(plain)).not.toContain("background");
    const navy = setBackground(plain, "#0f1c33");
    expect(parseBoard(serializeBoard(navy))).toEqual(navy);
    expect(serializeBoard(setBackground(navy, undefined))).toBe(serializeBoard(plain));
    expect(setBackground(plain, undefined)).toBe(plain);
    for (const bad of ["red", "#fff", "url(x)", 3, null])
      expect(parseBoard(JSON.stringify({ version: 1, background: bad }))).not.toHaveProperty(
        "background",
      );
  });

  it("stays when a growing table moves what is below it", () => {
    const table = newTable({ c: 0, r: 0 });
    const b = setCell(
      setPattern(setBackground(addItem(emptyBoard(), table), "#2a5a43"), "chalk"),
      { c: 0, r: 4 },
      "below",
    );
    const grown = changeTable(b, table.id, (t) => insertTableRow(insertTableRow(t, 1), 1));
    expect(grown).toMatchObject({ background: "#2a5a43", pattern: "chalk" });
  });

  it("stays when the content changes, and isn't copied with it", () => {
    const b = setBackground(setCell(emptyBoard(), { c: 0, r: 0 }, "Hi"), "#0f1c33");
    const area = rectOf({ c: 0, r: 0 }, { c: 1, r: 1 });
    expect(copyClip(b, area)).not.toHaveProperty("background");
    const clip = copyClip(b, area);
    const changed = [
      setCell(b, { c: 1, r: 1 }, "x"),
      deleteRect(b, area),
      addItem(b, button()),
      addAll(b, clipAt(clip, { c: 5, r: 5 })),
      moveRect(b, area, 2, 2),
      pasteRows(b, { c: 3, r: 3 }, [["a", "b"]]),
    ];
    for (const next of changed) expect(next.background).toBe("#0f1c33");
  });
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

describe("moving things about (T-354)", () => {
  const at = (cells: Record<string, string>, ...items: ReturnType<typeof button>[]) => ({
    cells,
    items,
  });
  const area = rectOf({ c: 0, r: 0 }, { c: 1, r: 1 });

  it("moves or copies text and the items wholly inside", () => {
    const inside = button({ id: "in", c: 0, r: 1, w: 2, h: 1 });
    const half = button({ id: "half", c: 1, r: 0, w: 3, h: 1 });
    const b = at({ "0,0": "a", "5,5": "far" }, inside, half);
    const moved = moveRect(b, area, 3, 4);
    expect(moved.cells).toEqual({ "3,4": "a", "5,5": "far" });
    expect(moved.items.map((i) => [i.id, i.c, i.r])).toEqual([
      ["in", 3, 5],
      ["half", 1, 0],
    ]);
    const copied = moveRect(b, area, 3, 4, true);
    expect(copied.cells).toEqual({ "0,0": "a", "3,4": "a", "5,5": "far" });
    expect(copied.items).toHaveLength(3);
    expect(new Set(copied.items.map((i) => i.id)).size).toBe(3);
  });

  it("settles below text and items instead of covering them", () => {
    const b = at({ "0,0": "a", "4,0": "b" }, button({ id: "x", c: 3, r: 1, w: 4, h: 1 }));
    const one = rectOf({ c: 0, r: 0 }, { c: 0, r: 0 });
    expect(clearDrop(b, one, 4, 0)).toBe(2); // on "b", then on the button, then free
    expect(clearDrop(b, one, 8, 0)).toBe(0);
    expect(clearDrop(b, one, 0, 0)).toBe(0); // its own place
  });

  it("clears an area, and finds room for something new", () => {
    const b = at({ "0,0": "a", "3,3": "c" }, button({ id: "in", c: 0, r: 1, w: 2, h: 1 }));
    expect(deleteRect(b, area)).toEqual({ cells: { "3,3": "c" }, items: [] });
    expect(freeSpot(b, { c: 0, r: 0 }, 2, 1)).toEqual({ c: 0, r: 2 });
    expect(freeSpot(b, { c: 9, r: 9 }, 2, 1)).toEqual({ c: 9, r: 9 });
  });

  it("finds the edges of everything", () => {
    expect(contentBounds(emptyBoard())).toBeNull();
    const b = at({ "-2,1": "a" }, button({ id: "x", c: 3, r: 4, w: 4, h: 2 }));
    expect(contentBounds(b)).toEqual({ c0: -2, r0: 1, c1: 6, r1: 5 });
  });

  it("carries text and items through the clipboard, with new ids", () => {
    const b = at({ "0,0": "a" }, button({ id: "in", c: 0, r: 1, w: 2, h: 1 }));
    const clip = parseClip(JSON.stringify(copyClip(b, area)))!;
    const pasted = addAll(b, clipAt(clip, { c: 10, r: 10 }));
    expect(pasted.cells).toEqual({ "0,0": "a", "10,10": "a" });
    expect(pasted.items[1]).toMatchObject({ c: 10, r: 11 });
    expect(pasted.items[1]!.id).not.toBe("in");
    expect(parseClip("not json")).toBeNull();
  });

  it("knows which text is over a cell, and how far text may run", () => {
    const index = indexCells({ "0,0": "a long line of text", "6,0": "stop", "0,3": "x" });
    expect(textOver(index, { c: 3, r: 0 })).toEqual({ c: 0, r: 0 });
    expect(textOver(index, { c: 6, r: 0 })).toEqual({ c: 6, r: 0 });
    expect(textOver(index, { c: 3, r: 3 })).toBeNull();
    expect(textOver(index, { c: 0, r: 1 })).toBeNull();
    const shown = shownCells(index, [button({ id: "b", c: 4, r: 0, w: 1, h: 1 })], {
      c0: 0,
      r0: 0,
      c1: 9,
      r1: 1,
    });
    expect(shown.map(({ c, r, span }) => [c, r, span])).toEqual([
      [0, 0, 4], // stops at the button
      [6, 0, MAX_SPAN],
    ]);
  });

  it("makes room when a table grows, and only when it has to", () => {
    const t = { ...newTable({ c: 0, r: 0 }, 2, 2), id: "t" };
    const b = { cells: { "0,2": "under", "0,4": "lower", "20,2": "beside" }, items: [t] };
    const grown = changeTable(b, "t", (x) => insertTableRow(x, 2));
    expect(grown.cells).toEqual({ "0,3": "under", "0,5": "lower", "20,2": "beside" });
    const free = { cells: { "0,4": "lower" }, items: [t] };
    expect(changeTable(free, "t", (x) => insertTableRow(x, 2)).cells).toEqual({ "0,4": "lower" });
    const right = changeTable({ cells: { "8,1": "r" }, items: [t] }, "t", (x) =>
      insertTableCol(x, 2),
    );
    expect(right.cells).toEqual({ "12,1": "r" });
  });
});

describe("cells that reach down (T-356)", () => {
  it("are drawn while their top is above the screen", () => {
    const index = indexCells({ "0,0": "![[Plan]]", "4,0": "beside" }, (t) =>
      t[0] === "!" ? 20 : 1,
    );
    const v = { c0: 0, c1: 20, r0: 10, r1: 30 };
    expect(shownCells(index, [], v)).toEqual([{ c: 0, r: 0, text: "![[Plan]]", span: 4 }]);
    expect(shownCells(index, [], { ...v, r0: 20 })).toEqual([]);
  });
});

describe("elements (T-359)", () => {
  const at = { c: 0, r: 0, w: 8, h: 1 };
  const sw = (id: string, r: number, value: number): BoardItem => ({
    ...newControl("switch", { id, ...at, r }),
    value,
  });
  const section = (id: string, r: number, h: number): BoardItem => ({
    id,
    kind: "section",
    c: 0,
    r,
    w: 12,
    h,
    label: id,
    color: "blue",
  });

  it("round-trips them, and only a file that has them needs the new version", () => {
    const plain = setCell(emptyBoard(), { c: 0, r: 0 }, "x");
    expect(JSON.parse(serializeBoard(plain))).toMatchObject({ version: 1 });
    let b = plain;
    for (const id of [
      "switch",
      "slider",
      "progress",
      "choice",
      "rating",
      "counter",
      "date",
      "timer",
    ])
      b = addItem(b, newControl(id as ControlType, { id, ...at, r: 2 }));
    b = addItem(b, { id: "n", kind: "sticky", ...at, h: 4, text: "a\nb", color: "yellow" });
    b = addItem(b, { id: "l", kind: "line", ...at, color: "red", dashed: true });
    b = setPattern(addItem(b, section("s", 0, 5)), "grid");
    const text = serializeBoard(b);
    expect(JSON.parse(text)).toMatchObject({ version: 2, pattern: "grid" });
    expect(parseBoard(text)).toEqual(b);
  });

  it("brings values back within their limits", () => {
    const item = { id: "r", kind: "control", control: "rating", ...at, max: 5, value: 99 };
    const b = parseBoard(JSON.stringify({ type: "axboard", version: 2, cells: {}, items: [item] }));
    expect(b.items[0]).toMatchObject({ value: 5, max: 5 });
  });

  it("counts the checkboxes and switches in the bar's own section, or on the page", () => {
    const bar = (id: string, r: number) => ({
      ...newControl("progress", { id, ...at, r }),
      auto: true,
    });
    const b = {
      ...emptyBoard(),
      cells: { "0,2": "- [x] a\n- [ ] b", "0,22": "- [x] elsewhere" },
      items: [section("s", 0, 10), bar("in", 1), sw("w", 4, 1), sw("far", 24, 0), bar("out", 30)],
    };
    const [, inside, , , outside] = b.items;
    expect(taskProgress(b, inside as ControlItem)).toEqual({ done: 2, total: 3 });
    expect(taskProgress(b, outside as ControlItem)).toEqual({ done: 3, total: 5 });
  });

  it("copies a section with what is in it", () => {
    const b = {
      ...emptyBoard(),
      cells: { "1,2": "in", "1,20": "out" },
      items: [section("s", 0, 6), sw("w", 3, 1)],
    };
    const clip = copyClip(b, b.items[0]!);
    expect(clip.items).toHaveLength(2);
    expect(Object.values(clip.cells)).toEqual(["in"]);
  });
});
