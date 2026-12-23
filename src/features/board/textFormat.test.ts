import { describe, expect, it } from "vitest";
import {
  checkTask,
  cycleHeading,
  headingLevel,
  plainLabel,
  toggleMark,
  toggleTasks,
} from "./textFormat";

describe("styling a cell's text", () => {
  it("turns bold and italic on and off, line by line", () => {
    expect(toggleMark("one", "**")).toBe("**one**");
    expect(toggleMark("**one**", "**")).toBe("one");
    expect(toggleMark("**one**", "*")).toBe("***one***");
    expect(toggleMark("***one***", "**")).toBe("*one*");
    expect(toggleMark("**one**\ntwo", "**")).toBe("**one**\n**two**");
    expect(toggleMark("", "**")).toBe("");
  });

  it("keeps headings, bullets and checkboxes outside the marks", () => {
    expect(toggleMark("# Plan", "**")).toBe("# **Plan**");
    expect(toggleMark("- [ ] Read\n- [x] Draw", "*")).toBe("- [ ] *Read*\n- [x] *Draw*");
    expect(toggleMark("# **Plan**", "**")).toBe("# Plan");
  });

  it("steps through heading sizes", () => {
    let text = "Plan";
    const seen = [];
    for (let i = 0; i < 4; i++) seen.push((text = cycleHeading(text)));
    expect(seen).toEqual(["# Plan", "## Plan", "### Plan", "Plan"]);
    expect(headingLevel("### x")).toBe(3);
    expect(headingLevel("#tag")).toBe(0);
  });

  it("adds, removes and ticks checkboxes", () => {
    expect(toggleTasks("a\n- b")).toBe("- [ ] a\n- [ ] b");
    expect(toggleTasks("- [ ] a\n- [x] b")).toBe("a\nb");
    expect(checkTask("- [ ] a\n- [x] b", 0)).toBe("- [x] a\n- [x] b");
    expect(checkTask("- [ ] a\n- [x] b", 1)).toBe("- [ ] a\n- [ ] b");
    expect(checkTask("plain", 0)).toBe("plain");
  });

  it("reads a cell's words without its marks", () => {
    expect(plainLabel("# **Biology** *plan*")).toBe("Biology plan");
    expect(plainLabel("- [x] see [[Notes/Cell|the cell]] and [this](https://a.b)")).toBe(
      "see the cell and this",
    );
    expect(plainLabel("2 * 3 = 6")).toBe("2 * 3 = 6");
  });
});
