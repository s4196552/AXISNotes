import { describe, expect, it } from "vitest";
import { sharedNoteName, sharedText, todaySummary } from "./phoneExtras";

const NOW = new Date(2026, 11, 9, 9, 30);

describe("today widget summary", () => {
  it("lists open tasks and counts done ones, skipping a template's empty task", () => {
    const text =
      "---\ntags: [daily]\n---\n# Tuesday\n\n## Tasks\n\n- [ ] \n- [ ] Call **Sam** 📅 2026-12-10\n- [x] Gym\n- [ ] Read [[Biology|bio]] notes\n";
    expect(todaySummary(text, NOW)).toEqual({
      heading: "Wednesday, December 9",
      open: ["Call Sam", "Read bio notes"],
      done: 1,
      preview: [],
      exists: true,
    });
  });

  it("previews text when there are no tasks, and handles a missing note", () => {
    expect(todaySummary("# Day\n\nWrote the plan.\n- idea one\n", NOW).preview).toEqual([
      "Wrote the plan.",
      "- idea one",
    ]);
    expect(todaySummary(null, NOW)).toMatchObject({ exists: false, open: [] });
  });
});

describe("shared text", () => {
  it("keeps the text and adds the page as a link", () => {
    expect(sharedText({ text: "https://a.io/x", webUrl: "https://a.io/x", title: "A page" })).toBe(
      "[A page](https://a.io/x)",
    );
    expect(sharedText({ text: "Great quote", webUrl: "https://a.io", title: "A page" })).toBe(
      "Great quote\n\n[A page](https://a.io)",
    );
    expect(sharedText({ text: "  just text " })).toBe("just text");
  });

  it("names a note from the title, else the first words", () => {
    expect(sharedNoteName({ text: "x", title: "How cells divide: a guide" }, NOW)).toBe(
      "How cells divide a guide",
    );
    expect(sharedNoteName({ text: "https://a.io/x" }, NOW)).toBe("Shared 2026-12-09 0930");
    expect(sharedNoteName({ text: "Buy milk\nand eggs" }, NOW)).toBe("Buy milk");
  });
});
