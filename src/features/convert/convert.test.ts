import { describe, expect, it } from "vitest";
import { emptyBoard, parseBoard, serializeBoard } from "../../lib/board";
import { newControl } from "../../lib/boardControls";
import { type CanvasElement, emptyCanvas, parseCanvas, serializeCanvas } from "../../lib/canvas";
import { emptySheet, parseSheet, parseWorkbook, serializeSheet } from "../../lib/formula/sheet";
import { applyOps } from "../canvas/canvasOps";
import { type ConvertHost, type ConvertKind, convertText, wrapLine } from "./convert";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const files: Record<string, string> = {
  Biology: "School/Biology.md",
  "School/Biology": "School/Biology.md",
  "School/Biology.md": "School/Biology.md",
};
const host = (over: Partial<ConvertHost> = {}): ConvertHost => ({
  media: (t) =>
    /^(Attachments\/)?(cell|leaf)\.png$/.test(t) ? `Attachments/${t.slice(-8)}` : null,
  link: (t) => Promise.resolve(files[t] ?? null),
  image: () => Promise.resolve({ dataUrl: PNG, w: 200, h: 100 }),
  size: () => Promise.resolve({ w: 320, h: 160 }),
  saveImage: () => Promise.resolve("Attachments/Pasted.png"),
  embed: (p) => `![[${p.slice(p.lastIndexOf("/") + 1)}]]`,
  ...over,
});
const convert = (from: ConvertKind, to: ConvertKind, text: string, over?: Partial<ConvertHost>) =>
  convertText(from, to, text, host(over));

const NOTE = `# Cells

Every living thing is made of **cells**.

- Plant
  - Has a wall
- [x] Animal

| Part    | Job    |
| ------- | ------ |
| Nucleus | Holds DNA |
| Wall    | Protects |

![[cell.png]] ![[leaf.png]]

![[Biology]]

\`\`\`js
const a = 1;

const b = 2;
\`\`\`
`;

const canvasOf = (ops: Record<string, unknown>[], extra: CanvasElement[] = []) => {
  const { elements, problems } = applyOps([], ops, { noteOk: (path) => ({ path }) });
  expect(problems).toEqual([]);
  return serializeCanvas({ ...emptyCanvas(), elements: [...elements, ...extra] });
};
const textsOf = (canvas: string) =>
  parseCanvas(canvas)
    .elements.filter((e) => e.type === "text")
    .map((e) => String(e.originalText));

describe("from a note", () => {
  it("becomes a grid: headings bold, tables in cells, lists by column", async () => {
    const { text, skipped } = await convert("markdown", "grid", NOTE);
    const s = parseSheet(text);
    expect(s.cells.A1).toBe("Cells");
    expect(s.formats.A1).toMatchObject({ bold: true });
    expect(s.cells.A2).toBe("Every living thing is made of cells.");
    expect(s.cells).toMatchObject({ A4: "Plant", B5: "Has a wall", A6: "☑ Animal" });
    expect(s.cells).toMatchObject({ A8: "Part", B8: "Job", A9: "Nucleus", B10: "Protects" });
    expect(s.formats.B8).toMatchObject({ bold: true });
    expect(Object.values(s.cells)).toContain("const b = 2;");
    expect(Object.values(s.cells).join()).not.toContain("```");
    expect(skipped).toEqual(["1 link (its text is kept)"]);
  });

  it("runs a long paragraph over several rows of a grid", async () => {
    const { text } = await convert("markdown", "grid", "word ".repeat(30).trim());
    const cells = Object.values(parseSheet(text).cells);
    expect(cells).toHaveLength(3);
    expect(cells.join(" ")).toBe("word ".repeat(30).trim());
  });

  it("keeps code as it is", async () => {
    const { text } = await convert("markdown", "grid", "```py\n# note\n  - x\n=1\n```");
    expect(parseSheet(text).cells).toEqual({ A1: "# note", A2: "  - x", A3: " =1" });
    expect(parseSheet(text).formats).toEqual({});
  });

  it("text that starts with = stays text", async () => {
    const { text } = await convert("markdown", "grid", "=SUM is a function");
    expect(parseSheet(text).cells.A1).toBe(" =SUM is a function");
  });

  it("becomes a board, and back into the same note", async () => {
    const { text, skipped } = await convert("markdown", "board", NOTE);
    const b = parseBoard(text);
    expect(skipped).toEqual([]);
    expect(b.cells["1,1"]).toBe("# Cells");
    // A nested item is a column to the right of the one it's under.
    expect(b.cells).toMatchObject({
      "1,5": "- Plant",
      "2,6": "- Has a wall",
      "1,7": "- [x] Animal",
    });
    expect(b.items.map((i) => i.kind)).toEqual(["table", "image", "image", "button"]);
    const [, one, two] = b.items;
    expect(two).toMatchObject({ r: one!.r, src: "Attachments/leaf.png" });
    expect(two!.c).toBeGreaterThan(one!.c + one!.w - 1);

    const back = (await convert("board", "markdown", text)).text;
    expect(back).toContain("# Cells\n\nEvery living thing is made of **cells**.");
    expect(back).toContain("- Plant\n  - Has a wall\n- [x] Animal");
    expect(back).toMatch(/\| Nucleus \| Holds DNA \|/);
    expect(back).toContain("![[cell.png]] ![[leaf.png]]");
    expect(back).toContain("[[School/Biology|Biology]]");
    expect(back).toContain("```js\nconst a = 1;\n\nconst b = 2;\n```");
  });

  it("becomes a canvas without overlaps: text, table boxes, pictures and a card", async () => {
    const { text, skipped } = await convert("markdown", "canvas", NOTE);
    expect(skipped).toEqual([]);
    const c = parseCanvas(text);
    expect(textsOf(text)).toEqual(
      expect.arrayContaining(["Cells", "• Plant\n    • Has a wall\n☑ Animal", "Nucleus"]),
    );
    const images = c.elements.filter((e) => e.type === "image");
    expect(images).toHaveLength(2);
    expect(Object.keys(c.files).sort()).toEqual(images.map((e) => e.fileId).sort());
    expect(images[0]!.y).toBe(images[1]!.y);
    expect(c.elements.some((e) => e.link === "axis:School/Biology.md")).toBe(true);
    // Going back finds the same pictures, not new copies.
    const back = (await convert("canvas", "markdown", text)).text;
    expect(back).toContain("![[cell.png]] ![[leaf.png]]");
    // Everything but labels inside their boxes keeps clear of the rest.
    const boxes = c.elements
      .filter((e) => !e.containerId)
      .map((e) => e as unknown as { x: number; y: number; width: number; height: number });
    boxes.forEach((a, i) =>
      boxes.slice(i + 1).forEach((b) => {
        const apart =
          a.x + a.width <= b.x + 1 ||
          b.x + b.width <= a.x + 1 ||
          a.y + a.height <= b.y + 1 ||
          b.y + b.height <= a.y + 1;
        expect(apart).toBe(true);
      }),
    );
  });

  it("keeps properties as a table, but not the AI access mark", async () => {
    const note = "---\nstatus: done\ntags: [a, b]\nai-access: never\n---\nText\n";
    const b = parseBoard((await convert("markdown", "board", note)).text);
    expect(b.items[0]).toMatchObject({
      kind: "table",
      cells: [
        ["Property", "Value"],
        ["status", "done"],
        ["tags", "a, b"],
      ],
    });
    expect(JSON.stringify(b)).not.toContain("ai-access");
  });

  it("keeps frontmatter it can't read", async () => {
    const b = parseBoard((await convert("markdown", "board", "---\na: [1\n---\nText\n")).text);
    expect(b.cells["1,1"]).toBe("```yaml\na: [1\n```");
  });

  it("leaves an embed whose file is missing as it is written", async () => {
    const { text } = await convert("markdown", "board", "![[gone.png]]");
    expect(parseBoard(text).cells["1,1"]).toBe("![[gone.png]]");
  });

  it("counts a picture that can't be read", async () => {
    const r = await convert("markdown", "canvas", "![[cell.png]]", {
      image: () => Promise.resolve(null),
    });
    expect(r.skipped).toEqual(["1 picture"]);
  });
});

describe("from a grid", () => {
  const grid = serializeSheet({
    ...emptySheet(),
    cells: {
      A1: "Budget",
      A3: "Item",
      B3: "Cost",
      A4: "Food | drink",
      B4: "20",
      A5: "Total",
      B5: "=B4*2",
    },
    formats: { A1: { bold: true } },
  });

  it("becomes a note: a title, and a table with formula results", async () => {
    const { text, skipped } = await convert("grid", "markdown", grid);
    expect(text.split("\n").map((l) => l.replace(/ +/g, " "))).toEqual([
      "## Budget",
      "",
      "| Item | Cost |",
      expect.stringMatching(/^\| -+ \| -+ \|$/),
      "| Food \\| drink | 20 |",
      "| Total | 40 |",
      "",
    ]);
    expect(skipped).toEqual(["1 formula (its result is kept)"]);
  });

  it("becomes a table on a board and boxes on a canvas", async () => {
    const b = parseBoard((await convert("grid", "board", grid)).text);
    expect(b.items).toHaveLength(1);
    expect(b.items[0]).toMatchObject({ kind: "table", h: 5 });
    const { text } = await convert("grid", "canvas", grid);
    expect(textsOf(text)).toEqual(expect.arrayContaining(["Budget", "Total", "40"]));
  });

  it("wraps long cells in their boxes, and makes ticked cells tasks", async () => {
    const long = "Protects the cell from damage that comes from outside";
    const g = serializeSheet({ ...emptySheet(), cells: { A1: "☑ Done", A3: "Wall", B3: long } });
    const canvas = (await convert("grid", "canvas", g)).text;
    const label = parseCanvas(canvas).elements.find((e) => e.originalText === long)!;
    expect(String(label.text).split("\n").length).toBeGreaterThan(1);
    expect((await convert("grid", "markdown", g)).text).toContain("- [x] Done\n\n| Wall");
  });

  it("names each sheet of a workbook", async () => {
    const book = JSON.stringify({
      version: 2,
      sheets: [
        { name: "May", cells: { A1: "x" } },
        { name: "June", cells: { A1: "y" } },
      ],
    });
    expect((await convert("grid", "markdown", book)).text).toBe("# May\n\nx\n\n# June\n\ny\n");
  });

  it("splits a table longer than a board holds, and draws a big one as text", async () => {
    const cells: Record<string, string> = {};
    for (let r = 1; r <= 1200; r++) cells[`A${r}`] = `row ${r}`;
    const long = serializeSheet({ ...emptySheet(), rows: 1200, cells });
    const b = parseBoard((await convert("grid", "board", long)).text);
    expect(b.items.map((i) => [i.r, i.h])).toEqual([
      [1, 500],
      [501, 500],
      [1001, 200],
    ]);
    const all = textsOf((await convert("grid", "canvas", long)).text);
    expect(all).toHaveLength(3);
    expect(all.join("\n").split("\n")).toHaveLength(1200);
  });
});

describe("from a board", () => {
  const board = serializeBoard({
    cells: { "2,1": "## Plan", "2,3": "one", "2,4": "two [[Biology]]", "9,3": "side" },
    items: [
      {
        id: "b",
        kind: "button",
        c: 2,
        r: 8,
        w: 4,
        h: 1,
        label: "Site",
        color: "accent",
        action: { type: "url", url: "https://example.com" },
      },
      {
        id: "k",
        kind: "button",
        c: 2,
        r: 10,
        w: 4,
        h: 1,
        label: "Run",
        color: "accent",
        action: { type: "command", id: "daily" },
      },
    ],
  });

  it("becomes a note, and counts a command a link can't run", async () => {
    const { text, skipped } = await convert("board", "markdown", board);
    expect(text).toContain("## Plan\n\n| one");
    expect(text).toContain("[Site](https://example.com)");
    expect(text).toContain("\nRun\n");
    expect(skipped).toEqual(["1 button command"]);
  });

  it("becomes a grid with only the columns in use", async () => {
    const s = parseSheet((await convert("board", "grid", board)).text);
    expect(s.cells).toMatchObject({
      A1: "Plan",
      A3: "one",
      B3: "side",
      A4: "two Biology",
      A6: "Site",
    });
  });

  it("keeps places and links on a canvas", async () => {
    const c = parseCanvas((await convert("board", "canvas", board)).text);
    const site = c.elements.find((e) => e.link === "https://example.com");
    expect(site).toMatchObject({ type: "rectangle", x: 64, y: 256 });
  });
});

describe("from a canvas", () => {
  it("turns joined shapes into a flowchart and keeps the rest as text", async () => {
    const canvas = canvasOf([
      { op: "add", id: "t", type: "text", text: "My plan", fontSize: 36, x: 0, y: 0 },
      { op: "add", id: "a", type: "rectangle", text: "Start", x: 0, y: 100 },
      { op: "add", id: "b", type: "diamond", text: "Done?", x: 0, y: 300 },
      { op: "arrow", from: "a", to: "b", label: "then" },
      { op: "add", id: "n", type: "text", text: "• later\n☐ check", x: 0, y: 600 },
    ]);
    const { text, skipped } = await convert("canvas", "markdown", canvas);
    expect(text).toBe(
      [
        "# My plan",
        "",
        "```mermaid",
        "flowchart TD",
        '  n0["Start"]',
        '  n1{"Done?"}',
        '  n0 -->|"then"| n1',
        "```",
        "",
        "- later",
        "- [ ] check",
        "",
      ].join("\n"),
    );
    expect(skipped).toEqual([]);
  });

  it("saves its pictures, links its cards, and counts what can't be kept", async () => {
    const canvas = JSON.stringify({
      ...emptyCanvas(),
      elements: [
        { id: "p", type: "freedraw", x: 0, y: 0, width: 5, height: 5 },
        { id: "i", type: "image", fileId: "f", x: 0, y: 0, width: 320, height: 160 },
        { id: "gone", type: "text", text: "deleted", isDeleted: true, x: 0, y: 0 },
        { id: "c", type: "embeddable", link: "axis:School/Biology.md", x: 0, y: 320 },
        { id: "l", type: "line", x: 0, y: 400 },
      ],
      files: { f: { id: "f", dataURL: PNG } },
    });
    const { text, skipped } = await convert("canvas", "markdown", canvas);
    expect(text).toBe("![[Pasted.png]]\n\n[[School/Biology|Biology]]\n");
    expect(skipped).toEqual(["1 pen stroke", "1 line"]);
  });

  it("finds a table it drew, and gives it back to a grid", async () => {
    const grid = serializeSheet({
      ...emptySheet(),
      cells: { A1: "Item", B1: "Cost", A2: "Food", B2: "20", A3: "Rent" },
    });
    const canvas = (await convert("grid", "canvas", grid)).text;
    const back = parseSheet((await convert("canvas", "grid", canvas)).text);
    expect(back.cells).toEqual({ A1: "Item", B1: "Cost", A2: "Food", B2: "20", A3: "Rent" });
  });

  it("doesn't put two texts in one cell", async () => {
    const canvas = canvasOf([
      { op: "add", type: "text", text: "one", x: 0, y: 0 },
      { op: "add", type: "text", text: "two", x: 2, y: 2 },
    ]);
    const b = parseBoard((await convert("canvas", "board", canvas)).text);
    expect(b.cells).toEqual({ "1,1": "one", "1,2": "two" });
  });
});

const KINDS: ConvertKind[] = ["markdown", "grid", "canvas", "board"];

it("converts empty files, and rejects ones it can't read", async () => {
  for (const from of KINDS)
    for (const to of KINDS) {
      if (from === to) continue;
      const { text, skipped } = await convert(from, to, "");
      expect(skipped).toEqual([]);
      if (to === "grid") expect(parseWorkbook(text).sheets[0]!.cells).toEqual({});
      else if (to === "canvas") expect(parseCanvas(text).elements).toEqual([]);
      else if (to === "board") expect(parseBoard(text)).toEqual({ cells: {}, items: [] });
      else expect(text).toBe("");
    }
  for (const from of KINDS.slice(1))
    await expect(convert(from, "markdown", "{oops")).rejects.toThrow();
});

it("wraps at spaces, keeping links and indents whole", () => {
  expect(wrapLine("short", 20)).toEqual(["short"]);
  expect(wrapLine("  - one two [[A long note|name]] three", 14)).toEqual([
    "  - one two",
    "  [[A long note|name]]",
    "  three",
  ]);
});

describe("line spacing on a freeform (T-359)", () => {
  const cellsOf = async (note: string, over?: Partial<ConvertHost>) => {
    const b = parseBoard((await convert("markdown", "board", note, over)).text);
    return Object.fromEntries(
      Object.entries(b.cells).map(([k, v]) => [Number(k.split(",")[1]), v.split("\n")[0]]),
    );
  };

  it("leaves as many rows free as the note has blank lines", async () => {
    expect(await cellsOf("# Title\nRight below.\n\n## Next\n\n\n- one\n- two\nafter")).toEqual({
      1: "# Title",
      2: "Right below.",
      4: "## Next",
      7: "- one",
      8: "- two",
      9: "after",
    });
  });

  it("keeps a paragraph's lines together in one cell, wrapped ones too", async () => {
    const long = "word ".repeat(40).trim();
    const b = parseBoard((await convert("markdown", "board", `${long}\nmore\n\nnext`)).text);
    const [first] = Object.values(b.cells);
    expect(first!.split("\n")).toHaveLength(4);
    expect(first!.replace(/\n/g, " ")).toBe(`${long} more`);
    // Four lines as close as a note's reach down three rows, then one is free.
    expect(b.cells["1,5"]).toBe("next");
    const back = (await convert("board", "markdown", serializeBoard(b))).text;
    expect(back).toBe(`${first}\n\nnext\n`);
  });

  it("leaves the room a diagram, code or callout takes when it is drawn", async () => {
    const code = `\`\`\`js\n${"x\n".repeat(10)}\`\`\``;
    expect(await cellsOf(`${code}\n\nend`)).toMatchObject({ 1: "```js", 10: "end" });
    const diagram = "```mermaid\nflowchart TD\n A-->B\n```\n\nend";
    const over = { diagram: () => Promise.resolve({ w: 100, h: 602 }) };
    expect(await cellsOf(diagram, over)).toMatchObject({ 22: "end" });
    expect(await cellsOf("> [!tip] Title\n> one\n\nend")).toMatchObject({ 6: "end" });
  });

  it("makes a divider of a line across the note, and gives it back", async () => {
    const { text } = await convert("markdown", "board", "a\n\n---\n\nb");
    const b = parseBoard(text);
    expect(b.items).toMatchObject([{ kind: "line", r: 3 }]);
    expect((await convert("board", "markdown", text)).text).toBe("a\n\n---\n\nb\n");
  });
});

describe("a freeform's elements (T-359)", () => {
  const at = { c: 1, r: 1, w: 8, h: 1 };
  const board = serializeBoard({
    ...emptyBoard(),
    cells: { "1,3": "- [ ] read", "20,2": "beside" },
    items: [
      { id: "s", kind: "section", c: 0, r: 0, w: 12, h: 8, label: "Plan", color: "blue" },
      { ...newControl("switch", { id: "w", ...at, r: 2 }), label: "Ready", value: 1 },
      { ...newControl("rating", { id: "r", ...at, r: 5 }), label: "Fun", value: 2 },
      { id: "n", kind: "sticky", ...at, c: 20, r: 4, h: 4, text: "- a\nb", color: "red" },
    ],
  });

  it("become text in a note, a section as a heading with what is in it", async () => {
    const { text, skipped } = await convert("board", "markdown", board);
    expect(skipped).toEqual([]);
    expect(text).toBe(
      "## Plan\n\n- [x] Ready\n- [ ] read\n\nFun: ★★☆☆☆\n\nbeside\n\n> [!note]\n> - a\n>\n> b\n",
    );
  });

  it("are drawn on a canvas and written in a grid", async () => {
    const canvas = await convert("board", "canvas", board);
    expect(canvas.skipped).toEqual([]);
    expect(textsOf(canvas.text)).toEqual(expect.arrayContaining(["Plan", "Fun: ★★☆☆☆"]));
    const grid = await convert("board", "grid", board);
    const cells = Object.values(parseSheet(grid.text).cells);
    expect(cells).toEqual(expect.arrayContaining(["Plan", "☑ Ready", "Fun: ★★☆☆☆"]));
  });
});
