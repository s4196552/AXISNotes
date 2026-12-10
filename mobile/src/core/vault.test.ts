import { describe, expect, it } from "vitest";
import { walk } from "./fs";
import { MemoryFs } from "./memoryFs";
import { freePath, safeName } from "./paths";
import { parseQuery, search, snippet } from "./search";
import { Vault } from "./vault";
import { parseConfig } from "./vaultConfig";

const NOW = new Date(2026, 11, 9, 14, 5); // Wed 9 Dec 2026, 14:05 local

function seed() {
  let t = 1000;
  return new MemoryFs(
    {
      "School/Biology.md":
        "---\ntags: [science]\naliases: [Bio]\n---\n# Biology\n\nSee [[Cells]] and #study/exam.\n- [ ] Read chapter 2 📅 2026-12-10\n",
      "School/Cells.md":
        "Cells are small. Back to [[Biology#Intro|bio]].\n- [x] Draw a cell ✅ 2026-12-01\n",
      "Work/Cells.md": "Battery cells, not biology.\n",
      "Home.md":
        "Start: [[Bio]] and [[School/Cells]] and [[Missing]].\n```\n[[NotALink]] #nottag\n- [ ] not a task\n```\n",
      "Budget.axgrid": "{}",
      ".axisnotes/config.json": JSON.stringify({
        dailyNotes: { folder: "Journal", format: "YYYY/MM-DD" },
      }),
      ".trash/Old.md": "gone",
    },
    { now: () => t++ },
  );
}

describe("paths", () => {
  it("cleans names and finds free paths", () => {
    expect(safeName("  a/b: c?  ")).toBe("a b c");
    expect(safeName("...hidden")).toBe("hidden");
    expect(safeName("[[x]]")).toBe("x");
    const taken = new Set(["A.md", "A 2.md"]);
    expect(freePath("A.md", (p) => taken.has(p))).toBe("A 3.md");
    expect(freePath("B.md", (p) => taken.has(p))).toBe("B.md");
  });
});

describe("index", () => {
  it("skips hidden folders and keeps non-notes apart", async () => {
    const v = await Vault.open(seed(), () => NOW);
    expect([...v.index.notes.keys()].sort()).toEqual([
      "Home.md",
      "School/Biology.md",
      "School/Cells.md",
      "Work/Cells.md",
    ]);
    expect([...v.index.others.keys()]).toEqual(["Budget.axgrid"]);
    expect((await walk(v.fs)).some((e) => e.path.startsWith(".trash"))).toBe(false);
  });

  it("resolves links like Obsidian: alias, path, same folder first", async () => {
    const v = await Vault.open(seed(), () => NOW);
    expect(v.index.resolve("Bio")).toBe("School/Biology.md");
    expect(v.index.resolve("School/Cells")).toBe("School/Cells.md");
    expect(v.index.resolve("Cells", "School/Biology.md")).toBe("School/Cells.md");
    expect(v.index.resolve("Cells", "Work/x.md")).toBe("Work/Cells.md");
    expect(v.index.resolve("cells.md", "Work/x.md")).toBe("Work/Cells.md");
    expect(v.index.resolve("Missing")).toBeNull();
    // Grids, canvases and other files resolve by name with their extension.
    expect(v.index.resolveFile("budget.axgrid")).toBe("Budget.axgrid");
    expect(v.index.resolveFile("Budget")).toBeNull();
    expect(v.index.resolveFile("Bio.md")).toBeNull();
  });

  it("lists backlinks with their line, ignoring code", async () => {
    const v = await Vault.open(seed(), () => NOW);
    expect(v.index.backlinks("School/Biology.md")).toEqual([
      { path: "Home.md", context: "Start: [[Bio]] and [[School/Cells]] and [[Missing]]." },
      { path: "School/Cells.md", context: "Cells are small. Back to [[Biology#Intro|bio]]." },
    ]);
    expect(v.index.backlinks("Work/Cells.md")).toEqual([]);
  });

  it("counts nested tags for their parents and skips code", async () => {
    const v = await Vault.open(seed(), () => NOW);
    expect(v.index.tags()).toEqual([
      { tag: "science", count: 1 },
      { tag: "study", count: 1 },
      { tag: "study/exam", count: 1 },
    ]);
    expect(v.index.notesWithTag("#study").map((n) => n.path)).toEqual(["School/Biology.md"]);
  });

  it("gathers tasks, open first", async () => {
    const v = await Vault.open(seed(), () => NOW);
    expect(v.index.tasks().map((t) => [t.path, t.text, t.done, t.due])).toEqual([
      ["School/Biology.md", "Read chapter 2", false, "2026-12-10"],
      ["School/Cells.md", "Draw a cell", true, null],
    ]);
  });
});

describe("search", () => {
  it("parses operators and phrases", () => {
    expect(parseQuery('cells -battery tag:Study "small cell" #x path:School file:bio')).toEqual([
      { kind: "text", value: "cells", not: false },
      { kind: "text", value: "battery", not: true },
      { kind: "tag", value: "study", not: false },
      { kind: "text", value: "small cell", not: false },
      { kind: "tag", value: "x", not: false },
      { kind: "path", value: "school", not: false },
      { kind: "file", value: "bio", not: false },
    ]);
  });

  it("finds notes, title hits first, with marked snippets", async () => {
    const v = await Vault.open(seed(), () => NOW);
    const hits = search(v.index, "cells -battery");
    expect(hits.map((h) => h.path)).toEqual(["School/Cells.md", "Home.md", "School/Biology.md"]);
    const bio = hits.find((h) => h.path === "School/Biology.md")!;
    expect(bio.snippet).toBe("See [[Cells]] and #study/exam.");
    expect(bio.marks).toEqual([[6, 11]]);
    expect(search(v.index, "tag:study").map((h) => h.path)).toEqual(["School/Biology.md"]);
    expect(search(v.index, "path:work").map((h) => h.path)).toEqual(["Work/Cells.md"]);
    expect(search(v.index, "  ")).toEqual([]);
    // The line with the most of the words wins over the first line with one.
    expect(snippet("one\ntwo a\nab b\nlast", ["a", "b"])).toEqual({
      snippet: "ab b",
      marks: [
        [0, 2],
        [3, 4],
      ],
    });
    expect(search(v.index, "battery biology").map((h) => h.snippet)).toEqual([
      "Battery cells, not biology.",
    ]);
  });
});

describe("rename rewrites links", () => {
  it("rewrites name, heading, alias and embed links, keeping others", async () => {
    const fs = new MemoryFs();
    await fs.write("Old.md", "# Old");
    await fs.write("A.md", "[[Old]] and [[old#Sec|see]] and ![[Old#^b1]] and [[Other]]");
    await fs.write("Sub/B.md", "[[Old.md]]");
    await fs.write("C.axcanvas", '{"link": "axis:Old.md"}');
    const v = await Vault.open(fs, () => NOW);
    expect(await v.rename("Old.md", "New Name")).toBe("New Name.md");
    expect(await fs.read("A.md")).toBe(
      "[[New Name]] and [[New Name#Sec|see]] and ![[New Name#^b1]] and [[Other]]",
    );
    expect(await fs.read("Sub/B.md")).toBe("[[New Name]]");
    expect(await fs.read("C.axcanvas")).toBe('{"link": "axis:New Name.md"}');
    expect(v.index.backlinks("New Name.md")).toHaveLength(2);
  });

  it("rewrites a note's links to itself, leaving [[#heading]] links alone", async () => {
    const fs = new MemoryFs();
    await fs.write("Old.md", "[[Old#Top]] and [[#Top]]\n# Top");
    const v = await Vault.open(fs, () => NOW);
    await v.rename("Old.md", "New");
    expect(await fs.read("New.md")).toBe("[[New#Top]] and [[#Top]]\n# Top");
  });

  it("keeps bare links after a folder rename and updates path links", async () => {
    const fs = new MemoryFs();
    await fs.write("Notes/Plan.md", "");
    await fs.write("A.md", "[[Plan]] and [[Notes/Plan]]");
    const v = await Vault.open(fs, () => NOW);
    await v.rename("Notes", "Archive");
    expect(await fs.read("A.md")).toBe("[[Plan]] and [[Archive/Plan]]");
  });
});

describe("changes", () => {
  it("creates, renames and trashes notes and folders", async () => {
    const v = await Vault.open(seed(), () => NOW);
    const a = await v.createNote("School", "Biology");
    expect(a).toBe("School/Biology 2.md");
    const f = await v.createFolder("", "Ideas");
    const b = await v.createNote(f, "First: idea", "hi");
    expect(b).toBe("Ideas/First idea.md");
    expect(await v.rename(b, "Second")).toBe("Ideas/Second.md");
    expect(v.index.notes.has("Ideas/Second.md")).toBe(true);
    await expect(v.rename("Ideas/Second.md", "../Home")).resolves.toBe("Ideas/Home.md");
    await v.rename("Ideas", "Thoughts");
    expect(v.index.notes.has("Thoughts/Home.md")).toBe(true);
    await v.trash("Thoughts");
    expect(v.index.notes.has("Thoughts/Home.md")).toBe(false);
    expect(await v.fs.read(".trash/Thoughts/Home.md")).toBe("hi");
    await v.trash("Home.md");
    await v.createNote("", "Home");
    await v.trash("Home.md");
    expect(await v.fs.stat(".trash/Home.md 2")).not.toBeNull();
  });

  it("saves, and keeps a conflict copy when the file changed elsewhere", async () => {
    const fs = seed();
    const v = await Vault.open(fs, () => NOW);
    const base = await v.read("Work/Cells.md");
    expect(await v.save("Work/Cells.md", "mine", base)).toEqual({ ok: true });
    expect(v.index.notes.get("Work/Cells.md")!.text).toBe("mine");
    await fs.write("Work/Cells.md", "theirs");
    const r = await v.save("Work/Cells.md", "mine again", "mine");
    expect(r).toEqual({ ok: false, conflictPath: "Work/Cells (conflict 2026-12-09).md" });
    expect(await fs.read("Work/Cells.md")).toBe("theirs");
    expect(await fs.read("Work/Cells (conflict 2026-12-09).md")).toBe("mine again");
    // Same text on both sides is not a conflict.
    expect(await v.save("Work/Cells.md", "theirs", "old")).toEqual({ ok: true });
  });

  it("makes the daily note from the vault's settings and captures into it", async () => {
    const v = await Vault.open(seed(), () => NOW);
    expect(v.dailyPath()).toBe("Journal/2026/12-09.md");
    const path = await v.ensureDaily();
    expect(await v.read(path)).toBe(
      "# Wednesday, December 9, 2026\n\n## Tasks\n\n- [ ] \n\n## Notes\n\n",
    );
    expect(await v.capture("Buy milk\n\n  extra", true)).toBe(path);
    expect(await v.read(path)).toMatch(/## Notes\n\n- \[ \] Buy milk\n {4}extra\n$/);
    expect(await v.capture("   ")).toBeNull();
  });

  it("ticks tasks and adds the next one for a recurring task", async () => {
    const fs = new MemoryFs({ "T.md": "x\r\n- [ ] Water plants 🔁 every week 📅 2026-12-09\r\n" });
    const v = await Vault.open(fs, () => NOW);
    await v.setTaskDone("T.md", 2, true);
    expect(await fs.read("T.md")).toBe(
      "x\r\n- [ ] Water plants 🔁 every week 📅 2026-12-16\r\n- [x] Water plants 🔁 every week 📅 2026-12-09 ✅ 2026-12-09\r\n",
    );
    expect(v.index.tasks().filter((t) => !t.done)).toHaveLength(1);
  });
});

describe("config", () => {
  it("falls back to defaults on bad input", () => {
    expect(parseConfig("not json").dailyNotes).toEqual({
      folder: "Daily",
      format: "YYYY-MM-DD",
      template: "",
    });
    expect(
      parseConfig('{"capture":{"destination":"note","note":"In","asTask":true}}').capture,
    ).toEqual({
      destination: "note",
      note: "In",
      heading: "",
      asTask: true,
    });
  });
});
