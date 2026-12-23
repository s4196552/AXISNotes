import { describe, expect, it } from "vitest";
import { contrast } from "../../app/appColors";
import { BACKGROUNDS, backgroundVars } from "./background";
import { linesOf, richKind } from "./richText";

describe("richKind", () => {
  it("leaves plain and simple Markdown to the light drawing", () => {
    for (const t of ["Plain", "# Heading!", "- [ ] task", "`code`", "a $5 and $10 note", "> quote"])
      expect(richKind(t), t).toBe(false);
  });
  it("finds what only a note's rendering can draw", () => {
    for (const t of [
      "```mermaid\nflowchart TD\n```",
      "Text\n> [!note] Hi",
      "![[Plan]]",
      "![](a.png)",
      "$$\nx^2\n$$",
    ])
      expect(richKind(t), t).toBe("block");
    expect(richKind("Area $x^2$")).toBe("inline");
    expect(richKind("![Rocket](<lucide:Rocket>) Launch")).toBe("inline");
    expect(linesOf("![[Plan]]")).toBeGreaterThan(1);
    expect(linesOf("Plain")).toBe(1);
  });
});

describe("backgroundVars", () => {
  it("keeps text, muted text and links readable on every color offered", () => {
    for (const { color, label } of [...BACKGROUNDS, { color: "#808080", label: "mid grey" }])
      for (const accent of ["#4f5bd5", "#8a93ff"]) {
        const v = backgroundVars(color, accent);
        expect(contrast(v["--fg"]!, color), label).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--link"]!, color), label).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--accent"]!, color), label).toBeGreaterThanOrEqual(3);
        expect(contrast(v["--fg-muted"]!, color), label).toBeGreaterThanOrEqual(3);
      }
  });
});
