import { describe, expect, it } from "vitest";
import { commandIcon } from "../commands/commandIcons";
import { nodeIcon } from "../graph/nodeIcons";
import { kindIcon } from "../tabs/tabInfo";
import { BoardIcon, DrawingIcon, fileIcon, GridIcon, NoteIcon } from "./fileIcons";

const FILES = [
  ["School/Biology.md", NoteIcon],
  ["Budget.axgrid", GridIcon],
  ["Plan.axboard", BoardIcon],
  ["Sketch.axcanvas", DrawingIcon],
] as const;

describe("file icons", () => {
  it.each(FILES)("shows one icon for %s in the file tree, tabs and graph", (path, icon) => {
    expect(fileIcon(path)).toBe(icon);
    expect(kindIcon({ view: "note", path })).toBe(icon);
    expect(nodeIcon(path, {}).kind).toBe(icon);
  });

  it("leaves other files to their own icons", () => {
    for (const path of ["Photo.png", "Paper.pdf", "Films.base", "Archive.zip", "noext"]) {
      expect(fileIcon(path)).toBeNull();
    }
  });

  it("gives the commands that make a file its icon", () => {
    expect(commandIcon("new-grid")).toBe(GridIcon);
    expect(commandIcon("new-board")).toBe(BoardIcon);
    expect(commandIcon("new-canvas")).toBe(DrawingIcon);
  });
});
