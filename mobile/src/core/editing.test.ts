import { describe, expect, it } from "vitest";
import {
  addTemplate,
  completeLink,
  cycleHeading,
  indent,
  linkQuery,
  startLink,
  suggestLinks,
  templateNotes,
  toggleList,
  wrap,
} from "./editing";
import { MemoryFs } from "./memoryFs";
import { VaultIndex } from "./vaultIndex";

const at = (n: number) => ({ start: n, end: n });

describe("link suggestions", () => {
  it("finds the [[query being typed", () => {
    expect(linkQuery("see [[Bio", 9)).toEqual({ start: 6, query: "Bio" });
    expect(linkQuery("see [[", 6)).toEqual({ start: 6, query: "" });
    expect(linkQuery("[[Bio]] and", 11)).toBeNull();
    expect(linkQuery("[[Bio#Sec", 9)).toBeNull();
    expect(linkQuery("[[Bio\nnext", 10)).toBeNull();
  });

  it("completes and closes the link", () => {
    expect(completeLink("see [[Bi", 6, 8, "Biology")).toEqual({
      text: "see [[Biology]]",
      sel: at(15),
    });
    // Already closed: replace the name, step past the brackets.
    expect(completeLink("see [[Bi]] now", 6, 8, "Biology")).toEqual({
      text: "see [[Biology]] now",
      sel: at(15),
    });
    expect(completeLink("[[Bi|alias]]", 2, 4, "Biology").text).toBe("[[Biology|alias]]");
  });

  it("suggests by name and alias, prefix first, paths when ambiguous", async () => {
    const fs = new MemoryFs();
    await fs.write("School/Biology.md", "---\naliases: [Lifescience]\n---\n");
    await fs.write("Microbiology.md", "");
    await fs.write("A/Plan.md", "");
    await fs.write("B/Plan.md", "");
    const index = await VaultIndex.build(fs);
    expect(suggestLinks(index, "bio", "Home.md").map((s) => s.link)).toEqual([
      "Biology",
      "Microbiology",
    ]);
    expect(suggestLinks(index, "life", "Home.md")).toEqual([
      { path: "School/Biology.md", link: "Biology", alias: "Lifescience" },
    ]);
    const plans = suggestLinks(index, "plan", "A/Note.md").map((s) => s.link);
    expect(plans).toContain("Plan"); // A/Plan wins from A/
    expect(plans).toContain("B/Plan");
  });
});

describe("toolbar edits", () => {
  it("toggles lists over the selected lines", () => {
    const t = "one\ntwo";
    expect(toggleList(t, { start: 0, end: 7 }, "bullet").text).toBe("- one\n- two");
    expect(toggleList("- one\n- two", { start: 0, end: 11 }, "bullet").text).toBe("one\ntwo");
    expect(toggleList(t, { start: 0, end: 7 }, "number").text).toBe("1. one\n2. two");
    expect(toggleList("- one", at(3), "task")).toEqual({ text: "- [ ] one", sel: at(7) });
    expect(toggleList("  - [ ] one", at(5), "task").text).toBe("  one");
  });

  it("cycles headings and indents", () => {
    expect(cycleHeading("Title", at(2))).toEqual({ text: "# Title", sel: at(4) });
    expect(cycleHeading("### Title", at(6)).text).toBe("Title");
    expect(indent("- a", at(3), false).text).toBe("    - a");
    expect(indent("    - a", at(7), true).text).toBe("- a");
  });

  it("wraps and unwraps, and starts links", () => {
    expect(wrap("a word", { start: 2, end: 6 }, "**")).toEqual({
      text: "a **word**",
      sel: { start: 4, end: 8 },
    });
    expect(wrap("a **word**", { start: 4, end: 8 }, "**").text).toBe("a word");
    expect(startLink("see Bio", { start: 4, end: 7 }).text).toBe("see [[Bio]]");
    expect(startLink("see ", at(4))).toEqual({ text: "see [[", sel: at(6) });
  });

  it("adds templates: whole into an empty note, body only otherwise", () => {
    const rendered = { text: "---\ndate: x\n---\n# T\n\nbody", cursor: 21 };
    expect(addTemplate("", at(0), rendered)).toEqual({ text: rendered.text, sel: at(21) });
    expect(addTemplate("keep\n", at(5), rendered)).toEqual({
      text: "keep\n# T\n\nbody",
      sel: at(10),
    });
  });

  it("lists template notes", async () => {
    const fs = new MemoryFs();
    await fs.write("Templates/Cornell.md", "");
    await fs.write("Templates/Book.md", "");
    await fs.write("Other.md", "");
    const index = await VaultIndex.build(fs);
    expect(templateNotes(index, "Templates/").map((t) => t.name)).toEqual(["Book", "Cornell"]);
  });
});
