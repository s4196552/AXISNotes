// @vitest-environment node
import { describe, expect, it } from "vitest";
import { captureLines, insertCapture } from "./capture";

const at = new Date(2026, 11, 8, 14, 5);

describe("quick capture text", () => {
  it("makes a timestamped bullet or a task, indenting further lines", () => {
    expect(captureLines("  Call Ada  ", false, at)).toEqual(["- 14:05 Call Ada"]);
    expect(captureLines("Buy milk\n\n  and eggs\r\n", true, at)).toEqual([
      "- [ ] Buy milk",
      "    and eggs",
    ]);
    expect(captureLines(" \n ", true, at)).toEqual([]);
  });

  it("adds to the end of the note", () => {
    expect(insertCapture("", ["- a"])).toBe("- a\n");
    expect(insertCapture("# Day\nText", ["- a"])).toBe("# Day\nText\n- a\n");
    expect(insertCapture("# Day\n", ["- a"])).toBe("# Day\n- a\n");
  });

  it("adds to the end of a heading's section, making the heading when missing", () => {
    const doc = "# Day\n## Inbox\n- old\n\n## Log\nx\n";
    expect(insertCapture(doc, ["- new"], "Inbox")).toBe(
      "# Day\n## Inbox\n- old\n- new\n\n## Log\nx\n",
    );
    expect(insertCapture("## Inbox\n### Sub\nx", ["- new"], "## Inbox")).toBe(
      "## Inbox\n### Sub\nx\n- new",
    );
    expect(insertCapture("# Day\nText\n", ["- new"], "## Inbox")).toBe(
      "# Day\nText\n\n## Inbox\n- new\n",
    );
    expect(insertCapture("", ["- new"], "Inbox")).toBe("## Inbox\n- new\n");
  });
});
