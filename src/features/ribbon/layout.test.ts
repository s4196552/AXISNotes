import { Star } from "lucide-react";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, mergeConfig } from "../../app/config";
import {
  addDivider,
  folderName,
  groupWith,
  moveBeside,
  moveEntry,
  ribbonEntries,
  shownLayout,
  ungroup,
  visibleEntries,
  type RibbonLayout,
} from "./layout";

const item = (id: string, source = "AXISNotes", available?: () => boolean) => ({
  id,
  label: id,
  Icon: Star,
  source,
  run: () => {},
  available,
});
const folder = (items: string[], name = "F") => ({ name, items, color: "", open: false });
const shape = (l: RibbonLayout) => ({
  order: l.order,
  folders: Object.fromEntries(Object.entries(l.folders).map(([k, f]) => [k, f.items])),
});

describe("ribbon layout (T-330)", () => {
  const all = [item("a"), item("b"), item("c"), item("d")];

  it("lists buttons, dividers and folders in order; new buttons follow; folder buttons leave the top", () => {
    const layout = {
      order: ["divider:1", "folder:x", "a", "divider:2"],
      folders: { "folder:x": folder(["c", "b"]) },
    };
    const es = ribbonEntries(all, layout, DEFAULT_CONFIG);
    expect(es.map((e) => e.id)).toEqual(["divider:1", "folder:x", "a", "divider:2", "d"]);
    const f = es[1]!;
    expect(f.kind === "folder" && f.items.map((i) => i.id)).toEqual(["c", "b"]);
    // A folder missing from `order` is ignored: its buttons show in the ribbon.
    const orphan = ribbonEntries(
      all,
      { order: [], folders: { "folder:y": folder(["a", "b"]) } },
      DEFAULT_CONFIG,
    );
    expect(orphan.map((e) => e.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("shows back-to-back dividers once, and drops folders with nothing to show", () => {
    const layout = {
      order: ["divider:1", "a", "divider:2", "divider:3", "folder:x", "divider:4", "b"],
      folders: { "folder:x": folder(["c", "d"]) },
    };
    const es = ribbonEntries(all, layout, DEFAULT_CONFIG);
    expect(visibleEntries(es, ["c", "d", "b"]).map((e) => e.id)).toEqual([
      "divider:1",
      "a",
      "divider:2",
    ]);
    expect(visibleEntries(es, ["c"]).map((e) => e.id)).toEqual([
      "divider:1",
      "a",
      "divider:2",
      "folder:x",
      "divider:4",
      "b",
    ]);
  });

  it("makes a folder from two buttons in the target's place, and adds to folders", () => {
    let l: RibbonLayout = { order: ["a", "b", "c", "d"], folders: {} };
    l = groupWith(l, "c", "a", "Folder");
    const [fid] = Object.keys(l.folders);
    expect(shape(l)).toEqual({ order: [fid, "b", "d"], folders: { [fid!]: ["a", "c"] } });
    expect(l.folders[fid!]!.name).toBe("Folder");
    // Onto the folder: in at the end. Onto a button in it: in after that button.
    l = groupWith(l, "d", fid!, "x");
    l = groupWith(l, "b", "a", "x");
    expect(shape(l)).toEqual({ order: [fid], folders: { [fid!]: ["a", "b", "c", "d"] } });
    // Dividers and folders never go into folders.
    expect(groupWith(l, "divider:1", "a", "x")).toBe(l);
  });

  it("takes buttons out of folders, and a folder left with one button goes", () => {
    let l: RibbonLayout = {
      order: ["folder:x", "d"],
      folders: { "folder:x": folder(["a", "b", "c"]) },
    };
    l = moveBeside(l, "a", "d", true);
    expect(shape(l)).toEqual({
      order: ["folder:x", "d", "a"],
      folders: { "folder:x": ["b", "c"] },
    });
    l = moveBeside(l, "b", "folder:x", false);
    expect(shape(l)).toEqual({ order: ["b", "c", "d", "a"], folders: {} });
  });

  it("moves within a folder, and keeps folders and dividers out of folders", () => {
    let l: RibbonLayout = {
      order: ["divider:1", "folder:x", "d"],
      folders: { "folder:x": folder(["a", "b", "c"]) },
    };
    l = moveBeside(l, "a", "c", true);
    expect(l.folders["folder:x"]!.items).toEqual(["b", "c", "a"]);
    // A divider asked into a folder goes before it.
    l = moveEntry(l, "divider:1", { folder: "folder:x", before: null });
    expect(l.order).toEqual(["divider:1", "folder:x", "d"]);
    l = moveBeside(l, "folder:x", "d", true);
    expect(l.order).toEqual(["divider:1", "d", "folder:x"]);
    expect(moveBeside(l, "folder:x", "folder:x", true)).toBe(l);
  });

  it("adds dividers and ungroups folders in place", () => {
    let l: RibbonLayout = {
      order: ["a", "folder:x", "d"],
      folders: { "folder:x": folder(["b", "c"]) },
    };
    l = addDivider(l, "d");
    expect(l.order[2]).toMatch(/^divider:/);
    l = ungroup(l, "folder:x");
    expect(shape(l).order.filter((x) => !x.startsWith("divider:"))).toEqual(["a", "b", "c", "d"]);
    expect(l.folders).toEqual({});
  });

  it("keeps an unavailable plugin's saved place and folder membership", () => {
    const plugin = item("p", "Plug", () => false);
    const saved = { order: ["a", "folder:x", "p"], folders: { "folder:x": folder(["b", "q"]) } };
    const es = ribbonEntries([...all, plugin], saved, DEFAULT_CONFIG);
    const shown = shownLayout(es, saved);
    expect(shown.order).toEqual(["a", "folder:x", "c", "d", "p"]);
    expect(shown.folders["folder:x"]!.items).toEqual(["b", "q"]);
  });

  it("names a new folder after its plugin, else Folder, numbered when taken", () => {
    const l = { order: ["folder:x"], folders: { "folder:x": folder(["a", "b"], "Folder") } };
    expect(folderName([item("h1", "AXIS Hub"), item("h2", "AXIS Hub")], l)).toBe("AXIS Hub");
    expect(folderName([item("a"), item("b")], l)).toBe("Folder 2");
    expect(folderName([item("a")], { order: [], folders: {} })).toBe("Folder");
  });

  it("loads only well-formed folders from a hand-edited settings file", () => {
    const c = mergeConfig({
      ribbon: {
        order: ["folder:a"],
        folders: {
          "folder:a": { name: "Mine", items: ["x", 3, ""], color: "red", open: true },
          bad: { name: "No", items: [] },
          "folder:b": { name: "No items" },
        },
      },
    });
    expect(c.ribbon.folders).toEqual({
      "folder:a": { name: "Mine", items: ["x"], color: "", open: true },
    });
    expect(mergeConfig({}).ribbon.folders).toEqual({});
  });
});
