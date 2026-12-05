import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { wikiContents, wikiLayout } from "./wikiLayout";

// T-308: the Wiki layout's Contents box.

const PAGE = [
  "---", // 1
  "axis-style: wiki", // 2
  "---", // 3
  "# Mitosis", // 4
  "", // 5
  "Lead text.", // 6
  "", // 7
  "## Overview", // 8
  "### Phases", // 9
  "#### Prophase", // 10
  "### [[Cytokinesis|Splitting]]", // 11
  "## See *also*", // 12
  "```md", // 13
  "## Not a heading", // 14
  "```", // 15
].join("\n");

const boxes = (doc: string) => {
  const s = EditorState.create({ doc, extensions: [wikiLayout] });
  const out: number[] = [];
  s.field(wikiLayout).between(0, s.doc.length, (from) => {
    out.push(s.doc.lineAt(from).number);
  });
  return out;
};

describe("wikiContents", () => {
  it("numbers the sections, leaving out the page title and code", () => {
    expect(wikiContents(PAGE)).toEqual([
      { number: "1", text: "Overview", depth: 0, line: 8 },
      { number: "1.1", text: "Phases", depth: 1, line: 9 },
      { number: "1.1.1", text: "Prophase", depth: 2, line: 10 },
      { number: "1.2", text: "Splitting", depth: 1, line: 11 },
      { number: "2", text: "See also", depth: 0, line: 12 },
    ]);
  });

  it("numbers by nesting, so a skipped heading level is still one step down", () => {
    const doc = "# A\n# B\n### B1\n# C";
    expect(wikiContents(doc).map((e) => e.number)).toEqual(["1", "1.1", "2"]);
    const skipped = "## A\n#### A1\n### A2\n## B";
    expect(wikiContents(skipped).map((e) => [e.number, e.depth])).toEqual([
      ["1", 0],
      ["1.1", 1],
      ["1.2", 1],
      ["2", 0],
    ]);
  });

  it("is empty with fewer than two sections", () => {
    expect(wikiContents("# Title\n\n## Only one\n")).toEqual([]);
    expect(wikiContents("Just text")).toEqual([]);
  });
});

describe("the Contents box", () => {
  it("sits above the first section on Wiki pages only", () => {
    expect(boxes(PAGE)).toEqual([8]);
    expect(boxes(PAGE.replace("axis-style: wiki", "axis-style: cornell"))).toEqual([]);
    expect(boxes(PAGE.replace("---\naxis-style: wiki\n---\n", ""))).toEqual([]);
  });

  it("follows edits", () => {
    const s = EditorState.create({ doc: PAGE, extensions: [wikiLayout] });
    const from = s.doc.line(7).from;
    const next = s.update({ changes: { from, insert: "## Introduction\n" } }).state;
    let line = 0;
    next.field(wikiLayout).between(0, next.doc.length, (f) => {
      line = next.doc.lineAt(f).number;
    });
    expect(line).toBe(7);
  });
});
