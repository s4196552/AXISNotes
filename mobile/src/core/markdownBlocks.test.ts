import { describe, expect, it } from "vitest";
import type { Token, Tokens } from "marked";
import { lexNote, plainText } from "./markdownBlocks";

const inlineOf = (t: Token) => ((t as Tokens.Paragraph).tokens ?? []).map((x) => [x.type, x.raw]);

describe("lexNote", () => {
  it("splits off frontmatter and keeps its properties", () => {
    const r = lexNote("---\ntags: [a]\nstatus: done\n---\nHello\n");
    expect(r.props).toEqual({ tags: ["a"], status: "done" });
    expect(r.tokens.find((t) => t.type === "paragraph")?.raw.trim()).toBe("Hello");
  });

  it("reads wikilinks, embeds, tags and highlights inline", () => {
    const [p] = lexNote(
      "See [[Cells#Intro|the cell]] ![[Pic]] #bio/cells ==key== a#b x #12",
    ).tokens;
    expect(inlineOf(p!)).toEqual([
      ["text", "See "],
      ["wikilink", "[[Cells#Intro|the cell]]"],
      ["text", " "],
      ["wikilink", "![[Pic]]"],
      ["text", " "],
      ["tag", "#bio/cells"],
      ["text", " "],
      ["mark", "==key=="],
      ["text", " a#b x #12"],
    ]);
    const link = (p as Tokens.Paragraph).tokens[1] as unknown as {
      target: string;
      label: string;
      embed: boolean;
    };
    expect(link).toMatchObject({ target: "Cells#Intro", label: "the cell", embed: false });
  });

  it("labels a link without alias by its target and heading", () => {
    const [p] = lexNote("[[Note#Part]]").tokens;
    expect((p as Tokens.Paragraph).tokens[0]).toMatchObject({
      type: "wikilink",
      label: "Note › Part",
    });
  });

  it("leaves links in code alone and lists tasks with their lines", () => {
    const r = lexNote("---\na: 1\n---\n`[[x]]`\n\n- [ ] one\n- [x] two\n");
    expect(inlineOf(r.tokens[0]!)).toEqual([["codespan", "`[[x]]`"]]);
    expect(r.tasks.map((t) => [t.line, t.text, t.done])).toEqual([
      [6, "one", false],
      [7, "two", true],
    ]);
    const list = r.tokens.find((t) => t.type === "list") as Tokens.List;
    expect(list.items.map((i) => [i.task, i.checked])).toEqual([
      [true, false],
      [true, true],
    ]);
  });
});

describe("plainText", () => {
  it("drops Markdown marks and shows link labels", () => {
    expect(plainText("Open [[Getting started]] and [[A#B|the b]] or [[N#^id]]")).toBe(
      "Open Getting started and the b or N › id",
    );
    expect(
      plainText("Tap **Edit**, *now*, `code`, ==hl== and [site](https://x.y) snake_case_name"),
    ).toBe("Tap Edit, now, code, hl and site snake_case_name");
  });
});
