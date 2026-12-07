import { describe, expect, it } from "vitest";
import {
  browserListenError,
  clampRate,
  deviceVoices,
  pickVoice,
  speechChunks,
  speechText,
  tidyTranscript,
} from "./voiceModel";

describe("speechText", () => {
  it("drops frontmatter and Markdown syntax, keeping what a reader sees", () => {
    const md = [
      "---",
      "tags: [bio]",
      "---",
      "# Cell biology",
      "",
      "Mitochondria **make** _ATP_ ==fast==. ^abc123",
      "",
      "- [ ] Read [[School/Chapter 3|chapter three]]",
      "- See [the source](https://example.com) and [[Glossary]]",
      "> [!note] Remember",
      "> the `Krebs` cycle #exam/final",
    ].join("\n");
    expect(speechText(md)).toBe(
      [
        "Cell biology.",
        "",
        "Mitochondria make ATP fast.",
        "",
        "Read chapter three",
        "See the source and Glossary",
        "Remember",
        "the Krebs cycle exam final",
      ].join("\n"),
    );
  });

  it("announces code and math instead of spelling them out", () => {
    const md = "Before\n\n```js\nconst x = 1;\n```\n\n$$\na^2\n$$\n\nAfter";
    const t = speechText(md);
    expect(t).toContain("(Code block.)");
    expect(t).toContain("(Math.)");
    expect(t).not.toContain("const");
    expect(t.startsWith("Before")).toBe(true);
    expect(t.endsWith("After")).toBe(true);
  });

  it("reads a table's cells, not its pipes and rules", () => {
    const md = "| Name | Role |\n| --- | --- |\n| ATP | energy |";
    expect(speechText(md)).toBe("Name, Role\nATP, energy");
  });

  it("names embedded notes and images by their name or alt text", () => {
    expect(speechText("![[Diagrams/Cell.png]] and ![a cell](cell.png)")).toBe(
      "Cell.png and a cell",
    );
  });
});

describe("speechChunks", () => {
  it("keeps sentences whole and paragraphs apart", () => {
    const text = "One. Two! Three?\n\nNext paragraph.";
    expect(speechChunks(text, 50)).toEqual(["One. Two! Three?", "Next paragraph."]);
  });

  it("splits long sentences at commas, then spaces, within the limit", () => {
    const long = `${"word ".repeat(30).trim()}, ${"more ".repeat(30).trim()}.`;
    const pieces = speechChunks(long, 120);
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(120);
    expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(long);
  });

  it("returns nothing for blank text", () => {
    expect(speechChunks("  \n\n ")).toEqual([]);
  });
});

describe("voices and transcripts", () => {
  const voices = [
    { name: "Online Aria", lang: "en-US", localService: false, default: true },
    { name: "David", lang: "en-US", localService: true, default: false },
    { name: "Zira", lang: "en-US", localService: true, default: true },
  ];

  it("uses only voices on this computer", () => {
    expect(deviceVoices(voices).map((v) => v.name)).toEqual(["David", "Zira"]);
    expect(pickVoice(voices, "Online Aria")?.name).toBe("Zira");
  });

  it("picks the chosen voice, else the default, else the first", () => {
    expect(pickVoice(voices, "David")?.name).toBe("David");
    expect(pickVoice(voices, "")?.name).toBe("Zira");
    expect(pickVoice(voices.slice(0, 2), "")?.name).toBe("David");
    expect(pickVoice([voices[0]!], "")).toBeNull();
  });

  it("tidies what was heard", () => {
    expect(tidyTranscript("  what   is mitosis ")).toBe("What is mitosis");
    expect(tidyTranscript("   ")).toBe("");
  });

  it("keeps the reading speed in range", () => {
    expect(clampRate(5)).toBe(2);
    expect(clampRate(0.1)).toBe(0.5);
    expect(clampRate(1.26)).toBe(1.3);
    expect(clampRate(Number.NaN)).toBe(1);
  });

  it("explains browser recognition errors", () => {
    expect(browserListenError("not-allowed").code).toBe("denied");
    expect(browserListenError("audio-capture").code).toBe("mic");
    expect(browserListenError("weird").message).toContain("weird");
  });
});
